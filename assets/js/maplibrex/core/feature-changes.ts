/**
 * The features a LiveView pushes to a `<.geojson_layer>` (#137):
 * `layer:update_data`, with `add`, `update` and `remove`
 *
 * `readChanges` reads and checks a push's payload; `withChanges` makes the
 * collection the layer shows with the changes made, sharing every feature
 * it leaves alone with the one it was, so that the difference to the
 * source (core/feature-diff.ts) finds them unchanged at a glance.
 *
 * The changes, in the order MapLibre applies a difference: the ids of
 * `remove` go, then each feature of `add`, then each of `update`, takes the
 * place of the feature of its id, or is added after the others when there
 * is none. Both replace the whole feature: an update gives the feature, not
 * the change to it. A later feature of one id wins over an earlier one.
 */

import { type Feature, type FeatureCollection, type FeatureId, featureIdOf } from './feature-diff';

export interface FeatureChanges {
  remove: FeatureId[];
  add: Feature[];
  update: Feature[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The keys a push takes: its layer, and the changes. */
const KEYS = new Set(['layer_id', 'add', 'update', 'remove']);

/** Where a feature's id is, for a message. */
export const idPlace = (promoteId?: string) =>
  promoteId === undefined ? 'an "id", a string or a number' : `a "${promoteId}" property (promote_id), a string or a number`;

function isFeature(value: unknown): value is Feature {
  return (
    isObject(value) &&
    value.type === 'Feature' &&
    (value.geometry === null || (isObject(value.geometry) && typeof value.geometry.type === 'string')) &&
    (value.properties == null || isObject(value.properties))
  );
}

function readFeatures(payload: Record<string, unknown>, key: 'add' | 'update', promoteId?: string): Feature[] | string {
  const list = payload[key];
  if (list == null) return [];
  if (!Array.isArray(list)) return `${key} is not a list of GeoJSON Features`;
  for (let index = 0; index < list.length; index++) {
    if (!isFeature(list[index])) return `${key}[${index}] is not a GeoJSON Feature`;
    if (featureIdOf(list[index], promoteId) === undefined) return `${key}[${index}] has no id: give it ${idPlace(promoteId)}`;
  }
  return list;
}

/** The changes `payload` asks for, or why it cannot be applied. */
export function readChanges(payload: unknown, promoteId?: string): FeatureChanges | string {
  if (!isObject(payload)) return 'its payload is not a map';
  const unknown = Object.keys(payload).filter((key) => !KEYS.has(key));
  if (unknown.length > 0) {
    return `it does not take ${unknown.map((key) => `"${key}"`).join(', ')}: it takes add, update and remove`;
  }

  const add = readFeatures(payload, 'add', promoteId);
  if (typeof add === 'string') return add;
  const update = readFeatures(payload, 'update', promoteId);
  if (typeof update === 'string') return update;

  const remove = payload.remove ?? [];
  if (!Array.isArray(remove)) return 'remove is not a list of ids';
  for (let index = 0; index < remove.length; index++) {
    if (featureIdOf({ id: remove[index] }) === undefined) return `remove[${index}] is not an id, a string or a number`;
  }
  return { remove, add, update };
}

/** Whether `changes` change nothing. */
export const noChanges = (changes: FeatureChanges) =>
  changes.remove.length === 0 && changes.add.length === 0 && changes.update.length === 0;

/**
 * `data` with `changes` made; every feature of `data` has an id of its own
 * under `promoteId`, which the caller checked.
 */
export function withChanges(data: FeatureCollection, changes: FeatureChanges, promoteId?: string): FeatureCollection {
  const removed = new Set(changes.remove);
  const placed = new Map<FeatureId, Feature>();
  for (const feature of [...changes.add, ...changes.update]) placed.set(featureIdOf(feature, promoteId)!, feature);

  const features: Feature[] = [];
  for (const feature of data.features) {
    const id = featureIdOf(feature, promoteId)!;
    if (removed.has(id)) continue;
    const replacement = placed.get(id);
    if (replacement) placed.delete(id);
    features.push(replacement ?? feature);
  }
  for (const feature of placed.values()) features.push(feature);
  return { ...data, features };
}
