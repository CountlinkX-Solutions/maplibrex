/**
 * Layer visibility - the visibility the user chose for the layers of a map,
 * kept in the browser (#177, #206)
 *
 * A legend's entries with `layers` and a layer switcher's overlays hide and
 * show layers in the browser, with no round trip. They are holders of this
 * record: each holds the ids of the layers it shows the state of, reads
 * whether each is shown, and chooses; every holder is told of a change,
 * so two over the same layers stay in step. The record is kept per map id,
 * not per map: a map rendered again under its id gets the choices.
 *
 * Where a choice applies. MapLibre's `visibility` layout property, on the
 * layer with the id, whoever added it: a layer component's, or a layer of
 * the map's own style. It applies now, if the layer is on the map, and
 * again whenever the layer is there anew:
 *
 * - A layer component (core/managed-layer.ts) adds its layer with the
 *   choice in its layout, so it is never drawn otherwise in between: when
 *   it mounts after the choice, after a style change, after a change that
 *   adds the layer again, on a map rendered again. A source replaced under
 *   its layers puts them back as they were, the choice included
 *   (core/managed-source.ts).
 * - An applier, one per map id once a choice has been made, sets the
 *   choice on every layer with a chosen id that has another visibility, on
 *   each `styledata` (which MapLibre fires after any style change, a new
 *   layer included), once a style change of the map hook has settled, and
 *   on a map rendered again once its style is ready: a layer of the map's
 *   style, or one other code adds. An id with no layer on the map is kept,
 *   silently: it may arrive later (a debug message names it, once per map).
 *
 * The LiveView and the choice. A layer component tells the record the
 * `visibility` the LiveView gives its layer, in its `layout` (`stated`):
 * the choice stands while the LiveView gives the same; a new one from the
 * LiveView (a new assign, a command of `<.geojson_layer>`) is a new
 * statement, which replaces the choice: the record drops it, the
 * component applies the LiveView's, and every holder is told. A layout
 * without `visibility` states `visible`, as MapLibre takes it.
 *
 * A layer no holder holds any longer (its legend entry removed, the
 * legend gone) has no choice any more: it gets back the visibility the
 * LiveView gives it, or, for a layer no component keeps, the one it had
 * before the record changed it.
 *
 * Whether a layer is shown, for a holder: as chosen; without a choice, as
 * the LiveView gives it; for a layer no component keeps, as it is on the
 * map; shown when it is on none of these. Anything but `"none"` shows a
 * layer (MapLibre 6 also takes an expression, which counts as shown).
 */

import type { Map } from 'maplibre-gl';

import { logger } from './logger';
import { ManagedItem, isEqual } from './managed-item';
import { MapManager } from './map-manager';
import { isStyleReady } from './style-ready';

export type Visibility = 'visible' | 'none';

/** `value`, a `visibility` as a layout gives it, as shown or hidden: anything but "none" shows a layer. */
export function visibilityOf(value: unknown): Visibility {
  return value === 'none' ? 'none' : 'visible';
}

/** A layer's `visibility` as a statement: none given is `visible`, as MapLibre takes it. */
const statement = (value: unknown): unknown => value ?? 'visible';

/** What a holder (a legend, a layer switcher) does with the record. */
export interface VisibilityHolder {
  /**
   * The ids of the layers it holds now, in place of those before. A layer
   * no holder holds any longer loses its choice (see the module comment).
   */
  hold(layerIds: Iterable<string>): void;
  /** Whether layer `layerId` is shown (see the module comment). */
  visible(layerId: string): boolean;
  /** Whether the user chose a visibility for layer `layerId`, which stands. */
  chosen(layerId: string): boolean;
  /** Show or hide `layerIds`: now, or as each arrives on the map. Every holder is told. */
  choose(layerIds: readonly string[], visible: boolean): void;
  /** Hold nothing, and hear of no change, from now on. */
  release(): void;
}

/** What a layer component keeping layer `layerId` does with the record. */
export interface KeptLayer {
  /** The LiveView gives the layer `value` as its `visibility` (undefined: none given). */
  stated(value: unknown): void;
  /** The component no longer keeps the layer. */
  release(): void;
}

interface Holder {
  ids: Set<string>;
  onChange: () => void;
}

interface Keeper {
  value: unknown;
}

/** The records, by map id, made as they are first asked for. */
const records = new globalThis.Map<string, VisibilityRecord>();

function recordFor(mapId: string): VisibilityRecord {
  let record = records.get(mapId);
  if (!record) {
    record = new VisibilityRecord(mapId);
    records.set(mapId, record);
  }
  return record;
}

/** A holder of the record of map `mapId`, told of every change by `onChange`. */
export function holdVisibility(mapId: string, onChange: () => void): VisibilityHolder {
  return recordFor(mapId).holder(onChange);
}

/** Register a layer component keeping layer `layerId` on map `mapId`, whose LiveView gives it `stated`. */
export function keepVisibility(mapId: string, layerId: string, stated: unknown): KeptLayer {
  return recordFor(mapId).keep(layerId, stated);
}

/** The visibility the user chose for layer `layerId` on map `mapId`, if any. */
export function chosenVisibility(mapId: string, layerId: string): Visibility | undefined {
  return records.get(mapId)?.choice(layerId);
}

/** For tests: forget every record, as a page loaded anew would have none. */
export function forgetLayerVisibility(): void {
  for (const record of records.values()) record.dispose();
  records.clear();
}

class VisibilityRecord {
  private readonly choices = new globalThis.Map<string, Visibility>();
  private readonly holders = new Set<Holder>();
  /** The layer component keeping each id, with the LiveView's visibility: the last one to keep it. */
  private readonly kept = new globalThis.Map<string, Keeper>();
  /** Ids whose choice was dropped, whose layer gets back what it had. */
  private readonly restoring = new Set<string>();
  /** Whether each held layer was shown when the holders were last told. */
  private shown = new globalThis.Map<string, boolean>();
  private applier?: VisibilityApplier;

  constructor(readonly mapId: string) {}

  choice(layerId: string): Visibility | undefined {
    return this.choices.get(layerId);
  }

  holder(onChange: () => void): VisibilityHolder {
    const holder: Holder = { ids: new Set(), onChange };
    this.holders.add(holder);
    let released = false;
    return {
      hold: (layerIds) => {
        if (released) return;
        const before = holder.ids;
        holder.ids = new Set(layerIds);
        this.dropUnheld(before);
        this.tell();
      },
      visible: (layerId) => this.visible(layerId),
      chosen: (layerId) => this.choices.has(layerId),
      choose: (layerIds, visible) => {
        if (!released) this.choose(layerIds, visible ? 'visible' : 'none');
      },
      release: () => {
        if (released) return;
        released = true;
        this.holders.delete(holder);
        this.dropUnheld(holder.ids);
        this.tell();
      }
    };
  }

  keep(layerId: string, stated: unknown): KeptLayer {
    const keeper: Keeper = { value: stated };
    this.kept.set(layerId, keeper);
    return {
      stated: (value) => {
        if (isEqual(statement(value), statement(keeper.value))) {
          keeper.value = value;
          return;
        }
        keeper.value = value;
        // A new statement from the LiveView: it replaces the choice, and the component applies it.
        this.choices.delete(layerId);
        this.tell();
      },
      release: () => {
        if (this.kept.get(layerId) === keeper) this.kept.delete(layerId);
        this.tell();
      }
    };
  }

  /** The visibility the LiveView gives layer `layerId`, if a component keeps it. */
  stated(layerId: string): { value: unknown } | undefined {
    return this.kept.get(layerId);
  }

  visible(layerId: string): boolean {
    const choice = this.choices.get(layerId);
    if (choice) return choice === 'visible';
    const kept = this.kept.get(layerId);
    if (kept) return visibilityOf(kept.value) === 'visible';
    return visibilityOf(onMap(MapManager.get(this.mapId), layerId)) === 'visible';
  }

  /** Every choice, by layer id. */
  entries(): IterableIterator<[string, Visibility]> {
    return this.choices.entries();
  }

  /** The ids to give back what they had, now taken. */
  takeRestoring(): string[] {
    const ids = [...this.restoring];
    this.restoring.clear();
    return ids;
  }

  /** Tell the holders, if a held layer is now shown or hidden where it was not. */
  tell(): void {
    const shown = new globalThis.Map<string, boolean>();
    for (const holder of this.holders) {
      for (const id of holder.ids) if (!shown.has(id)) shown.set(id, this.visible(id));
    }
    const changed = shown.size !== this.shown.size || [...shown].some(([id, visible]) => this.shown.get(id) !== visible);
    this.shown = shown;
    if (!changed) return;
    for (const holder of [...this.holders]) {
      try {
        holder.onChange();
      } catch (error) {
        console.error('[MaplibreX] Error showing the visibility of layers:', error);
      }
    }
  }

  dispose(): void {
    this.applier?.destroy();
    this.applier = undefined;
    this.holders.clear();
  }

  private choose(layerIds: readonly string[], visibility: Visibility): void {
    for (const id of layerIds) {
      this.choices.set(id, visibility);
      this.restoring.delete(id);
    }
    this.apply();
    this.tell();
  }

  /** Drop the choice of each of `ids` that no holder holds now; its layer gets back what it had. */
  private dropUnheld(ids: Iterable<string>): void {
    let dropped = false;
    for (const id of ids) {
      if ([...this.holders].some((holder) => holder.ids.has(id))) continue;
      if (this.choices.delete(id)) {
        this.restoring.add(id);
        dropped = true;
      }
    }
    if (dropped) this.apply();
  }

  /** Bring the layers on the map in line with the choices, now or once the map can take it. */
  private apply(): void {
    if (this.applier) {
      this.applier.apply();
    } else {
      this.applier = new VisibilityApplier(this);
    }
  }
}

/** The `visibility` layer `layerId` has on `map`, if it is there and the map can say. */
function onMap(map: Map | undefined, layerId: string): unknown {
  if (!map) return undefined;
  try {
    return isStyleReady(map) && map.getLayer(layerId) ? map.getLayoutProperty(layerId, 'visibility') : undefined;
  } catch {
    // A map removed by its own hook has no style left to ask.
    return undefined;
  }
}

/**
 * Sets the choices of a record on the layers of its map, and gives a layer
 * whose choice was dropped back what it had (see the module comment).
 */
class VisibilityApplier extends ManagedItem {
  /** What each layer object it changed had before, as MapLibre holds it. */
  private readonly found = new WeakMap<object, unknown>();
  /** The chosen ids with no layer on the map, already named in a debug message. */
  private missing = new Set<string>();

  constructor(private readonly record: VisibilityRecord) {
    super(record.mapId, 'layer visibility', ['styledata']);
    this.start();
  }

  /** Apply now, or once the style change in progress has settled, or the style is ready. */
  apply(): void {
    this.reconcileOnceSettled(false);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopWatching();
  }

  protected mapRemoved(): void {
    this.missing = new Set();
  }

  protected reconcile(): void {
    const map = this.map;
    if (!map || this.destroyed || !this.isRegistered(map)) return;
    if (!isStyleReady(map)) {
      this.waitForStyle(map);
      return;
    }
    try {
      for (const [id, visibility] of this.record.entries()) this.set(map, id, visibility);
      for (const id of this.record.takeRestoring()) this.restore(map, id);
    } catch (error) {
      console.error('[MaplibreX] Error applying the visibility of layers:', error);
    }
    this.record.tell();
  }

  private set(map: Map, id: string, visibility: Visibility): void {
    const layer = map.getLayer(id);
    if (!layer) {
      if (!this.missing.has(id)) {
        this.missing.add(id);
        logger.debug(`[MaplibreX] Layer "${id}" is not on map "${this.mapId}" yet: its visibility applies when it is`);
      }
      return;
    }
    this.missing.delete(id);
    const current = map.getLayoutProperty(id, 'visibility');
    if (visibilityOf(current) === visibility) return;
    if (!this.found.has(layer)) this.found.set(layer, current);
    map.setLayoutProperty(id, 'visibility', visibility);
  }

  /** Give layer `id`, whose choice was dropped, what the LiveView gives it, or what it had before. */
  private restore(map: Map, id: string): void {
    const layer = map.getLayer(id);
    if (!layer) return;
    const kept = this.record.stated(id);
    if (!kept && !this.found.has(layer)) return;
    const value = statement(kept ? kept.value : this.found.get(layer));
    if (isEqual(statement(map.getLayoutProperty(id, 'visibility')), value)) return;
    map.setLayoutProperty(id, 'visibility', value as Visibility);
  }
}
