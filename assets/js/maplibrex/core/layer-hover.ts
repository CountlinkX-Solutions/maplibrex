/**
 * LayerHover - the feature under the pointer lit with the feature state
 * `hover`, with no round trip, and a feature of the layer hovered from
 * outside the map (#171)
 *
 * The layer components whose features MapLibre reports and whose paint can
 * read feature state take it: `<.geojson_layer>`, and `<.circle_layer>`,
 * `<.line_layer>`, `<.fill_layer>`, `<.symbol_layer>` and
 * `<.fill_extrusion_layer>` over the source they name.
 *
 * The pointer. While the component's `hover` attribute is set
 * (`setEnabled`), the feature under the pointer has `hover: true`, which
 * paint reads with `["feature-state", "hover"]`; the pointer leaving it
 * takes it off. Nothing is pushed to the server. The feature is the
 * topmost of the layer's features MapLibre finds under the pointer, the
 * first `queryRenderedFeatures` gives (`featuresUnderPointer`,
 * core/layer-pointer.ts), or, with the layer's hit width (#173), the one
 * within reach that function gives, asked on
 * every move of the pointer over the map: the layer's `mouseenter` cannot
 * tell, as MapLibre fires it once when the pointer comes onto the layer's
 * features, not again when it goes from one of them to the next
 * (`Map._createDelegatedListener`, maplibre-gl 6.5.0 `src/ui/map.ts`
 * 2082-2098 and 5.15.0 1407-1423: its `mousein` stays true while any of
 * them is under the pointer). The state is written only when that feature
 * changes, and each change is told to the page: the layer's element
 * dispatches `maplibrex:feature_hovered`, a bubbling event whose detail
 * gives `layer_id` and `feature_id`, `null` when no feature is under the
 * pointer (`FeatureHoveredDetail`). An element LiveView has already taken
 * off the page dispatches it from the document, so that the window hears
 * every one.
 *
 * Where the pointer is. The layer keeps the pointer's last place on the
 * map's canvas: from the map's `mousemove`, and its `mousedown` and
 * `mouseup`, as MapLibre fires no `mousemove` during a drag; none after the
 * pointer leaves the canvas container (the map's `mouseout`, unless it goes
 * to an element inside that container, a marker or one of its elements,
 * from which the map keeps getting the pointer's moves), or after a touch.
 * The feature lit is asked again there when a camera move ends (`moveend`),
 * and, while one is lit and the map is not moving, when the layer's source
 * has new data (`sourcedata`): the feature may have left the data, or
 * moved. Only once the source has settled, and after the camera that
 * follows a point of the layer has moved onto it in that same event (see
 * `sourceData`): a pointer resting on a followed point keeps it lit. While
 * the map moves the pointer's last place may be stale, as a
 * drag fires no `mousemove` (and MapLibre's `drag` events give no place on
 * the map), so `moveend` settles it, after the `mouseup` that ends a drag.
 *
 * Touch has no hover: a touch ends the pointer's, and the mouse events a
 * browser makes up after a tap are left alone, those it says come from a
 * touch (`sourceCapabilities.firesTouchEvents`, where the browser has it)
 * and those that come within `AFTER_TOUCH` of one.
 *
 * Style changes. The record writes nothing while the map hook changes the
 * style, or while the style is not ready (core/source-state-keeper.ts). So
 * that what the page hears and what is drawn agree, the pointer's hover is
 * held meanwhile: no event, nothing lit or taken off, the pointer's place
 * kept. A new source object the change adds keeps it (the record gives it
 * the hover). Once the map can take writes again, the hover settles once
 * from the pointer's last place: at the next pointer event, or when the map
 * is next `idle`, by which time it has drawn the new style, layers put back
 * included. Data and camera events wait for that too. The page hears of the
 * attribute taken off, or a new source named, once the map can take the
 * removal. A layer removed tells it at once: its element is gone, and the
 * map may draw the feature lit until the new style is in place.
 *
 * From outside the map, `hover` and `unhover`, from the server
 * (`layer:hover` with `layer_id` and `feature_id`, `layer:unhover` with
 * `layer_id`) or dispatched to the element (`maplibrex:layer_hover`,
 * `maplibrex:layer_unhover`, which LiveView's `JS.dispatch` gives
 * `dispatcher` and, blocking, `done`: core/dom-commands.ts), light one
 * feature of the layer at a time: a new one replaces it. They follow the
 * layer's rules of feature state (core/layer-feature-state.ts): refused
 * where it takes none, a string id warned about where MapLibre draws no
 * state for it. A style change of the map hook ends it, taken off the
 * source once the new style is in place; a hover given before the source
 * is on the map is given to the first one.
 *
 * Both hovers go through the record of the feature state set on the
 * layer's source (core/feature-state-table.ts), each as a holder of its
 * own of the key `hover`: the pointer leaving a feature leaves it lit while
 * it is hovered from outside, and the other way round, and neither touches
 * a key of the application's own JavaScript, nor of the layer's own
 * `feature_state`, save the key `hover` itself. The pointer's holder takes
 * the ids MapLibre gives the features as it reports them (`generatedIds`),
 * so it lights the features of a `<.geojson_layer generate_id>` too, whose
 * `hover` from outside is refused, as the ids are not the application's.
 * A new source object for the target, outside a style change, a new
 * `source_id` or `source_layer`, the map removed and the layer removed end
 * both, and take their state off.
 *
 * Ids. A feature with no id, as a query reports it, cannot be hovered: the
 * pointer over it lights nothing, and the layer warns once. A GeoJSON
 * "id" that is a string and not a number is drawn with no id (NaN), but a
 * query reports it as 0 (core/feature-state-table.ts): all such features,
 * and a feature whose id is 0, would be one. The `<.geojson_layer>` that
 * owns the source knows its data's ids, and tells the record of its source
 * (`unreadableId`): the pointer then lights none of the source's
 * features, on that layer and on the layers over its source, each warning
 * once. Over a GeoJSON source the library does not own, such ids need the
 * source's `promoteId`.
 */

import type { Map, PointLike } from 'maplibre-gl';
import type { HookContext } from '../types';
import { dispatchedCommand, listenForCommands } from './dom-commands';
import { FeatureStateTable, type FeatureStates, type StateTarget, otherKeys, shown } from './feature-state-table';
import type { LayerFeatureState } from './layer-feature-state';
import { featuresUnderPointer } from './layer-pointer';
import { HOVER, UNHOVER, refuse, takePushes } from './layer-pushes';
import { sourceSettled } from './render-pacing';
import { type MapDetach, followMap } from './map-manager';
import { afterStyleChange, beforeStyleChanges, isStyleChanging } from './style-change';
import { isStyleReady, whenStyleReady } from './style-ready';

/** The key of the feature state both hovers set. */
export const HOVER_KEY = 'hover';

/** The event a layer's element dispatches when the feature under the pointer changes. */
export const FEATURE_HOVERED = 'maplibrex:feature_hovered';

/** The detail of `maplibrex:feature_hovered`. */
export interface FeatureHoveredDetail {
  /** The id of the layer component. */
  layer_id: string;
  /** The id of the feature now under the pointer, as MapLibre gives it; `null` for none. */
  feature_id: string | number | null;
}

/**
 * How long after a touch, in milliseconds, a mouse event is taken for one
 * the browser made up from it: browsers fire those after the touch ends,
 * right away or after a short delay.
 */
export const AFTER_TOUCH = 1000;

/** The id state can be given by for `feature`, as MapLibre gives it: a number or a non-empty string; none for `NaN`. */
function idOf(feature: { id?: unknown } | undefined): string | number | undefined {
  const id = feature?.id;
  if (typeof id === 'number') return Number.isNaN(id) ? undefined : id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/** Whether `a` and `b` are one feature to MapLibre, which keys state by `String(id)`: 21 and "21" are. */
function sameFeature(a: string | number | null | undefined, b: string | number | null | undefined): boolean {
  return a == null || b == null ? (a ?? null) === (b ?? null) : String(a) === String(b);
}

/** Whether the map takes feature state now: no style change of the map hook under way, its style ready. */
function takesWrites(map: Map): boolean {
  return !isStyleChanging(map) && isStyleReady(map);
}

/** Call `callback` once `map` takes feature state again (`takesWrites`); returns a function that cancels it. */
function whenTakingWrites(map: Map, callback: () => void): () => void {
  if (!isStyleChanging(map)) return whenStyleReady(map, callback);
  let cancel: () => void = () => {};
  const stopWaiting = afterStyleChange(map, () => (cancel = whenStyleReady(map, callback)), false);
  return () => {
    stopWaiting?.();
    cancel();
  };
}

/** The feature id of a `layer:hover` payload, or why it does not take it. */
export function readHoverPayload(payload: unknown): { featureId: string | number } | string {
  const other = otherKeys(payload, ['layer_id', 'feature_id']);
  if (other !== undefined) return other;
  const featureId = (payload as Record<string, unknown>).feature_id;
  if ((typeof featureId === 'string' && featureId !== '') || (typeof featureId === 'number' && Number.isFinite(featureId))) {
    return { featureId };
  }
  return `feature_id must be a feature id, a string or a number, got ${shown(featureId)}`;
}

/** One holder of the key `hover`, in the record of the layer's source: one feature at a time. */
class Holder {
  readonly table: FeatureStateTable;
  /** The feature it lights, by its id as given. */
  private id?: string | number;
  /** The source object MapLibre held when it lit it; none before the source was on the map. */
  private on?: object;

  /**
   * @param ended called when a new source object ends the hover
   */
  constructor(mapId: string, target: StateTarget, generatedIds: boolean, private readonly ended: () => void) {
    this.table = new FeatureStateTable(mapId, target, { generatedIds, sourceAdded: () => this.sourceAdded() });
  }

  /** The feature it lights, if any. */
  get feature(): string | number | undefined {
    return this.id;
  }

  /** Light feature `id`, none for `undefined`, in place of the one it lit; whether that changed. */
  light(id: string | number | undefined): boolean {
    const before = this.id;
    if (sameFeature(before, id)) {
      // Lit on the source MapLibre holds now: one a style change added kept it.
      if (id !== undefined) this.on = this.table.source();
      return false;
    }
    this.id = id;
    this.on = id === undefined ? undefined : this.table.source();
    const changes: FeatureStates = {};
    if (before !== undefined) changes[String(before)] = { [HOVER_KEY]: null };
    if (id !== undefined) changes[String(id)] = { [HOVER_KEY]: true };
    this.table.set(changes);
    return true;
  }

  /** MapLibre holds a new source object: a hover lit on another one may end; one lit before any is given to it. */
  private sourceAdded(): void {
    if (this.id === undefined) return;
    const source = this.table.source();
    if (this.on === undefined) {
      this.on = source;
    } else if (this.on !== source) {
      this.ended();
    }
  }
}

export interface LayerHoverOptions {
  /** Names the layer in warnings, e.g. `<.fill_layer id="regions">`. */
  component: string;
  /** How the warning for a feature without an id ends: what to do about it. */
  idAdvice: string;
  /** The layer's feature state, whose rules the hover from outside follows. */
  checks: LayerFeatureState;
}

export class LayerHover {
  /** The pointer's hover, of the ids MapLibre gives the features. */
  private readonly pointer: Holder;
  /** The hover from outside the map. */
  private readonly outside: Holder;
  /** Whether the pointer lights the feature under it: the `hover` attribute. */
  private enabled = false;
  /** The map followed now. */
  private map?: Map;
  /** Takes the pointer's listeners off the map, while they are on it. */
  private detachPointer?: () => void;
  /** The pointer's last place on the map's canvas; none off it, or after a touch. */
  private point?: PointLike;
  /** The pointer's hover is held while the map takes no writes, until it settles (see the module comment). */
  private held = false;
  /** The feature the page heard of last, `null` for none. */
  private heard: string | number | null = null;
  /** Cancels the wait to tell the page, until the map takes the writes of what it would hear. */
  private telling?: () => void;
  /** A question to MapLibre, after a `sourcedata`, waits for the microtask that asks it (see `sourceData`). */
  private asking = false;
  /** The time stamp of the last touch on the map. */
  private touched = Number.NEGATIVE_INFINITY;
  /** How many pixels around what the layer draws reach the pointer (#173); none: exactly. */
  private hitWidth?: number;
  /** A feature without an id was reported: once for the layer. */
  private warnedIdless = false;
  private destroyed = false;
  private readonly stopCommands: () => void;
  private readonly stopTaking: () => void;
  private readonly stopFollowing: () => void;

  /**
   * @param target the source, and source layer, the layer draws, which the state goes to
   */
  constructor(
    private readonly hook: HookContext,
    mapId: string,
    private readonly layerId: string,
    target: StateTarget,
    private readonly options: LayerHoverOptions
  ) {
    this.pointer = new Holder(mapId, target, true, () => {
      // A source a style change adds keeps the hover held through it.
      if (!this.held) this.lightPointer(undefined);
    });
    this.outside = new Holder(mapId, target, false, () => this.outside.light(undefined));

    const apply = { [HOVER]: (payload: unknown) => this.hover(payload), [UNHOVER]: (payload: unknown) => this.unhover(payload) };
    for (const [event, take] of Object.entries(apply)) {
      hook.handleEvent(event, (payload: any) => {
        if (this.destroyed || payload?.layer_id !== layerId) return;
        take(payload);
      });
    }
    // Dispatched to this element, so meant for this layer whatever their `layer_id`.
    this.stopCommands = listenForCommands(hook.el, {
      'maplibrex:layer_hover': dispatchedCommand((payload) => this.hover(payload)),
      'maplibrex:layer_unhover': dispatchedCommand((payload) => this.unhover(payload))
    });
    this.stopTaking = takePushes(hook.el, layerId, { hover: true });
    this.stopFollowing = followMap(mapId, (map) => this.follow(map));
  }

  /** The layer's hit width (#173): the pointer lights a feature within that many pixels of it; with none, under it. */
  setHitWidth(hitWidth: number | undefined): void {
    this.hitWidth = hitWidth;
  }

  /** The `hover` attribute: whether the pointer lights the feature under it. */
  setEnabled(enabled: boolean): void {
    if (this.destroyed || enabled === this.enabled) return;
    this.enabled = enabled;
    if (enabled) {
      this.attachPointer();
    } else {
      this.stopPointer();
    }
  }

  /** The layer draws another source, or source layer: both hovers end, and those to come go there. */
  retarget(target: StateTarget): void {
    if (this.destroyed) return;
    this.held = false;
    this.lightPointer(undefined);
    this.outside.light(undefined);
    this.pointer.table.retarget(target);
    this.outside.table.retarget(target);
  }

  /**
   * The layer is removed: both hovers end, the page told of the pointer's
   * at once, while the removal from the source may wait for a style change.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.stopFollowing();
    this.lightPointer(undefined);
    this.outside.light(undefined);
    this.destroyed = true;
    this.stopCommands();
    this.stopTaking();
    this.pointer.table.release();
    this.outside.table.release();
  }

  /** Follow `map`: hold the pointer's hover through each style change of the map hook, and end the hovers when it goes. */
  private follow(map: Map): MapDetach {
    this.map = map;
    const stopPreparing = beforeStyleChanges(map, () => {
      this.held = true;
      this.outside.light(undefined);
      // A change that leaves the map as it was draws nothing: it is idle again after one frame.
      afterStyleChange(map, () => map.triggerRepaint(), false);
    });
    if (this.enabled) this.attachPointer();
    return (mapRemoved) => {
      stopPreparing();
      // Nothing is drawn on a removed map: the page hears so at once.
      if (mapRemoved) this.map = undefined;
      this.stopPointer();
      this.outside.light(undefined);
      this.map = undefined;
    };
  }

  /** Put the pointer's listeners on the map, if it is there and they are not. */
  private attachPointer(): void {
    const map = this.map;
    if (!map || this.detachPointer) return;
    const at = (event: any) => {
      if (this.fromTouch(event)) return;
      this.point = event.point;
      this.update(map, true);
    };
    const listeners: [string, (event: any) => void][] = [
      ['mousemove', at],
      // MapLibre fires no `mousemove` during a drag: where it ends is where the pointer is.
      ['mousedown', at],
      ['mouseup', at],
      ['mouseout', (event) => {
        // Onto a marker, or from one of its elements to another: the map still gets the pointer's moves.
        const to = event?.originalEvent?.relatedTarget;
        if (to instanceof Node && map.getCanvasContainer().contains(to)) return;
        this.point = undefined;
        this.update(map, true);
      }],
      ['touchstart', (event) => this.touch(map, event)],
      ['touchend', (event) => this.touch(map, event)],
      // The feature lit may have left the data, or moved from under the pointer (see `sourceData`).
      ['sourcedata', (event) => this.sourceData(map, event)],
      ['moveend', () => this.update(map, false)],
      ['idle', () => this.settle(map)]
    ];
    for (const [type, listener] of listeners) map.on(type as never, listener);
    this.detachPointer = () => {
      for (const [type, listener] of listeners) map.off(type as never, listener);
    };
  }

  /**
   * The layer's source has new data, and a feature is lit: once the source
   * has settled, ask again where the pointer is, after the other listeners
   * of this event and the camera move they make. Not while the map moves: a
   * drag fires no `mousemove`, so the pointer's last place is where it
   * began, and `moveend` asks again once the map is still.
   *
   * Not before the source has settled (`sourceSettled`): its tiles may hold
   * a write the screen does not show yet, and a camera following a point of
   * the layer (core/follow-camera.ts) moves onto it only in the
   * `sourcedata` that finds the source settled, through the listener of the
   * layer that owns the source. Asked from a tile that already holds the
   * new place, before that, a pointer resting on the followed point would
   * find nothing under it. Nor in this event's listener: that camera's may
   * come after it. A microtask comes after all of them. MapLibre calls the
   * listeners of an event one after the other, synchronously
   * (`Evented.fire`, maplibre-gl 6.5.0 `src/util/evented.ts` 163-189); the
   * camera moves with `jumpTo`, which fires `moveend` before it returns
   * (`Camera.jumpTo`, `src/ui/camera.ts` 637-708; 5.15.0 922), at once, or
   * at the end of the frame of the library's frame loop it is called in
   * (`whenFrameDrawn`, core/frame-loop.ts), which is a task of its own:
   * either way before the microtasks queued meanwhile run.
   */
  private sourceData(map: Map, event: any): void {
    const source = this.pointer.table.target.source;
    if (this.pointer.feature === undefined || event?.sourceId !== source || map.isMoving()) return;
    if (this.asking || !sourceSettled(map, source)) return;
    this.asking = true;
    const attached = this.detachPointer;
    queueMicrotask(() => {
      this.asking = false;
      // The pointer's listeners taken off meanwhile, or the map set moving by what heard the event.
      if (this.detachPointer !== attached || !attached || map.isMoving()) return;
      this.update(map, false);
    });
  }

  /** Take the pointer's listeners off the map, and end its hover. */
  private stopPointer(): void {
    this.detachPointer?.();
    this.detachPointer = undefined;
    this.held = false;
    this.point = undefined;
    this.lightPointer(undefined);
  }

  /**
   * Light the feature under the pointer's last place, or hold the hover
   * while the map takes no writes: `fromPointer`, a pointer event, settles
   * a held hover once the map takes them again; a data or camera event
   * waits for the map to be idle.
   */
  private update(map: Map, fromPointer: boolean): void {
    if (!takesWrites(map)) {
      this.held = true;
      return;
    }
    if (this.held) {
      if (!fromPointer) return;
      this.held = false;
    }
    this.pointAt(map);
  }

  /** The map is idle: a hover held through a style change settles from the pointer's last place. */
  private settle(map: Map): void {
    if (!this.held || !takesWrites(map)) return;
    this.held = false;
    this.pointAt(map);
  }

  /** Whether `event`, a mouse event of the map, is one a browser made up from a touch. */
  private fromTouch(event: any): boolean {
    const original = event?.originalEvent;
    if (original?.sourceCapabilities?.firesTouchEvents === true) return true;
    const time = original?.timeStamp;
    return typeof time === 'number' && time >= this.touched && time - this.touched < AFTER_TOUCH;
  }

  /** A touch on the map: no hover while it lasts, and none from the mouse events that follow it. */
  private touch(map: Map, event: any): void {
    const time = event?.originalEvent?.timeStamp;
    if (typeof time === 'number') this.touched = time;
    this.point = undefined;
    this.update(map, true);
  }

  /** Light the topmost feature of the layer under the pointer's last place, or none. */
  private pointAt(map: Map): void {
    const point = this.point;
    const unreadable = this.pointer.table.unreadableId();
    // Once said, a source whose ids MapLibre reports as 0 is not asked again.
    const asked = point !== undefined && !(unreadable !== undefined && this.warnedIdless);
    const feature = asked ? featuresUnderPointer(map, this.layerId, point, this.hitWidth)[0] : undefined;
    const id = unreadable === undefined ? idOf(feature) : undefined;
    if (feature && id === undefined) this.warnIdless(unreadable);
    this.lightPointer(id);
  }

  /** The pointer lights feature `id`, or none; the page hears of it. */
  private lightPointer(id: string | number | undefined): void {
    this.pointer.light(id);
    this.tell();
  }

  /**
   * Tell the page of the feature the pointer lights, if it has not heard of
   * it, once the map takes its writes: what the page hears is what the map
   * draws. An element LiveView has taken off the page bubbles to nothing:
   * the document tells the page instead.
   */
  private tell(): void {
    const map = this.map;
    if (map && !takesWrites(map)) {
      this.telling ??= whenTakingWrites(map, () => {
        this.telling = undefined;
        this.tell();
      });
      return;
    }
    this.telling?.();
    this.telling = undefined;
    const id = this.pointer.feature ?? null;
    if (sameFeature(id, this.heard)) return;
    this.heard = id;
    const detail: FeatureHoveredDetail = { layer_id: this.layerId, feature_id: id };
    const target: EventTarget = this.hook.el.isConnected ? this.hook.el : document;
    target.dispatchEvent(new CustomEvent(FEATURE_HOVERED, { bubbles: true, detail }));
  }

  /** `layer:hover`, or its DOM event. */
  private hover(payload: unknown): void {
    const { checks } = this.options;
    if (checks.refused(HOVER)) return;
    const read = readHoverPayload(payload);
    if (typeof read === 'string') {
      refuse(HOVER, this.layerId, read);
      return;
    }
    checks.checkIds([String(read.featureId)]);
    this.outside.light(read.featureId);
  }

  /** `layer:unhover`, or its DOM event: on a layer that takes no hover too, which holds none. */
  private unhover(payload: unknown): void {
    const other = otherKeys(payload, ['layer_id']);
    if (other !== undefined) {
      refuse(UNHOVER, this.layerId, other);
      return;
    }
    this.outside.light(undefined);
  }

  /** Warn, once for the layer, that the pointer is over a feature it cannot light: `unreadable`, an id MapLibre reports as 0. */
  private warnIdless(unreadable: string | undefined): void {
    if (this.warnedIdless) return;
    this.warnedIdless = true;
    const why =
      unreadable === undefined
        ? 'the feature under the pointer has no id MapLibre can give state to, so it is not lit'
        : `the features of its source have "id"s such as "${unreadable}", strings that are not numbers, which ` +
          'MapLibre reports as 0 under the pointer, so none of them is lit';
    console.warn(`[MaplibreX] ${this.options.component}: hover: ${why}; ${this.options.idAdvice}`);
  }
}
