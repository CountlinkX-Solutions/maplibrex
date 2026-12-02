/**
 * `<.image animation={:pulse}>` (ImageHook): a built-in animated image,
 * drawn each frame through MapLibre's `StyleImageInterface` (#123).
 *
 * - The image is on the map at once: nothing to load.
 * - Each frame that draws it, MapLibre calls its `render()`, which draws the
 *   frame of the time in its period, and asks for continuous repaint
 *   through core/repaint.ts, shared with the other animated parts of the
 *   library. A frame that does not draw it ends the request, so the map
 *   rests while no layer draws the image.
 * - Under `prefers-reduced-motion: reduce` it draws a still frame and asks
 *   for no repaint, and it follows the setting while the page is open.
 * - It follows its options, comes back after a style change and on a map
 *   rendered again, and goes with its component, with its repaint.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { ImageHook, MapHook, SymbolLayerHook } from '../js/maplibrex/hooks';
import type { FakeMap, StyleSpec } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const ID = 'live';
const PULSE = { type: 'pulse', color: '#ef4444', size: 32, period: 1000 };

/** The `data-config` the component renders for a pulse, plus `extra`. */
function pulseConfig(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: ID, mapId: 'map', animation: PULSE, sdf: false, pixelRatio: 1, ...extra };
}

/** A map with a source of points and, unless `layer` is false, a symbol layer that names `icon`. */
function mapWithLayer(icon: unknown = ID, layer = true): FakeMap {
  const map = registerMap();
  map.addSource('points', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  if (layer) addLayer(map, 'alerts', icon);
  return map;
}

function addLayer(map: FakeMap, id: string, icon: unknown): void {
  map.addLayer({ id, type: 'symbol', source: 'points', layout: { 'icon-image': icon } });
}

/** Draw a frame at `at` milliseconds (on the clock `performance.now()` reads). */
function frame(map: FakeMap, at: number): void {
  vi.spyOn(performance, 'now').mockReturnValue(at);
  map.renderFrame();
}

/** The bytes of the image `id` on `map`. */
function bytesOf(map: FakeMap, id = ID): number[] {
  return Array.from(map.getImage(id)!.data.data);
}

/** The RGBA bytes of pixel (`x`, `y`) of the image `id` on `map`. */
function pixelOf(map: FakeMap, x: number, y: number, id = ID): number[] {
  const { width, data } = map.getImage(id)!.data;
  const i = (y * width + x) * 4;
  return Array.from(data.slice(i, i + 4));
}

/** `matchMedia('(prefers-reduced-motion: reduce)')`, answering `reduced`, which `set` changes as the browser would. */
function stubReducedMotion(reduced: boolean) {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const query = {
    matches: reduced,
    media: '(prefers-reduced-motion: reduce)',
    addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener)
  };
  vi.stubGlobal('matchMedia', vi.fn(() => query));
  return {
    listeners,
    set(value: boolean) {
      query.matches = value;
      listeners.forEach((listener) => listener({ matches: value }));
    }
  };
}

let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  stubReducedMotion(false);
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('a pulse (animation={:pulse})', () => {
  it('is on its map under its id at once, size times pixel ratio on each side, drawn by MapLibre each frame', () => {
    const map = registerMap();
    mountHook(ImageHook, pulseConfig({ pixelRatio: 2 }));

    const image = map.getImage(ID)!;
    expect(image).toMatchObject({ data: { width: 64, height: 64 }, pixelRatio: 2, sdf: false });
    expect(typeof image.userImage.render).toBe('function');
    // Its still frame until a frame draws it: the dot shows from the start.
    expect(pixelOf(map, 31, 31)).toEqual([239, 68, 68, 255]);
    expect(map.loadImage).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('draws the frame of the time in its period each frame a layer draws it, and keeps the map repainting meanwhile', () => {
    const map = mapWithLayer();
    mountHook(ImageHook, pulseConfig());

    frame(map, 100);
    const early = bytesOf(map);
    expect(map.repaint).toBe(true);
    frame(map, 600);
    expect(bytesOf(map)).not.toEqual(early);
    frame(map, 1100);
    expect(bytesOf(map)).toEqual(early);
    expect(map.repaint).toBe(true);
  });

  it('lets the map rest once no layer draws it, and repaints again when one does', () => {
    const map = mapWithLayer();
    mountHook(ImageHook, pulseConfig());
    frame(map, 100);

    map.removeLayer('alerts');
    frame(map, 116);
    expect(map.repaint).toBe(false);

    addLayer(map, 'alerts', ['case', ['get', 'alert'], ID, 'truck']);
    map.triggerRepaint();
    frame(map, 132);
    expect(map.repaint).toBe(true);
  });

  it('leaves a repaint the application turned on as it was', () => {
    const map = mapWithLayer();
    map.repaint = true;
    mountHook(ImageHook, pulseConfig());
    frame(map, 100);

    map.removeLayer('alerts');
    frame(map, 116);

    expect(map.repaint).toBe(true);
  });

  it('two pulses on one map: one no longer drawn leaves the other repainting', () => {
    const map = mapWithLayer();
    addLayer(map, 'warnings', 'warn');
    mountHook(ImageHook, pulseConfig());
    mountHook(ImageHook, pulseConfig({ id: 'warn', animation: { ...PULSE, color: '#f59e0b' } }));
    frame(map, 100);

    map.removeLayer('alerts');
    frame(map, 116);
    expect(map.repaint).toBe(true);

    map.removeLayer('warnings');
    frame(map, 132);
    expect(map.repaint).toBe(false);
  });
});

describe('a pulse under prefers-reduced-motion: reduce', () => {
  it('draws a still frame, and asks for no repaint', () => {
    stubReducedMotion(true);
    const map = mapWithLayer();
    mountHook(ImageHook, pulseConfig());

    frame(map, 100);
    const still = bytesOf(map);
    frame(map, 600);

    expect(bytesOf(map)).toEqual(still);
    expect(pixelOf(map, 15, 15)).toEqual([239, 68, 68, 255]);
    expect(map.repaint).toBe(false);
  });

  it('follows the setting changing while the page is open', () => {
    const motion = stubReducedMotion(false);
    const map = mapWithLayer();
    mountHook(ImageHook, pulseConfig());
    frame(map, 100);
    expect(map.repaint).toBe(true);

    map.triggerRepaint.mockClear();
    motion.set(true);
    expect(map.repaint).toBe(false);
    expect(map.triggerRepaint).toHaveBeenCalled();
    frame(map, 200);
    const still = bytesOf(map);
    frame(map, 700);
    expect(bytesOf(map)).toEqual(still);
    expect(map.repaint).toBe(false);

    map.triggerRepaint.mockClear();
    motion.set(false);
    expect(map.triggerRepaint).toHaveBeenCalled();
    frame(map, 300);
    const moving = bytesOf(map);
    frame(map, 800);
    expect(bytesOf(map)).not.toEqual(moving);
    expect(map.repaint).toBe(true);
  });

  it('stops following the setting once the component goes', () => {
    const motion = stubReducedMotion(false);
    mapWithLayer();
    const m = mountHook(ImageHook, pulseConfig());
    expect(motion.listeners.size).toBe(1);

    m.destroy();

    expect(motion.listeners.size).toBe(0);
  });
});

describe('a pulse follows its data-config', () => {
  it('a new color or period draws on the same image', () => {
    const map = mapWithLayer();
    const m = mountHook(ImageHook, pulseConfig());
    frame(map, 100);
    const image = map.getImage(ID);

    m.update(pulseConfig({ animation: { ...PULSE, color: '#22c55e', period: 2000 } }));
    frame(map, 116);

    expect(map.getImage(ID)).toBe(image);
    expect(pixelOf(map, 15, 15)).toEqual([34, 197, 94, 255]);
    expect(map.repaint).toBe(true);
  });

  it('a new color under reduced motion draws its still frame again', () => {
    stubReducedMotion(true);
    const map = mapWithLayer();
    const m = mountHook(ImageHook, pulseConfig());
    frame(map, 100);

    m.update(pulseConfig({ animation: { ...PULSE, color: '#22c55e' } }));
    expect(map.triggerRepaint).toHaveBeenCalled();
    frame(map, 116);

    expect(pixelOf(map, 15, 15)).toEqual([34, 197, 94, 255]);
  });

  it('a new size or pixel ratio replaces the image, which pulses on', () => {
    const map = mapWithLayer();
    const m = mountHook(ImageHook, pulseConfig());
    frame(map, 100);

    m.update(pulseConfig({ animation: { ...PULSE, size: 48 } }));
    expect(map.getImage(ID)!.data).toMatchObject({ width: 48, height: 48 });
    m.update(pulseConfig({ animation: { ...PULSE, size: 48 }, pixelRatio: 2 }));
    expect(map.getImage(ID)).toMatchObject({ data: { width: 96, height: 96 }, pixelRatio: 2 });

    frame(map, 116);
    expect(map.repaint).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });

  it('a url in its place: the pulse stays until the image loads, then the image replaces it and the repaint goes', async () => {
    const map = mapWithLayer();
    const m = mountHook(ImageHook, pulseConfig());
    frame(map, 100);

    m.update({ id: ID, mapId: 'map', url: '/images/alert.png', sdf: false, pixelRatio: 1 });
    expect(typeof map.getImage(ID)!.userImage.render).toBe('function');
    map.respondToImageRequest('/images/alert.png', { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(5) });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(map.getImage(ID)!.data).toMatchObject({ width: 4, height: 4 });
    frame(map, 116);
    expect(map.repaint).toBe(false);
  });
});

describe('a pulse after a style change, and on a map rendered again', () => {
  const LIGHT: StyleSpec = { version: 8, sources: { base: { type: 'vector', url: 'light.json' } }, layers: [] };
  const DARK: StyleSpec = { version: 8, sources: { base: { type: 'vector', url: 'dark.json' } }, layers: [] };
  const mapConfig = (style: StyleSpec) => ({ id: 'map', center: [0, 0], zoom: 3, style });

  it('a style rebuilt from scratch: it is added again once the new style is in place, and pulses on', () => {
    const mapHook: MountedHook = mountHook(MapHook, mapConfig(LIGHT));
    const map = MapManager.get('map') as unknown as FakeMap;
    mountHook(SymbolLayerHook, { id: 'alerts', mapId: 'map', sourceId: 'base', layout: { 'icon-image': ID } });
    mountHook(ImageHook, pulseConfig());
    frame(map, 100);
    // With terrain on, the diff fails and MapLibre rebuilds the style.
    map.addSource('dem', { type: 'raster-dem', tiles: ['https://dem.example.com/{z}/{x}/{y}.png'] });
    map.setTerrain({ source: 'dem' });

    mapHook.update(mapConfig(DARK));
    map.finishStyleLoad();

    expect(typeof map.getImage(ID)!.userImage.render).toBe('function');
    frame(map, 200);
    const early = bytesOf(map);
    frame(map, 700);
    expect(bytesOf(map)).not.toEqual(early);
    expect(map.repaint).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });

  it('on a map rendered again under its id, it pulses there, and leaves the removed map as it is (#82)', () => {
    const first = mapWithLayer();
    mountHook(ImageHook, pulseConfig());
    frame(first, 100);

    MapManager.unregister('map');
    first.remove();
    first.repaint = false;
    const next = mapWithLayer();
    frame(next, 200);

    expect(typeof next.getImage(ID)!.userImage.render).toBe('function');
    expect(next.repaint).toBe(true);
    expect(first.repaint).toBe(false);
    expect(first.listenerCount('render')).toBe(0);
  });
});

describe('destroyed()', () => {
  it('removes the image, and the repaint and listeners it had', () => {
    const map = mapWithLayer();
    const m = mountHook(ImageHook, pulseConfig());
    frame(map, 100);

    m.destroy();

    expect(map.getImage(ID)).toBeUndefined();
    expect(map.repaint).toBe(false);
    expect(map.listenerCount('render')).toBe(0);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('an animation the library does not have', () => {
  it('is logged, and puts nothing on the map', () => {
    const map = registerMap();
    mountHook(ImageHook, pulseConfig({ animation: { type: 'sparkle' } }));

    expect(map.getImage(ID)).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain('"sparkle"');
  });
});
