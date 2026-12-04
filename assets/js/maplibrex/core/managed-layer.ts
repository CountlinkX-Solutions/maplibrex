/**
 * ManagedLayer - one style layer kept on a map for as long as its component lives
 *
 * A layer component describes the layer it wants (its desired state) and this
 * class keeps the map in line with it, whatever the map is doing:
 *
 * - it waits for the map to be registered (`MapManager.whenReady`, #17) and
 *   for its style to accept layers (`whenStyleReady`, #12);
 * - it waits for the layer's source and adds the layer once the source
 *   appears, in whatever order the two were mounted (#5);
 * - `update()` applies a new desired state in place where MapLibre can, and
 *   removes and re-adds the layer where it cannot (#3);
 * - it puts the layer back, as currently desired, after a style change drops
 *   it (#4), and on the map rendered again under its map id after its map
 *   is removed (#82; see ManagedItem), with its layer listeners;
 * - `destroy()` removes the layer, if it added it, every listener and every
 *   pending wait, and gives back the canvas cursor it showed;
 * - while the map hook changes the style (#51), it leaves the map alone: an
 *   update, and the removal by `destroy()`, wait until the new style is in
 *   place, and an update is then applied to the layer as put back on it.
 *
 * A layer with its id that is already on the map, from the map style or other
 * code, is taken over (#46; see ManagedItem): `update()` changes it in place
 * but does not re-add it, and `destroy()` leaves it on the map.
 *
 * A custom layer (`DesiredLayer.custom`, a MapLibre `CustomLayerInterface`,
 * which `<.custom_layer>` draws with) is kept the same way: it is added as
 * its own object, its zoom range is set once it is on the map, and a new
 * object replaces it in its place.
 *
 * The waiting and the map listeners come from ManagedItem
 * (core/managed-item.ts), shared with ManagedSource. A layer tells
 * ManagedSource when it leaves the map, so a source removal waiting for it
 * goes ahead at once (#18), and does not warn about a missing source that a
 * source component is about to add.
 *
 * Style changes are detected through `styledata`, which every way of changing
 * the style fires (maplibre-gl 5.0.0 fires no `style.load` after a diff), and
 * the arrival of the layer's source through that source's `sourcedata`.
 * MapLibre fires `styledata` on the frame after any style change, this layer's
 * own `addLayer` included, and `sourcedata` for every tile, so reconciling is
 * idempotent and, in its common case (the layer is on the map), costs one
 * `getLayer` lookup.
 *
 * The cursor over the layer's features (`ManagedLayerOptions.cursor`, #114)
 * is shown by the layer's own `mouseenter` listener and given back by its
 * `mouseleave` listener, merged with the component's listeners of those
 * types, so a layer has one listener of each type whatever it shows them
 * for: MapLibre queries the features under the pointer for each hover
 * listener on every pointer move. The canvas cursor is shared by the layers
 * of the map (core/canvas-cursor.ts). It is given back too whenever the
 * listeners are detached: the layer is destroyed, its map removed, or its
 * listeners or cursor changed. Listeners attached again start with the
 * pointer outside the features, as MapLibre's do, and show the cursor at the
 * next pointer move over them.
 *
 * Only the `sourcedata` of the layer's own source counts. A diffing `setStyle`
 * applies its operations one at a time: it removes the layer (its source is
 * going), then the sources the new style lacks, each removal firing
 * `sourcedata` synchronously, and only then adds the new style's layers, from
 * the top down. A layer put back on the `sourcedata` of another source, while
 * its own was still there, would end up under the whole new basemap (and make
 * the removal of its source fail). Its own source's `sourcedata` cannot do
 * that: when the diff removes the source it is already gone, and a source the
 * diff adds reports its metadata after the diff.
 *
 * Layer order. A layer goes under its `beforeId` layer, or on top. Among the
 * layers kept by ManagedLayers on the same map, those with the same `beforeId`
 * stay in the order they were first added in: a layer put back (after a style
 * change, or re-added by `update()`) goes under the first of them added after
 * it that is in place, whatever order they come back in.
 *
 * The visibility the user chose (#177; core/layer-visibility.ts). A legend
 * entry or a layer switcher overlay may hide or show the layer in the
 * browser. The layer is added with that choice in its layout (a custom
 * layer gets it as it is added), so it is never drawn otherwise in
 * between; `update()` tells the record the `visibility` the LiveView gives
 * the layer, and a new one replaces the choice before it applies; while a
 * choice stands, a change of `visibility` that says the same as before
 * (none given, then `"visible"`) is not applied over it.
 *
 * A custom layer and style changes (#27). A style diff does not see custom
 * layers (MapLibre leaves them out of the style it diffs): it neither removes
 * one nor puts it back, and the new style's layers go above it, so it ends up
 * under the whole new basemap. A ManagedLayer keeping a custom layer follows
 * the map hook's style changes (`followStyleChanges`): from the start of
 * each one the layer is out of place, so the layers put back first do not go
 * under it, and once the change has settled it moves back to its place, as a
 * layer put back would go. A style rebuilt from scratch drops it, and it is
 * added again, as any layer.
 */

import type { AddLayerObject, CustomLayerInterface, FilterSpecification, Map } from 'maplibre-gl';
import type { LayoutPropertyName, PaintPropertyName } from '../types';

import { claimCursor, releaseCursor } from './canvas-cursor';
import { type KeptLayer, chosenVisibility, keepVisibility } from './layer-visibility';
import { logger } from './logger';
import { ManagedItem, isEqual, sameListeners } from './managed-item';
import { ManagedSource } from './managed-source';
import { followStyleChanges } from './style-change';
import { isStyleReady } from './style-ready';

export { isEqual };

/** A layer specification without its id: what `addLayer` takes, minus `id`. */
export interface LayerSpec {
  type: string;
  source?: string;
  'source-layer'?: string;
  paint?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  filter?: unknown;
  minzoom?: number;
  maxzoom?: number;
  [key: string]: unknown;
}

/** The layer a component wants on the map, and where in the layer order. */
export interface DesiredLayer {
  spec: LayerSpec;
  /** The layer to insert it under; on top when undefined. */
  beforeId?: string;
  /**
   * For a custom layer: the object `addLayer` takes, instead of `spec`,
   * whose `type` is then `custom` and whose only other keys are `minzoom`
   * and `maxzoom` (MapLibre takes no zoom range from a custom layer object;
   * it is set once the layer is added). Another object means another layer:
   * it replaces the one on the map.
   */
  custom?: CustomLayerInterface;
}

/** A layer-scoped map listener (`map.on(type, layerId, ...)`), also given the map. */
export type LayerListener = (event: any, map: Map) => void;

export interface ManagedLayerOptions {
  /** Names the layer in console messages, e.g. `circle layer "points"`. */
  label?: string;
  /** Called once, the first time the layer is actually on a map; not again on a map rendered again (#82). */
  onFirstAdd?: () => void;
  /**
   * Layer-scoped listeners by event type. They are attached once per map, at
   * the first add, and kept across re-adds: MapLibre keeps a layer listener
   * when its layer is removed. `setListeners` replaces them.
   */
  listeners?: Record<string, LayerListener>;
  /**
   * The CSS cursor to show over the map's canvas while the pointer is on the
   * layer's features, such as `"pointer"`; none when undefined (see the
   * module comment). `setCursor` replaces it.
   */
  cursor?: string;
}

/** One change `update()` can make to a layer already on the map. */
export type LayerChange =
  | { kind: 'paint' | 'layout'; name: string; value: unknown }
  | { kind: 'filter'; value: unknown }
  | { kind: 'zoom'; minzoom?: number; maxzoom?: number }
  | { kind: 'move'; beforeId?: string };

/** The spec keys `diffLayer` can change in place; any other changed key means a re-add. */
const IN_PLACE_KEYS = new Set(['paint', 'layout', 'filter', 'minzoom', 'maxzoom']);

/**
 * The changes that take a layer on the map from `previous` to `next` in place,
 * or `null` when it has to be removed and added again: another type, source or
 * source layer (MapLibre cannot change those on a layer), a zoom bound that is
 * no longer set (`setLayerZoomRange` ignores null, so a bound cannot be
 * cleared), another custom layer object, or any other changed spec key.
 *
 * A paint or layout property, or the filter, missing from `next` comes back
 * with an `undefined` value, which resets it to its default.
 */
export function diffLayer(previous: DesiredLayer, next: DesiredLayer): LayerChange[] | null {
  const from = previous.spec;
  const to = next.spec;

  if (previous.custom !== next.custom) return null;
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (!IN_PLACE_KEYS.has(key) && !isEqual(from[key], to[key])) return null;
  }
  if ((from.minzoom !== undefined && to.minzoom === undefined) || (from.maxzoom !== undefined && to.maxzoom === undefined)) {
    return null;
  }

  const changes: LayerChange[] = [];
  for (const kind of ['paint', 'layout'] as const) {
    const before = from[kind] ?? {};
    const after = to[kind] ?? {};
    for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (!isEqual(before[name], after[name])) changes.push({ kind, name, value: after[name] });
    }
  }
  if (!isEqual(from.filter, to.filter)) {
    changes.push({ kind: 'filter', value: to.filter });
  }
  if (from.minzoom !== to.minzoom || from.maxzoom !== to.maxzoom) {
    changes.push({ kind: 'zoom', minzoom: to.minzoom, maxzoom: to.maxzoom });
  }
  if (previous.beforeId !== next.beforeId) {
    changes.push({ kind: 'move', beforeId: next.beforeId });
  }
  return changes;
}

/** The `visibility` the LiveView gives the layer `desired` describes, in its layout; none for a custom layer. */
function statedVisibility(desired: DesiredLayer): unknown {
  return desired.custom ? undefined : desired.spec.layout?.visibility;
}

/**
 * Whether `a` and `b` are the same desired layer: equal specs and `beforeId`,
 * and the same custom layer object, if any (compared by identity: it holds
 * the layer's own state, not JSON).
 */
function sameLayer(a: DesiredLayer, b: DesiredLayer): boolean {
  return a.custom === b.custom && a.beforeId === b.beforeId && isEqual(a.spec, b.spec);
}

/** The ManagedLayers that have added their layer to each map, in the order they first did. */
const stacks = new WeakMap<Map, ManagedLayer[]>();

export class ManagedLayer extends ManagedItem {
  private desired: DesiredLayer;
  /** The desired state the layer on the map was last given, by an add or an update. */
  private applied: DesiredLayer;
  private readonly label: string;
  /** `onFirstAdd` has run (and the layer listeners are attached). */
  private wasAdded = false;
  /**
   * MapLibre refused the last add (an invalid paint value, a source of the
   * wrong type, ...) and fired an error event saying why. Retrying on every
   * map event would only repeat that error, so the next attempt waits for a
   * new desired state.
   */
  private refused = false;
  /** Added on top because the `beforeId` layer was missing: moved under it once it appears. */
  private awaitingBeforeId = false;
  /**
   * A custom layer still where a style change of the map hook left it: a
   * style diff does not see it, so it stays under the new style's layers
   * until it is put back in place (#27).
   */
  private displaced = false;
  /** Stops following the map hook's style changes; set for a custom layer. */
  private unfollow?: () => void;
  /** The missing source and `beforeId` already warned about, so each is reported once. */
  private warnedSource?: string;
  private warnedBeforeId?: string;
  /** The layer-scoped listeners to attach, from the options or `setListeners`. */
  private listeners: Record<string, LayerListener>;
  /** The cursor to show over the layer's features, from the options or `setCursor`. */
  private cursor?: string;
  /** The layer listeners as attached at the first add to the map, kept for `destroy()` to detach. */
  private attachedListeners: [string, (event: any) => void][] = [];
  private listenersAttached = false;
  /** The layer in the record of the visibility the user chose (core/layer-visibility.ts). */
  private readonly visibility: KeptLayer;

  /**
   * Start keeping layer `id` on map `mapId`: it is added as soon as the map is
   * registered, its style accepts layers and its source (if `spec` names one)
   * is on the map.
   */
  constructor(
    mapId: string,
    id: string,
    desired: DesiredLayer,
    private readonly options: ManagedLayerOptions = {}
  ) {
    super(mapId, id, ['styledata', 'sourcedata']);
    this.desired = desired;
    this.applied = desired;
    this.label = options.label ?? `layer "${id}"`;
    this.listeners = { ...options.listeners };
    this.cursor = options.cursor;
    this.visibility = keepVisibility(mapId, id, statedVisibility(desired));
    this.start();
  }

  /** Whether the layer has been on the map at least once (`onFirstAdd` has run). */
  get added(): boolean {
    return this.wasAdded;
  }

  /**
   * Make `desired` the layer's desired state. If the layer is on the map it is
   * changed now, in place where MapLibre allows it, otherwise removed and
   * added again, unless this class did not add it; if it is not on the map,
   * the next add uses it. While the map hook changes the style, the change
   * waits until the new style is in place (#51).
   */
  update(desired: DesiredLayer): void {
    if (this.destroyed || sameLayer(this.desired, desired)) return;
    // A new `visibility` from the LiveView replaces the one the user chose, before it applies.
    this.visibility.stated(statedVisibility(desired));
    this.desired = desired;
    this.refused = false;
    this.whenStyleSettles(() => this.sync());
  }

  /**
   * Make `listeners` the layer-scoped listeners, by event type. Attached ones
   * that are not among them are detached at once, and new ones attached, if
   * the layer has its listeners on a map; otherwise they are attached at the
   * next add. The same listeners again change nothing.
   */
  setListeners(listeners: Record<string, LayerListener>): void {
    if (this.destroyed || sameListeners(this.listeners, listeners)) return;
    this.listeners = { ...listeners };
    this.reattachListeners();
  }

  /**
   * Make `cursor` the cursor shown over the layer's features; none when
   * undefined. Another cursor detaches the listeners and attaches them again,
   * as `setListeners` does: the cursor shown now is given back, and the next
   * pointer move over the features shows the new one. The same cursor again
   * changes nothing.
   */
  setCursor(cursor: string | undefined): void {
    if (this.destroyed || cursor === this.cursor) return;
    this.cursor = cursor;
    this.reattachListeners();
  }

  /** Detach the listeners and attach them as they are now desired, if they are on a map. */
  private reattachListeners(): void {
    const map = this.map;
    if (!map || !this.listenersAttached) return;
    this.detachListeners(map);
    this.attachListeners(map);
  }

  /** Take the layer on the map from the state it was last given to the desired one, or add it. */
  private sync(): void {
    const map = this.map;
    const layer = map?.getLayer(this.id);
    if (!map || !layer) {
      this.reconcile();
      return;
    }
    const previous = this.applied;
    if (sameLayer(previous, this.desired)) return;
    this.applied = this.desired;

    try {
      const changes = diffLayer(previous, this.desired);
      if (changes === null) {
        // A re-add would remove a layer the component did not add (#46).
        if (!this.owns(layer)) {
          this.skipReplacement('Layer', this.label);
          return;
        }
        map.removeLayer(this.id);
        this.reconcile();
        // Back on the map, or moved to another source: a removal waiting for the old one may go ahead.
        ManagedSource.layerRemoved(this.mapId);
      } else {
        this.apply(map, changes);
      }
    } catch (error) {
      console.error(`[MaplibreX] Error updating ${this.label}:`, error);
    }
  }

  /**
   * Stop keeping the layer: cancel every pending wait (an update waiting for
   * a style change included), detach every listener and remove the layer if
   * it is on the map and this class added it, once a style change of the map
   * hook has settled (#51). Idempotent.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopWatching();

    this.visibility.release();
    const map = this.map;
    if (!map) return;
    this.detachListeners(map);
    this.unfollow?.();
    this.unfollow = undefined;
    const stack = stacks.get(map);
    if (stack?.includes(this)) stack.splice(stack.indexOf(this), 1);
    this.whenStyleSettles(() => this.removeFrom(map));
    logger.debug(`[MaplibreX] ${this.label} destroyed`);
  }

  /** Remove the layer from `map` if it is there and this class added it. */
  private removeFrom(map: Map): void {
    // A map removed by its own hook first has no style left to remove from,
    // and a layer the component did not add stays (#46).
    if (this.isRegistered(map) && this.owns(map.getLayer(this.id))) {
      map.removeLayer(this.id);
      ManagedSource.layerRemoved(this.mapId);
    }
  }

  protected attach(map: Map): void {
    // A style diff does not see a custom layer: see the module comment.
    if (this.desired.custom) this.unfollow = followStyleChanges(map, () => this.styleChanging());
    super.attach(map);
  }

  /** The map was removed (#82): the layer listeners and the layer's state there go with it. */
  protected mapRemoved(map: Map): void {
    this.detachListeners(map);
    this.unfollow?.();
    this.unfollow = undefined;
    // A layer with this id on the next map is taken to have the desired state, as at mount.
    this.applied = this.desired;
    this.refused = false;
    this.awaitingBeforeId = false;
    this.displaced = false;
  }

  /**
   * The map hook has begun a style change: a custom layer goes back to its
   * place once the change has settled, from wherever the new style leaves
   * it, and is meanwhile out of place for the layers that come back first.
   */
  private styleChanging(): void {
    if (this.destroyed) return;
    this.displaced = true;
    this.reconcileOnceSettled(false);
  }

  /** Bring the map in line with the desired state: add the layer if it is missing and can be added. */
  protected reconcile(): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    try {
      const layer = map.getLayer(this.id);
      if (layer) {
        // A layer the component did not add is taken over (#46); it still needs its listeners.
        if (!this.owns(layer)) this.tookOver('Layer', this.label);
        this.attachListeners(map);
        if (this.displaced) {
          this.displaced = false;
          map.moveLayer(this.id, this.placeBefore(map));
        } else {
          this.moveUnderAwaitedLayer(map);
        }
        return;
      }
      if (this.refused) return;
      if (!isStyleReady(map)) {
        this.waitForStyle(map);
        return;
      }
      const source = this.desired.spec.source;
      if (source !== undefined && !map.getSource(source)) {
        this.warnMissingSource(map, source);
        return;
      }
      this.add(map);
    } catch (error) {
      this.refused = true;
      console.error(`[MaplibreX] Error adding ${this.label}:`, error);
    }
  }

  /** Only the `sourcedata` of the layer's own source can let it be added; see the module comment. */
  protected reactsTo(type: string, event: unknown): boolean {
    if (type !== 'sourcedata') return true;
    const source = this.desired.spec.source;
    return source !== undefined && (event as { sourceId?: unknown } | undefined)?.sourceId === source;
  }

  private add(map: Map): void {
    const { spec, custom } = this.desired;
    // With the visibility the user chose, so that it is never drawn otherwise.
    const chosen = chosenVisibility(this.mapId, this.id);
    const layout = chosen && !custom ? { ...spec.layout, visibility: chosen } : spec.layout;
    map.addLayer(custom ?? ({ id: this.id, ...spec, ...(layout && { layout }) } as AddLayerObject), this.placeBefore(map));
    const layer = map.getLayer(this.id);
    if (!layer) {
      this.refused = true;
      return;
    }
    // A custom layer object has no layout: its visibility is set once it is on the map.
    if (chosen && custom) map.setLayoutProperty(this.id, 'visibility', chosen);
    this.claim(layer);
    this.applied = this.desired;
    this.displaced = false;
    // A custom layer object has no zoom range MapLibre reads (see DesiredLayer).
    if (custom && (spec.minzoom !== undefined || spec.maxzoom !== undefined)) {
      map.setLayerZoomRange(this.id, spec.minzoom as number, spec.maxzoom as number);
    }
    logger.debug(`[MaplibreX] ${this.label} added to map "${this.mapId}"`);

    // First added to this map: a map rendered again under the same id is a new one (#82).
    const stack = stacks.get(map) ?? [];
    stacks.set(map, stack);
    if (!stack.includes(this)) stack.push(this);
    this.attachListeners(map);
    if (!this.wasAdded) {
      this.wasAdded = true;
      this.options.onFirstAdd?.();
    }
  }

  /** Attach the click and hover listeners once per map; MapLibre keeps them by layer id across re-adds. */
  private attachListeners(map: Map): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    this.attachedListeners = Object.entries(this.withCursor(this.listeners)).map(([type, listener]) => [
      type,
      (event: any) => listener(event, map)
    ]);
    for (const [type, listener] of this.attachedListeners) {
      map.on(type as never, this.id, listener);
    }
  }

  /**
   * `listeners`, with the cursor shown over the layer's features when there
   * is one: the `mouseenter` listener claims it for the canvas and the
   * `mouseleave` listener releases it, each before the listener of
   * `listeners` of its type, if any (see the module comment).
   */
  private withCursor(listeners: Record<string, LayerListener>): Record<string, LayerListener> {
    const cursor = this.cursor;
    if (cursor === undefined) return listeners;
    const { mouseenter, mouseleave } = listeners;
    return {
      ...listeners,
      mouseenter: (event, map) => {
        claimCursor(map.getCanvas(), this, cursor);
        mouseenter?.(event, map);
      },
      mouseleave: (event, map) => {
        releaseCursor(this);
        mouseleave?.(event, map);
      }
    };
  }

  /**
   * Detach the listeners `attachListeners` attached to `map`, and give back
   * the canvas cursor they showed; the next add attaches them again.
   */
  private detachListeners(map: Map): void {
    releaseCursor(this);
    for (const [type, listener] of this.attachedListeners) map.off(type as never, this.id, listener);
    this.attachedListeners = [];
    this.listenersAttached = false;
  }

  private apply(map: Map, changes: LayerChange[]): void {
    for (const change of changes) {
      switch (change.kind) {
        case 'paint':
          map.setPaintProperty(this.id, change.name as PaintPropertyName, change.value as never);
          break;
        case 'layout':
          // The LiveView gives the same visibility as before (see `update`): the user's choice stands.
          if (change.name === 'visibility' && chosenVisibility(this.mapId, this.id)) break;
          map.setLayoutProperty(this.id, change.name as LayoutPropertyName, change.value as never);
          break;
        case 'filter':
          map.setFilter(this.id, (change.value ?? null) as FilterSpecification | null);
          break;
        case 'zoom':
          // An undefined bound was undefined before too: `diffLayer` re-adds to clear one.
          map.setLayerZoomRange(this.id, change.minzoom as number, change.maxzoom as number);
          break;
        case 'move':
          map.moveLayer(this.id, this.placeBefore(map));
          break;
      }
    }
  }

  /**
   * The layer to insert or move this one under now (`undefined`: on top).
   * That is the first layer, among those of the ManagedLayers on this map
   * first added after this one with the same `beforeId`, that is in place;
   * when there is none, the `beforeId` layer (see `resolveBeforeId`). So the
   * layers sharing a `beforeId`, or on top, stay in the order they were first
   * added in, whatever order they come back in after a style change.
   */
  private placeBefore(map: Map): string | undefined {
    const beforeId = this.resolveBeforeId(map);
    const stack = stacks.get(map) ?? [];
    const index = stack.indexOf(this);
    // Not in the stack yet (a first add): every other one was added before it.
    if (index === -1) return beforeId;

    for (const later of stack.slice(index + 1)) {
      // One still waiting for its own `beforeId` sits on top, and one a style change left behind under the new
      // style's layers, both out of place.
      if (
        later.desired.beforeId === this.desired.beforeId &&
        !later.awaitingBeforeId &&
        !later.displaced &&
        map.getLayer(later.id)
      ) {
        return later.id;
      }
    }
    return beforeId;
  }

  /**
   * The `beforeId` to insert or move the layer with now. MapLibre refuses a
   * `beforeId` that is not on the map (and 6.5.0's `moveLayer` then drops the
   * layer out of the drawing order), so a missing one puts the layer on top,
   * with a warning, until that layer appears.
   */
  private resolveBeforeId(map: Map): string | undefined {
    const beforeId = this.desired.beforeId;
    this.awaitingBeforeId = false;
    if (beforeId === undefined || map.getLayer(beforeId)) return beforeId;

    this.awaitingBeforeId = true;
    if (this.warnedBeforeId !== beforeId) {
      this.warnedBeforeId = beforeId;
      console.warn(
        `[MaplibreX] Layer "${beforeId}" not found for the beforeId of ${this.label}. ` +
          `It is added on top and moves below "${beforeId}" once that layer is added.`
      );
    }
    return undefined;
  }

  private moveUnderAwaitedLayer(map: Map): void {
    const beforeId = this.desired.beforeId;
    if (!this.awaitingBeforeId || beforeId === undefined || !map.getLayer(beforeId)) return;
    map.moveLayer(this.id, this.placeBefore(map));
  }

  /** One warning per missing source, unless a source component is about to add it. */
  private warnMissingSource(map: Map, source: string): void {
    if (this.warnedSource === source || ManagedSource.isManaged(map, this.mapId, source)) return;
    this.warnedSource = source;
    console.warn(
      `[MaplibreX] Source "${source}" not found for ${this.label}. Layer will be added when source is available.`
    );
  }
}
