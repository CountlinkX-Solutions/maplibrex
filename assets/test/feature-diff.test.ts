/**
 * Features by id, and the smallest change from one set of them to another
 * (#137): what `<.geojson_layer>` sends to its source with `updateData`
 * instead of the whole collection with `setData`.
 *
 * The difference has to leave the source with the same features a full
 * replacement would. Besides the cases, that is checked on random sequences
 * of collections against MapLibre's own code for differences, as installed
 * with maplibre-gl: the main thread's `toUpdateable` and `applySourceDiff`
 * (`src/source/geojson_source_diff.ts`, the same file in 5.24.1 and 6.5.0)
 * and the worker's updateable index, `GeoJSONVT` of `@maplibre/geojson-vt`,
 * which both majors use.
 */
import { describe, expect, it } from 'vitest';
import { GeoJSONVT } from '@maplibre/geojson-vt';
import { applySourceDiff, toUpdateable } from '../node_modules/maplibre-gl/src/source/geojson_source_diff.ts';
import {
  type Feature,
  type FeatureCollection,
  type FeatureId,
  diffFeatures,
  featureIdOf,
  featureMoves,
  indexFeatures,
  sameJSON
} from '../js/maplibrex/core/feature-diff';

const point = (x: number, y: number) => ({ type: 'Point', coordinates: [x, y] });

function feat(id: FeatureId | undefined, geometry: unknown = point(0, 0), properties: unknown = {}): Feature {
  const feature: Record<string, unknown> = { type: 'Feature', geometry, properties };
  if (id !== undefined) feature.id = id;
  return feature as Feature;
}

const collection = (...features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });

/** `features` by id, as `indexFeatures` gives them; fails the test for a collection that has no index. */
function index(data: FeatureCollection, promoteId?: string) {
  const byId = indexFeatures(data, promoteId);
  if (!byId) throw new Error('not indexed');
  return byId;
}

describe('featureIdOf', () => {
  it("takes the feature's id, or with promoteId that property, as MapLibre does", () => {
    expect(featureIdOf(feat(7))).toBe(7);
    expect(featureIdOf(feat('a'))).toBe('a');
    expect(featureIdOf(feat(7, point(0, 0), { uuid: 'x' }), 'uuid')).toBe('x');
    expect(featureIdOf(feat(7, point(0, 0), {}), 'uuid')).toBeUndefined();
  });

  it('has no id for anything but a string or a finite number', () => {
    for (const id of [null, true, {}, [1], Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(featureIdOf({ type: 'Feature', id, geometry: null, properties: {} })).toBeUndefined();
    }
    expect(featureIdOf(feat(undefined))).toBeUndefined();
    expect(featureIdOf({ type: 'Feature', geometry: null, properties: null }, 'uuid')).toBeUndefined();
    expect(featureIdOf(null)).toBeUndefined();
  });
});

describe('sameJSON', () => {
  it('compares JSON values deeply, whatever the order of their keys', () => {
    expect(sameJSON({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 })).toBe(true);
    expect(sameJSON('a', 'a')).toBe(true);
    expect(sameJSON(null, null)).toBe(true);
  });

  it.each([
    ['another value', { a: 1 }, { a: 2 }],
    ['a key more', { a: 1 }, { a: 1, b: 1 }],
    ['a key less', { a: 1, b: 1 }, { a: 1 }],
    ['other keys', { a: 1 }, { b: 1 }],
    ['an array against an object', [1], { 0: 1 }],
    ['an object against an array', { 0: 1 }, [1]],
    ['a longer array', [1, 2], [1, 2, 3]],
    ['null against an object', null, {}],
    ['1 against "1"', 1, '1']
  ])('tells values apart: %s', (_what, a, b) => {
    expect(sameJSON(a, b)).toBe(false);
  });
});

describe('indexFeatures', () => {
  it('indexes a FeatureCollection whose every feature has its own id, in order', () => {
    const data = collection(feat(2), feat('b'), feat(1));

    expect([...index(data).keys()]).toEqual([2, 'b', 1]);
    expect(index(data).get('b')).toBe(data.features[1]);
  });

  it('tells 1 from "1", as MapLibre does', () => {
    expect(indexFeatures(collection(feat(1), feat('1')))?.size).toBe(2);
  });

  it('indexes by the property promoteId names', () => {
    const data = collection(feat(1, point(0, 0), { uuid: 'a' }), feat(1, point(0, 0), { uuid: 'b' }));

    expect([...index(data, 'uuid').keys()]).toEqual(['a', 'b']);
    expect(indexFeatures(data)).toBeUndefined();
  });

  it.each([
    ['a feature without an id', collection(feat(1), feat(undefined))],
    ['two features with one id', collection(feat(1), feat(2), feat(1))],
    ['a single Feature', feat(1)],
    ['a geometry', point(0, 0)],
    ['a URL', 'https://example.com/data.geojson'],
    ['nothing', undefined],
    ['a collection without a feature list', { type: 'FeatureCollection' }]
  ])('has no index for %s', (_what, data) => {
    expect(indexFeatures(data)).toBeUndefined();
  });

  it('indexes the empty collection', () => {
    expect(indexFeatures(collection())?.size).toBe(0);
  });

  it('indexes a collection once per promoteId', () => {
    const data = collection(feat(1, point(0, 0), { uuid: 'a' }));

    expect(indexFeatures(data)).toBe(indexFeatures(data));
    expect(indexFeatures(data, 'uuid')).toBe(indexFeatures(data, 'uuid'));
    expect([...index(data, 'uuid').keys()]).toEqual(['a']);
    expect([...index(data).keys()]).toEqual([1]);
  });
});

describe('diffFeatures', () => {
  it('finds nothing between two collections of the same features', () => {
    const a = collection(feat(1), feat(2, point(1, 1), { name: 'x' }));
    const b = JSON.parse(JSON.stringify(a));

    expect(diffFeatures(index(a), index(b))).toEqual({ diff: { remove: [], add: [], update: [] }, touched: 0 });
  });

  it('adds new features and removes those gone, by id', () => {
    const one = feat(1);
    const three = feat(3);

    expect(diffFeatures(index(collection(one, feat(2))), index(collection(one, three)))).toEqual({
      diff: { remove: [2], add: [three], update: [] },
      touched: 2
    });
  });

  it('gives a changed feature its new geometry, and nothing else', () => {
    const { diff } = diffFeatures(index(collection(feat(1, point(0, 0), { a: 1 }))), index(collection(feat(1, point(5, 6), { a: 1 }))));

    expect(diff).toEqual({ remove: [], add: [], update: [{ id: 1, newGeometry: point(5, 6), addOrUpdateProperties: [] }] });
  });

  it('removes, adds and changes properties one by one', () => {
    const before = feat('v', point(0, 0), { keep: 1, change: 'a', drop: true, nested: { x: [1] } });
    const after = feat('v', point(0, 0), { keep: 1, change: 'b', nested: { x: [1] }, added: null });

    expect(diffFeatures(index(collection(before)), index(collection(after))).diff.update).toEqual([
      {
        id: 'v',
        removeProperties: ['drop'],
        addOrUpdateProperties: [
          { key: 'change', value: 'b' },
          { key: 'added', value: null }
        ]
      }
    ]);
  });

  it('carries addOrUpdateProperties on every update, empty when no property changed', () => {
    // MapLibre's merge of two updates of a feature reads that list of the
    // earlier one without checking it is there (`mergeFeatureDiffs`).
    const { diff } = diffFeatures(index(collection(feat(1, point(0, 0), { a: 1 }))), index(collection(feat(1, point(1, 1), {}))));

    expect(diff.update).toEqual([{ id: 1, newGeometry: point(1, 1), removeProperties: ['a'], addOrUpdateProperties: [] }]);
  });

  it.each([
    ['another member, such as bbox', { ...feat(1), bbox: [0, 0, 1, 1] }, { ...feat(1), bbox: [0, 0, 2, 2] }],
    ['a geometry that becomes null', feat(1, point(0, 0)), feat(1, null)],
    ['properties that become null', feat(1, point(0, 0), { a: 1 }), feat(1, point(0, 0), null)],
    ['properties that were null', feat(1, point(0, 0), null), feat(1, point(0, 0), { a: 1 })],
    ['the id member, with promoteId', feat(1, point(0, 0), { uuid: 'a' }), feat(2, point(0, 0), { uuid: 'a' })],
    // MapLibre's worker index leaves such a feature out, so an update finds nothing to give the geometry to.
    ['a new geometry for one that was null', feat(1, null), feat(1, point(2, 3))],
    ['a new geometry for one without coordinates', feat(1, { type: 'Point', coordinates: [] }), feat(1, point(2, 3))],
    [
      'a new geometry for a GeometryCollection',
      feat(1, { type: 'GeometryCollection', geometries: [point(0, 0)] }),
      feat(1, { type: 'GeometryCollection', geometries: [point(2, 3)] })
    ]
  ])('removes and adds again a feature that changed in what an update cannot carry: %s', (_what, before, after) => {
    const promoteId = 'uuid' in ((before.properties ?? {}) as object) ? 'uuid' : undefined;
    const from = index(collection(before as Feature), promoteId);
    const to = index(collection(after as Feature), promoteId);
    const id = [...to.keys()][0];

    expect(diffFeatures(from, to)).toEqual({ diff: { remove: [id], add: [after], update: [] }, touched: 1 });
  });

  it('updates the properties of a feature without a geometry', () => {
    const { diff } = diffFeatures(index(collection(feat(1, null, { a: 1 }))), index(collection(feat(1, null, { a: 2 }))));

    expect(diff.update).toEqual([{ id: 1, addOrUpdateProperties: [{ key: 'a', value: 2 }] }]);
  });

  it('draws a feature at the geometry it is given instead of its own', () => {
    const before = index(collection(feat(1, point(0, 0)), feat(2, point(0, 0))));
    const after = index(collection(feat(1, point(9, 9)), feat(2, point(0, 0))));
    const drawn = new Map([
      [1, { geometry: point(4, 4) }],
      [2, { geometry: point(1, 1) }],
      [3, { geometry: point(7, 7) }]
    ]);

    expect(diffFeatures(before, after, drawn).diff.update).toEqual([
      { id: 1, newGeometry: point(4, 4), addOrUpdateProperties: [] },
      { id: 2, newGeometry: point(1, 1), addOrUpdateProperties: [] }
    ]);
  });

  it('draws a feature with the values it is given of some properties instead of its own, keeping the others', () => {
    const before = index(collection(feat(1, point(0, 0), { heading: 0, speed: 1 })));
    const after = index(collection(feat(1, point(9, 9), { heading: 90, speed: 2 })));
    const drawn = new Map([[1, { geometry: point(4, 4), properties: { heading: 45 } }]]);

    expect(diffFeatures(before, after, drawn).diff.update).toEqual([
      {
        id: 1,
        newGeometry: point(4, 4),
        addOrUpdateProperties: [
          { key: 'heading', value: 45 },
          { key: 'speed', value: 2 }
        ]
      }
    ]);
  });

  it('looks only at the ids it is given, when it is given some', () => {
    const before = index(collection(feat(1, point(0, 0)), feat(2, point(0, 0)), feat(3)));
    const after = index(collection(feat(1, point(1, 1)), feat(2, point(2, 2)), feat(4)));

    expect(diffFeatures(before, after, new Map(), [2, 3, 4, 5])).toEqual({
      diff: { remove: [3], add: [after.get(4)], update: [{ id: 2, newGeometry: point(2, 2), addOrUpdateProperties: [] }] },
      touched: 3
    });
  });
});

describe('featureMoves', () => {
  it('lists the features whose geometry changed, came or went, by id, as they were and as they are', () => {
    const from = index(collection(feat(1, point(0, 0)), feat(2, point(0, 0), { a: 1 }), feat(3, point(3, 3))));
    const to = index(collection(feat(1, point(1, 1)), feat(2, point(0, 0), { a: 2 }), feat(4, null)));

    expect(featureMoves(from, to)).toEqual([
      { id: 1, from: from.get(1), to: to.get(1) },
      { id: 4, from: undefined, to: to.get(4) },
      { id: 3, from: from.get(3), to: undefined }
    ]);
  });

  it('also lists those of the same geometry whose value of one of the properties given changed', () => {
    const from = index(collection(feat(1, point(0, 0), { heading: 10, speed: 1 }), feat(2, point(0, 0), { heading: 10 }), feat(3)));
    const to = index(collection(feat(1, point(0, 0), { heading: 10, speed: 2 }), feat(2, point(0, 0), { heading: 20 }), feat(3, point(0, 0), null)));

    expect(featureMoves(from, to, ['heading'])).toEqual([{ id: 2, from: from.get(2), to: to.get(2) }]);
    expect(featureMoves(from, to)).toEqual([]);
  });
});

/** mulberry32: a small seeded generator, so that a failure can be run again. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Random collections, each the previous one with some features removed,
 * added (new ids, and ids removed before), moved, their geometry type or
 * properties changed, or changed in what only a removal and an addition
 * carry. Points and lines stay away from the antimeridian, where the index
 * keeps a copy of a feature per side.
 */
function sequence(seed: number, length: number, promoteId?: string): FeatureCollection[] {
  const next = random(seed);
  const pick = <T>(items: T[]): T => items[Math.floor(next() * items.length)];
  const coordinate = () => [Math.round((next() * 300 - 150) * 1e5) / 1e5, Math.round((next() * 140 - 70) * 1e5) / 1e5];
  const geometry = () => {
    const roll = next();
    if (roll < 0.6) return { type: 'Point', coordinates: coordinate() };
    if (roll < 0.85) return { type: 'LineString', coordinates: [coordinate(), coordinate()] };
    if (roll < 0.93) return { type: 'GeometryCollection', geometries: [point(1, 1), { type: 'Point', coordinates: coordinate() }] };
    return { type: 'Point', coordinates: [] };
  };
  const properties = (id: FeatureId) => {
    const props: Record<string, unknown> = promoteId ? { [promoteId]: id } : {};
    for (const key of ['speed', 'name', 'status', 'tags']) {
      if (next() < 0.6) props[key] = pick([1, 2.5, 'a', 'b', true, null, [1, 2], { x: 1 }]);
    }
    return props;
  };
  const make = (id: FeatureId): Feature => {
    const feature = feat(promoteId ? undefined : id, geometry(), properties(id));
    if (next() < 0.1) feature.bbox = [0, 0, 1, 1];
    return feature;
  };

  let counter = 0;
  const newId = (): FeatureId => (next() < 0.5 ? counter++ : `v${counter++}`);
  let current = Array.from({ length: 30 }, () => make(newId()));
  const removed: FeatureId[] = [];
  const steps = [collection(...current)];

  for (let step = 1; step < length; step++) {
    const changed: Feature[] = [];
    for (const feature of current) {
      const id = featureIdOf(feature, promoteId)!;
      const roll = next();
      if (roll < 0.08) {
        removed.push(id);
        continue;
      }
      if (roll < 0.3) {
        const copy: Feature = JSON.parse(JSON.stringify(feature));
        const what = next();
        if (what < 0.4) copy.geometry = geometry() as never;
        else if (what < 0.75) copy.properties = { ...properties(id), ...(next() < 0.5 ? copy.properties : {}) };
        else if (what < 0.85) copy.geometry = null;
        else if (what < 0.92) copy.bbox = [1, 1, 2, 2];
        else copy.properties = next() < 0.5 || promoteId ? { ...properties(id) } : null;
        changed.push(copy);
      } else {
        changed.push(feature);
      }
    }
    for (let added = Math.floor(next() * 4); added > 0; added--) {
      const id = removed.length && next() < 0.4 ? removed.splice(Math.floor(next() * removed.length), 1)[0] : newId();
      changed.push(make(id));
    }
    current = changed;
    steps.push(collection(...current));
  }
  return steps;
}

/** Features by id with no regard to their order, as two sources holding the same features compare. */
const byId = (features: Iterable<GeoJSON.Feature>, promoteId?: string) =>
  Object.fromEntries([...features].map((feature) => [JSON.stringify(featureIdOf(feature, promoteId)), feature]));

describe('a source given differences holds what one given each collection whole holds', () => {
  it.each([
    ['ids on the features, seed 1', undefined, 1],
    ['ids on the features, seed 2', undefined, 2],
    ['ids from a property, with promoteId, seed 3', 'uuid', 3],
    ['ids from a property, with promoteId, seed 4', 'uuid', 4]
  ])("on MapLibre's main thread (toUpdateable, applySourceDiff): %s", (_what, promoteId, seed) => {
    const steps = sequence(seed, 60, promoteId);
    const source = toUpdateable(steps[0] as GeoJSON.GeoJSON, promoteId)!;

    for (let step = 1; step < steps.length; step++) {
      const { diff } = diffFeatures(index(steps[step - 1], promoteId), index(steps[step], promoteId));
      applySourceDiff(source, diff as never, promoteId);

      expect(byId(source.values(), promoteId)).toEqual(byId(steps[step].features as never, promoteId));
    }
  });

  it.each([
    ['ids on the features, seed 5', undefined, 5],
    ['ids on the features, seed 6', undefined, 6],
    ['ids from a property, with promoteId, seed 7', 'uuid', 7],
    ['ids from a property, with promoteId, seed 8', 'uuid', 8]
  ])("in MapLibre's worker index (GeoJSONVT, updateable): %s", (_what, promoteId, seed) => {
    const steps = sequence(seed, 60, promoteId);
    const options = { updateable: true, promoteId, maxZoom: 14 };
    const updated = new GeoJSONVT(steps[0] as GeoJSON.GeoJSON, options);

    for (let step = 1; step < steps.length; step++) {
      const { diff } = diffFeatures(index(steps[step - 1], promoteId), index(steps[step], promoteId));
      updated.updateData(diff as never);
      const replaced = new GeoJSONVT(steps[step] as GeoJSON.GeoJSON, options);

      const features = (index: GeoJSONVT) => (index.getData() as GeoJSON.FeatureCollection).features;
      expect(byId(features(updated), promoteId)).toEqual(byId(features(replaced), promoteId));
    }
  });
});
