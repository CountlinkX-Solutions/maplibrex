/**
 * `<.geojson_layer>` sends its source only what changed in its data (#137).
 *
 * When `data` changes and the features of both the data on the source and
 * the new data have ids of their own (their `id`, or the property
 * `promote_id` names), the hook gives the source the difference with
 * `updateData`; otherwise it replaces the data with `setData`, as 0.5.0
 * did. Whichever it sends, the source ends up with the features of the new
 * data: the mock's `updateData` changes its data as MapLibre does (see
 * maplibre-gl-mock.test.ts), and core/feature-diff.ts is checked against
 * MapLibre's own code.
 *
 * Also here: the internal way for later features to hook in (#138, #140),
 * the hook's FeatureWriter: who listens hears which features moved, and
 * features can be drawn at other geometries than their data's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { REPLACE_SHARE } from '../js/maplibrex/core/feature-writer';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';

const ID = 'fleet';
const SOURCE_ID = 'fleet-source';

type Feature = { type: 'Feature'; id?: unknown; geometry: unknown; properties: Record<string, unknown> | null };

const point = (x: number, y = 0) => ({ type: 'Point', coordinates: [x, y] });
/** A feature drawn at `point(x)` instead of its data's geometry. */
const at = (x: number) => ({ geometry: point(x) });
const vehicle = (id: unknown, x: number, properties: Record<string, unknown> = {}): Feature => ({
  type: 'Feature',
  ...(id === undefined ? {} : { id }),
  geometry: point(x),
  properties
});
const collection = (features: Feature[]) => ({ type: 'FeatureCollection', features });

/** A fleet of `size` vehicles, `v0`, `v1`, ..., each at its number. */
const fleet = (size: number) => Array.from({ length: size }, (_, n) => vehicle(`v${n}`, n, { speed: 0 }));

/** The features of `data` by id, whatever their order: what two sources holding the same features have alike. */
function byId(data: any, promoteId?: string): Record<string, unknown> {
  return Object.fromEntries(
    data.features.map((feature: Feature) => [JSON.stringify(promoteId ? feature.properties?.[promoteId] : feature.id), feature])
  );
}

function configWith(source: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    mapId: 'map',
    source: { type: 'geojson', generateId: false, ...source },
    layer: { id: ID, type: 'circle', source: SOURCE_ID, paint: {}, layout: {} },
    beforeId: null
  };
}

function mountLayer(data: unknown, source?: Record<string, unknown>): MountedHook {
  return mountHook(GeoJSONLayerHook, configWith(source), '', { attributes: { 'data-geojson': JSON.stringify(data) } });
}

/** Re-render the component, as LiveView patches its element, with new `data`. */
function rerender(m: MountedHook, data: unknown, source?: Record<string, unknown>): void {
  m.update(configWith(source), (el) => el.setAttribute('data-geojson', JSON.stringify(data)));
}

function register(map = new FakeMap()): FakeMap {
  MapManager.register('map', map as never);
  return map;
}

/** The hook's FeatureWriter: what #138 and #140 build on. */
const writerOf = (m: MountedHook) => m.hook._maplibrex_geojson_layer.writer;

let warn: ReturnType<typeof vi.spyOn>;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  expect(warn).not.toHaveBeenCalled();
  expect(consoleError).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('new data with an id on every feature', () => {
  it('goes to the source as the difference, with updateData', () => {
    const map = register();
    const before = fleet(20);
    const m = mountLayer(collection(before));
    const source = map.getSource(SOURCE_ID);

    const after = [vehicle('v0', 50, { speed: 0 }), vehicle('v1', 1, { speed: 9 }), ...before.slice(3), vehicle('v20', 20)];
    rerender(m, collection(after));

    expect(source.setData).not.toHaveBeenCalled();
    expect(source.updateData).toHaveBeenCalledTimes(1);
    expect(source.updateData).toHaveBeenCalledWith({
      remove: ['v2'],
      add: [vehicle('v20', 20)],
      update: [
        { id: 'v0', newGeometry: point(50), addOrUpdateProperties: [] },
        { id: 'v1', addOrUpdateProperties: [{ key: 'speed', value: 9 }] }
      ]
    });
    expect(byId(source.data)).toEqual(byId(collection(after)));
  });

  it('finds the features by the property promote_id names', () => {
    const map = register();
    const before = Array.from({ length: 10 }, (_, n) => vehicle(undefined, n, { vehicle_id: n }));
    const m = mountLayer(collection(before), { promoteId: 'vehicle_id' });
    const source = map.getSource(SOURCE_ID);

    rerender(m, collection([vehicle(undefined, 99, { vehicle_id: 0 }), ...before.slice(1)]), { promoteId: 'vehicle_id' });

    expect(source.setData).not.toHaveBeenCalled();
    expect(source.updateData).toHaveBeenCalledWith({
      remove: [],
      add: [],
      update: [{ id: 0, newGeometry: point(99), addOrUpdateProperties: [] }]
    });
  });

  it('goes as a difference to a clustered source too, which MapLibre 5 and 6 both cluster again', () => {
    const map = register();
    const clustered = { cluster: true, clusterMaxZoom: 14, clusterRadius: 50 };
    const m = mountLayer(collection(fleet(10)), clustered);

    rerender(m, collection([vehicle('v0', 7, { speed: 0 }), ...fleet(10).slice(1)]), clustered);

    expect(map.getSource(SOURCE_ID).updateData).toHaveBeenCalledTimes(1);
    expect(map.getSource(SOURCE_ID).setData).not.toHaveBeenCalled();
  });

  it('sends nothing when the new data holds the same features, in another order', () => {
    const map = register();
    const m = mountLayer(collection(fleet(5)));

    rerender(m, collection([...fleet(5)].reverse()));

    expect(map.getSource(SOURCE_ID).updateData).not.toHaveBeenCalled();
    expect(map.getSource(SOURCE_ID).setData).not.toHaveBeenCalled();
  });

  it(`goes whole, with setData, when the difference touches more than ${REPLACE_SHARE * 100}% of the features`, () => {
    const map = register();
    const m = mountLayer(collection(fleet(100)));
    const source = map.getSource(SOURCE_ID);
    const moved = (count: number) => fleet(100).map((feature, n) => (n < count ? vehicle(feature.id, n + 0.5, { speed: 0 }) : feature));

    const most = Math.floor(REPLACE_SHARE * 100);
    rerender(m, collection(moved(most)));
    expect(source.updateData).toHaveBeenCalledTimes(1);

    rerender(m, collection(moved(most + 1).map((feature) => ({ ...feature, properties: { speed: 1 } }))));
    expect(source.setData).toHaveBeenCalledTimes(1);
    expect(source.updateData).toHaveBeenCalledTimes(1);

    // The data the source has is known again: the next small change is a difference.
    rerender(m, collection(moved(most + 1).map((feature, n) => ({ ...feature, properties: { speed: n === 0 ? 2 : 1 } }))));
    expect(source.updateData).toHaveBeenCalledTimes(2);
  });

  it('leaves the source with the features of each new data, on a random sequence of collections', () => {
    const map = register();
    let state = 12345;
    const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
    let features = fleet(40);
    let next = 40;
    const m = mountLayer(collection(features));
    const source = map.getSource(SOURCE_ID);

    for (let step = 0; step < 60; step++) {
      // Mostly a few changes, now and then most of the fleet.
      const share = random() < 0.15 ? 0.9 : 0.1;
      features = features.flatMap((feature) => {
        if (random() > share) return [feature];
        const roll = random();
        if (roll < 0.15) return [];
        if (roll < 0.6) return [vehicle(feature.id, random() * 100, feature.properties ?? {})];
        if (roll < 0.9) return [{ ...feature, properties: { speed: Math.round(random() * 9), ...(random() < 0.5 ? { late: true } : {}) } }];
        return [{ ...feature, geometry: null }];
      });
      for (let n = Math.floor(random() * 3); n > 0; n--) features.push(vehicle(`v${next++}`, random() * 100));
      rerender(m, collection(features));

      expect(byId(source.data)).toEqual(byId(collection(features)));
    }
    expect(source.updateData.mock.calls.length).toBeGreaterThan(0);
    expect(source.setData.mock.calls.length).toBeGreaterThan(0);
  });
});

describe('new data that goes whole, with setData, as in 0.5.0', () => {
  it.each([
    ['a feature without an id', collection([vehicle(undefined, 1), ...fleet(9)])],
    ['two features with one id', collection([vehicle('v1', 3), ...fleet(9)])],
    ['a URL', 'https://example.com/fleet.geojson'],
    ['a single Feature', vehicle('v1', 3)]
  ])('new data with %s', (_what, data) => {
    const map = register();
    const m = mountLayer(collection(fleet(10)));

    rerender(m, data);

    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledWith(data);
    expect(map.getSource(SOURCE_ID).updateData).not.toHaveBeenCalled();
  });

  it('new data after data without ids, then differences from it', () => {
    const map = register();
    const m = mountLayer(collection([vehicle(undefined, 1)]));
    const source = map.getSource(SOURCE_ID);

    rerender(m, collection(fleet(10)));
    expect(source.setData).toHaveBeenCalledTimes(1);

    rerender(m, collection([vehicle('v0', 5, { speed: 0 }), ...fleet(10).slice(1)]));
    expect(source.setData).toHaveBeenCalledTimes(1);
    expect(source.updateData).toHaveBeenCalledTimes(1);
  });

  it('every new data of a source with generate_id, which numbers the features itself', () => {
    const map = register();
    const m = mountLayer(collection(fleet(10)), { generateId: true });

    rerender(m, collection([vehicle('v0', 5, { speed: 0 }), ...fleet(10).slice(1)]), { generateId: true });

    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledTimes(1);
    expect(map.getSource(SOURCE_ID).updateData).not.toHaveBeenCalled();
  });

  it('every new data of a source the layer took over (#46): what it holds is not known', () => {
    const map = register();
    map.addSource(SOURCE_ID, { type: 'geojson', data: collection(fleet(10)) });
    warn.mockClear();
    const m = mountLayer(collection(fleet(10)));
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockClear();

    rerender(m, collection([vehicle('v0', 5, { speed: 0 }), ...fleet(10).slice(1)]));

    expect(map.getSource(SOURCE_ID).setData).toHaveBeenCalledTimes(1);
    expect(map.getSource(SOURCE_ID).updateData).not.toHaveBeenCalled();
    m.destroy();
  });

  it('the next new data after code of the application gave the source data of its own', () => {
    const map = register();
    const m = mountLayer(collection(fleet(10)));
    const source = map.getSource(SOURCE_ID);

    // What MapLibre fires for setData or updateData called by other code (a tile load carries its tile).
    map.emit('sourcedataloading', { sourceId: SOURCE_ID, dataType: 'source', tile: {} });
    map.emit('sourcedataloading', { sourceId: 'other-source', dataType: 'source' });
    rerender(m, collection([vehicle('v0', 5, { speed: 0 }), ...fleet(10).slice(1)]));
    expect(source.updateData).toHaveBeenCalledTimes(1);

    map.emit('sourcedataloading', { sourceId: SOURCE_ID, dataType: 'source' });
    rerender(m, collection([vehicle('v0', 6, { speed: 0 }), ...fleet(10).slice(1)]));
    expect(source.setData).toHaveBeenCalledTimes(1);
    expect(source.updateData).toHaveBeenCalledTimes(1);

    rerender(m, collection([vehicle('v0', 7, { speed: 0 }), ...fleet(10).slice(1)]));
    expect(source.updateData).toHaveBeenCalledTimes(2);
  });
});

describe('while MapLibre works on data it was given', () => {
  // MapLibre merges differences given meanwhile (`mergeSourceDiffs`), and in
  // 5.24.1 and 6.5.0 that merge loses features added under promoteId and
  // throws on some pairs of updates: the hook does not let it merge.
  it('the new data waits, and goes as one difference once the source is done', () => {
    const map = register();
    const m = mountLayer(collection(fleet(10)));
    const source = map.getSource(SOURCE_ID);
    source.workerBusy = true;

    rerender(m, collection([vehicle('v0', 5, { speed: 0 }), ...fleet(10).slice(1)]));
    rerender(m, collection([vehicle('v0', 6, { speed: 0 }), ...fleet(10).slice(1, 9)]));
    expect(source.updateData).not.toHaveBeenCalled();

    map.emit('sourcedata', { sourceId: SOURCE_ID, dataType: 'source', isSourceLoaded: true });
    expect(source.updateData).not.toHaveBeenCalled();

    source.workerBusy = false;
    map.emit('sourcedata', { sourceId: SOURCE_ID, dataType: 'source', isSourceLoaded: true });
    expect(source.updateData).toHaveBeenCalledTimes(1);
    expect(source.updateData).toHaveBeenCalledWith({
      remove: ['v9'],
      add: [],
      update: [{ id: 'v0', newGeometry: point(6), addOrUpdateProperties: [] }]
    });
    expect(source.setData).not.toHaveBeenCalled();
  });

  it('data without ids goes at once, as in 0.5.0: MapLibre keeps only the last', () => {
    const map = register();
    const m = mountLayer(collection([vehicle(undefined, 1)]));
    const source = map.getSource(SOURCE_ID);
    source.workerBusy = true;

    rerender(m, collection([vehicle(undefined, 2)]));

    expect(source.setData).toHaveBeenCalledWith(collection([vehicle(undefined, 2)]));
  });
});

describe('all of the data, when the source is new', () => {
  it('after a style change: the new source gets all of the data, and differences follow from it', () => {
    const map = register();
    const m = mountLayer(collection(fleet(10)));
    const latest = collection([vehicle('v0', 5, { speed: 0 }), ...fleet(10).slice(1)]);
    rerender(m, latest);

    changeStyle(map as never, { version: 8, sources: {}, layers: [] } as never);

    const source = map.getSource(SOURCE_ID);
    expect(source.serialize().data).toEqual(latest);
    rerender(m, collection([vehicle('v0', 6, { speed: 0 }), ...fleet(10).slice(1)]));
    expect(source.updateData).toHaveBeenCalledTimes(1);
    expect(source.setData).not.toHaveBeenCalled();
  });

  it('on a map rendered again under its id (#82): all of the data', () => {
    const map = register();
    const m = mountLayer(collection(fleet(10)));
    const latest = collection([vehicle('v0', 5, { speed: 0 }), ...fleet(10).slice(1)]);
    rerender(m, latest);

    MapManager.unregister('map', map as never);
    map.remove();
    const next = register();

    expect(next.getSource(SOURCE_ID).serialize().data).toEqual(latest);
    rerender(m, collection([vehicle('v0', 6, { speed: 0 }), ...fleet(10).slice(1)]));
    expect(next.getSource(SOURCE_ID).updateData).toHaveBeenCalledTimes(1);
  });

  it('when a new promote_id replaces the source: all of the data, then differences by the new id', () => {
    const map = register();
    const features = fleet(10).map((feature, n) => ({ ...feature, properties: { uuid: `u${n}` } }));
    const m = mountLayer(collection(features));

    rerender(m, collection(features), { promoteId: 'uuid' });
    const source = map.getSource(SOURCE_ID);
    expect(source.serialize()).toMatchObject({ promoteId: 'uuid', data: collection(features) });

    rerender(m, collection([{ ...features[0], geometry: point(9) }, ...features.slice(1)]), { promoteId: 'uuid' });
    expect(source.updateData).toHaveBeenCalledWith({
      remove: [],
      add: [],
      update: [{ id: 'u0', newGeometry: point(9), addOrUpdateProperties: [] }]
    });
  });

  // maplibre-gl 5.0.0's setClusterOptions gives its worker again the data
  // last given whole, without the differences sent since.
  it('before new cluster options, after differences: all of the data first', () => {
    const map = register();
    const clustered = (clusterRadius: number) => ({ cluster: true, clusterMaxZoom: 14, clusterRadius });
    const m = mountLayer(collection(fleet(10)), clustered(50));
    const source = map.getSource(SOURCE_ID);
    const latest = collection([vehicle('v0', 5, { speed: 0 }), ...fleet(10).slice(1)]);
    rerender(m, latest, clustered(50));

    rerender(m, latest, clustered(80));

    expect(source.setData).toHaveBeenCalledWith(latest);
    expect(source.setData.mock.invocationCallOrder[0]).toBeLessThan(source.setClusterOptions.mock.invocationCallOrder[0]);
  });
});

describe('what later features build on (#138, #140)', () => {
  it('tells who listens which features moved, came or went, before the source gets them', () => {
    const map = register();
    const m = mountLayer(collection(fleet(10)));
    const heard: unknown[] = [];
    writerOf(m).onMoves((moves: unknown) => heard.push([moves, map.getSource(SOURCE_ID).updateData.mock.calls.length]));

    rerender(m, collection([vehicle('v0', 5, { speed: 3 }), vehicle('v1', 1, { speed: 4 }), ...fleet(10).slice(3), vehicle('v10', 10)]));

    expect(heard).toEqual([
      [
        [
          { id: 'v0', from: vehicle('v0', 0, { speed: 0 }), to: vehicle('v0', 5, { speed: 3 }) },
          { id: 'v10', from: undefined, to: vehicle('v10', 10) },
          { id: 'v2', from: vehicle('v2', 2, { speed: 0 }), to: undefined }
        ],
        0
      ]
    ]);
  });

  it('tells each listener of a change of the properties it watches too, the geometry unchanged', () => {
    register();
    const m = mountLayer(collection([vehicle('v0', 0, { heading: 10 }), vehicle('v1', 1, { heading: 10 })]));
    const watching: unknown[] = [];
    const notWatching: unknown[] = [];
    writerOf(m).onMoves((moves: unknown) => watching.push(moves), ['heading']);
    writerOf(m).onMoves((moves: unknown) => notWatching.push(moves));

    rerender(m, collection([vehicle('v0', 0, { heading: 20 }), vehicle('v1', 1, { heading: 10 })]));

    expect(watching).toEqual([[{ id: 'v0', from: vehicle('v0', 0, { heading: 10 }), to: vehicle('v0', 0, { heading: 20 }) }]]);
    expect(notWatching).toEqual([]);
  });

  it('tells who listens that every feature went when the new data has none by id, and came when it has them again', () => {
    register();
    const m = mountLayer(collection(fleet(2)));
    const heard: unknown[] = [];
    writerOf(m).onMoves((moves: unknown) => heard.push(moves));

    rerender(m, collection([vehicle(undefined, 0), vehicle(undefined, 1)]));
    rerender(m, 'https://example.com/fleet.geojson');
    rerender(m, collection(fleet(1)));

    expect(heard).toEqual([
      [
        { id: 'v0', from: vehicle('v0', 0, { speed: 0 }), to: undefined },
        { id: 'v1', from: vehicle('v1', 1, { speed: 0 }), to: undefined }
      ],
      [{ id: 'v0', from: undefined, to: vehicle('v0', 0, { speed: 0 }) }]
    ]);
  });

  it('draws features at other geometries than their data, with a difference of those features only, and back', () => {
    const map = register();
    const m = mountLayer(collection(fleet(10)));
    const source = map.getSource(SOURCE_ID);

    writerOf(m).draw(new Map([['v3', at(3.5)], ['v4', at(4.5)], ['nobody', at(0)]]));
    expect(source.updateData).toHaveBeenLastCalledWith({
      remove: [],
      add: [],
      update: [
        { id: 'v3', newGeometry: point(3.5), addOrUpdateProperties: [] },
        { id: 'v4', newGeometry: point(4.5), addOrUpdateProperties: [] }
      ]
    });

    // New data leaves features drawn elsewhere where they are drawn.
    rerender(m, collection([vehicle('v3', 30, { speed: 1 }), ...fleet(10).filter((feature) => feature.id !== 'v3')]));
    expect(source.updateData).toHaveBeenLastCalledWith({
      remove: [],
      add: [],
      update: [{ id: 'v3', addOrUpdateProperties: [{ key: 'speed', value: 1 }] }]
    });

    writerOf(m).draw(new Map([['v3', null]]));
    expect(source.updateData).toHaveBeenLastCalledWith({
      remove: [],
      add: [],
      update: [{ id: 'v3', newGeometry: point(30), addOrUpdateProperties: [] }]
    });
    expect(source.setData).not.toHaveBeenCalled();
  });

  it('draws features with other values of some properties than their data, and back', () => {
    const map = register();
    const m = mountLayer(collection([vehicle('v0', 0, { heading: 0, speed: 1 }), vehicle('v1', 1, { heading: 0 })]));
    const source = map.getSource(SOURCE_ID);

    writerOf(m).draw(new Map([['v0', { geometry: point(0.5), properties: { heading: 45 } }]]));
    expect(source.updateData).toHaveBeenLastCalledWith({
      remove: [],
      add: [],
      update: [{ id: 'v0', newGeometry: point(0.5), addOrUpdateProperties: [{ key: 'heading', value: 45 }] }]
    });
    expect(byId(source.data)['"v0"']).toEqual(vehicle('v0', 0.5, { heading: 45, speed: 1 }));

    writerOf(m).draw(new Map([['v0', null]]));
    expect(byId(source.data)['"v0"']).toEqual(vehicle('v0', 0, { heading: 0, speed: 1 }));
  });

  it('draws them again on the new source after a style change, once it is done with its data', () => {
    const map = register();
    const m = mountLayer(collection(fleet(10)));
    writerOf(m).draw(new Map([['v3', at(3.5)]]));

    changeStyle(map as never, 'https://example.com/style.json');
    writerOf(m).draw(new Map([['v4', at(4.5)]]));
    map.respondToStyleRequest();

    const source = map.getSource(SOURCE_ID);
    expect(source.updateData).toHaveBeenCalledTimes(1);
    expect(byId(source.data)).toEqual(
      byId(collection(fleet(10).map((feature) => (feature.id === 'v3' ? vehicle('v3', 3.5, { speed: 0 }) : feature.id === 'v4' ? vehicle('v4', 4.5, { speed: 0 }) : feature))))
    );
  });
});
