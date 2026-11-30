/**
 * `<.flow_layer>` (FlowLayerHook): particles that follow a vector field,
 * drawn by a FlowRenderer (flow/flow-renderer.ts) that a ManagedLayer keeps
 * on the map, like the other layer components (#86).
 *
 * - It loads its field image (flow/field-image.ts, replaced here by loads the
 *   tests settle) and draws once it has loaded; a new `field` replaces the
 *   old one once loaded, the old one drawn meanwhile; a field that cannot be
 *   loaded is logged and pushed as `flow:error` when asked for.
 * - Every attribute follows the assigns without a new layer.
 * - It asks for continuous repaint while it draws a field within its zoom
 *   range, and gives it back otherwise, and when it goes.
 * - Its lifecycle is the other layers': `before_id`, zoom range, style
 *   changes, a map rendered again under its id, and `destroyed()`, which
 *   leaves no GPU resource, listener or repaint behind.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { loads } = vi.hoisted(() => ({
  /** The field images asked for, in order, each settled by the test. */
  loads: [] as { url: string; resolve: (image: unknown) => void; reject: (error: unknown) => void }[]
}));

vi.mock('../js/maplibrex/flow/field-image', () => ({
  loadFieldImage: (url: string) => new Promise((resolve, reject) => loads.push({ url, resolve, reject }))
}));

import { MapManager } from '../js/maplibrex/core/map-manager';
import { prepareField } from '../js/maplibrex/flow/field';
import { rampOf } from '../js/maplibrex/flow/ramp';
import { FlowLayerHook, MapHook } from '../js/maplibrex/hooks';
import { FakeMap, type StyleSpec } from './mocks/maplibre-gl';
import type { FakeDraw, FakeTexture } from './mocks/webgl';
import { type MountedHook, mountHook, renderLiveView, resetEnvironment } from './helpers';

const ID = 'wind';

/** A 2 by 1 image: an eastward flow, then a northward one. */
const EAST_NORTH = { width: 2, height: 1, pixels: new Uint8Array([255, 128, 0, 255, 128, 255, 0, 255]) };
const CALM = { width: 1, height: 1, pixels: new Uint8Array([128, 128, 0, 255]) };

/** The `data-config` the component renders, plus `extra`. */
function configFor(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    mapId: 'map',
    field: '/fields/wind.png',
    bounds: [-180, -90, 180, 90],
    uRange: [-10, 10],
    vRange: [-10, 10],
    particles: 1000,
    speedFactor: 4,
    trail: 0.9,
    particleSize: 2,
    opacity: 0.8,
    colorRamp: [
      [0, '#000000'],
      [10, '#ffffff']
    ],
    ...extra
  };
}

/** A map whose style has `land` and `labels` on top, at zoom 3, registered once it has them. */
function mapWithBasemap(): FakeMap {
  const container = document.createElement('div');
  container.id = 'map';
  document.body.appendChild(container);
  const map = new FakeMap(container);
  map.addSource('base', { type: 'vector', url: 'base.json' });
  map.addLayer({ id: 'land', type: 'fill', source: 'base' });
  map.addLayer({ id: 'labels', type: 'symbol', source: 'base' });
  map.zoom = 3;
  MapManager.register('map', map as never);
  return map;
}

/** Let the field loads settled so far reach the hook. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Settle the pending load of `url` with `image`. */
async function load(url: string, image: unknown = EAST_NORTH): Promise<void> {
  const pending = loads.find((entry) => entry.url === url);
  expect(pending, `no load of ${url}`).toBeDefined();
  loads.splice(loads.indexOf(pending!), 1);
  pending!.resolve(image);
  await settle();
}

let clock = 0;

/** Draw a frame, a sixtieth of a second after the last; its draws. */
function frame(map: FakeMap): FakeDraw[] {
  clock += 1000 / 60;
  vi.spyOn(performance, 'now').mockReturnValue(clock);
  const from = map.gl.draws.length;
  map.renderFrame();
  return map.gl.draws.slice(from);
}

/** The field texture as the last frame's update read it. */
function fieldTexture(map: FakeMap): FakeTexture {
  return frame(map).find((draw) => draw.feedback !== null)!.texture!;
}

/** The uniforms the program that declares `name` was last given. */
function uniformsWith(map: FakeMap, name: string): Record<string, unknown> {
  const program = map.gl.livePrograms().find((candidate) => candidate.uniforms.includes(name))!;
  return map.gl.valuesOf(program);
}

let error: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  loads.length = 0;
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('a flow layer draws its field', () => {
  it('is added once its map can take it, loads its field, and draws and repaints once the field is in', async () => {
    mountHook(FlowLayerHook, configFor());
    const map = mapWithBasemap();

    expect(map.getLayersOrder()).toEqual(['land', 'labels', ID]);
    expect(loads.map((entry) => entry.url)).toEqual(['/fields/wind.png']);
    expect(frame(map)).toEqual([]);
    expect(map.repaint).toBe(false);

    await load('/fields/wind.png');

    expect(map.repaint).toBe(true);
    const draws = frame(map);
    expect(draws.filter((draw) => draw.feedback !== null)).toHaveLength(1);
    expect(Array.from(fieldTexture(map).pixels as Uint8Array)).toEqual(Array.from(prepareField(EAST_NORTH, [-10, 10], [-10, 10])));
    expect(error).not.toHaveBeenCalled();
  });

  it('goes under its before_id layer', () => {
    const map = mapWithBasemap();

    mountHook(FlowLayerHook, configFor({ beforeId: 'labels' }));

    expect(map.getLayersOrder()).toEqual(['land', ID, 'labels']);
  });

  it('draws with its settings', async () => {
    const map = mapWithBasemap();
    mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');

    frame(map);

    expect(uniformsWith(map, 'u_point_size')).toMatchObject({ u_point_size: 2, u_speed_range: [0, 10] });
    expect(uniformsWith(map, 'u_opacity')).toMatchObject({ u_opacity: 0.8 });
    expect(frame(map).find((draw) => draw.feedback !== null)!.count).toBe(1000);
  });
});

describe('a flow layer follows its data-config without a new layer', () => {
  it('takes new settings from the next frame, on the same layer, with the same programs', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');
    frame(map);
    const layer = map.getLayer(ID);
    const programs = map.gl.programs.length;

    const colorRamp = [
      [0, '#ff0000'],
      [20, '#0000ff']
    ];
    m.update(configFor({ particles: 2000, speedFactor: 8, trail: 0.5, particleSize: 3, opacity: 0.4, colorRamp }));
    const draws = frame(map);

    expect(map.getLayer(ID)).toBe(layer);
    expect(map.addLayer).toHaveBeenCalledTimes(3);
    expect(map.gl.programs).toHaveLength(programs);
    expect(draws.find((draw) => draw.feedback !== null)!.count).toBe(2000);
    expect(uniformsWith(map, 'u_point_size')).toMatchObject({ u_point_size: 3, u_speed_range: [0, 20] });
    expect(uniformsWith(map, 'u_opacity')).toMatchObject({ u_opacity: 0.4 });
    expect(uniformsWith(map, 'u_fade').u_fade).toBeCloseTo(0.5, 6);
    expect((uniformsWith(map, 'u_step').u_step as number) * 512 * 8 * 60).toBeCloseTo(8, 6);
    const ramp = draws.find((draw) => draw.program?.uniforms.includes('u_point_size'))!.texture!;
    expect(Array.from(ramp.pixels as Uint8Array)).toEqual(Array.from(rampOf(colorRamp as [number, string][]).pixels));
    expect(map.repaint).toBe(true);
  });

  it('keeps drawing the old field while a new one loads, then draws the new one with its ranges, the particles carrying on', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');
    const texture = fieldTexture(map);
    const buffers = map.gl.buffers.length;

    m.update(configFor({ field: '/fields/wind-03h.png', uRange: [-30, 30] }));
    expect(Array.from(fieldTexture(map).pixels as Uint8Array)).toEqual(Array.from(prepareField(EAST_NORTH, [-10, 10], [-10, 10])));
    expect(uniformsWith(map, 'u_step')).toMatchObject({ u_u_range: [-10, 10] });

    await load('/fields/wind-03h.png', CALM);

    expect(fieldTexture(map)).toBe(texture);
    expect(Array.from(texture.pixels as Uint8Array)).toEqual(Array.from(prepareField(CALM, [-30, 30], [-10, 10])));
    expect(uniformsWith(map, 'u_step')).toMatchObject({ u_u_range: [-30, 30] });
    expect(map.gl.buffers).toHaveLength(buffers);
    expect(map.gl.copies).toEqual([]);
  });

  it('applies new bounds and ranges to the field it has at once, without loading it again', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');
    frame(map);

    m.update(configFor({ bounds: [-60, 0, 0, 40], vRange: [-5, 5] }));

    expect(loads).toEqual([]);
    expect(uniformsWith(map, 'u_step')).toBeDefined();
    frame(map);
    expect(uniformsWith(map, 'u_step')).toMatchObject({ u_bounds: [-60, 0, 0, 40], u_v_range: [-5, 5] });
  });

  it('drops a field that loads after another was asked for', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');
    m.update(configFor({ field: '/a.png' }));
    m.update(configFor({ field: '/b.png' }));

    await load('/a.png', CALM);
    expect(Array.from(fieldTexture(map).pixels as Uint8Array)).toEqual(Array.from(prepareField(EAST_NORTH, [-10, 10], [-10, 10])));

    await load('/b.png', CALM);
    expect(Array.from(fieldTexture(map).pixels as Uint8Array)).toEqual(Array.from(prepareField(CALM, [-10, 10], [-10, 10])));
  });

  it('changes nothing for a re-render that changes nothing', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ beforeId: 'labels', minZoom: 2 }));
    await load('/fields/wind.png');
    const texture = fieldTexture(map);
    map.styleLog.length = 0;

    m.update(configFor({ beforeId: 'labels', minZoom: 2 }));

    expect(map.styleLog).toEqual([]);
    expect(loads).toEqual([]);
    frame(map);
    expect(texture.uploads).toBe(1);
  });

  it('moves under a new before_id and sets a new zoom range in place, the very layer', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor());
    const layer = map.getLayer(ID);

    m.update(configFor({ beforeId: 'labels', minZoom: 1, maxZoom: 9 }));

    expect(map.getLayersOrder()).toEqual(['land', ID, 'labels']);
    expect(map.getLayer(ID)).toBe(layer);
    expect(map.getLayer(ID)).toMatchObject({ minzoom: 1, maxzoom: 9 });
  });
});

describe('a flow layer’s field that cannot be loaded', () => {
  it('is logged and pushed as flow:error, when asked for, and the field drawn stays', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: ['flow:error'] }));
    await load('/fields/wind.png');
    m.update(configFor({ events: ['flow:error'], field: '/missing.png' }));

    loads.find((entry) => entry.url === '/missing.png')!.reject(new Error('HTTP 404'));
    await settle();

    expect(error).toHaveBeenCalledWith(expect.stringContaining('flow layer "wind" cannot load its field "/missing.png"'), expect.any(Error));
    expect(m.hook.pushEvent).toHaveBeenCalledWith('flow:error', { layer_id: ID, layerId: ID, field: '/missing.png', error: 'HTTP 404' });
    expect(Array.from(fieldTexture(map).pixels as Uint8Array)).toEqual(Array.from(prepareField(EAST_NORTH, [-10, 10], [-10, 10])));
    expect(map.repaint).toBe(true);
  });

  it('is not pushed when flow:error is not asked for', async () => {
    mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: [] }));

    loads[0].reject(new Error('HTTP 404'));
    await settle();

    expect(error).toHaveBeenCalled();
    expect(m.hook.pushEvent).not.toHaveBeenCalled();
  });

  it('the same field asked for again is loaded again', async () => {
    mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ field: '/missing.png' }));
    loads.splice(0, 1)[0].reject(new Error('HTTP 503'));
    await settle();

    m.update(configFor({ field: '/other.png' }));
    m.update(configFor({ field: '/missing.png' }));

    expect(loads.map((entry) => entry.url)).toEqual(['/other.png', '/missing.png']);
  });
});

describe('a flow layer’s continuous repaint', () => {
  it('stops outside its zoom range and comes back inside it', async () => {
    const map = mapWithBasemap();
    mountHook(FlowLayerHook, configFor({ minZoom: 2, maxZoom: 6 }));
    await load('/fields/wind.png');
    expect(map.repaint).toBe(true);

    map.zoom = 6;
    map.emit('zoom', { type: 'zoom' });
    expect(map.repaint).toBe(false);

    map.zoom = 1.5;
    map.emit('zoom', { type: 'zoom' });
    expect(map.repaint).toBe(false);

    map.zoom = 2;
    map.emit('zoom', { type: 'zoom' });
    expect(map.repaint).toBe(true);
  });

  it('follows a new zoom range at once', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');

    m.update(configFor({ maxZoom: 3 }));
    expect(map.repaint).toBe(false);

    m.update(configFor({ maxZoom: 4 }));
    expect(map.repaint).toBe(true);
  });

  it('leaves a repaint the application turned on as it was', async () => {
    const map = mapWithBasemap();
    map.repaint = true;
    const m = mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');

    m.destroy();

    expect(map.repaint).toBe(true);
  });
});

describe('destroyed()', () => {
  it('removes the layer, deletes every GPU resource, and leaves no repaint or listener behind', async () => {
    const map = mapWithBasemap();
    const listeners = map.listenerKeys();
    const m = mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');
    frame(map);
    frame(map);
    expect(map.repaint).toBe(true);

    m.destroy();

    const gl = map.gl;
    expect(map.getLayer(ID)).toBeUndefined();
    expect([gl.livePrograms(), gl.liveBuffers(), gl.liveTextures(), gl.liveFramebuffers(), gl.liveVertexArrays(), gl.liveTransformFeedbacks()]).toEqual([
      [],
      [],
      [],
      [],
      [],
      []
    ]);
    expect(map.repaint).toBe(false);
    expect(map.listenerKeys()).toEqual(listeners);
    expect(error).not.toHaveBeenCalled();
  });

  it('destroyed while its field loads, it does nothing once the field is in', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: 'all' }));
    m.destroy();

    await load('/fields/wind.png');
    loads.length = 0;

    expect(map.repaint).toBe(false);
    expect(map.gl.programs).toEqual([]);
    expect(m.hook.pushEvent).not.toHaveBeenCalled();
  });

  it('destroyed after its map hook, it leaves the removed map as it is', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');
    frame(map);
    map.remove();
    MapManager.unregister('map');
    const calls = map.gl.calls.length;
    map.removeLayer.mockClear();
    map.repaint = true;

    m.destroy();

    expect(map.removeLayer).not.toHaveBeenCalled();
    expect(map.gl.calls.slice(calls)).toEqual([]);
    expect(map.repaint).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('a flow layer and its map', () => {
  it('rendered before its map, it is added once the map registers', async () => {
    mountHook(FlowLayerHook, configFor({ beforeId: 'labels' }));
    await load('/fields/wind.png');

    const map = mapWithBasemap();

    expect(map.getLayersOrder()).toEqual(['land', ID, 'labels']);
    expect(map.repaint).toBe(true);
    expect(frame(map).filter((draw) => draw.feedback !== null)).toHaveLength(1);
  });

  it('on a map rendered again under its id, it draws there and repaints there, from the field it has (#82)', async () => {
    const first = mapWithBasemap();
    mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');
    frame(first);

    // The map hook's destroyed(), then a new map under the same id.
    first.remove();
    MapManager.unregister('map');
    first.repaint = false;
    const next = mapWithBasemap();

    expect(next.getLayersOrder()).toEqual(['land', 'labels', ID]);
    expect(next.repaint).toBe(true);
    expect(first.repaint).toBe(false);
    expect(loads).toEqual([]);
    expect(Array.from(fieldTexture(next).pixels as Uint8Array)).toEqual(Array.from(prepareField(EAST_NORTH, [-10, 10], [-10, 10])));
    first.emit('zoom', { type: 'zoom' });
    expect(first.repaint).toBe(false);
  });
});

describe('a flow layer after a style change', () => {
  const LIGHT: StyleSpec = {
    version: 8,
    sources: { base: { type: 'vector', url: 'light-tiles.json' } },
    layers: [
      { id: 'land', type: 'fill', source: 'base' },
      { id: 'labels', type: 'symbol', source: 'base' }
    ]
  };
  const DARK: StyleSpec = {
    version: 8,
    sources: { base: { type: 'vector', url: 'dark-tiles.json' } },
    layers: [
      { id: 'water', type: 'fill', source: 'base' },
      { id: 'labels', type: 'symbol', source: 'base' }
    ]
  };
  const mapConfig = (style: StyleSpec) => ({ id: 'map', center: [0, 0], zoom: 3, style });

  function mapShowing(style: StyleSpec): { mapHook: MountedHook; map: FakeMap } {
    const mapHook = mountHook(MapHook, mapConfig(style));
    return { mapHook, map: MapManager.get('map') as unknown as FakeMap };
  }

  it('a style diffed in: the very layer is back under its before_id, drawing on', async () => {
    const { mapHook, map } = mapShowing(LIGHT);
    mountHook(FlowLayerHook, configFor({ beforeId: 'labels' }));
    await load('/fields/wind.png');
    frame(map);
    const programs = map.gl.programs.length;

    mapHook.update(mapConfig(DARK));

    expect(map.getLayersOrder()).toEqual(['water', ID, 'labels']);
    expect(frame(map).filter((draw) => draw.feedback !== null)).toHaveLength(1);
    expect(map.gl.programs).toHaveLength(programs);
    expect(map.repaint).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });

  it('a style rebuilt from scratch: the layer is added again, with the field it has, and its earlier resources deleted', async () => {
    const { mapHook, map } = mapShowing(LIGHT);
    const m = mountHook(FlowLayerHook, configFor());
    await load('/fields/wind.png');
    frame(map);
    const first = map.gl.livePrograms();
    // With terrain on, the diff fails and MapLibre rebuilds the style.
    map.addSource('dem', { type: 'raster-dem', tiles: ['https://dem.example.com/{z}/{x}/{y}.png'] });
    map.setTerrain({ source: 'dem' });

    mapHook.update(mapConfig(DARK));
    map.finishStyleLoad();

    expect(map.getLayersOrder()).toEqual(['water', 'labels', ID]);
    expect(first.every((program) => map.gl.isDeleted(program))).toBe(true);
    expect(Array.from(fieldTexture(map).pixels as Uint8Array)).toEqual(Array.from(prepareField(EAST_NORTH, [-10, 10], [-10, 10])));
    expect(loads).toEqual([]);

    m.destroy();
    expect(map.repaint).toBe(false);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('flow layers in a LiveView', () => {
  const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore"></div>';
  const flow = (config: Record<string, unknown>) =>
    `<div id="${ID}" phx-hook="FlowLayerHook" data-config="${attr(config)}" style="display:none;"></div>`;

  it('follows re-rendered attributes and goes with its element', async () => {
    const lv = renderLiveView(MAP + flow(configFor()));
    const map = MapManager.get('map') as unknown as FakeMap;
    await load('/fields/wind.png');

    lv.render(MAP + flow(configFor({ opacity: 0.3 })));
    frame(map);
    expect(uniformsWith(map, 'u_opacity')).toMatchObject({ u_opacity: 0.3 });

    lv.render(MAP);

    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.gl.livePrograms()).toEqual([]);
    expect(map.repaint).toBe(false);
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('flow:clicked: the flow at a clicked point (#86)', () => {
  // EAST_NORTH over the world, ranges [-10, 10]: its west pixel (centre
  // 90°W) is u 10, v 0.04 (byte 128); its east pixel (centre 90°E) u 0.04, v 10.
  const nearZero = -10 + (20 * 128) / 255;
  const click = (map: FakeMap, lng: number, lat: number) => map.emit('click', { type: 'click', lngLat: { lng, lat } });

  it('pushes u, v, speed and the direction the flow goes towards at the point clicked, when asked for', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: ['flow:clicked'] }));
    await load('/fields/wind.png');

    click(map, -90, 10);
    click(map, 90, -10);

    expect(m.hook.pushEvent).toHaveBeenNthCalledWith(1, 'flow:clicked', {
      layer_id: ID,
      layerId: ID,
      lngLat: [-90, 10],
      u: 10,
      v: expect.closeTo(nearZero, 10),
      speed: expect.closeTo(Math.hypot(10, nearZero), 10),
      // East, a hair north of it.
      direction: expect.closeTo(90 - (Math.atan(nearZero / 10) * 180) / Math.PI, 10)
    });
    expect(m.hook.pushEvent).toHaveBeenNthCalledWith(2, 'flow:clicked', expect.objectContaining({ lngLat: [90, -10], v: 10 }));
    expect((m.hook.pushEvent as any).mock.calls[1][1].direction).toBeCloseTo((Math.atan(nearZero / 10) * 180) / Math.PI, 10);
  });

  it('reports the longitude of a click on another world copy wrapped, with the flow there', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: ['flow:clicked'] }));
    await load('/fields/wind.png');

    click(map, 270, 10);

    expect(m.hook.pushEvent).toHaveBeenCalledWith('flow:clicked', expect.objectContaining({ lngLat: [-90, 10], u: 10 }));
  });

  it('pushes nothing for a click outside the field, or where it has no data', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: ['flow:clicked'], bounds: [-60, 0, 0, 40] }));
    await load('/fields/wind.png', { width: 2, height: 1, pixels: new Uint8Array([255, 128, 0, 255, 0, 0, 0, 0]) });

    click(map, 10, 20);
    click(map, -30, -5);
    click(map, -10, 20);
    expect(m.hook.pushEvent).not.toHaveBeenCalled();

    click(map, -50, 20);
    expect(m.hook.pushEvent).toHaveBeenCalledTimes(1);
  });

  it('pushes nothing before its field has loaded, nor while it is not drawn at the zoom', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: ['flow:clicked'], maxZoom: 3 }));

    click(map, -90, 10);
    await load('/fields/wind.png');
    click(map, -90, 10);
    map.zoom = 2;
    click(map, -90, 10);

    expect(m.hook.pushEvent).toHaveBeenCalledTimes(1);
  });

  it('reads the field drawn, while a new one loads', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: ['flow:clicked'] }));
    await load('/fields/wind.png');
    m.update(configFor({ events: ['flow:clicked'], field: '/next.png' }));

    click(map, -90, 10);
    await load('/next.png', CALM);
    click(map, -90, 10);

    const pushed = (m.hook.pushEvent as any).mock.calls.map(([, payload]: [string, { u: number }]) => payload.u);
    expect(pushed).toEqual([10, nearZero]);
  });

  it('listens for clicks on the map only while flow:clicked is asked for, and not once it goes', async () => {
    const map = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: ['flow:error'] }));
    await load('/fields/wind.png');
    expect(map.listenerCount('click')).toBe(0);

    m.update(configFor({ events: 'all' }));
    expect(map.listenerCount('click')).toBe(1);
    click(map, -90, 10);
    expect(m.hook.pushEvent).toHaveBeenCalledTimes(1);

    m.update(configFor({ events: ['flow:clicked'] }));
    expect(map.listenerCount('click')).toBe(1);
    m.update(configFor({ events: [] }));
    expect(map.listenerCount('click')).toBe(0);

    m.update(configFor({ events: ['flow:clicked'] }));
    m.destroy();
    expect(map.listenerCount('click')).toBe(0);
  });

  it('on a map rendered again under its id, it listens there (#82)', async () => {
    const first = mapWithBasemap();
    const m = mountHook(FlowLayerHook, configFor({ events: ['flow:clicked'] }));
    await load('/fields/wind.png');

    first.remove();
    MapManager.unregister('map');
    const next = mapWithBasemap();
    click(first, -90, 10);
    click(next, -90, 10);

    expect(first.listenerCount('click')).toBe(0);
    expect(m.hook.pushEvent).toHaveBeenCalledTimes(1);
  });
});
