/**
 * `<.image>` (ImageHook): an image of the application's, kept on its map
 * under its id for symbol layers to name in `icon-image` (#123).
 *
 * - An image from a URL is loaded by MapLibre's loader (`map.loadImage`), or,
 *   given a width and a height (an SVG), drawn by the browser at that size
 *   (images/draw-image.ts, replaced here by draws the tests settle). Until it
 *   is in, a transparent placeholder holds its name, so that a layer that
 *   names it never finds it missing, and it replaces the placeholder once in.
 * - It follows `url`, `sdf` and `pixel_ratio`: `updateImage` for pixels of the
 *   same size and options, a removal and an add otherwise.
 * - A load that fails is logged once, and pushed as `image:error` when asked.
 * - It comes back after a style change, and on a map rendered again under its
 *   id, from the pixels it has; it goes with its component.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { draws } = vi.hoisted(() => ({
  /** The images drawn at a size, in order, each settled by the test. */
  draws: [] as { url: string; width: number; height: number; resolve: (image: unknown) => void; reject: (error: unknown) => void }[]
}));

vi.mock('../js/maplibrex/images/draw-image', () => ({
  drawImage: (url: string, width: number, height: number) =>
    new Promise((resolve, reject) => draws.push({ url, width, height, resolve, reject }))
}));

import { MapManager } from '../js/maplibrex/core/map-manager';
import { ImageHook, MapHook, SymbolLayerHook } from '../js/maplibrex/hooks';
import { FakeMap, type StyleSpec } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment } from './helpers';

const ID = 'truck';
const URL_A = '/images/truck.png';
const URL_B = '/images/truck-alert.png';

/** The `data-config` the component renders, plus `extra`. */
function configFor(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: ID, mapId: 'map', url: URL_A, sdf: false, pixelRatio: 1, ...extra };
}

/** Image data of `width` by `height` pixels, every byte `value`: what a loader gives. */
function pixels(width: number, height: number, value: number): { width: number; height: number; data: Uint8ClampedArray } {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(value) };
}

/** Let the loads settled so far reach the hook. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Answer the pending `loadImage` of `url` on `map` with `image`, and let it reach the hook. */
async function load(map: FakeMap, url: string, image: unknown = pixels(4, 4, 200)): Promise<void> {
  map.respondToImageRequest(url, image);
  await settle();
}

/** The bytes of the image `id` on `map`. */
function bytesOf(map: FakeMap, id = ID): number[] {
  return Array.from(map.getImage(id)!.data.data);
}

let error: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  draws.length = 0;
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('an image from a URL', () => {
  it('is on its map under its id at once, transparent until MapLibre’s loader has it, then with its pixels, sdf and pixel ratio', async () => {
    const map = registerMap();
    mountHook(ImageHook, configFor({ sdf: true, pixelRatio: 2 }));

    expect(map.loadImage).toHaveBeenCalledWith(URL_A);
    expect(map.getImage(ID)!.data).toMatchObject({ width: 1, height: 1 });
    expect(bytesOf(map)).toEqual([0, 0, 0, 0]);

    await load(map, URL_A, pixels(4, 3, 200));

    const image = map.getImage(ID)!;
    expect(image.data).toMatchObject({ width: 4, height: 3 });
    expect(bytesOf(map)).toEqual(new Array(48).fill(200));
    expect(image).toMatchObject({ sdf: true, pixelRatio: 2 });
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('rendered before its map, it is added once the map registers, and loaded from then on', async () => {
    mountHook(ImageHook, configFor());

    const map = registerMap();

    expect(map.getImage(ID)!.data).toMatchObject({ width: 1, height: 1 });
    await load(map, URL_A);
    expect(map.getImage(ID)!.data).toMatchObject({ width: 4, height: 4 });
  });

  it('waits for a style that is still loading', async () => {
    const map = registerMap('map', undefined, { loaded: false });
    mountHook(ImageHook, configFor());

    expect(map.getImage(ID)).toBeUndefined();
    map.finishStyleLoad();

    expect(map.getImage(ID)!.data).toMatchObject({ width: 1, height: 1 });
  });

  it('loaded before the style, it is added with its pixels once the style loads, as its own: no warning', async () => {
    // Seen in Chromium: the image's own addImage fires styledata, which ran
    // its still pending wait for the style in the middle of the add.
    const map = registerMap('map', undefined, { loaded: false });
    mountHook(ImageHook, configFor());
    mountHook(ImageHook, configFor({ id: 'van', url: URL_B }));
    await load(map, URL_A, pixels(4, 4, 10));

    map.finishStyleLoad();
    await load(map, URL_B, pixels(4, 4, 20));
    map.emit('styledata', { type: 'styledata', dataType: 'style' });

    expect(bytesOf(map)[0]).toBe(10);
    expect(bytesOf(map, 'van')[0]).toBe(20);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});

describe('a symbol layer that names the image', () => {
  it('finds it whenever its tiles ask, so MapLibre reports nothing missing, and gets the pixels once they are in', async () => {
    const map = registerMap();
    const missing = vi.fn();
    map.on('styleimagemissing', missing);
    mountHook(ImageHook, configFor());

    expect(map.requestImages([ID])[ID]).toBeDefined();
    map.imageChanges.length = 0;
    await load(map, URL_A);

    // MapLibre reloads the tiles that asked for an image added or removed.
    expect(map.imageChanges).toContain(ID);
    expect(map.requestImages([ID])[ID].data).toMatchObject({ width: 4, height: 4 });
    expect(missing).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('an image with a width and a height, such as an SVG', () => {
  it('is drawn by the browser at its width and height times its pixel ratio, not by MapLibre’s loader', async () => {
    const map = registerMap();
    mountHook(ImageHook, configFor({ url: '/icons/truck.svg', width: 24, height: 16, pixelRatio: 2 }));

    expect(draws).toMatchObject([{ url: '/icons/truck.svg', width: 48, height: 32 }]);
    expect(map.loadImage).not.toHaveBeenCalled();
    draws[0].resolve(pixels(48, 32, 90));
    await settle();

    expect(map.getImage(ID)).toMatchObject({ data: { width: 48, height: 32 }, pixelRatio: 2 });
  });

  it('is drawn again at a new size or pixel ratio, and replaced', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor({ url: '/icons/truck.svg', width: 24, height: 16, pixelRatio: 2 }));
    draws[0].resolve(pixels(48, 32, 90));
    await settle();

    m.update(configFor({ url: '/icons/truck.svg', width: 24, height: 16, pixelRatio: 1 }));
    expect(draws[1]).toMatchObject({ url: '/icons/truck.svg', width: 24, height: 16 });
    draws[1].resolve(pixels(24, 16, 90));
    await settle();

    expect(map.getImage(ID)).toMatchObject({ data: { width: 24, height: 16 }, pixelRatio: 1 });
    expect(error).not.toHaveBeenCalled();
  });
});

describe('an image follows its data-config', () => {
  it('a new url of the same size goes in place, through updateImage; the old pixels stay while it loads', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());
    await load(map, URL_A, pixels(4, 4, 10));
    const image = map.getImage(ID);

    m.update(configFor({ url: URL_B }));
    expect(bytesOf(map)[0]).toBe(10);
    await load(map, URL_B, pixels(4, 4, 20));

    expect(map.updateImage).toHaveBeenCalledTimes(1);
    expect(map.getImage(ID)).toBe(image);
    expect(bytesOf(map)[0]).toBe(20);
    expect(map.triggerRepaint).toHaveBeenCalled();
  });

  it('a new url of another size replaces the image', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());
    await load(map, URL_A, pixels(4, 4, 10));

    m.update(configFor({ url: URL_B }));
    await load(map, URL_B, pixels(8, 8, 20));

    expect(map.removeImage).toHaveBeenCalledWith(ID);
    expect(map.getImage(ID)!.data).toMatchObject({ width: 8, height: 8 });
    expect(error).not.toHaveBeenCalled();
  });

  it('a new sdf or pixel_ratio replaces the image with the pixels it has, without loading it again', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());
    await load(map, URL_A, pixels(4, 4, 10));

    m.update(configFor({ sdf: true }));
    expect(map.getImage(ID)).toMatchObject({ sdf: true, pixelRatio: 1, data: { width: 4, height: 4 } });
    m.update(configFor({ sdf: true, pixelRatio: 2 }));
    expect(map.getImage(ID)).toMatchObject({ sdf: true, pixelRatio: 2, data: { width: 4, height: 4 } });

    expect(map.loadImage).toHaveBeenCalledTimes(1);
    expect(bytesOf(map)[0]).toBe(10);
  });

  it('changes nothing for a re-render that changes nothing', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());
    await load(map, URL_A);
    map.addImage.mockClear();

    m.update(configFor());

    expect(map.addImage).not.toHaveBeenCalled();
    expect(map.updateImage).not.toHaveBeenCalled();
    expect(map.loadImage).toHaveBeenCalledTimes(1);
  });

  it('drops an image that loads after another url was asked for', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());
    await load(map, URL_A, pixels(4, 4, 10));

    m.update(configFor({ url: URL_B }));
    m.update(configFor({ url: '/images/truck-off.png' }));
    await load(map, URL_B, pixels(4, 4, 20));
    expect(bytesOf(map)[0]).toBe(10);

    await load(map, '/images/truck-off.png', pixels(4, 4, 30));
    expect(bytesOf(map)[0]).toBe(30);
  });
});

describe('an image that cannot be loaded', () => {
  it('is logged once and pushed as image:error, when asked for; the image stays transparent, so MapLibre reports nothing missing', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());

    map.failImageRequest(URL_A, new Error('HTTP 404'));
    await settle();

    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain(`"${ID}"`);
    expect(String(error.mock.calls[0][0])).toContain(URL_A);
    expect(m.hook.pushEvent).toHaveBeenCalledWith('image:error', { image_id: ID, url: URL_A, error: 'HTTP 404' });
    expect(map.requestImages([ID])[ID]).toBeDefined();
    expect(warn).not.toHaveBeenCalled();

    // Nothing tries it again, a style event or a re-render that changes nothing.
    map.emit('styledata', { type: 'styledata', dataType: 'style' });
    m.update(configFor());
    await settle();
    expect(map.loadImage).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('is not pushed when image:error is not asked for', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor({ events: [] }));

    map.failImageRequest(URL_A);
    await settle();

    expect(error).toHaveBeenCalledTimes(1);
    expect(m.hook.pushEvent).not.toHaveBeenCalled();
  });

  it('leaves the image it has; the same url asked for again after another is loaded again', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());
    await load(map, URL_A, pixels(4, 4, 10));

    m.update(configFor({ url: URL_B }));
    map.failImageRequest(URL_B);
    await settle();
    expect(bytesOf(map)[0]).toBe(10);

    m.update(configFor());
    m.update(configFor({ url: URL_B }));
    expect(map.loadImage).toHaveBeenLastCalledWith(URL_B);
    expect(map.loadImage).toHaveBeenCalledTimes(3);
  });
});

describe('an image after a style change', () => {
  const LIGHT: StyleSpec = {
    version: 8,
    sources: { base: { type: 'vector', url: 'light-tiles.json' } },
    layers: [{ id: 'land', type: 'fill', source: 'base' }]
  };
  const DARK: StyleSpec = {
    version: 8,
    sources: { base: { type: 'vector', url: 'dark-tiles.json' } },
    layers: [{ id: 'water', type: 'fill', source: 'base' }]
  };
  const mapConfig = (style: StyleSpec) => ({ id: 'map', center: [0, 0], zoom: 3, style });
  const LAYER = { id: 'fleet', mapId: 'map', sourceId: 'base', layout: { 'icon-image': ID } };

  function mapShowing(style: StyleSpec): { mapHook: MountedHook; map: FakeMap } {
    const mapHook = mountHook(MapHook, mapConfig(style));
    return { mapHook, map: MapManager.get('map') as unknown as FakeMap };
  }

  it('a style diffed in: MapLibre keeps the image, which stays as it is', async () => {
    const { mapHook, map } = mapShowing(LIGHT);
    mountHook(SymbolLayerHook, LAYER);
    mountHook(ImageHook, configFor());
    await load(map, URL_A);
    const image = map.getImage(ID);
    map.addImage.mockClear();

    mapHook.update(mapConfig(DARK));

    expect(map.getImage(ID)).toBe(image);
    expect(map.addImage).not.toHaveBeenCalled();
    expect(map.getLayer('fleet')).toBeDefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('a style rebuilt from scratch: it is back once the new style is in place, with the layers that name it, from the pixels it has', async () => {
    const { mapHook, map } = mapShowing(LIGHT);
    mountHook(SymbolLayerHook, LAYER);
    mountHook(ImageHook, configFor({ sdf: true }));
    await load(map, URL_A, pixels(4, 4, 70));
    // With terrain on, the diff fails and MapLibre rebuilds the style.
    map.addSource('dem', { type: 'raster-dem', tiles: ['https://dem.example.com/{z}/{x}/{y}.png'] });
    map.setTerrain({ source: 'dem' });
    map.styleLog.length = 0;

    mapHook.update(mapConfig(DARK));
    expect(map.getImage(ID)).toBeUndefined();
    map.finishStyleLoad();

    const log = map.styleLog;
    expect(log.indexOf('addImage truck')).toBeGreaterThan(log.indexOf('ready'));
    expect(map.getLayer('fleet')).toBeDefined();
    expect(map.requestImages([ID])[ID]).toMatchObject({ sdf: true, data: { width: 4, height: 4 } });
    expect(bytesOf(map)[0]).toBe(70);
    expect(map.loadImage).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.filter(([message]) => String(message).startsWith('Image'))).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('an image and its map', () => {
  it('on a map rendered again under its id, it is added there from the pixels it has (#82)', async () => {
    const first = registerMap();
    mountHook(ImageHook, configFor());
    await load(first, URL_A, pixels(4, 4, 70));

    // The map hook's destroyed(), then a new map under the same id.
    MapManager.unregister('map');
    first.remove();
    const next = registerMap();

    expect(next.getImage(ID)!.data).toMatchObject({ width: 4, height: 4 });
    expect(bytesOf(next)[0]).toBe(70);
    expect(next.loadImage).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});

describe('destroyed()', () => {
  it('removes the image it added', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());
    await load(map, URL_A);

    m.destroy();

    expect(map.getImage(ID)).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('destroyed while its image loads, it does nothing once the image is in', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());

    m.destroy();
    await load(map, URL_A);

    expect(map.getImage(ID)).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('destroyed after its map hook, it leaves the removed map as it is', async () => {
    const map = registerMap();
    const m = mountHook(ImageHook, configFor());
    await load(map, URL_A);
    MapManager.unregister('map');
    map.remove();
    map.removeImage.mockClear();

    m.destroy();

    expect(map.removeImage).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});

describe('an image already on the map, from the style’s sprite or other code', () => {
  it('is taken over with one warning: its pixels change in place when the size allows, and it stays when the component goes', async () => {
    const map = registerMap();
    map.addImage(ID, pixels(4, 4, 1));
    const m = mountHook(ImageHook, configFor());

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain(`Image "${ID}" was already on map "map"`);
    await load(map, URL_A, pixels(4, 4, 50));
    expect(bytesOf(map)[0]).toBe(50);

    m.destroy();
    expect(map.getImage(ID)).toBeDefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('is not replaced for pixels of another size: a warning says the change is not applied', async () => {
    const map = registerMap();
    map.addImage(ID, pixels(2, 2, 1));
    mountHook(ImageHook, configFor());

    await load(map, URL_A, pixels(4, 4, 50));

    expect(map.removeImage).not.toHaveBeenCalled();
    expect(bytesOf(map)[0]).toBe(1);
    expect(String(warn.mock.calls[1][0])).toContain('cannot apply this change in place');
  });
});

describe('images in a LiveView', () => {
  const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore"></div>';
  const image = (config: Record<string, unknown>) =>
    `<div id="${ID}" phx-hook="ImageHook" data-config="${attr(config)}" style="display:none;"></div>`;

  it('follows re-rendered attributes and goes with its element', async () => {
    const lv = renderLiveView(MAP + image(configFor()));
    const map = MapManager.get('map') as unknown as FakeMap;
    await load(map, URL_A);

    lv.render(MAP + image(configFor({ sdf: true })));
    expect(map.getImage(ID)).toMatchObject({ sdf: true });

    lv.render(MAP);

    expect(map.getImage(ID)).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});
