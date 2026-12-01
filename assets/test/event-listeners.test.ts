/**
 * A map listener whose only job is to push an event is attached only while
 * the component asks for that event (#45), and follows a new `events` list
 * from a patch:
 *
 * - a layer's click listener, for `layer:feature_clicked`, and its hover
 *   listeners (`mouseenter`, `mouseleave`) while it asks for any feature
 *   event: they also show the pointer cursor over the features it reports
 *   (test/layer-cursor.test.ts). MapLibre runs a layer's hover listeners on
 *   every pointer move;
 * - a source's `sourcedata` and `sourcedataloading` listeners, for
 *   `source:data`, which MapLibre fires for every tile of every source, and
 *   its `error` listener, for `source:error`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CircleLayerHook, GeoJSONLayerHook, HeatmapLayerHook, VectorTileSourceHook } from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const GEOJSON = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
const feature = { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } };
const interaction = { features: [feature], lngLat: { lng: 1, lat: 2, toArray: () => [1, 2] }, point: { x: 3, y: 4 } };

/** The layer listeners attached for `layerId`, by type. */
function layerListeners(map: FakeMap, layerId: string): Record<string, number> {
  return Object.fromEntries(['click', 'mouseenter', 'mouseleave'].map((type) => [type, map.listenerCount(type, layerId)]));
}

const pushed = (m: MountedHook): string[] => m.hook.pushEvent.mock.calls.map(([event]: [string]) => event);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('a layer attaches its feature listeners only for the feature events it asks for (#45)', () => {
  const NONE = { click: 0, mouseenter: 0, mouseleave: 0 };
  const HOVER = { click: 0, mouseenter: 1, mouseleave: 1 };
  const ALL = { click: 1, mouseenter: 1, mouseleave: 1 };

  function mountLayer(hook: unknown, events: unknown): { map: FakeMap; m: MountedHook; config: Record<string, unknown> } {
    const map = registerMap('map');
    map.addSource('src', GEOJSON);
    const config = { id: 'lyr', mapId: 'map', sourceId: 'src', paint: {}, events };
    return { map, m: mountHook(hook, config), config };
  }

  it.each([
    ['no events', [], NONE],
    ['only layer:added', ['layer:added', 'layer:removed'], NONE],
    ['layer:feature_clicked', ['layer:feature_clicked'], ALL],
    ['layer:feature_mouseenter', ['layer:feature_mouseenter'], HOVER],
    ['layer:feature_mouseleave', ['layer:feature_mouseleave'], HOVER],
    ['all', 'all', ALL]
  ])('with %s', (_name, events, expected) => {
    const { map } = mountLayer(CircleLayerHook, events);

    expect(layerListeners(map, 'lyr')).toEqual(expected);
  });

  it('follows a new events list from a patch, and pushes what it now asks for', () => {
    const { map, m, config } = mountLayer(CircleLayerHook, []);

    m.update({ ...config, events: ['layer:feature_mouseenter'] });
    expect(layerListeners(map, 'lyr')).toEqual(HOVER);
    map.emit('mouseenter', 'lyr', interaction);

    m.update({ ...config, events: ['layer:feature_clicked', 'layer:feature_mouseenter'] });
    expect(layerListeners(map, 'lyr')).toEqual(ALL);
    map.emit('click', 'lyr', interaction);

    m.update({ ...config, events: [] });
    expect(layerListeners(map, 'lyr')).toEqual(NONE);
    map.emit('click', 'lyr', interaction);

    expect(pushed(m)).toEqual(['layer:feature_mouseenter', 'layer:feature_clicked']);
    expect(map.getLayer('lyr')).toBeDefined();
  });

  it('a patch that leaves the list as it is attaches nothing again', () => {
    const { map, m, config } = mountLayer(CircleLayerHook, 'all');
    const on = vi.spyOn(map, 'on');

    m.update({ ...config, paint: { 'circle-radius': 4 } });

    expect(on).not.toHaveBeenCalledWith('click', 'lyr', expect.anything());
    expect(layerListeners(map, 'lyr')).toEqual(ALL);
  });

  it('gets the listeners of its latest list when it is added after the patch', () => {
    const config = { id: 'lyr', mapId: 'map', sourceId: 'src', paint: {}, events: [] };
    const m = mountHook(CircleLayerHook, config);
    m.update({ ...config, events: ['layer:feature_clicked'] });

    const map = registerMap('map');
    map.addSource('src', GEOJSON);
    map.emit('sourcedata', { sourceId: 'src', isSourceLoaded: true });

    expect(map.getLayer('lyr')).toBeDefined();
    expect(layerListeners(map, 'lyr')).toEqual(ALL);
  });

  it('detaches them all when it is removed', () => {
    const { map, m } = mountLayer(CircleLayerHook, 'all');

    m.destroy();

    expect(layerListeners(map, 'lyr')).toEqual(NONE);
  });

  it('a layer that reports no features attaches none, whatever it asks for', () => {
    const { map } = mountLayer(HeatmapLayerHook, 'all');

    expect(layerListeners(map, 'lyr')).toEqual(NONE);
  });

  it('a GeoJSON layer does the same', () => {
    const map = registerMap('map');
    const config = {
      id: 'points',
      mapId: 'map',
      source: GEOJSON,
      layer: { id: 'points', type: 'circle', source: 'points-source' },
      events: []
    };
    const m = mountHook(GeoJSONLayerHook, config);
    expect(layerListeners(map, 'points')).toEqual(NONE);

    m.update({ ...config, events: ['layer:feature_clicked'] });
    expect(layerListeners(map, 'points')).toEqual(ALL);
    map.emit('click', 'points', interaction);

    m.update({ ...config, events: ['layer:source_loaded'] });
    expect(layerListeners(map, 'points')).toEqual(NONE);
    expect(pushed(m)).toEqual(['layer:feature_clicked']);
  });
});

describe('a source attaches its map listeners only for the source events it asks for (#45)', () => {
  const TYPES = ['sourcedata', 'sourcedataloading', 'error'];

  /** The map listeners of each type attached while a vector tile source with `events` is on `map`. */
  function mountSource(events: unknown): { map: FakeMap; m: MountedHook; config: Record<string, unknown> } {
    const map = registerMap('map');
    const config = { id: 'src', mapId: 'map', url: 'https://tiles.example.com/a.json', events };
    const m = mountHook(VectorTileSourceHook, config);
    return { map, m, config };
  }

  const counts = (map: FakeMap) => Object.fromEntries(TYPES.map((type) => [type, map.listenerCount(type)]));

  /** The listeners the source attaches beyond those a source given no events leaves on the map. */
  function added(map: FakeMap, base: Record<string, number>): Record<string, number> {
    const now = counts(map);
    return Object.fromEntries(TYPES.map((type) => [type, now[type] - base[type]]));
  }

  let base: Record<string, number>;

  beforeEach(() => {
    const { map, m } = mountSource([]);
    expect(map.getSource('src')).toBeDefined();
    base = counts(map);
    m.destroy();
    resetEnvironment();
  });

  it.each([
    ['source:data', ['source:data'], { sourcedata: 1, sourcedataloading: 1, error: 0 }],
    ['source:error', ['source:error'], { sourcedata: 0, sourcedataloading: 0, error: 1 }],
    ['source:added and source:removed', ['source:added', 'source:removed'], { sourcedata: 0, sourcedataloading: 0, error: 0 }],
    ['all', 'all', { sourcedata: 1, sourcedataloading: 1, error: 1 }]
  ])('with %s', (_name, events, expected) => {
    const { map } = mountSource(events);

    expect(added(map, base)).toEqual(expected);
  });

  it('a source given no events leaves no listener of these types of its own', () => {
    const { map } = mountSource([]);
    const on = vi.spyOn(map, 'on');

    map.emit('sourcedataloading', { sourceId: 'src', dataType: 'source' });

    expect(on).not.toHaveBeenCalled();
    expect(map.listenerCount('sourcedataloading')).toBe(0);
  });

  it('follows a new events list from a patch, without replacing the source, and pushes what it now asks for', () => {
    const { map, m, config } = mountSource([]);
    const source = map.getSource('src');

    m.update({ ...config, events: ['source:data'] });
    expect(added(map, base)).toEqual({ sourcedata: 1, sourcedataloading: 1, error: 0 });
    map.emit('sourcedataloading', { sourceId: 'src', dataType: 'source' });

    m.update({ ...config, events: ['source:error'] });
    expect(added(map, base)).toEqual({ sourcedata: 0, sourcedataloading: 0, error: 1 });
    map.emit('sourcedataloading', { sourceId: 'src', dataType: 'source' });
    map.emit('error', { sourceId: 'src', error: new Error('Tile failed') });

    expect(map.getSource('src')).toBe(source);
    expect(pushed(m)).toEqual(['source:data', 'source:error']);
  });

  it('detaches them when it is removed', () => {
    const { map, m } = mountSource('all');

    m.destroy();

    expect(added(map, base)).toEqual({ sourcedata: 0, sourcedataloading: 0, error: 0 });
  });
});
