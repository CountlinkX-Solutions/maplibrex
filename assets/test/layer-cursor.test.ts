/**
 * The cursor a layer shows over the canvas while the pointer is on its
 * features: the one its component's `cursor` attribute gives (#114), which
 * needs no event and pushes nothing; without it, the pointer while the layer
 * asks for a `layer:feature_*` event, as in 0.4.0.
 *
 * The layers on one map share the canvas, so each layer only says that it
 * wants its cursor, and the canvas shows the cursor of the layer the pointer
 * entered last among those that want one (core/canvas-cursor.ts). Once none
 * does, the canvas gets back the cursor it had before the first: a layer the
 * pointer leaves, a layer removed from under the pointer, or a layer that
 * stops asking for its events under the pointer gives back the cursor it
 * showed, and leaves the one another layer still wants.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import {
  CircleLayerHook,
  FillExtrusionLayerHook,
  FillLayerHook,
  GeoJSONLayerHook,
  HeatmapLayerHook,
  HillshadeLayerHook,
  LineLayerHook,
  RasterLayerHook,
  SymbolLayerHook
} from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment } from './helpers';

const GEOJSON = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
const feature = { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } };
const interaction = { features: [feature], lngLat: { lng: 1, lat: 2, toArray: () => [1, 2] }, point: { x: 3, y: 4 } };

/** The `data-config` of a layer component with a fixed type, with `extra`. */
function layerConfig(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, mapId: 'map', sourceId: 'src', paint: {}, layout: {}, events: [], ...extra };
}

/** The `data-config` of `<.geojson_layer>` drawing circles, with `extra`. */
function geojsonConfig(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    mapId: 'map',
    source: GEOJSON,
    layer: { id, type: 'circle', source: `${id}-source` },
    events: [],
    ...extra
  };
}

/** A registered map with the source the fixed-type layers read from. */
function mapWithSource(): FakeMap {
  const map = registerMap('map');
  map.addSource('src', GEOJSON);
  return map;
}

const cursor = (map: FakeMap): string => map.getCanvas().style.cursor;

/** The pointer enters the features of layer `id`, or leaves them. */
const enter = (map: FakeMap, id: string) => map.emit('mouseenter', id, interaction);
const leave = (map: FakeMap, id: string) => map.emit('mouseleave', id, {});

const CLICKS = { events: ['layer:feature_clicked'] };

/** The click and hover listeners attached for layer `id`, by type. */
function listeners(map: FakeMap, id: string): Record<string, number> {
  return Object.fromEntries(['click', 'mouseenter', 'mouseleave'].map((type) => [type, map.listenerCount(type, id)]));
}

const NONE = { click: 0, mouseenter: 0, mouseleave: 0 };
const HOVER = { click: 0, mouseenter: 1, mouseleave: 1 };
const ALL = { click: 1, mouseenter: 1, mouseleave: 1 };

/** The components with a `cursor` attribute: the layers whose features MapLibre reports. */
const WITH_CURSOR: [string, unknown, typeof layerConfig][] = [
  ['CircleLayerHook', CircleLayerHook, layerConfig],
  ['LineLayerHook', LineLayerHook, layerConfig],
  ['FillLayerHook', FillLayerHook, layerConfig],
  ['SymbolLayerHook', SymbolLayerHook, layerConfig],
  ['FillExtrusionLayerHook', FillExtrusionLayerHook, layerConfig],
  ['GeoJSONLayerHook', GeoJSONLayerHook, geojsonConfig]
];

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('layers that ask for a feature event share the canvas cursor', () => {
  let map: FakeMap;

  beforeEach(() => {
    map = mapWithSource();
    mountHook(CircleLayerHook, layerConfig('a', CLICKS));
    mountHook(GeoJSONLayerHook, geojsonConfig('b', CLICKS));
  });

  it('one layer the pointer leaves keeps the pointer while it is still on the features of another', () => {
    enter(map, 'a');
    enter(map, 'b');
    leave(map, 'a');
    expect(cursor(map)).toBe('pointer');

    leave(map, 'b');
    expect(cursor(map)).toBe('');
  });

  it('the pointer moving from one layer onto the next keeps the pointer, whichever listener MapLibre runs first', () => {
    enter(map, 'a');
    // One pointer move: the next layer's mouseenter, then the first one's mouseleave.
    enter(map, 'b');
    leave(map, 'a');
    expect(cursor(map)).toBe('pointer');

    // And the other way round.
    leave(map, 'b');
    enter(map, 'a');
    expect(cursor(map)).toBe('pointer');
  });
});

describe('a layer gives the cursor back', () => {
  it('when it is removed while the pointer is on its features', () => {
    const map = mapWithSource();
    const m = mountHook(FillLayerHook, layerConfig('a', CLICKS));
    enter(map, 'a');

    m.destroy();

    expect(cursor(map)).toBe('');
  });

  it('and leaves the cursor of another layer the pointer is still on', () => {
    const map = mapWithSource();
    const a = mountHook(FillLayerHook, layerConfig('a', CLICKS));
    mountHook(CircleLayerHook, layerConfig('b', CLICKS));
    enter(map, 'a');
    enter(map, 'b');

    a.destroy();
    expect(cursor(map)).toBe('pointer');

    leave(map, 'b');
    expect(cursor(map)).toBe('');
  });

  it.each([
    ['a layer with a fixed type', CircleLayerHook, layerConfig],
    ['a GeoJSON layer', GeoJSONLayerHook, geojsonConfig]
  ])('when %s stops asking for feature events while the pointer is on its features', (_name, hook, config) => {
    const map = mapWithSource();
    const m: MountedHook = mountHook(hook, config('a', CLICKS));
    enter(map, 'a');

    m.update(config('a', { events: [] }));

    expect(cursor(map)).toBe('');
    expect(map.listenerCount('mouseenter', 'a')).toBe(0);
  });

  it('as the canvas had it before: a cursor the application set comes back', () => {
    const map = mapWithSource();
    mountHook(CircleLayerHook, layerConfig('a', CLICKS));
    map.getCanvas().style.cursor = 'crosshair';

    enter(map, 'a');
    expect(cursor(map)).toBe('pointer');
    leave(map, 'a');

    expect(cursor(map)).toBe('crosshair');
  });
});

describe('a layer given a cursor (#114)', () => {
  it.each(WITH_CURSOR)('%s with no events shows it over its features and pushes nothing', (_name, hook, config) => {
    const map = mapWithSource();
    const m = mountHook(hook, config('lyr', { cursor: 'pointer' }));
    expect(listeners(map, 'lyr')).toEqual(HOVER);

    enter(map, 'lyr');
    expect(cursor(map)).toBe('pointer');
    map.emit('click', 'lyr', interaction);
    leave(map, 'lyr');
    expect(cursor(map)).toBe('');
    m.destroy();

    // Every push goes through core/push.ts, which calls the hook's pushEvent (test/push-gate.test.ts).
    expect(m.hook.pushEvent).not.toHaveBeenCalled();
  });

  it('shows any CSS cursor as given, each layer its own', () => {
    const map = mapWithSource();
    mountHook(CircleLayerHook, layerConfig('a', { cursor: 'crosshair' }));
    mountHook(GeoJSONLayerHook, geojsonConfig('b', { cursor: 'help' }));

    enter(map, 'a');
    expect(cursor(map)).toBe('crosshair');
    // Features that overlap: the layer the pointer entered last shows its cursor.
    enter(map, 'b');
    expect(cursor(map)).toBe('help');
    leave(map, 'b');
    expect(cursor(map)).toBe('crosshair');
    leave(map, 'a');
    expect(cursor(map)).toBe('');
  });

  it.each(WITH_CURSOR)('%s asking for a feature event shows its cursor instead of the pointer, and pushes that event', (_name, hook, config) => {
    const map = mapWithSource();
    const m = mountHook(hook, config('lyr', { cursor: 'help', events: ['layer:feature_mouseenter'] }));
    expect(listeners(map, 'lyr')).toEqual(HOVER);

    enter(map, 'lyr');
    expect(cursor(map)).toBe('help');

    expect(m.hook.pushEvent.mock.calls.map(([event]: [string]) => event)).toEqual(['layer:feature_mouseenter']);
  });

  it.each(WITH_CURSOR)('%s without one is as in 0.4.0: no cursor without a feature event, the pointer with one', (_name, hook, config) => {
    const map = mapWithSource();
    mountHook(hook, config('quiet'));
    mountHook(hook, config('clicked', CLICKS));

    expect(listeners(map, 'quiet')).toEqual(NONE);
    expect(listeners(map, 'clicked')).toEqual(ALL);
    enter(map, 'clicked');
    expect(cursor(map)).toBe('pointer');
  });

  it.each([
    ['an empty string', ''],
    ['a number', 42],
    ['null', null]
  ])('counts a cursor that is %s as none', (_name, value) => {
    const map = mapWithSource();
    mountHook(CircleLayerHook, layerConfig('quiet', { cursor: value }));
    mountHook(CircleLayerHook, layerConfig('clicked', { cursor: value, ...CLICKS }));

    expect(listeners(map, 'quiet')).toEqual(NONE);
    enter(map, 'clicked');
    expect(cursor(map)).toBe('pointer');
  });

  it.each([
    ['HeatmapLayerHook', HeatmapLayerHook],
    ['HillshadeLayerHook', HillshadeLayerHook],
    ['RasterLayerHook', RasterLayerHook]
  ])('a layer whose features are not reported, %s, attaches no listener for one', (_name, hook) => {
    const map = mapWithSource();
    mountHook(hook, layerConfig('lyr', { cursor: 'pointer' }));

    expect(listeners(map, 'lyr')).toEqual(NONE);
  });
});

describe('a patch to the cursor', () => {
  it.each(WITH_CURSOR)('%s: one that removes it gives the cursor back and detaches the listeners it needed', (_name, hook, config) => {
    const map = mapWithSource();
    const m = mountHook(hook, config('lyr', { cursor: 'pointer' }));
    enter(map, 'lyr');

    m.update(config('lyr'));

    expect(cursor(map)).toBe('');
    expect(listeners(map, 'lyr')).toEqual(NONE);
  });

  it.each(WITH_CURSOR)('%s: one that changes it gives the old cursor back, and the pointer over the features shows the new one', (_name, hook, config) => {
    const map = mapWithSource();
    const m = mountHook(hook, config('lyr', { cursor: 'pointer' }));
    enter(map, 'lyr');

    m.update(config('lyr', { cursor: 'help' }));
    expect(cursor(map)).toBe('');
    expect(listeners(map, 'lyr')).toEqual(HOVER);

    // MapLibre's new mouseenter listener fires at the next pointer move over the features.
    enter(map, 'lyr');
    expect(cursor(map)).toBe('help');
  });

  it.each(WITH_CURSOR)('%s: one that removes it while a feature event is asked for goes back to the pointer', (_name, hook, config) => {
    const map = mapWithSource();
    const m = mountHook(hook, config('lyr', { cursor: 'help', ...CLICKS }));
    enter(map, 'lyr');

    m.update(config('lyr', CLICKS));
    expect(cursor(map)).toBe('');

    enter(map, 'lyr');
    expect(cursor(map)).toBe('pointer');
  });

  it.each(WITH_CURSOR)('%s: one that adds it attaches the hover listeners', (_name, hook, config) => {
    const map = mapWithSource();
    const m = mountHook(hook, config('lyr'));

    m.update(config('lyr', { cursor: 'pointer' }));

    expect(listeners(map, 'lyr')).toEqual(HOVER);
    enter(map, 'lyr');
    expect(cursor(map)).toBe('pointer');
  });

  it.each(WITH_CURSOR)('%s: one that leaves it as it is attaches nothing again', (_name, hook, config) => {
    const map = mapWithSource();
    const m = mountHook(hook, config('lyr', { cursor: 'pointer' }));
    enter(map, 'lyr');
    const on = vi.spyOn(map, 'on');

    m.update(config('lyr', { cursor: 'pointer', minZoom: 3 }));

    expect(on).not.toHaveBeenCalledWith('mouseenter', 'lyr', expect.anything());
    expect(cursor(map)).toBe('pointer');
  });
});

describe('a layer given a cursor keeps it', () => {
  it.each(WITH_CURSOR)('%s: through style changes, as its other listeners', (_name, hook, config) => {
    const map = mapWithSource();
    mountHook(hook, config('lyr', { cursor: 'pointer' }));

    map.setStyle({ version: 8, sources: { src: GEOJSON }, layers: [] });
    map.setStyle({ version: 8, sources: { src: GEOJSON }, layers: [] }, { diff: false });
    map.finishStyleLoad();

    expect(map.getLayer('lyr')).toBeDefined();
    expect(listeners(map, 'lyr')).toEqual(HOVER);
    enter(map, 'lyr');
    expect(cursor(map)).toBe('pointer');
  });

  it.each(WITH_CURSOR)('%s: on the map rendered again under the same id (#82)', (_name, hook, config) => {
    const first = mapWithSource();
    mountHook(hook, config('lyr', { cursor: 'pointer' }));
    enter(first, 'lyr');

    // What the map hook's destroyed() does, then the new element's mounted().
    MapManager.unregister('map', first as never);
    first.remove();
    const next = mapWithSource();

    expect(listeners(first, 'lyr')).toEqual(NONE);
    expect(cursor(first)).toBe('');
    expect(listeners(next, 'lyr')).toEqual(HOVER);
    expect(cursor(next)).toBe('');
    enter(next, 'lyr');
    expect(cursor(next)).toBe('pointer');
    leave(next, 'lyr');
    expect(cursor(next)).toBe('');
  });
});

describe('the cursor in a LiveView', () => {
  const attr = (config: Record<string, unknown>) => JSON.stringify(config).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const MAP = '<div id="m" phx-hook="MapHook" phx-update="ignore"></div>';

  /** What `<.geojson_layer id="parcels" map_id="m" type="fill" ...>` renders, with `extra` in its config. */
  function parcels(extra: Record<string, unknown> = {}): string {
    const config = {
      id: 'parcels',
      mapId: 'm',
      source: { type: 'geojson', generateId: false },
      layer: { id: 'parcels', type: 'fill', source: 'parcels-source', paint: {}, layout: {} },
      beforeId: null,
      events: [],
      ...extra
    };
    const data = attr({ type: 'FeatureCollection', features: [] });
    return `<div id="parcels" phx-hook="GeoJSONLayerHook" data-config="${attr(config)}" data-geojson="${data}" style="display: none;"></div>`;
  }

  it('follows re-renders that add, change and remove it, and pushes nothing', () => {
    const lv = renderLiveView(MAP + parcels({ cursor: 'pointer' }));
    const map = MapManager.get('m') as unknown as FakeMap;
    expect(listeners(map, 'parcels')).toEqual(HOVER);
    enter(map, 'parcels');
    expect(cursor(map)).toBe('pointer');

    lv.render(MAP + parcels({ cursor: 'help' }));
    expect(cursor(map)).toBe('');
    enter(map, 'parcels');
    expect(cursor(map)).toBe('help');

    lv.render(MAP + parcels());
    expect(cursor(map)).toBe('');
    expect(listeners(map, 'parcels')).toEqual(NONE);

    lv.render(MAP + parcels({ cursor: 'pointer' }));
    enter(map, 'parcels');
    expect(cursor(map)).toBe('pointer');

    lv.render(MAP);
    expect(cursor(map)).toBe('');
    expect(lv.pushes).toEqual([]);
  });
});
