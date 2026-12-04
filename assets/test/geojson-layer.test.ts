/**
 * GeoJSONLayerHook keeps a GeoJSON source (`<id>-source`) and a layer drawing
 * it. It shares the source and layer lifecycle of the other components (#17,
 * #12, #3, #4, #18) and keeps what is its own: `setData` for new data, the
 * server commands, its click and hover payloads and `layer:source_loaded`
 * (#20).
 *
 * Its element carries the data in `data-geojson`, apart from the rest of the
 * config in `data-config`, so that LiveView sends the data again only when it
 * changes (#47). The hook parses the data only when `data-geojson` changed,
 * and leaves the source alone when only `data-config` did. Markup written for
 * 0.3.0, with the data in `data-config`, keeps working.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment, withEvents } from './helpers';

const ID = 'points';
const SOURCE_ID = 'points-source';
const IDS = { layer_id: ID, layerId: ID };
const STYLEDATA = { type: 'styledata', dataType: 'style' };

const EMPTY = { type: 'FeatureCollection', features: [] };
const feature = { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } };
const DATA = { type: 'FeatureCollection', features: [feature] };
const clickEvent = { features: [feature], lngLat: { toArray: () => [1, 2] }, point: { x: 3, y: 4 } };

interface Options {
  data?: unknown;
  type?: string;
  paint?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  filter?: unknown;
  minzoom?: number;
  maxzoom?: number;
  beforeId?: string | null;
  /** Source options over the rendered `type` and `generateId`: clustering, `promoteId`, ... */
  source?: Record<string, unknown>;
}

/**
 * The `data-config` the geojson_layer component renders (paint and layout
 * always set, nil assigns left out), without the data (#47).
 */
function configWith(options: Options = {}): Record<string, unknown> {
  const layer: Record<string, unknown> = {
    id: ID,
    type: options.type ?? 'circle',
    source: SOURCE_ID,
    paint: options.paint ?? { 'circle-radius': 6, 'circle-color': '#e55e5e' },
    layout: options.layout ?? {}
  };
  if (options.filter !== undefined) layer.filter = options.filter;
  if (options.minzoom !== undefined) layer.minzoom = options.minzoom;
  if (options.maxzoom !== undefined) layer.maxzoom = options.maxzoom;
  return {
    id: ID,
    mapId: 'map',
    source: { type: 'geojson', generateId: false, ...options.source },
    layer,
    beforeId: options.beforeId ?? null
  };
}

/** The `data-geojson` the component renders for `data` (#47). */
const dataAttr = (data: unknown = EMPTY) => JSON.stringify(data);

/** Mount the hook on the element the component renders with `options`: `data-config`, and the data in `data-geojson`. */
function mountLayer(options: Options = {}): MountedHook {
  return mountHook(GeoJSONLayerHook, configWith(options), '', { attributes: { 'data-geojson': dataAttr(options.data) } });
}

/** Re-render the component with `options`, as LiveView patches its element: both attributes as rendered. */
function rerender(m: MountedHook, options: Options = {}): void {
  m.update(configWith(options), (el) => el.setAttribute('data-geojson', dataAttr(options.data)));
}

const CLUSTERED = { cluster: true, clusterMaxZoom: 14, clusterRadius: 50 };

function register(map = new FakeMap()): FakeMap {
  MapManager.register('map', map as never);
  return map;
}

/** The names of the events the hook pushed, in order. */
function pushed(m: MountedHook): string[] {
  return m.hook.pushEvent.mock.calls.map(([name]: [string]) => name);
}

let warn: ReturnType<typeof vi.spyOn>;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('GeoJSONLayerHook', () => {
  it('removes its click, mouseenter and mouseleave listeners when destroyed (#6)', () => {
    const map = registerMap('map');
    const m = mountLayer();

    expect(map.listenerCount('click', 'points')).toBe(1);
    expect(map.listenerCount('mouseenter', 'points')).toBe(1);
    expect(map.listenerCount('mouseleave', 'points')).toBe(1);

    m.destroy();

    expect(map.listenerCount('click', 'points')).toBe(0);
    expect(map.listenerCount('mouseenter', 'points')).toBe(0);
    expect(map.listenerCount('mouseleave', 'points')).toBe(0);
  });

  it('pushes one feature_clicked per click after being mounted again (#6)', () => {
    const map = registerMap('map');
    mountLayer().destroy();
    const second = mountLayer();

    map.emit('click', 'points', clickEvent);

    const clicks = second.hook.pushEvent.mock.calls.filter(
      ([name]: [string]) => name === 'layer:feature_clicked'
    );
    expect(clicks).toHaveLength(1);
    expect(map.listenerCount('click', 'points')).toBe(1);
  });

  // Until 0.2.0 this test stubbed isStyleLoaded() to false on a loaded style
  // and fired `load`; the hook now adds its source and layer whenever the
  // style document has loaded (#12), so "before the style has loaded" is a
  // map whose style document is still loading.
  it('does not add anything when destroyed before the style has loaded', () => {
    const map = registerMap('map', undefined, { loaded: false });
    const m = mountLayer();

    m.destroy();
    map.finishStyleLoad();

    expect(map.addSource).not.toHaveBeenCalled();
    expect(map.addLayer).not.toHaveBeenCalled();
    expect(map.listenerKeys()).toEqual([]);
  });
});

describe('a geojson layer mounted before its map is registered (#17)', () => {
  it('adds its source and layer once the map registers', () => {
    const m = mountLayer({ data: DATA });

    const map = register();

    expect(map.getSource(SOURCE_ID).serialize()).toEqual({ type: 'geojson', data: DATA, generateId: false });
    expect(map.getLayer(ID)).toEqual({
      id: ID, type: 'circle', source: SOURCE_ID, paint: { 'circle-radius': 6, 'circle-color': '#e55e5e' }, layout: {}
    });
    expect(map.listenerCount('click', ID)).toBe(1);
    expect(pushed(m)).toEqual(['layer:source_loaded']);
  });

  it('destroyed before the map registers leaves nothing behind', () => {
    const m = mountLayer();
    m.destroy();

    const map = register();

    expect(map.getSource(SOURCE_ID)).toBeUndefined();
    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.listenerKeys()).toEqual([]);
    expect(m.hook.pushEvent).not.toHaveBeenCalled();
  });
});

describe('a geojson layer is added as soon as the style can accept it (#12)', () => {
  it('mounted after load while tiles are loading is added right away', () => {
    const map = register();
    map.setTilesLoading(true);

    mountLayer();

    expect(map.getSource(SOURCE_ID)).toBeDefined();
    expect(map.getLayer(ID)).toMatchObject({ type: 'circle', source: SOURCE_ID });
  });

  it('mounted while the style document loads is added when it arrives', () => {
    const map = register(new FakeMap(undefined, { loaded: false }));
    mountLayer();

    map.finishStyleLoad();

    expect(map.getSource(SOURCE_ID)).toBeDefined();
    expect(map.getLayer(ID)).toMatchObject({ type: 'circle', source: SOURCE_ID });
  });
});

describe('updated() applies the new config (#3)', () => {
  it('gives the source new data with setData, in place', () => {
    const map = register();
    const m = mountLayer();
    const source = map.getSource(SOURCE_ID);

    rerender(m, { data: DATA });

    expect(source.setData).toHaveBeenCalledWith(DATA);
    expect(map.getSource(SOURCE_ID)).toBe(source);
    expect(map.removeLayer).not.toHaveBeenCalled();
  });

  it('changes paint and layout in place and resets removed properties', () => {
    const map = register();
    const m = mountLayer({ layout: { visibility: 'none' } });

    rerender(m, { paint: { 'circle-radius': 9 }, layout: {} });

    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 9 }, layout: {} });
    expect(map.setPaintProperty).toHaveBeenCalledWith(ID, 'circle-color', undefined);
    expect(map.setLayoutProperty).toHaveBeenCalledWith(ID, 'visibility', undefined);
    expect(map.removeLayer).not.toHaveBeenCalled();
  });

  it('changes and clears the filter in place', () => {
    const map = register();
    const m = mountLayer({ filter: ['has', 'name'] });

    rerender(m, { filter: ['==', ['get', 'kind'], 'cafe'] });
    expect(map.getLayer(ID).filter).toEqual(['==', ['get', 'kind'], 'cafe']);

    rerender(m);
    expect(map.getLayer(ID).filter).toBeUndefined();
    expect(map.removeLayer).not.toHaveBeenCalled();
  });

  it('applies min_zoom and max_zoom', () => {
    const map = register();
    const m = mountLayer({ minzoom: 2, maxzoom: 10 });

    rerender(m, { minzoom: 4, maxzoom: 12 });

    expect(map.setLayerZoomRange).toHaveBeenCalledWith(ID, 4, 12);
    expect(map.getLayer(ID)).toMatchObject({ minzoom: 4, maxzoom: 12 });
  });

  it('moves when before_id changes', () => {
    const map = register();
    map.addLayer({ id: 'a', type: 'background' });
    map.addLayer({ id: 'b', type: 'background' });
    const m = mountLayer({ beforeId: 'a' });
    expect(map.getLayersOrder()).toEqual([ID, 'a', 'b']);

    rerender(m, { beforeId: 'b' });

    expect(map.getLayersOrder()).toEqual(['a', ID, 'b']);
  });

  it('is re-added with its listeners when its type changes', () => {
    const map = register();
    const m = mountLayer();

    rerender(m, { type: 'heatmap', paint: { 'heatmap-radius': 20 } });

    expect(map.getLayer(ID)).toMatchObject({ type: 'heatmap', source: SOURCE_ID, paint: { 'heatmap-radius': 20 } });
    expect(map.listenerCount('click', ID)).toBe(1);
  });

  it('gives the source the promoteId it was rendered with, and keeps it through new data (#108)', () => {
    const map = register();
    const m = mountLayer({ source: { promoteId: 'uuid' } });
    const source = map.getSource(SOURCE_ID);
    expect(source.serialize()).toEqual({ type: 'geojson', data: EMPTY, generateId: false, promoteId: 'uuid' });

    rerender(m, { source: { promoteId: 'uuid' }, data: DATA });

    expect(source.setData).toHaveBeenCalledWith(DATA);
    expect(map.getSource(SOURCE_ID)).toBe(source);
  });

  it('changes the cluster radius and max zoom in place', () => {
    const map = register();
    const m = mountLayer({ source: CLUSTERED });
    const source = map.getSource(SOURCE_ID);

    rerender(m, { source: { ...CLUSTERED, clusterMaxZoom: 12, clusterRadius: 80 } });

    expect(source.setClusterOptions).toHaveBeenCalledTimes(1);
    expect(source.setClusterOptions).toHaveBeenCalledWith({ cluster: true, clusterMaxZoom: 12, clusterRadius: 80 });
    expect(map.getSource(SOURCE_ID)).toBe(source);
  });

  it.each([
    ['clustering is turned off', CLUSTERED, {}],
    ['cluster properties change', CLUSTERED, { ...CLUSTERED, clusterProperties: { sum: ['+', ['get', 'n']] } }],
    ['generate_id is turned on', {}, { generateId: true }],
    // MapLibre has no setter for promoteId: it is replaced as generateId is (#108).
    ['promote_id is set', {}, { promoteId: 'uuid' }],
    ['promote_id changes', { promoteId: 'uuid' }, { promoteId: 'code' }],
    ['promote_id is taken off', { promoteId: 'uuid' }, {}]
  ])('replaces the source under its layer when %s', (_what, from, to) => {
    const map = register();
    const m = mountLayer({ source: from });
    const source = map.getSource(SOURCE_ID);

    rerender(m, { source: to });

    expect(map.getSource(SOURCE_ID)).not.toBe(source);
    expect(map.getSource(SOURCE_ID).serialize()).toEqual({ type: 'geojson', data: EMPTY, generateId: false, ...to });
    expect(map.getLayer(ID)).toMatchObject({ type: 'circle', source: SOURCE_ID });
    expect(map.listenerCount('click', ID)).toBe(1);
  });

  it('added after an update uses the latest config', () => {
    const m = mountLayer();
    rerender(m, { data: DATA, paint: { 'circle-radius': 9 }, minzoom: 3 });

    const map = register();

    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: DATA });
    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 9 }, minzoom: 3 });
    expect(map.addLayer).toHaveBeenCalledTimes(1);
    expect(map.setPaintProperty).not.toHaveBeenCalled();
    expect(m.hook.pushEvent).toHaveBeenCalledTimes(1);
  });
});

describe('the data, in data-geojson apart from data-config (#47)', () => {
  const OTHER = { ...EMPTY, features: [feature, feature] };

  /** How many times the hook parsed `text`. */
  const parses = (parse: ReturnType<typeof vi.spyOn>, text: string) =>
    parse.mock.calls.filter(([parsed]) => parsed === text).length;

  it('gives the source the data of data-geojson', () => {
    const map = register();
    mountLayer({ data: DATA });

    expect(map.getSource(SOURCE_ID).serialize()).toEqual({ type: 'geojson', data: DATA, generateId: false });
  });

  it('parses data-geojson once, and leaves the source alone, when only data-config changes', () => {
    const map = register();
    const parse = vi.spyOn(JSON, 'parse');
    const m = mountLayer({ data: DATA });
    const source = map.getSource(SOURCE_ID);

    rerender(m, { data: DATA, paint: { 'circle-radius': 9 } });
    rerender(m, { data: DATA, filter: ['has', 'name'] });

    expect(parses(parse, dataAttr(DATA))).toBe(1);
    expect(source.setData).not.toHaveBeenCalled();
    expect(map.getSource(SOURCE_ID)).toBe(source);
    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 6 }, filter: ['has', 'name'] });
  });

  it('gives new data to setData and applies nothing else when only data-geojson changes', () => {
    const map = register();
    const parse = vi.spyOn(JSON, 'parse');
    const options = { filter: ['has', 'name'], layout: { visibility: 'visible' } };
    const m = mountLayer(options);
    const config = JSON.stringify(withEvents(configWith(options)));
    const configParses = parses(parse, config);

    rerender(m, { ...options, data: DATA });

    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledTimes(1);
    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledWith(DATA);
    expect(parses(parse, config)).toBe(configParses);
    expect(map.setPaintProperty).not.toHaveBeenCalled();
    expect(map.setLayoutProperty).not.toHaveBeenCalled();
    expect(map.setFilter).not.toHaveBeenCalled();
  });

  it('applies both when both change in one patch', () => {
    const map = register();
    const m = mountLayer({ data: DATA });

    rerender(m, { data: OTHER, paint: { 'circle-radius': 9, 'circle-color': '#e55e5e' } });

    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledTimes(1);
    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledWith(OTHER);
    expect(map.setPaintProperty).toHaveBeenCalledTimes(1);
    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 9 } });
  });

  it('gives MapLibre a URL as the data as it is, which MapLibre then fetches', () => {
    const map = register();
    const m = mountLayer({ data: 'https://example.com/quakes.geojson' });
    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: 'https://example.com/quakes.geojson' });

    rerender(m, { data: 'https://example.com/quakes-today.geojson' });

    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledWith('https://example.com/quakes-today.geojson');
  });

  // The component renders a URL as a JSON string in data-geojson (#102).
  it('switches from data to a URL and back, with setData on the same source each time', () => {
    const map = register();
    const m = mountLayer({ data: DATA });
    const source = map.getSource(SOURCE_ID);

    rerender(m, { data: '/data/quakes.geojson' });
    expect(source.setData).toHaveBeenLastCalledWith('/data/quakes.geojson');
    expect(typeof source.setData.mock.lastCall[0]).toBe('string');

    rerender(m, { data: DATA });
    expect(source.setData).toHaveBeenLastCalledWith(DATA);

    rerender(m, { data: 'https://example.com/quakes.geojson' });
    expect(source.setData).toHaveBeenLastCalledWith('https://example.com/quakes.geojson');
    expect(source.setData).toHaveBeenCalledTimes(3);
    expect(map.getSource(SOURCE_ID)).toBe(source);
    expect(map.removeSource).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('starts from a URL and switches to data', () => {
    const map = register();
    const m = mountLayer({ data: '/data/quakes.geojson' });
    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: '/data/quakes.geojson' });

    rerender(m, { data: DATA });

    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledTimes(1);
    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledWith(DATA);
  });

  it('keeps data a command set through a change to data-config only, and gives way to new data', () => {
    const map = register();
    const m = mountLayer();
    m.pushFromServer('layer:set_data', { layer_id: ID, data: DATA });

    rerender(m, { paint: { 'circle-radius': 9 } });
    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: DATA });

    rerender(m, { paint: { 'circle-radius': 9 }, data: OTHER });
    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: OTHER });
  });
});

describe('markup written for 0.3.0, with the data in data-config (#47)', () => {
  /** The 0.3.0 element: no data-geojson, and the data in data-config's source. */
  const legacy = (options: Options = {}) => {
    const config = configWith(options);
    return { ...config, source: { ...(config.source as object), data: options.data ?? EMPTY } };
  };

  it('keeps working: the data comes from data-config, and only new data goes to setData', () => {
    const map = register();
    const m = mountHook(GeoJSONLayerHook, legacy({ data: DATA }));
    const source = map.getSource(SOURCE_ID);
    expect(source.serialize()).toMatchObject({ data: DATA });

    m.update(legacy({ data: DATA, paint: { 'circle-radius': 9 } }));
    expect(source.setData).not.toHaveBeenCalled();
    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 9 } });

    m.update(legacy({ data: EMPTY, paint: { 'circle-radius': 9 } }));
    expect(source.setData).toHaveBeenCalledWith(EMPTY);
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('a geojson layer survives style changes (#4)', () => {
  it.each([
    ['a diff style change', (map: FakeMap) => map.setStyle({ version: 8, sources: {}, layers: [{ id: 'base', type: 'background' }] })],
    ['a full style rebuild', (map: FakeMap) => {
      map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
      map.finishStyleLoad();
    }]
  ])('puts its source and layer back with their current config after %s', (_what, changeStyle) => {
    const map = register();
    const m = mountLayer();
    rerender(m, { data: DATA, paint: { 'circle-radius': 9 } });

    changeStyle(map);

    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: DATA });
    expect(map.getLayer(ID)).toMatchObject({ type: 'circle', source: SOURCE_ID, paint: { 'circle-radius': 9 } });
    expect(map.listenerCount('click', ID)).toBe(1);
    expect(pushed(m)).toEqual(['layer:source_loaded']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('does nothing on the style and source events that follow its own add', () => {
    const map = register();
    mountLayer();
    const listeners = map.listenerKeys();

    for (let i = 0; i < 3; i++) {
      map.emit('styledata', STYLEDATA);
      map.emit('sourcedata', { sourceId: SOURCE_ID, isSourceLoaded: true });
    }

    expect(map.addSource).toHaveBeenCalledTimes(1);
    expect(map.addLayer).toHaveBeenCalledTimes(1);
    expect(map.listenerKeys()).toEqual(listeners);
  });

  // What the demo's basemap switcher showed in a browser: the diff removes the
  // layer, then the old basemap's source (firing sourcedata while the layer's
  // own source is still there), then adds the new basemap's layers.
  it('is back on top of the new basemap after a basemap switch', () => {
    const basemap = (source: string, layers: string[]) => ({
      version: 8,
      sources: { [source]: { type: 'vector', url: `${source}.json` } },
      layers: layers.map((id) => ({ id, type: 'fill', source, 'source-layer': id }))
    });
    const map = register(new FakeMap(undefined, { loaded: false }));
    map.finishStyleLoad(basemap('demotiles', ['countries', 'geolines']));
    const errors = vi.fn();
    map.on('error', errors);
    mountLayer();

    map.setStyle(basemap('openmaptiles', ['water', 'building', 'place']));

    expect(map.getLayersOrder()).toEqual(['water', 'building', 'place', ID]);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('server commands', () => {
  function mounted(options: Options = {}): { map: FakeMap; m: MountedHook } {
    const map = register();
    const m = mountLayer(options);
    return { map, m };
  }

  it('sets a paint property, a layout property, the filter and the data of its own layer only', () => {
    const { map, m } = mounted();
    const other = { layer_id: 'other' };

    m.pushFromServer('layer:set_paint_property', { ...other, property: 'circle-radius', value: 20 });
    m.pushFromServer('layer:set_paint_property', { layer_id: ID, property: 'circle-radius', value: 12 });
    m.pushFromServer('layer:set_layout_property', { layer_id: ID, property: 'visibility', value: 'none' });
    m.pushFromServer('layer:set_filter', { layer_id: ID, filter: ['has', 'name'] });
    m.pushFromServer('layer:set_data', { ...other, data: EMPTY });
    m.pushFromServer('layer:set_data', { layer_id: ID, data: DATA });

    expect(map.setPaintProperty).toHaveBeenCalledTimes(1);
    expect(map.setPaintProperty).toHaveBeenCalledWith(ID, 'circle-radius', 12);
    expect(map.setLayoutProperty).toHaveBeenCalledWith(ID, 'visibility', 'none');
    expect(map.setFilter).toHaveBeenCalledWith(ID, ['has', 'name']);
    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledTimes(1);
    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledWith(DATA);
    expect(map.getLayer(ID)).toMatchObject({
      paint: { 'circle-radius': 12 }, layout: { visibility: 'none' }, filter: ['has', 'name']
    });
  });

  it('keeps what a command set through a re-render that does not change it', () => {
    const { map, m } = mounted();
    m.pushFromServer('layer:set_paint_property', { layer_id: ID, property: 'circle-color', value: '#0000ff' });
    m.pushFromServer('layer:set_layout_property', { layer_id: ID, property: 'visibility', value: 'none' });
    m.pushFromServer('layer:set_filter', { layer_id: ID, filter: ['has', 'name'] });
    m.pushFromServer('layer:set_data', { layer_id: ID, data: DATA });

    rerender(m, { paint: { 'circle-radius': 9, 'circle-color': '#e55e5e' } });

    expect(map.getLayer(ID)).toMatchObject({
      paint: { 'circle-radius': 9, 'circle-color': '#0000ff' },
      layout: { visibility: 'none' },
      filter: ['has', 'name']
    });
    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: DATA });
  });

  it('lets a re-render that changes a commanded value win', () => {
    const { map, m } = mounted({ layout: { visibility: 'visible' } });
    m.pushFromServer('layer:set_paint_property', { layer_id: ID, property: 'circle-color', value: '#0000ff' });
    m.pushFromServer('layer:set_layout_property', { layer_id: ID, property: 'visibility', value: 'none' });
    m.pushFromServer('layer:set_filter', { layer_id: ID, filter: ['has', 'name'] });
    m.pushFromServer('layer:set_data', { layer_id: ID, data: DATA });

    rerender(m, {
      paint: { 'circle-radius': 6, 'circle-color': '#00ff00' },
      layout: {},
      filter: ['has', 'kind'],
      data: { ...EMPTY, features: [feature, feature] }
    });

    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-color': '#00ff00' }, filter: ['has', 'kind'] });
    expect(map.getLayer(ID).layout).toEqual({});
    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: { features: [feature, feature] } });
  });

  it('keeps what commands set through a style change', () => {
    const { map, m } = mounted();
    m.pushFromServer('layer:set_paint_property', { layer_id: ID, property: 'circle-color', value: '#0000ff' });
    m.pushFromServer('layer:set_layout_property', { layer_id: ID, property: 'visibility', value: 'none' });
    m.pushFromServer('layer:set_filter', { layer_id: ID, filter: ['has', 'name'] });
    m.pushFromServer('layer:set_data', { layer_id: ID, data: DATA });

    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    map.finishStyleLoad();

    expect(map.getLayer(ID)).toMatchObject({
      paint: { 'circle-color': '#0000ff' }, layout: { visibility: 'none' }, filter: ['has', 'name']
    });
    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: DATA });
  });

  it('resets a property commanded to null', () => {
    const { map, m } = mounted();

    m.pushFromServer('layer:set_paint_property', { layer_id: ID, property: 'circle-color', value: null });
    rerender(m, { data: DATA });

    expect(map.getLayer(ID).paint).toEqual({ 'circle-radius': 6 });
  });

  it('applies commands received before the layer is on the map once it is added', () => {
    const m = mountLayer();
    m.pushFromServer('layer:set_paint_property', { layer_id: ID, property: 'circle-color', value: '#0000ff' });
    m.pushFromServer('layer:set_data', { layer_id: ID, data: DATA });

    const map = register();

    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-color': '#0000ff' } });
    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ data: DATA });
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('layer:source_loaded (#20)', () => {
  const loaded = (m: MountedHook) => m.hook.pushEvent.mock.calls.filter(([name]: [string]) => name === 'layer:source_loaded');

  it('is pushed once, when its own source has loaded, whatever other sources report first', () => {
    const map = register();
    map.setTilesLoading(true);
    const m = mountLayer();
    expect(loaded(m)).toEqual([]);

    map.emit('sourcedata', { sourceId: 'basemap', isSourceLoaded: true });
    map.emit('sourcedata', { sourceId: SOURCE_ID, isSourceLoaded: false });
    expect(loaded(m)).toEqual([]);

    map.emit('sourcedata', { sourceId: SOURCE_ID, isSourceLoaded: true });
    map.emit('sourcedata', { sourceId: SOURCE_ID, isSourceLoaded: true });

    expect(loaded(m)).toEqual([['layer:source_loaded', { ...IDS, sourceId: SOURCE_ID }]]);
  });

  it.each([
    ['after', false, 1],
    ['before', true, 0]
  ])('leaves no listener when the hook is destroyed %s its source has loaded', (_when, tilesLoading, pushes) => {
    const map = register();
    map.setTilesLoading(tilesLoading);
    const m = mountLayer();
    expect(map.getSource(SOURCE_ID)).toBeDefined();
    expect(loaded(m)).toHaveLength(pushes);

    m.destroy();
    map.emit('sourcedata', { sourceId: SOURCE_ID, isSourceLoaded: true });

    expect(map.listenerKeys()).toEqual([]);
    expect(loaded(m)).toHaveLength(pushes);
  });
});

describe('click and hover events', () => {
  it('pushes the same payloads as before', () => {
    const map = register();
    const m = mountLayer();
    m.hook.pushEvent.mockClear();

    map.emit('click', ID, clickEvent);
    map.emit('click', ID, { features: [], lngLat: { toArray: () => [0, 0] }, point: { x: 0, y: 0 } });
    map.emit('mouseenter', ID, clickEvent);
    expect(map.getCanvas().style.cursor).toBe('pointer');
    map.emit('mouseleave', ID, {});
    expect(map.getCanvas().style.cursor).toBe('');

    expect(m.hook.pushEvent.mock.calls).toEqual([
      ['layer:feature_clicked', { ...IDS, feature, lngLat: [1, 2], point: [3, 4] }],
      ['layer:feature_mouseenter', { ...IDS, feature }],
      ['layer:feature_mouseleave', IDS]
    ]);
  });

  it('keeps one set of listeners through style changes and re-adds', () => {
    const map = register();
    const m = mountLayer();

    map.setStyle({ version: 8, sources: {}, layers: [] });
    rerender(m, { type: 'heatmap', paint: {} });
    rerender(m, { source: CLUSTERED });
    rerender(m);

    for (const type of ['click', 'mouseenter', 'mouseleave']) {
      expect(map.listenerCount(type, ID), type).toBe(1);
    }
  });
});

describe('destroyed()', () => {
  it('removes its layer, its source and every listener, and pushes nothing', () => {
    const map = register();
    const m = mountLayer();
    m.hook.pushEvent.mockClear();

    m.destroy();

    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.getSource(SOURCE_ID)).toBeUndefined();
    expect(map.listenerKeys()).toEqual([]);
    expect(m.hook.pushEvent).not.toHaveBeenCalled();
  });

  it('leaves its source until another layer using it is removed', () => {
    const map = register();
    const errors = vi.fn();
    map.on('error', errors);
    const m = mountLayer();
    map.addLayer({ id: 'labels', type: 'symbol', source: SOURCE_ID });

    m.destroy();
    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.getSource(SOURCE_ID)).toBeDefined();

    map.removeLayer('labels');
    map.emit('styledata', STYLEDATA);

    expect(map.getSource(SOURCE_ID)).toBeUndefined();
    expect(map.listenerKeys()).toEqual(['error']);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('a geojson layer whose ids are already on the map (#46)', () => {
  it('takes its source and layer over for updates, with one warning each, and leaves both on the map', () => {
    const map = register();
    map.addSource(SOURCE_ID, { type: 'geojson', data: EMPTY });
    map.addLayer({ id: ID, type: 'circle', source: SOURCE_ID });
    const source = map.getSource(SOURCE_ID);
    const layer = map.getLayer(ID);

    const m = mountLayer();
    rerender(m, { data: DATA, paint: { 'circle-radius': 9 } });

    expect(source.setData).toHaveBeenCalledWith(DATA);
    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 9 } });
    expect(warn.mock.calls).toEqual([
      [expect.stringContaining(`Source "${SOURCE_ID}" was already on map "map"`)],
      [expect.stringContaining(`Layer "${ID}" was already on map "map"`)]
    ]);

    m.destroy();

    expect(map.getSource(SOURCE_ID)).toBe(source);
    expect(map.getLayer(ID)).toBe(layer);
    expect(map.listenerKeys()).toEqual([]);
    expect(pushed(m)).toEqual([]);
  });

  it('removes its own layer and leaves the source it took over', () => {
    const map = register();
    map.addSource(SOURCE_ID, { type: 'geojson', data: EMPTY });
    const source = map.getSource(SOURCE_ID);
    const m = mountLayer();
    expect(map.getLayer(ID)).toBeDefined();

    m.destroy();

    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.getSource(SOURCE_ID)).toBe(source);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('a geojson layer in a LiveView', () => {
  // An attribute value as the component renders it, escaped.
  const escaped = (json: string) => json.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  // Its data-config with `events={:all}` (see withEvents), and its data-geojson (#47).
  const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore"></div>';
  const layer = (options: Options = {}) =>
    `<div id="${ID}" phx-hook="GeoJSONLayerHook" data-config="${escaped(JSON.stringify(withEvents(configWith(options))))}" ` +
    `data-geojson="${escaped(dataAttr(options.data))}" style="display: none;"></div>`;
  const fakeMap = () => MapManager.get('map') as unknown as FakeMap;

  it('is added when rendered before its map, follows re-renders and is removed with its element', () => {
    const lv = renderLiveView(layer() + MAP);
    const map = fakeMap();
    expect(map.getLayer(ID)).toMatchObject({ type: 'circle', source: SOURCE_ID });

    lv.render(layer({ data: DATA, paint: { 'circle-radius': 9 }, minzoom: 5 }) + MAP);

    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledWith(DATA);
    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 9 }, minzoom: 5 });
    expect(map.addLayer).toHaveBeenCalledTimes(1);

    lv.render(MAP);

    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.getSource(SOURCE_ID)).toBeUndefined();
    expect(lv.pushes).toEqual([['layer:source_loaded', { ...IDS, sourceId: SOURCE_ID }]]);
  });

  it('applies a patch that changes data-config only, data-geojson only, or both (#47)', () => {
    const lv = renderLiveView(MAP + layer({ data: DATA }));
    const map = fakeMap();
    const source = map.getSource(SOURCE_ID);

    lv.render(MAP + layer({ data: DATA, paint: { 'circle-radius': 9 } }));
    expect(source.setData).not.toHaveBeenCalled();
    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 9 } });
    const paintChanges = map.setPaintProperty.mock.calls.length;

    lv.render(MAP + layer({ data: EMPTY, paint: { 'circle-radius': 9 } }));
    expect(source.setData).toHaveBeenCalledWith(EMPTY);
    expect(map.setPaintProperty).toHaveBeenCalledTimes(paintChanges);

    lv.render(MAP + layer({ data: DATA, paint: { 'circle-radius': 12 } }));
    expect(source.setData).toHaveBeenLastCalledWith(DATA);
    expect(source.setData).toHaveBeenCalledTimes(2);
    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 12 } });
  });
});

describe('JS commands, in the browser (#22)', () => {
  /** What `GeoJSONLayer.<helper>(...)` renders into a `phx-click`: one dispatch op. */
  const dispatchOp = (event: string, detail: Record<string, unknown>) =>
    JSON.stringify([['dispatch', { event, to: `#${ID}`, detail }]]);

  const dispatch = (el: HTMLElement, event: string, detail: Record<string, unknown>) =>
    el.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));

  it('act on the layer and its source, as the server commands do, with no event to the server', () => {
    const map = register();
    const m = mountLayer();

    dispatch(m.el, 'maplibrex:layer_set_paint_property', { layer_id: ID, property: 'circle-radius', value: 12 });
    dispatch(m.el, 'maplibrex:layer_set_layout_property', { layer_id: ID, property: 'visibility', value: 'none' });
    dispatch(m.el, 'maplibrex:layer_set_filter', { layer_id: ID, filter: ['has', 'name'] });
    dispatch(m.el, 'maplibrex:layer_set_data', { layer_id: ID, data: DATA });

    expect(map.getLayer(ID)).toMatchObject({
      paint: { 'circle-radius': 12 }, layout: { visibility: 'none' }, filter: ['has', 'name']
    });
    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledWith(DATA);
    // Only the layer's own event.
    expect(pushed(m)).toEqual(['layer:source_loaded']);
  });

  it('keep what they set through a re-render that does not change it', () => {
    const map = register();
    const m = mountLayer();
    dispatch(m.el, 'maplibrex:layer_set_layout_property', { property: 'visibility', value: 'none' });

    rerender(m, { paint: { 'circle-radius': 9, 'circle-color': '#e55e5e' } });

    expect(map.getLayer(ID)).toMatchObject({ paint: { 'circle-radius': 9 }, layout: { visibility: 'none' } });
  });

  it('run from the ops the helpers render, through LiveView', () => {
    const view = renderLiveView(
      `<div id="map" phx-hook="MapHook"></div><div id="${ID}" phx-hook="GeoJSONLayerHook" data-config='${JSON.stringify(withEvents(configWith()))}' data-geojson='${dataAttr()}'></div><button id="hide">Hide</button>`
    );
    const map = MapManager.get('map') as unknown as FakeMap;

    view.execJS(
      document.getElementById('hide')!,
      dispatchOp('maplibrex:layer_set_layout_property', { layer_id: ID, property: 'visibility', value: 'none' })
    );

    expect(map.getLayer(ID).layout).toEqual({ visibility: 'none' });
    expect(view.pushes.map(([event]) => event)).toEqual(['layer:source_loaded']);
  });

  it('are not taken from events dispatched to elements inside the layer element', () => {
    const map = register();
    const m = mountLayer();
    const child = document.createElement('span');
    m.el.appendChild(child);

    dispatch(child, 'maplibrex:layer_set_paint_property', { property: 'circle-radius', value: 30 });

    expect(map.getLayer(ID).paint['circle-radius']).toBe(6);
  });

  it('stop with the layer: destroyed() removes every listener it added', () => {
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    const remove = vi.spyOn(HTMLElement.prototype, 'removeEventListener');
    const commands = (spy: typeof add) =>
      spy.mock.calls.filter(([type]) => String(type).startsWith('maplibrex:')).map(([type, listener]) => [type, listener]);
    register();
    const m = mountLayer();

    expect(commands(add).map(([type]) => type).sort()).toEqual([
      'maplibrex:layer_cluster_leaves',
      'maplibrex:layer_hover',
      'maplibrex:layer_remove_feature_state',
      'maplibrex:layer_set_data',
      'maplibrex:layer_set_feature_state',
      'maplibrex:layer_set_filter',
      'maplibrex:layer_set_layout_property',
      'maplibrex:layer_set_paint_property',
      'maplibrex:layer_unhover'
    ]);
    m.destroy();
    expect(commands(remove)).toEqual(commands(add));
  });
});
