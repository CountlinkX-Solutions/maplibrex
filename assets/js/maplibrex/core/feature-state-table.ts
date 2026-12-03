/**
 * FeatureStateTable - the feature state the library sets on a source (#170)
 *
 * A layer component sets feature state on a source from an attribute
 * (`feature_state`, a map of feature id => state, `setAttribute`) and from
 * commands (`set`, `remove`), and keeps what it set in its own table, by
 * id. The table is the layer's: `<.geojson_layer>`'s, on the source it owns,
 * and each layer's over a source it names (`retarget` moves it to another).
 *
 * Every table on one source, and source layer, of one map writes through
 * one shared record (`FeatureStateRecord`), which outlives any one table:
 * two layers may set state on one source, a typed layer on a
 * `<.geojson_layer>`'s, say. For each feature id and key the record keeps
 * each table's value with the order it was set; the value shown is the one
 * set last; when the table that set it takes it off (a removal, the layer
 * leaving, a retarget), the value of another table shows again, or the key
 * is removed if no table holds it. The record follows the source on the
 * map (core/source-state-keeper.ts), and settles it from that, now if the
 * map can take writes, or once it can: a style change of the map hook in
 * progress, no source yet. So a change made meanwhile, a removed layer's
 * included, is never lost, and a new source gets the value each key shows
 * in one pass.
 *
 * What the record gives a source. It keeps what it gave the source object
 * MapLibre holds now, and never removes a key it did not give that object:
 * a new source object starts with none. maplibre-gl 5 (5.15.0, 5.24.1:
 * `SourceFeatureState.coalesceChanges`, `src/source/source_state.ts`)
 * throws on every frame after a key is removed from a feature that has no
 * state on the source, which freezes the map; 6.20.0 guards it. Nor does it
 * write to a source that refuses the state (`stateRefusal`): a GeoJSON
 * source given a source layer, or with `generateId`; a vector tile source
 * without one. The one exception is a table of the ids MapLibre gives the
 * features (`generatedIds`), the hover of the feature under the pointer
 * (core/layer-hover.ts): a source with `generateId` takes its state, and
 * that of no other table, whose values the record keeps but does not show
 * there. The keys set by other code, the application's own JavaScript
 * among them, are never touched, unless a table holds the same key.
 *
 * In one table, the attribute acts on a key only when its value for that
 * key changes, so a command that set the key since holds until then;
 * whichever set a key last wins. Removing state removes key by key what the
 * table holds, never the whole state of a feature or a source.
 *
 * What MapLibre does with feature state, read in maplibre-gl 6.5.0
 * (`src/`) and 5.15.0, which agree:
 *
 * - It keeps the state in a `SourceFeatureState`
 *   (`source/source_state.ts`), one for each source it adds: the
 *   `TileManager` the style creates in `addSource` (`tile/tile_manager.ts`).
 *   A source removed and added again, by a style change or by a component
 *   that replaces it, starts with none.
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
 *   state is kept but never drawn. A query (`queryRenderedFeatures`) reads
 *   the features from the tile as written, where NaN is written as 0 (pbf
 *   `writeVarint`, `+val || 0`): it reports every such feature with the id
 *   0 (#171, core/layer-hover.ts). With `promoteId`, the id is read from the
 *   feature's properties as it is (`FeatureIndex.getId`,
 *   `data/feature_index.ts`), string or number, and its state is drawn:
 *   `needsPromoteId`. A `promoteId` map names a property per source layer;
 *   the features of a source layer it leaves out get no id at all.
 */

import type { Map } from 'maplibre-gl';
import { isEqual } from './managed-item';
import { SourceStateKeeper } from './source-state-keeper';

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

/** What a table hears from its record, and what it holds. */
export interface TableOptions {
  /** MapLibre holds a new source object for the target, which the record gives the state. */
  sourceAdded?: () => void;
  /**
   * The table holds the ids MapLibre gives the features, as it reports them
   * now, for no longer than they stay with their features: a source with
   * `generateId`, which numbers them in the order of the data, takes its
   * state (#171).
   */
  generatedIds?: boolean;
}

/** The keys `Style.setFeatureState` refuses, with an error event. */
const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` as a log line shows it: JSON, cut short. */
export function shown(value: unknown): string {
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

/**
 * Why `source`, a source object MapLibre holds, takes no feature state for
 * `target`, if it does not: what `Style.setFeatureState` refuses with an
 * error event (a source layer on a GeoJSON source, none on a vector tile
 * source), and a GeoJSON source that numbers its features in the order of
 * the data (`generateId`, read through its `serialize()`), on which an id
 * does not stay with its feature.
 */
export function stateRefusal(source: object | undefined, target: StateTarget): string | undefined {
  const found = source as { type?: unknown } | undefined;
  const name = `its source "${target.source}"`;
  if (found?.type === 'geojson' && target.sourceLayer !== undefined) {
    return `${name} is a GeoJSON source, which has no source layers: leave out source_layer`;
  }
  if (found?.type === 'vector' && target.sourceLayer === undefined) {
    return `${name} is a vector tile source, which needs a source layer: give the layer source_layer`;
  }
  if (numbersFeatures(source, target)) {
    return (
      `${name} has generateId, which numbers the features in the order of the data, so that an id ` +
      'does not stay with its feature; give the features ids of their own (an "id", or promoteId)'
    );
  }
  return undefined;
}

/**
 * Whether `source`, a source object MapLibre holds, is a GeoJSON source
 * that numbers its features in the order of the data (`generateId`, read
 * through its `serialize()`), and takes state for `target`, which has no
 * source layer: the one refusal a table of generated ids writes through.
 */
function numbersFeatures(source: object | undefined, target: StateTarget): boolean {
  const found = source as { type?: unknown; serialize?: () => { generateId?: unknown } | undefined } | undefined;
  return (
    found?.type === 'geojson' &&
    target.sourceLayer === undefined &&
    typeof found.serialize === 'function' &&
    found.serialize()?.generateId === true
  );
}

/** One table's value of a key. */
interface Entry {
  readonly table: FeatureStateTable;
  readonly value: unknown;
  /** When it was set: the last one set shows. */
  readonly order: number;
}

/** The order of the writes of every table on the page. */
let writes = 0;

/** The record of each source, and source layer, of each map, while a table uses it or the source holds what it gave. */
const records = new globalThis.Map<string, FeatureStateRecord>();

/** The record for `target` on the map `mapId`, made if there is none. */
function recordFor(mapId: string, target: StateTarget): FeatureStateRecord {
  const key = JSON.stringify([mapId, target.source, target.sourceLayer ?? null]);
  let record = records.get(key);
  if (!record) {
    record = new FeatureStateRecord(key, mapId, target);
    records.set(key, record);
  }
  return record;
}

/** For tests: forget every record, as a page loaded anew would have none. */
export function forgetFeatureStateRecords(): void {
  for (const record of [...records.values()]) record.dispose();
  records.clear();
}

/**
 * The feature state the tables on one source, and source layer, of one map
 * set, and what it gave the source object MapLibre holds now.
 */
class FeatureStateRecord {
  /** Each table's value of each key, by feature id. */
  private readonly entries = new globalThis.Map<string, globalThis.Map<string, Entry[]>>();
  /** What the source object `givenTo` holds from the library, by feature id. */
  private given: StateTable = new globalThis.Map();
  private givenTo?: object;
  /** Why `givenTo` takes no state for the target, if it does not. */
  private refusal?: string;
  /** `givenTo` numbers its features (`generateId`): it takes the state of the tables of generated ids only. */
  private numbered = false;
  /** The keys whose value shown may differ from what the source holds, by feature id. */
  private dirty = new globalThis.Map<string, Set<string>>();
  private readonly tables = new Set<FeatureStateTable>();
  /** An "id" of the source's features that MapLibre reports as 0 under the pointer, by the table that told of it (#171). */
  private readonly unreadable = new globalThis.Map<FeatureStateTable, string>();
  private readonly keeper: SourceStateKeeper;
  private disposed = false;
  /** While the record is made, before its first table comes, it does not go. */
  private made = false;

  constructor(
    private readonly key: string,
    mapId: string,
    readonly target: StateTarget
  ) {
    this.keeper = new SourceStateKeeper(mapId, target.source, {
      sourceId: () => target.source,
      onNewSource: (map, source) => this.sourceAdded(map, source),
      onSameSource: (map) => this.send(map),
      onNoSource: () => this.sourceGone(),
      onMapRemoved: () => this.sourceGone()
    });
    this.made = true;
  }

  attach(table: FeatureStateTable): void {
    this.tables.add(table);
  }

  /** `table` holds nothing here any more, and what it told of the ids goes with it. */
  detach(table: FeatureStateTable): void {
    this.tables.delete(table);
    this.unreadable.delete(table);
    this.settle();
  }

  /** `table` tells of an "id" of the source's features that MapLibre reports as 0 under the pointer; `undefined` of none. */
  noteUnreadableId(table: FeatureStateTable, example: string | undefined): void {
    if (example === undefined) {
      this.unreadable.delete(table);
    } else {
      this.unreadable.set(table, example);
    }
  }

  /** An "id" of the source's features that MapLibre reports as 0 under the pointer, as a table told of it. */
  unreadableId(): string | undefined {
    for (const example of this.unreadable.values()) return example;
    return undefined;
  }

  /** `table`'s value of `key` of feature `id`: `null` takes it off. */
  put(table: FeatureStateTable, id: string, key: string, value: unknown): void {
    const keys = this.entries.get(id) ?? new globalThis.Map<string, Entry[]>();
    const entries = (keys.get(key) ?? []).filter((entry) => entry.table !== table);
    if (value != null) entries.push({ table, value, order: ++writes });
    if (entries.length > 0) {
      keys.set(key, entries);
    } else {
      keys.delete(key);
    }
    if (keys.size > 0) {
      this.entries.set(id, keys);
    } else {
      this.entries.delete(id);
    }
    this.mark(id, key);
  }

  /** Give the source what changed, if the map can take it now; otherwise it waits. */
  settle(): void {
    if (this.disposed) return;
    this.keeper.mapForWrites();
    this.disposeIfDone();
  }

  /** The source object MapLibre holds for the target now, if any. */
  source(): object | undefined {
    return this.keeper.source();
  }

  /** Why the source on the map takes no state for the target, if it does not. */
  sourceRefusal(): string | undefined {
    const source = this.keeper.source();
    return source === undefined ? undefined : source === this.givenTo ? this.refusal : stateRefusal(source, this.target);
  }

  /** Stop following the map, and leave the source as it is. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.keeper.destroy();
    if (records.get(this.key) === this) records.delete(this.key);
  }

  /** The value of `key` of feature `id` the source shows: the one set last, of a table the source takes state from. */
  private shown(id: string, key: string): unknown {
    let last: Entry | undefined;
    for (const entry of this.entries.get(id)?.get(key) ?? []) {
      if (this.numbered && !entry.table.generatedIds) continue;
      if (!last || entry.order > last.order) last = entry;
    }
    return last?.value;
  }

  private mark(id: string, key: string): void {
    const keys = this.dirty.get(id) ?? new Set<string>();
    this.dirty.set(id, keys.add(key));
  }

  /** MapLibre holds a new source object: it holds nothing from the library; give it the value each key shows. */
  private sourceAdded(map: Map, source: object): void {
    this.given = new globalThis.Map();
    this.givenTo = source;
    this.refusal = stateRefusal(source, this.target);
    this.numbered = numbersFeatures(source, this.target);
    for (const [id, keys] of this.entries) for (const key of keys.keys()) this.mark(id, key);
    for (const table of [...this.tables]) table.sourceAdded();
    this.send(map);
  }

  /** The source, or the map, is gone, and what it was given with it. */
  private sourceGone(): void {
    this.given = new globalThis.Map();
    this.givenTo = undefined;
    this.refusal = undefined;
    this.numbered = false;
    this.disposeIfDone();
  }

  /** Give the source on `map` the value each changed key shows, and take off those no table holds. */
  private send(map: Map): void {
    const dirty = this.dirty;
    this.dirty = new globalThis.Map();
    // A source that takes no state is given none, and so has nothing to take off; one that
    // numbers its features takes that of the tables of generated ids (see `shown`).
    if (this.refusal === undefined || this.numbered) {
      for (const [id, keys] of dirty) this.sendFeature(map, id, keys);
    }
    this.disposeIfDone();
  }

  private sendFeature(map: Map, id: string, keys: Set<string>): void {
    const feature = this.feature(id);
    const given = this.given.get(id) ?? new globalThis.Map<string, unknown>();
    const set: [string, unknown][] = [];
    const removed: string[] = [];
    for (const key of keys) {
      const value = this.shown(id, key);
      if (value !== undefined) {
        set.push([key, value]);
      } else if (given.has(key)) {
        // Only a key this source object was given: maplibre-gl 5 freezes on any other.
        removed.push(key);
      }
    }
    if (set.length > 0) {
      if (this.write('setting', () => map.setFeatureState(feature, Object.fromEntries(set)))) {
        for (const [key, value] of set) given.set(key, value);
      } else {
        for (const [key] of set) this.mark(id, key);
      }
    }
    for (const key of removed) {
      if (this.write('removing', () => map.removeFeatureState(feature, key))) {
        given.delete(key);
      } else {
        this.mark(id, key);
      }
    }
    if (given.size > 0) {
      this.given.set(id, given);
    } else {
      this.given.delete(id);
    }
  }

  private feature(id: string): { source: string; sourceLayer?: string; id: string } {
    const { source, sourceLayer } = this.target;
    return sourceLayer === undefined ? { source, id } : { source, sourceLayer, id };
  }

  /** Make one write to the map; whether it went: one MapLibre throws for is logged. */
  private write(action: string, call: () => unknown): boolean {
    try {
      call();
      return true;
    } catch (error) {
      const { source, sourceLayer } = this.target;
      const layer = sourceLayer === undefined ? '' : ` (source layer "${sourceLayer}")`;
      console.error(`[MaplibreX] Error ${action} feature state on "${source}"${layer}:`, error);
      return false;
    }
  }

  /** No table uses the record, and the source holds nothing from it: it goes. */
  private disposeIfDone(): void {
    if (this.made && this.tables.size === 0 && this.given.size === 0) this.dispose();
  }
}

export class FeatureStateTable {
  /** What this table set and holds: the keys of each feature, by id. */
  private readonly held: StateTable = new globalThis.Map();
  /** The attribute's last value, as `given` reads it. */
  private attribute: StateTable = new globalThis.Map();
  private record: FeatureStateRecord;
  private released = false;

  /**
   * @param mapId the map whose source, `target`, the state goes to
   */
  constructor(
    private readonly mapId: string,
    target: StateTarget,
    private readonly options: TableOptions = {}
  ) {
    this.record = recordFor(mapId, target);
    this.record.attach(this);
  }

  /** Where the state goes. */
  get target(): StateTarget {
    return this.record.target;
  }

  /** Whether the table holds the ids MapLibre gives the features (`TableOptions.generatedIds`). */
  get generatedIds(): boolean {
    return this.options.generatedIds === true;
  }

  /** The state this table holds for feature `id`. */
  state(id: string | number): FeatureStateValues {
    return Object.fromEntries(this.held.get(String(id)) ?? []);
  }

  /** The ids of the features this table holds state for, as they were given. */
  ids(): string[] {
    return [...this.held.keys()];
  }

  /** The source object MapLibre holds for the target now, if any. */
  source(): object | undefined {
    return this.record.source();
  }

  /** Why the source on the map takes no state for the target, if it does not (`stateRefusal`). */
  sourceRefusal(): string | undefined {
    return this.record.sourceRefusal();
  }

  /**
   * Tell every table on the source that its features have "id"s MapLibre
   * reports as 0 under the pointer, such as `example`, or, with
   * `undefined`, that they have none (#171): the owner of the data, a
   * `<.geojson_layer>`, knows. What it told goes when it is released.
   */
  setUnreadableId(example: string | undefined): void {
    if (!this.released) this.record.noteUnreadableId(this, example);
  }

  /** An "id" of the source's features that MapLibre reports as 0 under the pointer, as the owner of the data told. */
  unreadableId(): string | undefined {
    return this.record.unreadableId();
  }

  /** Merge `states` into the state of their features; a `null` value removes a key this table set. */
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

  /** Remove, of the features `ids` (every one this table set state on, without), the key `key` (every key it set, without). */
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

  /** Forget everything, the attribute's last value included: what this table set comes off the source. */
  clear(): void {
    this.takeOff();
    this.held.clear();
    this.attribute = new globalThis.Map();
    this.record.settle();
  }

  /** Make `target` where the state goes: off the source named before, onto this one. */
  retarget(target: StateTarget): void {
    const next = recordFor(this.mapId, target);
    if (next === this.record || this.released) return;
    this.takeOff();
    this.record.detach(this);
    this.record = next;
    next.attach(this);
    for (const [id, keys] of this.held) for (const [key, value] of keys) next.put(this, id, key, value);
    next.settle();
  }

  /** The layer goes: what this table set comes off its source, now or once the map can take it. */
  release(): void {
    if (this.released) return;
    this.released = true;
    this.takeOff();
    this.record.detach(this);
  }

  /** Give the source what changed now, if the map can take it: for a source just added. */
  check(): void {
    this.record.settle();
  }

  /** For the record: MapLibre holds a new source object for the target. */
  sourceAdded(): void {
    if (!this.released) this.options.sourceAdded?.();
  }

  /** Take every value this table holds off the record. */
  private takeOff(): void {
    for (const [id, keys] of this.held) for (const key of keys.keys()) this.record.put(this, id, key, null);
  }

  /** Take `changes` into the table, and to its record. */
  private apply(changes: StateTable): void {
    if (changes.size === 0 || this.released) return;
    for (const [id, keys] of changes) {
      const held = this.held.get(id) ?? new globalThis.Map<string, unknown>();
      for (const [key, value] of keys) {
        if (value == null) {
          // Only a key this table set: never one of other code.
          if (held.delete(key)) this.record.put(this, id, key, null);
        } else {
          held.set(key, value);
          this.record.put(this, id, key, value);
        }
      }
      if (held.size > 0) {
        this.held.set(id, held);
      } else {
        this.held.delete(id);
      }
    }
    this.record.settle();
  }
}

/** Why `payload` is not an object of the keys `allowed` only, if it is not. */
export function otherKeys(payload: unknown, allowed: readonly string[]): string | undefined {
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
