/**
 * FeatureStateTable - the feature state the library sets on one source (#170)
 *
 * A layer component sets feature state on its source from an attribute
 * (`feature_state`, a map of feature id => state, `setAttribute`) and from
 * commands (`set`, `remove`), and keeps what it set in this table, by id,
 * so that it can give it again to a source MapLibre added anew (`restore`).
 * The table is tied to a source, and for a vector tile source to a source
 * layer (`retarget` moves it), not to a component: the GeoJSON layer hook
 * uses it for the source it owns, and the layer hooks for the source they
 * name (core/source-state-keeper.ts).
 *
 * Changes made while no map can take them (none registered, its style
 * changing, the source not there) are kept as pending, for the source that
 * was there: `flush` sends them to that same source if it is still there
 * after, as a source a layer does not own can be through a style change;
 * `restore`, for a new source, gives it all the state held instead.
 *
 * Only the keys the library set are its own. The attribute acts on a key
 * only when its value for that key changes, so a command that set the key
 * since holds until then; whichever set a key last wins. Removing state,
 * from the attribute or a command, removes key by key what the library
 * holds, never the whole state of a feature or a source: keys set by other
 * code, the application's own JavaScript among them, stay as they are.
 *
 * What MapLibre does with feature state, read in maplibre-gl 6.5.0
 * (`src/`) and 5.15.0, which agree:
 *
 * - It keeps the state in a `SourceFeatureState`
 *   (`source/source_state.ts`), one for each source it adds: the
 *   `TileManager` the style creates in `addSource` (`tile/tile_manager.ts`).
 *   A source removed and added again, by a style change or by a component
 *   that replaces it, starts with none: `restore` is for that new source.
 * - It keys the state by `String(featureId)` (`updateState`, `getState`):
 *   21 and "21" are one feature. Ids arrive here as JSON object keys,
 *   strings, and go to MapLibre as such.
 * - It keeps state for an id whatever the data holds (nothing checks the
 *   id against the features), and gives each tile the whole table when it
 *   loads (`initializeTileState`, on every tile load and reload). New data,
 *   `setData` or `updateData`, reloads the tiles of the same source and
 *   keeps the state: a feature that leaves the data and comes back has its
 *   state again, with nothing to restore.
 * - It draws a feature's state by the number of its id (`getNumericId`,
 *   `data/feature_position_map.ts`: the number, or a hash of a string that
 *   is not one). A GeoJSON feature's "id" reaches the tiles as a number
 *   (`FeatureWrapper`, `parseInt(id, 10)` for a string, in @maplibre/vt-pbf
 *   4.2 and 4.3), so a string id that is not a number becomes NaN, and its
 *   state is kept but never drawn. With `promoteId`, the id is read from the
 *   feature's properties as it is (`FeatureIndex.getId`,
 *   `data/feature_index.ts`), string or number, and its state is drawn:
 *   `needsPromoteId`.
 */

import type { Map } from 'maplibre-gl';
import { isEqual } from './managed-item';

/** Where the state goes: a source, and for a vector tile source the source layer. */
export interface StateTarget {
  readonly source: string;
  readonly sourceLayer?: string;
}

/** A feature's state, key => value; in a change, a `null` value removes its key. */
export type FeatureStateValues = Record<string, unknown>;

/** State by feature id. */
export type FeatureStates = Record<string, FeatureStateValues>;

/** What `layer:remove_feature_state` removes: of the features `ids` (all, without), the key `key` (all, without). */
export interface Removal {
  ids?: string[];
  key?: string;
}

/** Keys by feature id, as held or changed: in a change, a `null` value removes its key. */
type StateTable = globalThis.Map<string, globalThis.Map<string, unknown>>;

/** The keys `Style.setFeatureState` refuses, with an error event. */
const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` as a log line shows it: JSON, cut short. */
function shown(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

/** The state an attribute gives, without `null` values or empty states: those give nothing. */
function given(states: FeatureStates | undefined): StateTable {
  const table: StateTable = new globalThis.Map();
  for (const [id, state] of Object.entries(states ?? {})) {
    const keys = new globalThis.Map(Object.entries(state).filter(([, value]) => value != null));
    if (keys.size > 0) table.set(id, keys);
  }
  return table;
}

export class FeatureStateTable {
  /** What the library set and holds: the keys of each feature, by id. */
  private readonly held: StateTable = new globalThis.Map();
  /** The attribute's last value, as `given` reads it. */
  private attribute: StateTable = new globalThis.Map();
  /** Changes no map could take when they were made, for `flush`: a `null` value removes a key the library had set. */
  private pending: StateTable = new globalThis.Map();

  /**
   * @param mapOf the map that has the source and can take its state now,
   *   if any; state given while there is none is kept for `restore` and
   *   `flush`
   */
  constructor(
    private where: StateTarget,
    private readonly mapOf: () => Map | undefined
  ) {}

  /** Where the state goes. */
  get target(): StateTarget {
    return this.where;
  }

  /** The state the library holds for feature `id`. */
  state(id: string | number): FeatureStateValues {
    return Object.fromEntries(this.held.get(String(id)) ?? []);
  }

  /** The ids of the features the library holds state for, as they were given. */
  ids(): string[] {
    return [...this.held.keys()];
  }

  /** Merge `states` into the state of their features; a `null` value removes a key the library set. */
  set(states: FeatureStates): void {
    const changes: StateTable = new globalThis.Map();
    for (const [id, state] of Object.entries(states)) changes.set(id, new globalThis.Map(Object.entries(state)));
    this.apply(changes);
  }

  /**
   * The attribute's new value: set the keys whose value changed since its
   * last one, and remove those it no longer gives. `undefined`: no
   * attribute.
   */
  setAttribute(states: FeatureStates | undefined): void {
    const next = given(states);
    const changes: StateTable = new globalThis.Map();
    const change = (id: string, key: string, value: unknown) => {
      const keys = changes.get(id) ?? new globalThis.Map<string, unknown>();
      changes.set(id, keys.set(key, value));
    };
    for (const [id, keys] of next) {
      const previous = this.attribute.get(id);
      for (const [key, value] of keys) {
        if (!previous?.has(key) || !isEqual(previous.get(key), value)) change(id, key, value);
      }
    }
    for (const [id, keys] of this.attribute) {
      for (const key of keys.keys()) {
        if (!next.get(id)?.has(key)) change(id, key, null);
      }
    }
    this.attribute = next;
    this.apply(changes);
  }

  /** Remove, of the features `ids` (every one the library set state on, without), the key `key` (every key it set, without). */
  remove(ids?: readonly (string | number)[], key?: string): void {
    const changes: StateTable = new globalThis.Map();
    for (const id of ids?.map(String) ?? [...this.held.keys()]) {
      const keys = this.held.get(id);
      if (!keys) continue;
      const removed = key === undefined ? [...keys.keys()] : keys.has(key) ? [key] : [];
      if (removed.length > 0) changes.set(id, new globalThis.Map(removed.map((name) => [name, null])));
    }
    this.apply(changes);
  }

  /** Give `map`'s source, one MapLibre added anew, all of the state the library holds; what was pending is in it. */
  restore(map: Map): void {
    this.pending = new globalThis.Map();
    for (const [id, keys] of this.held) {
      this.write('setting', () => map.setFeatureState(this.feature(id), Object.fromEntries(keys)));
    }
  }

  /** Whether changes wait for `flush`. */
  hasPending(): boolean {
    return this.pending.size > 0;
  }

  /** Send the changes no map could take when they were made to `map`'s source, the one that was there then. */
  flush(map: Map): void {
    const pending = this.pending;
    this.pending = new globalThis.Map();
    for (const [id, keys] of pending) this.send(map, id, keys);
  }

  /**
   * Take the state the library set off `map`'s source, key by key, and keep
   * it in the table: for a layer that leaves a source it does not own.
   */
  withdraw(map: Map): void {
    const removed: StateTable = new globalThis.Map();
    for (const [id, keys] of [...this.held, ...this.pending]) {
      const names = removed.get(id) ?? new globalThis.Map<string, unknown>();
      for (const key of keys.keys()) names.set(key, null);
      removed.set(id, names);
    }
    this.pending = new globalThis.Map();
    for (const [id, keys] of removed) this.send(map, id, keys);
  }

  /** Make `target` where the state goes from now on; what was pending was for the source before. */
  retarget(target: StateTarget): void {
    this.where = target;
    this.pending = new globalThis.Map();
  }

  /** Forget everything, the attribute's last value included, and leave the map as it is. */
  clear(): void {
    this.held.clear();
    this.attribute = new globalThis.Map();
    this.pending = new globalThis.Map();
  }

  /** Take `changes` into the table, and to the map if it can take them now. */
  private apply(changes: StateTable): void {
    if (changes.size === 0) return;
    const map = this.mapOf();
    for (const [id, keys] of changes) {
      const held = this.held.get(id) ?? new globalThis.Map<string, unknown>();
      const made = new globalThis.Map<string, unknown>();
      for (const [key, value] of keys) {
        if (value == null) {
          // Only a key the library set: never one of other code.
          if (held.delete(key)) made.set(key, null);
        } else {
          held.set(key, value);
          made.set(key, value);
        }
      }
      if (held.size > 0) {
        this.held.set(id, held);
      } else {
        this.held.delete(id);
      }
      if (map) {
        this.send(map, id, made);
      } else if (made.size > 0) {
        const pending = this.pending.get(id) ?? new globalThis.Map<string, unknown>();
        for (const [key, value] of made) pending.set(key, value);
        this.pending.set(id, pending);
      }
    }
  }

  /** Give `map` the changes `keys` of feature `id`: a value sets its key, `null` removes it. */
  private send(map: Map, id: string, keys: globalThis.Map<string, unknown>): void {
    const feature = this.feature(id);
    const set = [...keys].filter(([, value]) => value != null);
    if (set.length > 0) this.write('setting', () => map.setFeatureState(feature, Object.fromEntries(set)));
    for (const [key, value] of keys) {
      if (value == null) this.write('removing', () => map.removeFeatureState(feature, key));
    }
  }

  private feature(id: string): { source: string; sourceLayer?: string; id: string } {
    const { source, sourceLayer } = this.where;
    return sourceLayer === undefined ? { source, id } : { source, sourceLayer, id };
  }

  /** Make one write to the map; one MapLibre throws for is logged, and the table keeps the state. */
  private write(action: string, call: () => unknown): void {
    try {
      call();
    } catch (error) {
      const { source, sourceLayer } = this.target;
      const layer = sourceLayer === undefined ? '' : ` (source layer "${sourceLayer}")`;
      console.error(`[MaplibreX] Error ${action} feature state on "${source}"${layer}:`, error);
    }
  }
}

/** Why `payload` is not an object of the keys `allowed` only, if it is not. */
function otherKeys(payload: unknown, allowed: readonly string[]): string | undefined {
  if (!isObject(payload)) return `its payload must be a map, got ${shown(payload)}`;
  const other = Object.keys(payload).filter((key) => !allowed.includes(key));
  if (other.length === 0) return undefined;
  return `its payload has keys it does not take: ${other.join(', ')}; it takes ${allowed.join(', ')}`;
}

/** `value` as a map of feature id => map of state, or why it is not one. */
export function readStates(value: unknown): FeatureStates | string {
  if (!isObject(value)) return `states must be a map of feature id => map of state, got ${shown(value)}`;
  for (const [id, state] of Object.entries(value)) {
    if (!isObject(state)) return `the state of feature "${id}" must be a map of key => value, got ${shown(state)}`;
    const forbidden = Object.keys(state).find((key) => FORBIDDEN_KEYS.includes(key));
    if (forbidden !== undefined) return `the state of feature "${id}" has the key "${forbidden}", which MapLibre refuses`;
  }
  return value as FeatureStates;
}

/** The states of a `layer:set_feature_state` payload, or why it does not take it. */
export function readSetPayload(payload: unknown): FeatureStates | string {
  const other = otherKeys(payload, ['layer_id', 'states']);
  if (other !== undefined) return other;
  return readStates((payload as Record<string, unknown>).states);
}

/** What a `layer:remove_feature_state` payload removes, or why it does not take it. */
export function readRemoval(payload: unknown): Removal | string {
  const other = otherKeys(payload, ['layer_id', 'ids', 'key']);
  if (other !== undefined) return other;
  const { ids, key } = payload as Record<string, unknown>;
  const removal: Removal = {};
  if (ids !== undefined) {
    const valid = (id: unknown) => typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
    if (!Array.isArray(ids) || !ids.every(valid)) {
      return `ids must be a list of feature ids, strings or numbers, got ${shown(ids)}`;
    }
    removal.ids = ids.map(String);
  }
  if (key !== undefined) {
    if (typeof key !== 'string' || key === '') return `key must be the name of a key of the state, got ${shown(key)}`;
    removal.key = key;
  }
  return removal;
}

/**
 * Whether feature state for `id` reaches a GeoJSON feature only through
 * `promoteId`: MapLibre draws the state of a feature's own "id" only when
 * it is a number, or a string of one (see the module comment).
 */
export function needsPromoteId(id: string): boolean {
  return id.trim() === '' || Number.isNaN(Number(id));
}
