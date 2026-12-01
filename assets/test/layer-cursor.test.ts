/**
 * The cursor a layer shows over the canvas while the pointer is on its
 * features: the pointer while the layer asks for a `layer:feature_*` event.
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
import { CircleLayerHook, FillLayerHook, GeoJSONLayerHook } from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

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
