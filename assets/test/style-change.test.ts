/**
 * A style change and component changes in one LiveView update (#51).
 *
 * When one update changes the map's `style` and an attribute of a layer,
 * source or terrain component, MapLibre must see neither the component's
 * change on the outgoing style nor any change while the new style is still
 * on its way: with terrain on, MapLibre then throws from its render loop
 * ("Cannot read properties of undefined (reading 'shaderPreludeCode')").
 * Managed items hold their changes while a style change the map hook asked
 * for is in progress, and apply them, once, when the new style is in place,
 * whichever order LiveView runs the hooks' `updated()` in.
 *
 * `map.styleLog` (see the mock) lists the style calls made on the map and
 * marks `ready` where the style a `setStyle` asked for is in place.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import {
  CircleLayerHook,
  CustomLayerHook,
  GeoJSONLayerHook,
  HillshadeLayerHook,
  MapHook,
  RasterDEMSourceHook,
  TerrainControlHook,
  TerrainHook
} from '../js/maplibrex/hooks';
import type { FakeMap, StyleSpec } from './mocks/maplibre-gl';
import { afterStyleChange, beforeStyleChanges, changeStyle, followStyleChanges } from '../js/maplibrex/core/style-change';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment, withEvents } from './helpers';

const LIGHT_URL = 'https://tiles.example.com/light.json';
const DARK_URL = 'https://tiles.example.com/dark.json';
const LIGHT: StyleSpec = {
  version: 8,
  sources: { base: { type: 'vector', url: 'light-tiles.json' } },
  layers: [{ id: 'land', type: 'fill', source: 'base', 'source-layer': 'land' }]
};
const DARK: StyleSpec = {
  version: 8,
  sources: { base: { type: 'vector', url: 'dark-tiles.json' } },
  layers: [{ id: 'land', type: 'fill', source: 'base', 'source-layer': 'land', paint: { 'fill-color': '#111' } }]
};
const DEM_TILES = ['https://dem.example.com/{z}/{x}/{y}.png'];
const NEW_DEM_TILES = ['https://dem2.example.com/{z}/{x}/{y}.png'];
const SHADOW = '#473b24';
const DARK_SHADOW = '#000000';

function mapConfig(style: StyleSpec | string): Record<string, unknown> {
  return { id: 'map', center: [7.65, 45.97], zoom: 11, pitch: 60, style };
}

function demConfig(tiles = DEM_TILES): Record<string, unknown> {
  return { id: 'dem', mapId: 'map', tiles, tileSize: 256 };
}

function shadeConfig(shadow = SHADOW): Record<string, unknown> {
  return { id: 'shade', mapId: 'map', sourceId: 'dem', paint: { 'hillshade-shadow-color': shadow }, layout: {} };
}

function terrainConfig(exaggeration = 1.5): Record<string, unknown> {
  return { id: 'terrain', mapId: 'map', sourceId: 'dem', exaggeration };
}

interface Scene {
  map: FakeMap;
  mapHook: MountedHook;
  dem: MountedHook;
  shade: MountedHook;
  terrain?: MountedHook;
}

/**
 * The issue's reproduction: a map showing `style` with a DEM source, a
 * hillshade layer on it and, unless `withTerrain` is false, 3D terrain. The
 * style log starts empty.
 */
function scene(style: StyleSpec | string, withTerrain = true): Scene {
  const mapHook = mountHook(MapHook, mapConfig(style));
  const map = MapManager.get('map') as unknown as FakeMap;
  const dem = mountHook(RasterDEMSourceHook, demConfig());
  const shade = mountHook(HillshadeLayerHook, shadeConfig());
  const terrain = withTerrain ? mountHook(TerrainHook, terrainConfig()) : undefined;
  map.styleLog.length = 0;
  return { map, mapHook, dem, shade, terrain };
}

type Order = 'the map hook first' | 'the component hooks first';
const ORDERS: Order[] = ['the map hook first', 'the component hooks first'];

/**
 * One LiveView update: LiveView patches every element's `data-config`, then
 * runs the hooks' `updated()`, the map hook's before or after the others'.
 */
function updateTogether(order: Order, s: Scene, style: StyleSpec | string, items: [MountedHook, Record<string, unknown>][]): void {
  s.mapHook.el.dataset.config = JSON.stringify(mapConfig(style));
  for (const [m, config] of items) m.el.dataset.config = JSON.stringify(withEvents(config));
  const updateItems = () => items.forEach(([m]) => m.hook.updated());
  if (order === 'the map hook first') {
    s.mapHook.hook.updated();
    updateItems();
  } else {
    updateItems();
    s.mapHook.hook.updated();
  }
}

/** Complete the style change: deliver the fetched style, if any, and load a rebuilt one. */
function finishStyleChange(map: FakeMap, fetched?: StyleSpec): void {
  if (fetched) map.respondToStyleRequest(fetched);
  if (map.getStyle() === undefined) map.finishStyleLoad();
}

/** The style calls from the start of the update until the new style was in place. */
function callsUntilReady(map: FakeMap): string[] {
  const ready = map.styleLog.indexOf('ready');
  return map.styleLog.slice(0, ready === -1 ? undefined : ready);
}

/** The style calls made once the new style was in place. */
function callsAfterReady(map: FakeMap): string[] {
  return map.styleLog.slice(map.styleLog.indexOf('ready') + 1);
}

/**
 * The style calls of a style change the map hook makes with terrain on: the
 * terrain component takes its terrain off first, so that MapLibre diffs the
 * new style in instead of rebuilding it (#78).
 */
const SET_STYLE = ['setTerrain null', 'setStyle'];

/** The names of the events the hook pushed, in order. */
function pushed(m: MountedHook): string[] {
  return m.hook.pushEvent.mock.calls.map(([name]: [string]) => name);
}

let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetEnvironment();
});

describe.each(ORDERS)('one update that changes the style and a component, %s (#51)', (order) => {
  it('a basemap switch by URL with terrain on: the new paint waits for the new style and comes back with the layer', () => {
    const s = scene(LIGHT_URL);

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig(DARK_SHADOW)]]);
    expect(s.map.styleLog).toEqual(SET_STYLE);
    // The terrain is off: MapLibre diffs the fetched style in (#78).
    s.map.respondToStyleRequest(DARK);

    expect(callsUntilReady(s.map)).toEqual(SET_STYLE);
    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    // The layer put back carries the new paint: nothing is applied twice.
    expect(s.map.setPaintProperty).not.toHaveBeenCalled();
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(pushed(s.shade)).toEqual(['layer:added']);
    expect(error).not.toHaveBeenCalled();
  });

  it('a basemap switch by style object with terrain on: nothing reaches the outgoing style', () => {
    const s = scene(LIGHT);

    // Diffed in at once: the terrain is off (#78).
    updateTogether(order, s, DARK, [[s.shade, shadeConfig(DARK_SHADOW)]]);

    expect(callsUntilReady(s.map)).toEqual(SET_STYLE);
    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(error).not.toHaveBeenCalled();
  });

  it('a basemap switch the map diffs in at once, without terrain: the change follows it', () => {
    const s = scene(LIGHT, false);

    updateTogether(order, s, DARK, [[s.shade, shadeConfig(DARK_SHADOW)]]);

    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    expect(s.map.getLayersOrder()).toEqual(['land', 'shade']);
  });

  it('ends where the same two changes arriving one after the other end', () => {
    const together = scene(LIGHT_URL);
    updateTogether(order, together, DARK_URL, [[together.shade, shadeConfig(DARK_SHADOW)]]);
    finishStyleChange(together.map, DARK);
    const end = { style: together.map.getStyle(), terrain: together.map.getTerrain() };
    resetEnvironment();

    const apart = scene(LIGHT_URL);
    apart.mapHook.update(mapConfig(DARK_URL));
    finishStyleChange(apart.map, DARK);
    apart.shade.update(shadeConfig(DARK_SHADOW));

    expect(end).toEqual({ style: apart.map.getStyle(), terrain: apart.map.getTerrain() });
  });

  it('a source change waits too: the new DEM tiles reach the source put back with the new style', () => {
    const s = scene(LIGHT_URL);
    const outgoing = s.map.getSource('dem');

    updateTogether(order, s, DARK_URL, [[s.dem, demConfig(NEW_DEM_TILES)]]);
    expect(s.map.styleLog).toEqual(SET_STYLE);
    finishStyleChange(s.map, DARK);

    expect(outgoing.setTiles).not.toHaveBeenCalled();
    expect(s.map.getSource('dem').tiles).toEqual(NEW_DEM_TILES);
    expect(s.map.getSource('dem').setTiles).not.toHaveBeenCalled();
    expect(callsUntilReady(s.map)).toEqual(SET_STYLE);
  });

  it('a terrain change waits too: the new exaggeration is set once, when the new style is in place', () => {
    const s = scene(LIGHT_URL);

    updateTogether(order, s, DARK_URL, [[s.terrain!, terrainConfig(2)]]);
    expect(s.map.styleLog).toEqual(SET_STYLE);
    finishStyleChange(s.map, DARK);

    expect(callsUntilReady(s.map)).toEqual(SET_STYLE);
    expect(callsAfterReady(s.map).filter((call) => call.startsWith('setTerrain'))).toEqual(['setTerrain dem']);
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 2 });
  });

  it('a GeoJSON layer’s new data waits too', () => {
    const s = scene(LIGHT_URL, false);
    const geojson = (data: unknown) => ({
      id: 'points',
      mapId: 'map',
      source: { type: 'geojson', data, generateId: false },
      layer: { id: 'points', type: 'circle', source: 'points-source', paint: {}, layout: {} },
      beforeId: null
    });
    const empty = { type: 'FeatureCollection', features: [] };
    const data = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } }] };
    const points = mountHook(GeoJSONLayerHook, geojson(empty));
    const outgoing = s.map.getSource('points-source');
    s.map.styleLog.length = 0;

    updateTogether(order, s, DARK_URL, [[points, geojson(data)]]);
    expect(s.map.styleLog).toEqual(['setStyle']);
    expect(outgoing.setData).not.toHaveBeenCalled();
    finishStyleChange(s.map, DARK);

    expect(s.map.getSource('points-source').serialize().data).toEqual(data);
    expect(s.map.getLayer('points')).toBeDefined();
  });

  it('a component mounted in the same update waits for the new style before it adds its layer', () => {
    const s = scene(LIGHT_URL);

    // LiveView runs mounted() for new elements before any updated().
    s.mapHook.el.dataset.config = JSON.stringify(mapConfig(DARK_URL));
    const circle = mountHook(CircleLayerHook, { id: 'peaks', mapId: 'map', sourceId: 'dem', paint: {}, layout: {} });
    s.mapHook.hook.updated();
    expect(s.map.styleLog).toEqual(SET_STYLE);
    expect(pushed(circle)).toEqual([]);
    finishStyleChange(s.map, DARK);

    expect(callsUntilReady(s.map)).toEqual(SET_STYLE);
    expect(s.map.getLayer('peaks')).toBeDefined();
    expect(pushed(circle)).toEqual(['layer:added']);
  });

  it('applies several changes made during one style change as the last of them', () => {
    const s = scene(LIGHT_URL);

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig('#111111')]]);
    s.shade.update(shadeConfig('#222222'));
    s.shade.update(shadeConfig('#333333'));
    expect(s.map.styleLog).toEqual(SET_STYLE);
    finishStyleChange(s.map, DARK);

    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': '#333333' });
    expect(s.map.setPaintProperty).not.toHaveBeenCalled();
  });

  it('applies the last change in place, once, to a layer the new style keeps', () => {
    const s = scene(LIGHT_URL, false);
    // A new style that has the DEM source and the hillshade layer as they are.
    const keeping = { ...DARK, sources: { ...DARK.sources, dem: { type: 'raster-dem', tiles: DEM_TILES, tileSize: 256 } }, layers: [...DARK.layers, s.map.getStyle()!.layers!.find((l) => l.id === 'shade')] };
    const layer = s.map.getLayer('shade');

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig('#111111')]]);
    s.shade.update(shadeConfig('#333333'));
    expect(s.map.styleLog).toEqual(['setStyle']);
    s.map.respondToStyleRequest(keeping);

    expect(s.map.getLayer('shade')).toBe(layer);
    expect(s.map.setPaintProperty.mock.calls).toEqual([['shade', 'hillshade-shadow-color', '#333333']]);
    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
  });

  it('a layer removed while the style change is in progress does not come back', () => {
    const s = scene(LIGHT_URL);

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig(DARK_SHADOW)]]);
    s.shade.destroy();
    finishStyleChange(s.map, DARK);

    expect(callsUntilReady(s.map)).toEqual(SET_STYLE);
    expect(s.map.getLayer('shade')).toBeUndefined();
    expect(s.map.setPaintProperty).not.toHaveBeenCalled();
    expect(pushed(s.shade)).toEqual(['layer:added', 'layer:removed']);
  });

  it('a layer removed while the style change is in progress leaves the new style once it is in place, if it kept it', () => {
    const s = scene(LIGHT_URL, false);
    const keeping = { ...DARK, sources: { ...DARK.sources, dem: { type: 'raster-dem', tiles: DEM_TILES, tileSize: 256 } }, layers: [...DARK.layers, s.map.getStyle()!.layers!.find((l) => l.id === 'shade')] };

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig(DARK_SHADOW)]]);
    s.shade.destroy();
    expect(s.map.styleLog).toEqual(['setStyle']);
    s.map.respondToStyleRequest(keeping);

    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
    expect(s.map.getLayer('shade')).toBeUndefined();
    expect(s.map.setPaintProperty).not.toHaveBeenCalled();
  });

  it('a style URL that cannot be fetched leaves the change to the current style', () => {
    const s = scene(LIGHT_URL);

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig(DARK_SHADOW)]]);
    expect(s.map.styleLog).toEqual(SET_STYLE);
    s.map.failStyleRequest('Failed to fetch');

    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
  });

  it('a style change replaced by another one: the change waits for the last style and is applied once', () => {
    const s = scene(LIGHT_URL);

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig(DARK_SHADOW)]]);
    s.mapHook.update(mapConfig(LIGHT_URL));
    expect(s.map.styleLog).toEqual([...SET_STYLE, 'setStyle']);
    finishStyleChange(s.map, LIGHT);

    expect(callsUntilReady(s.map)).toEqual([...SET_STYLE, 'setStyle']);
    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    expect(s.map.setPaintProperty).not.toHaveBeenCalled();
  });

  it('a style change that never reports back does not hold the change for ever', () => {
    vi.useFakeTimers();
    const s = scene(LIGHT_URL, false);
    // The new URL serves the style the map already shows: MapLibre's diff has
    // nothing to do and fires no event.
    const same = s.map.getStyle()!;

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig(DARK_SHADOW)]]);
    s.map.respondToStyleRequest(same);
    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': SHADOW });

    vi.runOnlyPendingTimers();

    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
  });
});

describe('a component change while the map hook is about to change the style (#51)', () => {
  it('does not wait for a style change the map hook never makes', async () => {
    const s = scene(LIGHT_URL);

    // The map element carries a new style, but its hook is not updated.
    s.mapHook.el.dataset.config = JSON.stringify(mapConfig(DARK_URL));
    s.shade.update(shadeConfig(DARK_SHADOW));
    await Promise.resolve();

    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    expect(s.map.setStyle).not.toHaveBeenCalled();
  });

  it('is applied at once when the map element changed something other than the style', () => {
    const s = scene(LIGHT_URL);

    s.mapHook.el.dataset.config = JSON.stringify({ ...mapConfig(LIGHT_URL), zoom: 12 });
    s.shade.update(shadeConfig(DARK_SHADOW));
    s.mapHook.hook.updated();

    expect(s.map.styleLog).toEqual(['setPaintProperty shade']);
    expect(s.map.getZoom()).toBe(12);
    expect(s.map.setStyle).not.toHaveBeenCalled();
  });

  it.each([
    ['the map:set_style event', (s: Scene) => s.mapHook.pushFromServer('map:set_style', { style: DARK_URL })],
    [
      'the set_style JS command',
      (s: Scene) => s.mapHook.el.dispatchEvent(new CustomEvent('maplibrex:set_style', { detail: { style: DARK_URL } }))
    ]
  ])('holds the changes that follow a style change by %s', (_name, setStyle) => {
    const s = scene(LIGHT_URL);

    setStyle(s);
    s.shade.update(shadeConfig(DARK_SHADOW));
    expect(s.map.styleLog).toEqual(SET_STYLE);
    finishStyleChange(s.map, DARK);

    expect(callsUntilReady(s.map)).toEqual(SET_STYLE);
    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
  });

  it('a map removed while its style change is in progress takes the changes waiting for it along', () => {
    vi.useFakeTimers();
    const s = scene(LIGHT_URL);

    updateTogether('the map hook first', s, DARK_URL, [
      [s.dem, demConfig(NEW_DEM_TILES)],
      [s.shade, shadeConfig(DARK_SHADOW)]
    ]);
    s.mapHook.destroy();
    vi.runOnlyPendingTimers();

    expect(s.map.styleLog).toEqual(SET_STYLE);
    expect(error).not.toHaveBeenCalled();
  });

  it('keeps the layers in the order they were first added in, after a basemap switch', () => {
    const s = scene(LIGHT_URL, false);
    const circle = (id: string, extra: Record<string, unknown> = {}) =>
      mountHook(CircleLayerHook, { id, mapId: 'map', sourceId: 'dem', paint: {}, layout: {}, ...extra });
    const first = circle('first');
    circle('second');
    circle('under', { beforeId: 'first' });
    // The mock loads a style URL given to the constructor as an empty style.
    expect(s.map.getLayersOrder()).toEqual(['shade', 'under', 'first', 'second']);

    updateTogether('the map hook first', s, DARK_URL, [[first, { id: 'first', mapId: 'map', sourceId: 'dem', paint: { 'circle-radius': 3 }, layout: {} }]]);
    finishStyleChange(s.map, DARK);

    expect(s.map.getLayersOrder()).toEqual(['land', 'shade', 'under', 'first', 'second']);
    expect(s.map.getLayer('first').paint).toEqual({ 'circle-radius': 3 });
  });
});

describe('in a LiveView, which runs the hooks’ updated() in document order (#51)', () => {
  // A data-config, as its component renders it with `events={:all}` (see withEvents).
  const attr = (config: Record<string, unknown>) => JSON.stringify(withEvents(config)).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const element = (id: string, hook: string, config: Record<string, unknown>, extra = '') =>
    `<div id="${id}" phx-hook="${hook}" data-config="${attr(config)}"${extra}></div>`;
  const map = (style: StyleSpec | string) => element('map', 'MapHook', mapConfig(style), ' phx-update="ignore"');
  const components = (shadow: string, withTerrain = true) =>
    element('dem', 'RasterDEMSourceHook', demConfig()) +
    element('shade', 'HillshadeLayerHook', shadeConfig(shadow)) +
    (withTerrain ? element('terrain', 'TerrainHook', terrainConfig()) : '');

  it.each([
    ['in the map’s slot, after the map element', (style: StyleSpec, terrain: boolean) => map(style) + components(SHADOW, terrain)],
    ['before the map element', (style: StyleSpec, terrain: boolean) => components(SHADOW, terrain) + map(style)]
  ])('a terrain %s removed in the update that switches the basemap goes quietly, with one terrain:disabled (#60)', (_where, render) => {
    const warn = vi.mocked(console.warn);
    const lv = renderLiveView(render(LIGHT, true), { realMapHook: true });
    const fake = MapManager.get('map') as unknown as FakeMap;
    expect(fake.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });

    lv.render(render(DARK, false));
    finishStyleChange(fake);

    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('Could not disable terrain'), expect.anything());
    expect(lv.pushes.filter(([event]) => event.startsWith('terrain:'))).toEqual([
      ['terrain:enabled', { source_id: 'dem', exaggeration: 1.5 }],
      ['terrain:disabled', {}]
    ]);
    expect(fake.getTerrain()).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    // What <.map> renders: its slot right after the map element.
    ['in the map’s slot, after the map element', (style: string, shadow: string) => map(style) + components(shadow)],
    ['before the map element', (style: string, shadow: string) => components(shadow) + map(style)]
  ])('components %s keep their changes off the map until the new style is in place', (_where, render) => {
    const lv = renderLiveView(render(LIGHT_URL, SHADOW), { realMapHook: true });
    const fake = MapManager.get('map') as unknown as FakeMap;
    expect(fake.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    fake.styleLog.length = 0;

    lv.render(render(DARK_URL, DARK_SHADOW));
    expect(fake.styleLog).toEqual(SET_STYLE);
    finishStyleChange(fake, DARK);

    expect(callsUntilReady(fake)).toEqual(SET_STYLE);
    expect(fake.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    expect(fake.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(lv.pushes.filter(([event]) => event === 'layer:added')).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('a style change with terrain on (#78)', () => {
  const OTHER_URL = 'https://tiles.example.com/other.json';
  const OTHER: StyleSpec = {
    version: 8,
    sources: { base: { type: 'vector', url: 'other-tiles.json' } },
    layers: [{ id: 'land', type: 'fill', source: 'base', 'source-layer': 'land', paint: { 'fill-color': '#222' } }]
  };
  const TERRAIN = { source: 'dem', exaggeration: 1.5 };

  /** The warnings MapLibre logs when it cannot diff a style and rebuilds it from scratch. */
  const diffWarnings = () =>
    vi.mocked(console.warn).mock.calls.filter(([message]) => String(message).includes('Unable to perform style diff'));

  /** Draw a frame, as MapLibre's render loop does: it throws while terrain is on and a rebuilt style loads. */
  const drawFrame = (map: FakeMap) => expect(() => map.renderFrame()).not.toThrow();

  /** An animated custom layer on the map: it asks for continuous repaint. */
  const animatedLayer = () =>
    mountHook(CustomLayerHook, {
      id: 'flow',
      mapId: 'map',
      type: 'particle_system',
      vertexShader: 'attribute vec2 a_position; uniform mat4 u_matrix; uniform float u_time; void main() {}',
      fragmentShader: 'precision mediump float; void main() {}',
      uniforms: { u_time: 0 }
    });

  it('a new style URL is diffed in, with no MapLibre warning, and the terrain is back once it is in place', () => {
    const s = scene(LIGHT);

    s.mapHook.update(mapConfig(DARK_URL));
    // Off while the new style is fetched, so that MapLibre can diff it in.
    expect(s.map.getTerrain()).toBeNull();
    s.map.respondToStyleRequest(DARK);

    expect(diffWarnings()).toEqual([]);
    expect(s.map.getStyle()).toBeDefined();
    expect(s.map.getLayer('land').paint).toEqual({ 'fill-color': '#111' });
    expect(s.map.getTerrain()).toEqual(TERRAIN);
    expect(pushed(s.terrain!)).toEqual(['terrain:enabled']);
    expect(error).not.toHaveBeenCalled();
  });

  it('a new style object is diffed in at once, with the terrain back in the same update', () => {
    const s = scene(LIGHT);

    s.mapHook.update(mapConfig(DARK));

    expect(diffWarnings()).toEqual([]);
    expect(s.map.getLayer('land').paint).toEqual({ 'fill-color': '#111' });
    expect(s.map.getTerrain()).toEqual(TERRAIN);
    expect(s.map.getLayer('shade')).toBeDefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('MapLibre’s render loop does not throw at any point of the change', () => {
    const s = scene(LIGHT);

    s.mapHook.update(mapConfig(DARK_URL));
    drawFrame(s.map);
    s.map.respondToStyleRequest(DARK);
    drawFrame(s.map);
    finishStyleChange(s.map);
    drawFrame(s.map);

    expect(s.map.getTerrain()).toEqual(TERRAIN);
  });

  it('pauses continuous repaint while the change is in progress, and gives it back once the new style is in place', () => {
    const s = scene(LIGHT);
    animatedLayer();
    expect(s.map.repaint).toBe(true);

    s.mapHook.update(mapConfig(DARK_URL));
    expect(s.map.repaint).toBe(false);
    s.map.respondToStyleRequest(DARK);

    expect(s.map.repaint).toBe(true);
    expect(s.map.getLayer('flow')).toBeDefined();
  });

  it('gives a repaint the application turned on back after a change that fails, and after one that never reports back', () => {
    vi.useFakeTimers();
    const s = scene(LIGHT);
    s.map.repaint = true;

    s.mapHook.update(mapConfig(DARK_URL));
    expect(s.map.repaint).toBe(false);
    s.map.failStyleRequest();
    expect(s.map.repaint).toBe(true);
    // The current style stays, and so does its terrain.
    expect(s.map.getTerrain()).toEqual(TERRAIN);

    s.mapHook.update(mapConfig(OTHER_URL));
    expect(s.map.repaint).toBe(false);
    vi.runOnlyPendingTimers();
    expect(s.map.repaint).toBe(true);
  });

  it('rapid changes: the last one wins, the terrain is taken off once and set once, and nothing throws', () => {
    const s = scene(LIGHT);
    animatedLayer();

    s.mapHook.update(mapConfig(DARK_URL));
    drawFrame(s.map);
    s.mapHook.update(mapConfig(OTHER_URL));
    drawFrame(s.map);
    s.mapHook.update(mapConfig(LIGHT_URL));
    drawFrame(s.map);
    expect(s.map.repaint).toBe(false);
    s.map.respondToStyleRequest(LIGHT);
    drawFrame(s.map);

    expect(diffWarnings()).toEqual([]);
    expect(s.map.getLayer('land').paint).toBeUndefined();
    expect(s.map.getTerrain()).toEqual(TERRAIN);
    expect(s.map.styleLog.filter((call) => call.startsWith('setTerrain'))).toEqual(['setTerrain null', 'setTerrain dem']);
    expect(s.map.repaint).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });

  it('rapid changes ending with a style object: the object wins over the URLs still being fetched', () => {
    const s = scene(LIGHT);

    s.mapHook.update(mapConfig(DARK_URL));
    s.mapHook.update(mapConfig(OTHER));

    expect(diffWarnings()).toEqual([]);
    expect(s.map.getLayer('land').paint).toEqual({ 'fill-color': '#222' });
    expect(s.map.getTerrain()).toEqual(TERRAIN);
  });

  /**
   * Three style changes in separate tasks, as LiveView patches them: the
   * second aborts the first, and MapLibre then loses track of the second
   * (see the mock's `abortStyleRequest`), so the third does not abort it and
   * both are answered. `last` is the third style asked for.
   */
  async function overlappingChanges(s: Scene, last: StyleSpec | string): Promise<void> {
    s.mapHook.update(mapConfig(DARK_URL));
    s.mapHook.update(mapConfig(OTHER_URL));
    await Promise.resolve();
    s.mapHook.update(mapConfig(last));
  }

  /** The calls that took the terrain off and set it. */
  const terrainCalls = (map: FakeMap) => map.styleLog.filter((call) => call.startsWith('setTerrain'));

  it('overlapping changes whose earlier response arrives last: the map ends on the last style, the terrain set once after it', async () => {
    const s = scene(LIGHT);

    await overlappingChanges(s, LIGHT_URL);
    s.map.respondToStyleRequest(LIGHT, LIGHT_URL);
    expect(s.map.getTerrain()).toEqual(TERRAIN);
    // The response to the second change, which MapLibre still applies.
    s.map.respondToStyleRequest(OTHER, OTHER_URL);
    drawFrame(s.map);

    expect(diffWarnings()).toEqual([]);
    expect(s.map.getStyle()).toBeDefined();
    expect(s.map.getLayer('land').paint).toBeUndefined();
    expect(s.map.getTerrain()).toEqual(TERRAIN);
    expect(terrainCalls(s.map)).toEqual(['setTerrain null', 'setTerrain dem']);
    expect(error).not.toHaveBeenCalled();
  });

  it('overlapping changes whose earlier response arrives first: the terrain, repaint and components wait for the last style', async () => {
    const s = scene(LIGHT);
    animatedLayer();
    const shadeAdded = () => pushed(s.shade).filter((name) => name === 'layer:added').length;

    await overlappingChanges(s, LIGHT_URL);
    s.map.respondToStyleRequest(OTHER, OTHER_URL);

    expect(s.map.getTerrain()).toBeNull();
    expect(s.map.repaint).toBe(false);
    expect(s.map.getLayer('land').paint).toBeUndefined();
    drawFrame(s.map);

    s.map.respondToStyleRequest(LIGHT, LIGHT_URL);
    drawFrame(s.map);

    expect(diffWarnings()).toEqual([]);
    expect(s.map.getTerrain()).toEqual(TERRAIN);
    expect(terrainCalls(s.map)).toEqual(['setTerrain null', 'setTerrain dem']);
    expect(s.map.repaint).toBe(true);
    expect(s.map.getLayersOrder()).toEqual(['land', 'shade', 'flow']);
    expect(shadeAdded()).toBe(1);
    expect(error).not.toHaveBeenCalled();
  });

  it('overlapping changes ending with a style object: a late response to an earlier URL does not replace it', async () => {
    const s = scene(LIGHT);

    await overlappingChanges(s, DARK);
    expect(s.map.getTerrain()).toEqual(TERRAIN);
    s.map.respondToStyleRequest(OTHER, OTHER_URL);

    expect(diffWarnings()).toEqual([]);
    expect(s.map.getLayer('land').paint).toEqual({ 'fill-color': '#111' });
    expect(s.map.getTerrain()).toEqual(TERRAIN);
  });

  it('without terrain, overlapping changes also end on the last style asked for', async () => {
    const s = scene(LIGHT, false);

    await overlappingChanges(s, LIGHT_URL);
    s.map.respondToStyleRequest(LIGHT, LIGHT_URL);
    s.map.respondToStyleRequest(OTHER, OTHER_URL);

    expect(s.map.getLayer('land').paint).toBeUndefined();
    expect(s.map.getLayer('shade')).toBeDefined();
    expect(terrainCalls(s.map)).toEqual([]);
  });

  it('a styledata the outgoing style fires while the new style URL is fetched does not end the change', () => {
    const s = scene(LIGHT);

    s.mapHook.update(mapConfig(DARK_URL));
    // The outgoing style still takes changes, and fires styledata of its own
    // (MapLibre's Style.update after a change, a sprite or image loaded).
    s.map.emit('styledata', { type: 'styledata', dataType: 'style' });

    expect(s.map.getTerrain()).toBeNull();
    s.map.respondToStyleRequest(DARK);
    expect(diffWarnings()).toEqual([]);
    expect(s.map.getTerrain()).toEqual(TERRAIN);
  });

  it('a terrain switched on with <.terrain_control> is taken off and set again; a <.terrain> standing by stays so', () => {
    const s = scene(LIGHT);
    const control = mountHook(TerrainControlHook, {
      id: 'tc',
      mapId: 'map',
      position: 'top-right',
      terrainSourceId: 'dem',
      exaggeration: 2,
      enabled: true
    });
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 2 });

    s.mapHook.update(mapConfig(DARK_URL));
    expect(s.map.getTerrain()).toBeNull();
    s.map.respondToStyleRequest(DARK);

    expect(diffWarnings()).toEqual([]);
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 2 });
    expect(control.hook.pushEvent).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('removed while the change is in progress, the terrain stays off and terrain:disabled is pushed once', () => {
    const s = scene(LIGHT);

    s.mapHook.update(mapConfig(DARK_URL));
    s.terrain!.destroy();
    s.map.respondToStyleRequest(DARK);

    expect(s.map.getTerrain()).toBeNull();
    expect(pushed(s.terrain!)).toEqual(['terrain:enabled', 'terrain:disabled']);
    expect(vi.mocked(console.warn)).not.toHaveBeenCalled();
  });

  it('a new exaggeration in the same update is set once, on the new style', () => {
    const s = scene(LIGHT);

    updateTogether('the component hooks first', s, DARK_URL, [[s.terrain!, terrainConfig(3)]]);
    s.map.respondToStyleRequest(DARK);

    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 3 });
    expect(callsAfterReady(s.map).filter((call) => call.startsWith('setTerrain'))).toEqual(['setTerrain dem']);
  });

  it('leaves a terrain the application set itself to MapLibre', () => {
    const s = scene(LIGHT, false);
    s.map.setTerrain({ source: 'dem' });
    s.map.styleLog.length = 0;

    s.mapHook.update(mapConfig(DARK));

    // MaplibreX does not take it off: MapLibre rebuilds the style, as before.
    expect(s.map.styleLog[0]).toBe('setStyle');
    expect(diffWarnings()).toHaveLength(1);
  });
});

/**
 * maplibre-gl uploads the symbol buckets a tile brought for layers a style
 * diff has just removed, with no opacities, when the tile came after the
 * last frame; a diff that adds layers with those ids again before the tile
 * has reloaded then throws from the render loop ("Length of new data is N,
 * which doesn't match current length of 0"). A frame drawn right before the
 * diff places and uploads those buckets under the outgoing style.
 */
describe('a style change draws a frame of the outgoing style before MapLibre diffs the new one in (#94)', () => {
  /** The URL of the outgoing style's `base` source at each frame drawn with `redraw()`. */
  function recordRedraws(map: FakeMap): string[] {
    const drawn: string[] = [];
    map.redraw.mockImplementation(() => {
      drawn.push((map.getStyle()?.sources?.base as { url?: string } | undefined)?.url ?? 'no style');
      return map;
    });
    return drawn;
  }

  it.each([
    ['a style URL', DARK_URL],
    ['a style object', DARK]
  ])('%s: one frame, of the outgoing style, then the new style in place and the terrain back', (_, style) => {
    const s = scene(LIGHT);
    const drawn = recordRedraws(s.map);

    s.mapHook.update(mapConfig(style));
    if (typeof style === 'string') {
      // Nothing while the URL is fetched.
      expect(drawn).toEqual([]);
      s.map.respondToStyleRequest(DARK);
    }

    expect(drawn).toEqual(['light-tiles.json']);
    expect(s.map.getLayer('land').paint).toEqual({ 'fill-color': '#111' });
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(error).not.toHaveBeenCalled();
  });

  it('no frame while the style is not ready: a style MapLibre rebuilds from scratch is taken in as it is', () => {
    const map = registerMap('map', undefined, { loaded: false });

    changeStyle(map as never, DARK);
    // The style the map was created with, then the one rebuilt after it,
    // which MapLibre passes to transformStyle while it loads.
    map.finishStyleLoad();
    map.finishStyleLoad();

    expect(map.redraw).not.toHaveBeenCalled();
    expect(map.getLayer('land').paint).toEqual({ 'fill-color': '#111' });
  });

  it('no frame for a change a later one replaced, whose style MapLibre still applies', async () => {
    const OTHER_URL = 'https://tiles.example.com/other.json';
    const OTHER: StyleSpec = { version: 8, sources: { base: { type: 'vector', url: 'other-tiles.json' } }, layers: [] };
    const s = scene(LIGHT);
    const drawn = recordRedraws(s.map);

    // As in the #78 tests: MapLibre loses track of the second request, so both are answered.
    s.mapHook.update(mapConfig(DARK_URL));
    s.mapHook.update(mapConfig(OTHER_URL));
    await Promise.resolve();
    s.mapHook.update(mapConfig(LIGHT_URL));
    s.map.respondToStyleRequest(LIGHT, LIGHT_URL);
    s.map.respondToStyleRequest(OTHER, OTHER_URL);

    expect(drawn).toEqual(['light-tiles.json']);
    expect(s.map.getLayer('land').paint).toBeUndefined();
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
  });

  it('a frame that throws is logged, and the change goes on: diffed in, not rebuilt, the terrain back', () => {
    const s = scene(LIGHT);
    s.map.redraw.mockImplementation(() => {
      throw new Error('render loop');
    });

    s.mapHook.update(mapConfig(DARK_URL));
    s.map.respondToStyleRequest(DARK);

    expect(vi.mocked(console.warn).mock.calls.filter(([message]) => String(message).includes('Unable to perform style diff'))).toEqual([]);
    expect(s.map.getStyle()).toBeDefined();
    expect(s.map.getLayer('land').paint).toEqual({ 'fill-color': '#111' });
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[MaplibreX]'), expect.objectContaining({ message: 'render loop' }));
  });
});

describe('followStyleChanges()', () => {
  it('tells every follower of a map of each style change, in the order they started following', () => {
    const map = registerMap('map');
    const told: string[] = [];
    followStyleChanges(map as never, () => told.push('first'));
    const stop = followStyleChanges(map as never, () => told.push('second'));
    followStyleChanges(map as never, () => told.push('third'));

    changeStyle(map as never, LIGHT);
    stop();
    changeStyle(map as never, DARK);

    expect(told).toEqual(['first', 'second', 'third', 'first', 'third']);
  });

  it('tells a follower while the change is in progress, also one the map diffs in at once, so that it can wait for it', () => {
    const map = registerMap('map');
    const happened: string[] = [];
    followStyleChanges(map as never, () => {
      const waiting = afterStyleChange(map as never, () => happened.push('settled'), false);
      happened.push(waiting ? 'told, waiting' : 'told, settled already');
    });

    changeStyle(map as never, LIGHT);

    expect(happened).toEqual(['told, waiting', 'settled']);
  });

  it('a follower that throws is logged and the others are still told', () => {
    const map = registerMap('map');
    const told: string[] = [];
    followStyleChanges(map as never, () => {
      throw new Error('boom');
    });
    followStyleChanges(map as never, () => told.push('second'));

    changeStyle(map as never, LIGHT);

    expect(told).toEqual(['second']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('style change'), expect.any(Error));
  });
});

describe('beforeStyleChanges() (#78)', () => {
  it('calls each preparer before setStyle, in order, while the change is in progress, and stops one when asked', () => {
    const map = registerMap('map');
    const happened: string[] = [];
    const setStyleCalls = () => `${map.setStyle.mock.calls.length} setStyle`;
    beforeStyleChanges(map as never, () => {
      const waiting = afterStyleChange(map as never, () => happened.push(`settled after ${setStyleCalls()}`), false);
      happened.push(`first after ${setStyleCalls()}, ${waiting ? 'waiting' : 'no change'}`);
    });
    const stop = beforeStyleChanges(map as never, () => happened.push(`second after ${setStyleCalls()}`));

    changeStyle(map as never, LIGHT);
    stop();
    changeStyle(map as never, DARK);

    expect(happened).toEqual([
      'first after 0 setStyle, waiting',
      'second after 0 setStyle',
      'settled after 1 setStyle',
      'first after 1 setStyle, waiting',
      'settled after 2 setStyle'
    ]);
  });

  it('a preparer that throws is logged, and the change goes on', () => {
    const map = registerMap('map');
    beforeStyleChanges(map as never, () => {
      throw new Error('boom');
    });

    changeStyle(map as never, DARK);

    expect(map.getLayer('land').paint).toEqual({ 'fill-color': '#111' });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('style change'), expect.any(Error));
  });

  it('a map removed while its change is in progress gets no repaint written back', () => {
    const map = registerMap('map');
    map.repaint = true;

    changeStyle(map as never, DARK_URL);
    expect(map.repaint).toBe(false);
    map.remove();

    expect(map.repaint).toBe(false);
  });
});
