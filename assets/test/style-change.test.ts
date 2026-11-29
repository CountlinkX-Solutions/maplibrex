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
  GeoJSONLayerHook,
  HillshadeLayerHook,
  MapHook,
  RasterDEMSourceHook,
  TerrainHook
} from '../js/maplibrex/hooks';
import type { FakeMap, StyleSpec } from './mocks/maplibre-gl';
import { afterStyleChange, changeStyle, followStyleChanges } from '../js/maplibrex/core/style-change';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment } from './helpers';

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
  for (const [m, config] of items) m.el.dataset.config = JSON.stringify(config);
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
    expect(s.map.styleLog).toEqual(['setStyle']);
    // Terrain on: the diff fails and MapLibre rebuilds the style.
    s.map.respondToStyleRequest(DARK);
    expect(s.map.styleLog).toEqual(['setStyle']);
    s.map.finishStyleLoad();

    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    // The layer put back carries the new paint: nothing is applied twice.
    expect(s.map.setPaintProperty).not.toHaveBeenCalled();
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(pushed(s.shade)).toEqual(['layer:added']);
    expect(error).not.toHaveBeenCalled();
  });

  it('a basemap switch by style object with terrain on: nothing reaches the outgoing or the loading style', () => {
    const s = scene(LIGHT);

    updateTogether(order, s, DARK, [[s.shade, shadeConfig(DARK_SHADOW)]]);
    expect(s.map.styleLog).toEqual(['setStyle']);
    s.map.finishStyleLoad();

    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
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
    expect(s.map.styleLog).toEqual(['setStyle']);
    finishStyleChange(s.map, DARK);

    expect(outgoing.setTiles).not.toHaveBeenCalled();
    expect(s.map.getSource('dem').tiles).toEqual(NEW_DEM_TILES);
    expect(s.map.getSource('dem').setTiles).not.toHaveBeenCalled();
    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
  });

  it('a terrain change waits too: the new exaggeration is set once, when the new style is in place', () => {
    const s = scene(LIGHT_URL);

    updateTogether(order, s, DARK_URL, [[s.terrain!, terrainConfig(2)]]);
    expect(s.map.styleLog).toEqual(['setStyle']);
    finishStyleChange(s.map, DARK);

    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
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
    expect(s.map.styleLog).toEqual(['setStyle']);
    expect(pushed(circle)).toEqual([]);
    finishStyleChange(s.map, DARK);

    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
    expect(s.map.getLayer('peaks')).toBeDefined();
    expect(pushed(circle)).toEqual(['layer:added']);
  });

  it('applies several changes made during one style change as the last of them', () => {
    const s = scene(LIGHT_URL);

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig('#111111')]]);
    s.shade.update(shadeConfig('#222222'));
    s.shade.update(shadeConfig('#333333'));
    expect(s.map.styleLog).toEqual(['setStyle']);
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

    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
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
    expect(s.map.styleLog).toEqual(['setStyle']);
    s.map.failStyleRequest('Failed to fetch');

    expect(s.map.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    expect(s.map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
  });

  it('a style change replaced by another one: the change waits for the last style and is applied once', () => {
    const s = scene(LIGHT_URL);

    updateTogether(order, s, DARK_URL, [[s.shade, shadeConfig(DARK_SHADOW)]]);
    s.mapHook.update(mapConfig(LIGHT_URL));
    expect(s.map.styleLog).toEqual(['setStyle', 'setStyle']);
    finishStyleChange(s.map, LIGHT);

    expect(callsUntilReady(s.map)).toEqual(['setStyle', 'setStyle']);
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
    expect(s.map.styleLog).toEqual(['setStyle']);
    finishStyleChange(s.map, DARK);

    expect(callsUntilReady(s.map)).toEqual(['setStyle']);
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

    expect(s.map.styleLog).toEqual(['setStyle']);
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
  const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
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
    expect(fake.styleLog).toEqual(['setStyle']);
    finishStyleChange(fake, DARK);

    expect(callsUntilReady(fake)).toEqual(['setStyle']);
    expect(fake.getLayer('shade').paint).toEqual({ 'hillshade-shadow-color': DARK_SHADOW });
    expect(fake.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(lv.pushes.filter(([event]) => event === 'layer:added')).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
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
