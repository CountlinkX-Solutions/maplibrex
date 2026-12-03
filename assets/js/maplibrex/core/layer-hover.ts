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
 * first `queryRenderedFeatures` gives (`featuresUnderPointer`), asked on
 * every move of the pointer over the map: the layer's `mouseenter` cannot
 * tell, as MapLibre fires it once when the pointer comes onto the layer's
 * features, not again when it goes from one of them to the next
 * (`Map._createDelegatedListener`, maplibre-gl 6.5.0 `src/ui/map.ts`
 * 2082-2098 and 5.15.0 1407-1423: its `mousein` stays true while any of
 * them is under the pointer). The state is written only when that feature
 * changes, and each change is told to the page: the layer's element
 * dispatches `maplibrex:feature_hovered`, a bubbling event whose detail
 * gives `layer_id` and `feature_id`, `null` when no feature is under the
 * pointer (`FeatureHoveredDetail`).
 *
 * The pointer's hover ends, and the page hears `null`, when the pointer
 * leaves the map's canvas (the map's `mouseout`), when the hovered feature
 * leaves the data (the source's `sourcedata`, after which the pointer's
 * place is asked again), when a touch comes, when the attribute goes, and
 * with the hover from outside (below). Touch has no hover: a touch ends the
 * pointer's, and the mouse events a browser makes up after a tap are left
 * alone, those it says come from a touch (`sourceCapabilities.firesTouchEvents`,
 * where the browser has it) and those that come within `AFTER_TOUCH` of
 * one.
 *
 * From outside the map, `hover` and `unhover`, from the server
 * (`layer:hover` with `layer_id` and `feature_id`, `layer:unhover` with
 * `layer_id`) or dispatched to the element (`maplibrex:layer_hover`,
 * `maplibrex:layer_unhover`, which LiveView's `JS.dispatch` gives
 * `dispatcher` and, blocking, `done`: core/dom-commands.ts), light one
 * feature of the layer at a time: a new one replaces it. They follow the
 * layer's rules of feature state (core/layer-feature-state.ts): refused
 * where it takes none, a string id warned about where MapLibre draws no
 * state for it.
 *
 * Both hovers go through the record of the feature state set on the
 * layer's source (core/feature-state-table.ts), each as a holder of its
 * own of the key `hover`: the pointer leaving a feature leaves it lit while
 * it is hovered from outside, and the other way round, and neither touches
 * a key of the application's own JavaScript, nor of the layer's own
 * `feature_state`. The pointer's holder takes the ids MapLibre gives the
 * features as it reports them (`generatedIds`), so it lights the features
 * of a `<.geojson_layer generate_id>` too, whose `hover` from outside is
 * refused, as the ids are not the application's.
 *
 * A hover survives nothing: a style change of the map hook, a new source
 * object for the target, a new `source_id` or `source_layer`, the map
 * removed and the layer removed all end both, and take their state off;
 * they are not set again. A hover given before the source is on the map is
 * given to the first one.
 *
 * A feature without an id, as MapLibre reports it (none, or `NaN`, which a
 * GeoJSON string "id" that is not a number becomes, @maplibre/vt-pbf
 * `FeatureWrapper`), cannot be hovered: the pointer over it lights nothing,
 * and the layer warns once.
 */

import type { Map, MapGeoJSONFeature, PointLike } from 'maplibre-gl';
import type { HookContext } from '../types';
import { dispatchedCommand, listenForCommands } from './dom-commands';
import { FeatureStateTable, type FeatureStates, type StateTarget, otherKeys, shown } from './feature-state-table';
import type { LayerFeatureState } from './layer-feature-state';
import { HOVER, UNHOVER, refuse, takePushes } from './layer-pushes';
import { type MapDetach, followMap } from './map-manager';
import { beforeStyleChanges } from './style-change';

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

/**
 * The features of the layer `layerId` drawn under `point` on `map`, the
 * topmost first: what the layer's own listeners find there
 * (`queryRenderedFeatures(point, { layers })`, `Map._createDelegatedListener`),
 * and none while the layer is not on the map, which MapLibre would answer
 * with an error event. The one place the hover asks which feature is under
 * the pointer: #173 widens it for thin lines and hollow polygons, for the
 * click and the cursor too, which MapLibre's layer listeners decide now
 * (core/managed-layer.ts).
 */
export function featuresUnderPointer(map: Map, layerId: string, point: PointLike): MapGeoJSONFeature[] {
  if (!map.getLayer(layerId)) return [];
  return map.queryRenderedFeatures(point, { layers: [layerId] });
}

/** The id state can be given by for `feature`, as MapLibre gives it: a number or a non-empty string; none for `NaN`. */
function idOf(feature: { id?: unknown } | undefined): string | number | undefined {
  const id = feature?.id;
  if (typeof id === 'number') return Number.isNaN(id) ? undefined : id;
  return typeof id === 'string' && id !== '' ? id : undefined;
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

  /** Light feature `id`, none for `undefined`, in place of the one it lit; whether that changed. */
  light(id: string | number | undefined): boolean {
    const before = this.id;
    // 21 and "21" are one feature to MapLibre.
    if (before === undefined || id === undefined ? before === id : String(before) === String(id)) return false;
    this.id = id;
    this.on = id === undefined ? undefined : this.table.source();
    const changes: FeatureStates = {};
    if (before !== undefined) changes[String(before)] = { [HOVER_KEY]: null };
    if (id !== undefined) changes[String(id)] = { [HOVER_KEY]: true };
    this.table.set(changes);
    return true;
  }

  /** MapLibre holds a new source object: a hover lit on another one ends; one lit before any is given to it. */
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
  /** Where the pointer was over the feature it lights, to ask again when the source's data changes. */
  private point?: PointLike;
  /** The time stamp of the last touch on the map. */
  private touched = Number.NEGATIVE_INFINITY;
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
    this.pointer = new Holder(mapId, target, true, () => this.lightPointer(undefined));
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
    this.endAll();
    this.pointer.table.retarget(target);
    this.outside.table.retarget(target);
  }

  /** The layer is removed: both hovers end, the page told of the pointer's. */
  destroy(): void {
    if (this.destroyed) return;
    this.stopFollowing();
    this.endAll();
    this.destroyed = true;
    this.stopCommands();
    this.stopTaking();
    this.pointer.table.release();
    this.outside.table.release();
  }

  /** Follow `map`: end both hovers at the start of each style change, and when it goes. */
  private follow(map: Map): MapDetach {
    this.map = map;
    const stopPreparing = beforeStyleChanges(map, () => this.endAll());
    if (this.enabled) this.attachPointer();
    return () => {
      stopPreparing();
      this.stopPointer();
      this.outside.light(undefined);
      this.map = undefined;
    };
  }

  /** Put the pointer's listeners on the map, if it is there and they are not. */
  private attachPointer(): void {
    const map = this.map;
    if (!map || this.detachPointer) return;
    const listeners: [string, (event: any) => void][] = [
      ['mousemove', (event) => this.moved(map, event)],
      ['mouseout', () => this.lightPointer(undefined)],
      ['touchstart', (event) => this.touch(event)],
      ['touchend', (event) => this.touch(event)],
      // The feature lit may have left the data, or moved from under the pointer.
      ['sourcedata', (event) => {
        if (this.point !== undefined && event?.sourceId === this.pointer.table.target.source) this.pointAt(map, this.point);
      }]
    ];
    for (const [type, listener] of listeners) map.on(type as never, listener);
    this.detachPointer = () => {
      for (const [type, listener] of listeners) map.off(type as never, listener);
    };
  }

  /** Take the pointer's listeners off the map, and end its hover. */
  private stopPointer(): void {
    this.detachPointer?.();
    this.detachPointer = undefined;
    this.lightPointer(undefined);
  }

  /** The map's `mousemove`, unless a browser made it up from a touch. */
  private moved(map: Map, event: any): void {
    const original = event?.originalEvent;
    if (original?.sourceCapabilities?.firesTouchEvents === true) return;
    const time = original?.timeStamp;
    if (typeof time === 'number' && time >= this.touched && time - this.touched < AFTER_TOUCH) return;
    this.pointAt(map, event.point);
  }

  /** A touch on the map: no hover while it lasts, and none from the mouse events that follow it. */
  private touch(event: any): void {
    const time = event?.originalEvent?.timeStamp;
    if (typeof time === 'number') this.touched = time;
    this.lightPointer(undefined);
  }

  /** Light the topmost feature of the layer under `point`, or none. */
  private pointAt(map: Map, point: PointLike): void {
    const feature = featuresUnderPointer(map, this.layerId, point)[0];
    const id = idOf(feature);
    if (feature && id === undefined) this.warnIdless();
    this.lightPointer(id, point);
  }

  /** The pointer lights feature `id`, under `point`, or none: the page hears of a change. */
  private lightPointer(id: string | number | undefined, point?: PointLike): void {
    this.point = id === undefined ? undefined : point;
    if (!this.pointer.light(id)) return;
    const detail: FeatureHoveredDetail = { layer_id: this.layerId, feature_id: id ?? null };
    // An element LiveView has taken off the page bubbles to nothing: the document tells the page instead.
    const target: EventTarget = this.hook.el.isConnected ? this.hook.el : document;
    target.dispatchEvent(new CustomEvent(FEATURE_HOVERED, { bubbles: true, detail }));
  }

  /** End both hovers. */
  private endAll(): void {
    this.lightPointer(undefined);
    this.outside.light(undefined);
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

  private warnIdless(): void {
    if (this.warnedIdless) return;
    this.warnedIdless = true;
    console.warn(
      `[MaplibreX] ${this.options.component}: hover: the feature under the pointer has no id MapLibre can give ` +
        `state to, so it is not lit; ${this.options.idAdvice}`
    );
  }
}
