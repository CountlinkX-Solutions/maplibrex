/**
 * Features by id, and the smallest change from one set of them to another (#137)
 *
 * MapLibre's GeoJSON source takes new data whole (`setData`), which it hands
 * to its worker and indexes again, or as a difference (`updateData`): ids to
 * remove, features to add, and per id a new geometry and properties to
 * remove, add or change. This module works out that difference between two
 * collections; core/feature-writer.ts decides which of the two a write is.
 *
 * Ids. MapLibre finds a feature by its `id`, or, with the source's
 * `promoteId`, by that property (`getFeatureId`, maplibre-gl 5.24.1 and
 * 6.5.0 `src/source/geojson_source_diff.ts`). A collection is indexed only
 * when every one of its features has an id and no two share one, which
 * `updateData` requires (`toUpdateable`, same file): an id here is a string
 * or a finite number, the ids MapLibre types (`GeoJSONFeatureId`).
 *
 * The difference, as MapLibre applies it: removals, then additions, then
 * updates. A feature whose geometry or properties changed is updated: its
 * new geometry, the properties gone, the ones new or changed. A feature that
 * changed in what an update cannot carry (another member, such as `bbox`;
 * a geometry that becomes null; properties that become null, or were) is
 * removed and added again. Every update carries `addOrUpdateProperties`,
 * empty when no property changed: MapLibre's merge of two updates of one
 * feature, for differences sent while its worker is busy, reads that list
 * of the earlier one without checking that it is there (`mergeFeatureDiffs`,
 * same file, 5.24.1 and 6.5.0).
 *
 * Order. MapLibre adds features at the end, and its worker index moves an
 * updated feature to the end too (`applySourceDiff`, `@maplibre/geojson-vt`
 * 6.1 `src/difference.ts`). A source given differences holds the same
 * features as one given each collection whole, not in the same order: which
 * of two overlapping features is drawn on top, or which of two colliding
 * symbols is shown, can differ. A sort key (`circle-sort-key`,
 * `symbol-sort-key`, ...) decides that whatever the order.
 */

/** A feature's id: MapLibre's `GeoJSONFeatureId`. */
export type FeatureId = string | number;

/** A GeoJSON geometry, as far as this module reads one. */
export interface Geometry {
  type: string;
  [member: string]: unknown;
}

/** A GeoJSON Feature, as far as this module reads one. */
export interface Feature {
  type: 'Feature';
  id?: unknown;
  geometry: Geometry | null;
  properties?: Record<string, unknown> | null;
  [member: string]: unknown;
}

export interface FeatureCollection {
  type: 'FeatureCollection';
  features: Feature[];
  [member: string]: unknown;
}

/** MapLibre's `GeoJSONFeatureDiff`, as this module makes them. */
export interface FeatureUpdate {
  id: FeatureId;
  newGeometry?: Geometry;
  removeProperties?: string[];
  addOrUpdateProperties: { key: string; value: unknown }[];
}

/** MapLibre's `GeoJSONSourceDiff`, without `removeAll`, which this module never needs. */
export interface SourceDiff {
  remove: FeatureId[];
  add: Feature[];
  update: FeatureUpdate[];
}

/**
 * How a feature is drawn instead of as its data has it: at another geometry,
 * and with other values of some of its properties (its other properties as
 * the data has them).
 */
export interface Drawing {
  geometry: Geometry;
  properties?: Record<string, unknown>;
}

/** A feature that moved, came or went, by its id. */
export interface FeatureMove {
  id: FeatureId;
  /** The feature as it was; undefined for one that came. */
  from: Feature | undefined;
  /** The feature as it is; undefined for one that went. */
  to: Feature | undefined;
}

const NO_DRAWINGS: ReadonlyMap<FeatureId, Drawing> = new Map();

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether two JSON values are equal, whatever the order of their keys.
 * Unlike `isEqual` (core/managed-item.ts) it makes no object as it goes: a
 * diff compares every feature of a collection parsed anew.
 */
export function sameJSON(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let index = 0; index < a.length; index++) {
      if (!sameJSON(a[index], b[index])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  let keys = 0;
  for (const key in left) {
    if (!Object.hasOwn(right, key) || !sameJSON(left[key], right[key])) return false;
    keys++;
  }
  for (const _key in right) keys--;
  return keys === 0;
}

/** The id MapLibre finds `feature` by, under `promoteId`; undefined when it has no usable one. */
export function featureIdOf(feature: unknown, promoteId?: string): FeatureId | undefined {
  if (!isObject(feature)) return undefined;
  const id = promoteId === undefined ? feature.id : isObject(feature.properties) ? feature.properties[promoteId] : undefined;
  return typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id)) ? id : undefined;
}

/** Each collection's index, per `promoteId`: the data objects are parsed JSON, which nothing changes. */
const indexes = new WeakMap<object, { promoteId?: string; index?: ReadonlyMap<FeatureId, Feature> }>();

/**
 * The features of `data` by id, in their order, when `data` is a
 * FeatureCollection whose every feature has an id of its own; otherwise
 * undefined. Worked out once per collection object and `promoteId`.
 */
export function indexFeatures(data: unknown, promoteId?: string): ReadonlyMap<FeatureId, Feature> | undefined {
  if (!isObject(data) || data.type !== 'FeatureCollection' || !Array.isArray(data.features)) return undefined;
  const cached = indexes.get(data);
  if (cached && cached.promoteId === promoteId) return cached.index;

  let index: Map<FeatureId, Feature> | undefined = new Map();
  for (const feature of data.features as Feature[]) {
    const id = featureIdOf(feature, promoteId);
    if (id === undefined || index.has(id)) {
      index = undefined;
      break;
    }
    index.set(id, feature);
  }
  indexes.set(data, { promoteId, index });
  return index;
}

/**
 * Whether MapLibre's worker index holds a feature with `geometry`: it leaves
 * out one without a geometry or coordinates (`featureToInternal`,
 * `@maplibre/geojson-vt` 6.1 `src/convert.ts`, which maplibre-gl 5.24.1 and
 * 6.5.0 use), and an update for its id then finds nothing (geojson-vt 7.0,
 * in maplibre-gl 6.20.0, keeps such features apart and finds them). A
 * GeometryCollection, which it splits, counts as not held, whatever its
 * members.
 */
function isIndexed(geometry: Geometry | null): boolean {
  return (
    isObject(geometry) && geometry.type !== 'GeometryCollection' && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0
  );
}

/** `feature` drawn as `drawing` says instead of as it is, when it is given one. */
export function drawnAt(feature: Feature, drawing: Drawing | undefined): Feature {
  if (drawing === undefined) return feature;
  const drawn: Feature = { ...feature, geometry: drawing.geometry };
  if (drawing.properties) drawn.properties = { ...(isObject(feature.properties) ? feature.properties : {}), ...drawing.properties };
  return drawn;
}

/**
 * The update that takes `before` to `after`, both with id `id`; `undefined`
 * when nothing changed, `'replace'` when an update cannot carry the change.
 */
function featureUpdate(id: FeatureId, before: Feature, after: Feature): FeatureUpdate | 'replace' | undefined {
  if (before === after) return undefined;
  for (const key in before) {
    if (key !== 'geometry' && key !== 'properties' && !sameJSON(before[key], after[key])) return 'replace';
  }
  for (const key in after) {
    if (!Object.hasOwn(before, key)) return 'replace';
  }

  const update: FeatureUpdate = { id, addOrUpdateProperties: [] };
  let changed = false;
  if (!sameJSON(before.geometry, after.geometry)) {
    // MapLibre takes an update without a new geometry as one that keeps it,
    // and its worker has nothing to give a new geometry to for a feature it
    // did not index.
    if (after.geometry == null || !isIndexed(before.geometry)) return 'replace';
    update.newGeometry = after.geometry;
    changed = true;
  }

  const old = before.properties;
  const now = after.properties;
  if (old !== now) {
    if (!isObject(old) || !isObject(now)) return sameJSON(old, now) ? (changed ? update : undefined) : 'replace';
    for (const key in old) {
      if (Object.hasOwn(now, key)) continue;
      (update.removeProperties ??= []).push(key);
      changed = true;
    }
    for (const key in now) {
      const value = now[key];
      if (Object.hasOwn(old, key) && sameJSON(old[key], value)) continue;
      update.addOrUpdateProperties.push({ key, value });
      changed = true;
    }
  }
  return changed ? update : undefined;
}

/**
 * The difference that takes a source holding `from` to `to`, with the
 * features of `drawn` drawn as those drawings say instead of as they are,
 * and how many features it touches. With `only`, it looks at those ids
 * alone.
 */
export function diffFeatures(
  from: ReadonlyMap<FeatureId, Feature>,
  to: ReadonlyMap<FeatureId, Feature>,
  drawn: ReadonlyMap<FeatureId, Drawing> = NO_DRAWINGS,
  only?: Iterable<FeatureId>
): { diff: SourceDiff; touched: number } {
  const diff: SourceDiff = { remove: [], add: [], update: [] };
  let touched = 0;

  const visit = (id: FeatureId) => {
    const before = from.get(id);
    const next = to.get(id);
    if (!next) {
      if (before) {
        diff.remove.push(id);
        touched++;
      }
      return;
    }
    const after = drawnAt(next, drawn.get(id));
    if (!before) {
      diff.add.push(after);
      touched++;
      return;
    }
    const update = featureUpdate(id, before, after);
    if (update === undefined) return;
    touched++;
    if (update === 'replace') {
      diff.remove.push(id);
      diff.add.push(after);
    } else {
      diff.update.push(update);
    }
  };

  if (only) {
    for (const id of only) visit(id);
  } else {
    for (const id of to.keys()) visit(id);
    for (const id of from.keys()) if (!to.has(id)) visit(id);
  }
  return { diff, touched };
}

/** The value of `key` among the properties of `feature`. */
const propertyOf = (feature: Feature, key: string) => (isObject(feature.properties) ? feature.properties[key] : undefined);

/**
 * The features of `to` whose geometry is not the one they had in `from`,
 * or whose value of one of `properties` is not, those that came, and those
 * that went.
 */
export function featureMoves(
  from: ReadonlyMap<FeatureId, Feature>,
  to: ReadonlyMap<FeatureId, Feature>,
  properties: readonly string[] = []
): FeatureMove[] {
  const moves: FeatureMove[] = [];
  for (const [id, feature] of to) {
    const before = from.get(id);
    if (!before) {
      moves.push({ id, from: undefined, to: feature });
    } else if (
      before !== feature &&
      (!sameJSON(before.geometry, feature.geometry) ||
        properties.some((key) => !sameJSON(propertyOf(before, key), propertyOf(feature, key))))
    ) {
      moves.push({ id, from: before, to: feature });
    }
  }
  for (const [id, feature] of from) {
    if (!to.has(id)) moves.push({ id, from: feature, to: undefined });
  }
  return moves;
}
