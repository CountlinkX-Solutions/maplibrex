/**
 * Feature state is the application's (guides/javascript-api.md, #101): no
 * component sets it or puts it back. MapLibre keeps it with the source (see
 * "FakeMap feature state" in maplibre-gl-mock.test.ts), so it lasts as long
 * as the source object a component keeps on the map, and is gone whenever
 * that source is added again. These tests pin when that happens, with the
 * source of a geojson_layer, `<id>-source`:
 *
 * - new data goes to the same source (`setData`, or `updateData` for
 *   features with ids, #137): the state stays;
 * - a style change, diffed in or rebuilt: the style the map takes is the one
 *   asked for (core/style-change.ts passes it to MapLibre as it is), which
 *   does not have the component's source, so MapLibre removes it and the
 *   component adds it again, without the state;
 * - a change the source cannot take in place replaces it;
 * - a map rendered again under its id is a new map.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const ID = 'quakes';
const SOURCE = 'quakes-source';
const QUAKE = { source: SOURCE, id: 1 };
const SELECTED = { selected: true };

const point = (id: number) => ({ type: 'Feature', id, properties: {}, geometry: { type: 'Point', coordinates: [id, id] } });
const DATA = { type: 'FeatureCollection', features: [point(1), point(2)] };
const EMPTY_DATA = { type: 'FeatureCollection', features: [] };
const BASEMAP = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] };

/** The `data-config` the geojson_layer component renders, with `source` options. */
const config = (source: Record<string, unknown> = {}) => ({
  id: ID,
  mapId: 'map',
  source: { type: 'geojson', generateId: false, ...source },
  layer: { id: ID, type: 'circle', source: SOURCE, paint: {}, layout: {} },
  beforeId: null
});

function mountLayer(data: unknown = DATA, source: Record<string, unknown> = {}): MountedHook {
  return mountHook(GeoJSONLayerHook, config(source), '', { attributes: { 'data-geojson': JSON.stringify(data) } });
}

/** The map with the layer on it, and a feature of its source selected. */
function selectedOnMap(source: Record<string, unknown> = {}): { map: FakeMap; m: MountedHook } {
  const map = registerMap('map');
  const m = mountLayer(DATA, source);
  map.setFeatureState(QUAKE, SELECTED);
  expect(map.getFeatureState(QUAKE)).toEqual(SELECTED);
  return { map, m };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe("feature state on a geojson_layer's source", () => {
  it('stays through new data, which goes to the same source: what changed, by id (#137)', () => {
    const { map, m } = selectedOnMap();
    const source = map.getSource(SOURCE);

    m.update(config(), (el) => el.setAttribute('data-geojson', JSON.stringify({ ...DATA, features: [point(1)] })));

    expect(source.updateData).toHaveBeenCalledTimes(1);
    expect(map.getSource(SOURCE)).toBe(source);
    expect(map.getFeatureState(QUAKE)).toEqual(SELECTED);
  });

  it('stays through new data without ids, which goes whole to the same source', () => {
    const { map, m } = selectedOnMap();
    const source = map.getSource(SOURCE);
    const { id: _id, ...unnamed } = point(1);

    m.update(config(), (el) => el.setAttribute('data-geojson', JSON.stringify({ ...DATA, features: [unnamed] })));

    expect(source.setData).toHaveBeenCalledTimes(1);
    expect(map.getSource(SOURCE)).toBe(source);
    expect(map.getFeatureState(QUAKE)).toEqual(SELECTED);
  });

  it('is gone after a style change diffed in: the source is back, without it', () => {
    const { map } = selectedOnMap();
    const source = map.getSource(SOURCE);

    changeStyle(map as never, BASEMAP as never);

    expect(map.getSource(SOURCE)).toBeDefined();
    expect(map.getSource(SOURCE)).not.toBe(source);
    expect(map.getLayer(ID)).toBeDefined();
    expect(map.getFeatureState(QUAKE)).toEqual({});
  });

  it('is gone after a style rebuilt from scratch', () => {
    const { map } = selectedOnMap();

    map.setStyle(BASEMAP as never, { diff: false });
    map.finishStyleLoad();

    expect(map.getSource(SOURCE)).toBeDefined();
    expect(map.getFeatureState(QUAKE)).toEqual({});
  });

  it('is gone when a change the source cannot take in place replaces it', () => {
    const clustered = { cluster: true, clusterMaxZoom: 14, clusterRadius: 50 };
    const { map, m } = selectedOnMap(clustered);
    const source = map.getSource(SOURCE);

    // Turning clustering off replaces the source (GeoJSONLayerHook).
    m.update(config());

    expect(map.getSource(SOURCE)).not.toBe(source);
    expect(map.getFeatureState(QUAKE)).toEqual({});
  });

  it('keyed by a promoted property, stays through new data and is gone when promote_id changes (#108)', () => {
    const parcel = { source: SOURCE, id: '0b0c4e2a' };
    const map = registerMap('map');
    const m = mountLayer(DATA, { promoteId: 'uuid' });
    map.setFeatureState(parcel, SELECTED);
    const source = map.getSource(SOURCE);

    m.update(config({ promoteId: 'uuid' }), (el) => el.setAttribute('data-geojson', JSON.stringify(EMPTY_DATA)));
    expect(map.getSource(SOURCE)).toBe(source);
    expect(map.getFeatureState(parcel)).toEqual(SELECTED);

    m.update(config({ promoteId: 'code' }));
    expect(map.getSource(SOURCE)).not.toBe(source);
    expect(map.getFeatureState(parcel)).toEqual({});
  });

  it('is not on a map rendered again under its id', () => {
    const { map } = selectedOnMap();

    // As MapHook does when its element goes, then a new one comes.
    MapManager.unregister('map', map as never);
    map.remove();
    const next = registerMap('map');

    expect(next.getSource(SOURCE)).toBeDefined();
    expect(next.getFeatureState(QUAKE)).toEqual({});
  });
});
