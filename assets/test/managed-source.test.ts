/**
 * The pure helper behind `ManagedSource`'s updates, and what it offers for
 * writes of a component's own (#137). The lifecycle itself is covered
 * through the source hooks in source-lifecycle.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type InPlaceUpdates, ManagedSource, type SourceSpec, diffSource } from '../js/maplibrex/core/managed-source';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { registerMap, resetEnvironment } from './helpers';

const setUrl = { method: 'setUrl', args: (spec: SourceSpec) => [spec.url] };
const setTiles = { method: 'setTiles', args: (spec: SourceSpec) => [spec.tiles] };
const setClusterOptions = { method: 'setClusterOptions', args: (spec: SourceSpec) => [{ cluster: spec.cluster }] };
const IN_PLACE: InPlaceUpdates = {
  url: setUrl,
  tiles: setTiles,
  cluster: setClusterOptions,
  clusterRadius: setClusterOptions
};

const current: SourceSpec = { type: 'vector', url: 'a.json', minzoom: 0, cluster: true, clusterRadius: 50 };

describe('diffSource', () => {
  it('lists the in-place update of each changed key that has one', () => {
    expect(diffSource(current, { ...current, url: 'b.json', tiles: ['t/{z}/{x}/{y}'] }, IN_PLACE)).toEqual([setUrl, setTiles]);
  });

  it('lists an update shared by several changed keys once', () => {
    expect(diffSource(current, { ...current, cluster: false, clusterRadius: 30 }, IN_PLACE)).toEqual([setClusterOptions]);
  });

  it('finds nothing to change between equal specifications, whatever their key order', () => {
    const reordered: SourceSpec = { clusterRadius: 50, cluster: true, minzoom: 0, url: 'a.json', type: 'vector' };

    expect(diffSource(current, reordered, IN_PLACE)).toEqual([]);
    expect(diffSource(current, { ...current })).toEqual([]);
  });

  it.each([
    ['the type', { type: 'raster' }],
    ['a key without an in-place update', { minzoom: 2 }],
    ['a key that is no longer set, even one with an update', { url: undefined }]
  ])('asks for a new source when %s changes', (_what, change) => {
    expect(diffSource(current, { ...current, ...change }, IN_PLACE)).toBeNull();
  });
});

/**
 * What GeoJSONLayerHook needs to send a source only what changed in its data
 * (#137): an in-place update that applies itself, word of each time the
 * source is put on the map, and the source object to write to apart from
 * `update()`.
 */
describe('ManagedSource, for writes of its own', () => {
  afterEach(resetEnvironment);

  const DATA = { type: 'FeatureCollection', features: [] };
  const spec = (data: unknown = DATA): SourceSpec => ({ type: 'geojson', data });

  it('applies a change whose in-place update has an apply of its own with it, given the source and the new specification', () => {
    const map = registerMap('map');
    const apply = vi.fn();
    const source = new ManagedSource('map', 's', spec(), {
      inPlace: { data: { method: 'setData', args: (next) => [next.data], apply } }
    });
    const next = spec({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: null, properties: {} }] });

    source.update(next);

    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(map.getSource('s'), next);
    expect(map.getSource('s').setData).not.toHaveBeenCalled();
  });

  it('says each time it puts its source on the map, and on which map: added, replaced, put back after a style change', () => {
    const map = registerMap('map');
    const onAdd = vi.fn();
    const source = new ManagedSource('map', 's', spec(), {
      onAdd,
      inPlace: { data: { method: 'setData', args: (next) => [next.data] } }
    });
    expect(onAdd).toHaveBeenLastCalledWith(map.getSource('s'), spec(), map);

    const replaced = { ...spec(), promoteId: 'uuid' };
    source.update(replaced);
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(onAdd).toHaveBeenLastCalledWith(map.getSource('s'), replaced, map);

    map.setStyle({ version: 8, sources: {}, layers: [] });
    expect(onAdd).toHaveBeenCalledTimes(3);
    expect(onAdd).toHaveBeenLastCalledWith(map.getSource('s'), replaced, map);

    // Changed in place: the same source object.
    source.update({ ...replaced, data: 'https://example.com/data.geojson' });
    expect(onAdd).toHaveBeenCalledTimes(3);
  });

  it('gives its own source object to write to, only while that is on the map and no style change is in progress', () => {
    const map = registerMap('map');
    const source = new ManagedSource('map', 's', spec());

    expect(source.ownSource()).toBe(map.getSource('s'));

    changeStyle(map as never, 'https://example.com/style.json');
    expect(source.ownSource()).toBeUndefined();
    map.respondToStyleRequest();
    expect(source.ownSource()).toBe(map.getSource('s'));

    source.destroy();
    expect(source.ownSource()).toBeUndefined();
  });

  it('gives no source object before its map is there, nor one it took over', () => {
    const waiting = new ManagedSource('later', 's', spec());
    expect(waiting.ownSource()).toBeUndefined();

    const map = registerMap('map');
    map.addSource('s', spec());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const takenOver = new ManagedSource('map', 's', spec());

    expect(map.getSource('s')).toBeDefined();
    expect(takenOver.ownSource()).toBeUndefined();
  });
});
