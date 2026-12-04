/**
 * GeoJSONLayerHook - Hook for the GeoJSONLayer component
 *
 * The component owns a GeoJSON source, `<id>-source`, and a layer `<id>`
 * drawing it. The source is kept by a ManagedSource and the layer by a
 * ManagedLayer, the same machinery as the source and layer components: both
 * wait for the map and its style (#17, #12), follow `updated()` (#3), come
 * back after a style change (#4) and are removed by `destroyed()`, the source
 * once no other layer uses it (#18). A source or layer with its id that was
 * already on the map is taken over and left there (#46).
 *
 * New data goes to the source through the layer's FeatureWriter
 * (core/feature-writer.ts): as what changed (`updateData`) when the features
 * have ids of their own, otherwise whole (`setData`), as before 0.6.0
 * (#137). New cluster radius or max zoom go with `setClusterOptions`; any
 * other source change (turning clustering off, cluster properties,
 * `generateId`, `promoteId`, #108) replaces the source under the layer, with
 * all of the data.
 *
 * The data is in its own attribute, `data-geojson`, apart from the rest of the
 * config in `data-config` (#47), so that LiveView sends it again only when it
 * changes. Each attribute is parsed only when its text changed: a change to
 * `data-config` alone leaves the source as it is, with the same data object,
 * and a change to `data-geojson` alone changes the source only. The data is
 * a GeoJSON object or a URL, which MapLibre fetches. Markup written for 0.3.0,
 * with the data in `data-config`'s source and no `data-geojson`, keeps
 * working (core/element-data.ts).
 *
 * Commands. `set_paint_property`, `set_layout_property`, `set_filter` and
 * `set_data` come as DOM events on the element,
 * `maplibrex:layer_set_paint_property` and so on, which the component's JS
 * helpers (`GeoJSONLayer.set_paint_property/3`, `hide/1`, ...) dispatch in
 * the browser (#22; see core/dom-commands.ts), or from the server as
 * `layer:set_paint_property` and so on (`push_event/3`, with the layer's id
 * as `layer_id`). Both carry the same payload. They change the layer's
 * desired state on top of the rendered config, so what they set survives
 * style changes and re-renders. A commanded value holds until the rendered
 * value of the same property (the same paint or layout property, the
 * filter, the data) changes: whichever changed last wins. A `null` value
 * resets the property to its default.
 *
 * Moves (#138). With `transition`, the Point features with ids of their
 * own go to the positions new data gives them over that time, from where
 * they are drawn, and the property `transitionHeading` names turns the
 * short way with them (core/point-transitions.ts), for new data and pushes
 * alike; `transitionMaxDistance` and reduced motion make a move a jump, as
 * for a marker (#136). The source put on the map again ends the moves in
 * progress, and so does the layer's removal. While points move, the source
 * is written right after a render of the map that saw it settled, not on
 * the frame loop before MapLibre renders, so that the map can load and go
 * idle meanwhile (#181).
 *
 * Positions (#140). While it is mounted, the layer publishes where its
 * point features with ids are drawn (core/point-positions.ts), for a trail
 * that follows them: the writer says which features may be drawn somewhere
 * else, for new data, pushes and each frame of a move.
 *
 * `layer:update_data` (#137), from the server only, with `layer_id` and
 * any of `add`, `update` (whole features) and `remove` (ids), changes the
 * features of those ids in the data the layer shows (core/feature-changes.ts),
 * kept as the data a command set: new data from the server replaces it,
 * pushes included. A push the layer cannot apply (its data is a URL, or
 * has features without ids of their own; a payload it does not take) is
 * refused with a log line, as is one for a layer no mounted hook has
 * (`listenForUnmountedLayerUpdates`).
 *
 * Feature state (#170). The `feature_state` attribute, in an attribute of
 * its own, `data-feature-state` (a map of feature id => state, parsed only
 * when its text changed), and the commands `set_feature_state` and
 * `remove_feature_state` (pushes and DOM events, as the others) set and
 * remove feature state on the layer's source. The layer keeps what they set
 * (core/feature-state-table.ts), through the record of its source, which a
 * layer naming that source shares: each source the layer adds gets the
 * value each key shows, and the layer never touches a key nobody in the
 * library set. A layer removed takes its state off. A layer with `generateId` refuses them with
 * a log line: its ids follow the order of the data. A string id that is not
 * a number needs `promoteId` for MapLibre to draw its state: the layer warns
 * once when one gets state without it. A feature state push for a layer no
 * mounted hook has is refused as `layer:update_data` is.
 *
 * Hover (#171). `hover` in `data-config` gives the feature under the
 * pointer the feature state `hover`, and the commands `hover` and
 * `unhover`, pushes and DOM events, light one feature from outside the map
 * (core/layer-hover.ts), through the same record of the layer's source,
 * checked against the same rules: with `generateId` the pointer lights the
 * features all the same, while `hover` from outside is refused. The layer
 * knows its data's ids, and tells the record of its source when MapLibre
 * reports them as 0 under the pointer (`unreadableIdOf`), for itself and
 * the layers over its source.
 *
 * Hit width (#173). With `hitWidth` in `data-config`, a number of pixels,
 * the layer answers the pointer within that many pixels of what it draws,
 * as the other layers do (`LayerPointer`, core/layer-pointer.ts): its
 * click, hover and leave events, its cursor and its hover. Without it,
 * MapLibre's own layer listeners, as before.
 *
 * Clusters (#178; core/layer-clusters.ts). A click on a cluster adds its
 * `cluster_id` and `point_count` to `layer:feature_clicked`. With
 * `clusterExpandOnClick` in `data-config`, on a clustered layer, the click
 * listener is on the map for that alone too, and a click on a cluster
 * moves the camera to where it breaks apart. The command `cluster_leaves`,
 * a push and a DOM event as the others, asks MapLibre for the points of a
 * cluster, answered with `layer:cluster_leaves_loaded`.
 *
 * Label points (#174). With `labelPoints` in `data-config`, the layer keeps
 * a second source, `<id>-labels`, with a Point inside each polygon of the
 * data it shows, for a symbol layer to draw names from
 * (core/label-source.ts, `syncLabels`): it follows new data, `set_data` and
 * `layer:update_data`, and goes when `labelPoints` does, or the layer.
 *
 * Clusters drawn as HTML (#194). With `data-cluster-template`, the
 * component's `:cluster_marker` slot rendered as HTML text, a clustered
 * layer draws each cluster as a marker filled from that template
 * (core/html-clusters.ts, `syncClusters`), and its filter leaves the
 * clusters out (`withoutClusters`), the filter given or commanded kept for
 * the single points. A click on a marker is the layer's click on the
 * cluster (`clusterClick`): `layer:feature_clicked` and the expansion, as
 * for a drawn cluster.
 *
 * Events pushed to the server, all with both `layer_id` and `layerId`
 * (through `push`, core/push.ts: only those the component's `events` list
 * names, or all with `"all"`):
 * - `layer:feature_clicked`, `layer:feature_mouseenter`,
 *   `layer:feature_mouseleave`;
 * - `layer:source_loaded` (also with `sourceId`), once, the first time the
 *   layer's own source reports that it has loaded (#20).
 * And, whatever the `events` list says, as the application asked for it
 * (`pushAnswer`): `layer:cluster_leaves_loaded`.
 *
 * The click and hover listeners are on the map only while the component
 * asks for their events, and the cursor over the features is the one its
 * `cursor` attribute gives (#114), or else the pointer while it asks for a
 * feature event, as for the other layers (`featureListenersFor` and
 * `cursorFor`, layer-hook.ts); both follow `updated()`. The `sourcedata` listener behind `layer:source_loaded` stays:
 * it does nothing once the source has loaded.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';
import type { HookContext, LiveViewHook } from '../types';
import { type DesiredLayer, type LayerListener, type LayerSpec, ManagedLayer } from '../core/managed-layer';
import { type InPlaceUpdate, type InPlaceUpdates, ManagedSource, type SourceSpec } from '../core/managed-source';
import { dispatchedCommand, listenForCommands } from '../core/dom-commands';
import { isEqual } from '../core/managed-item';
import { type ElementData, readData } from '../core/element-data';
import { type FeatureCollection, type FeatureId, indexFeatures } from '../core/feature-diff';
import { idPlace, noChanges, readChanges, withChanges } from '../core/feature-changes';
import { FeatureWriter } from '../core/feature-writer';
import { LabelSource } from '../core/label-source';
import { type HtmlClustersOptions, HtmlClusters, withoutClusters } from '../core/html-clusters';
import { FeatureStateTable, needsPromoteId } from '../core/feature-state-table';
import { type FeatureStateRules, LayerFeatureState } from '../core/layer-feature-state';
import { LayerHover } from '../core/layer-hover';
import { LayerPointer, type PointerWants, hitWidthOf } from '../core/layer-pointer';
import { type ClusterSource, askLeaves, clusterKeys, expandCluster } from '../core/layer-clusters';
import {
  FEATURE_STATE_COMMANDS,
  UPDATE_DATA,
  listenForUnmountedLayerUpdates,
  refuse,
  takePushes
} from '../core/layer-pushes';
import { PointTransitions, type TransitionOptions, positionOf } from '../core/point-transitions';
import { type PublishedPoints, publishPoints } from '../core/point-positions';
import { sourceSettled } from '../core/render-pacing';
import { logger } from '../core/logger';
import { push } from '../core/push';
import { cursorFor, featureListenersFor } from './layer-hook';

interface GeoJSONLayerConfig {
  id: string;
  mapId: string;
  source: {
    type: 'geojson';
    /** Only in markup written for 0.3.0: the component renders the data in `data-geojson` (#47). */
    data?: unknown;
    generateId?: boolean;
    /** The feature property MapLibre takes each feature's id from; excludes `generateId` (#108). */
    promoteId?: string;
    cluster?: boolean;
    clusterMaxZoom?: number;
    clusterRadius?: number;
    clusterProperties?: Record<string, unknown>;
  };
  layer: {
    id: string;
    type: string;
    source: string;
    paint?: Record<string, unknown>;
    layout?: Record<string, unknown>;
    filter?: unknown;
    minzoom?: number;
    maxzoom?: number;
    'source-layer'?: string;
  };
  beforeId?: string | null;
  /** The CSS cursor over the layer's features (#114); see `cursorFor`, layer-hook.ts. */
  cursor?: string;
  /** Whether the feature under the pointer has the feature state `hover` (#171); only `true` when set. */
  hover?: boolean;
  /** How many pixels around what the layer draws answer the pointer (#173); only when set. */
  hitWidth?: number;
  /** Whether a click on a cluster moves the camera to where it breaks apart (#178); only `true` when set. */
  clusterExpandOnClick?: boolean;
  /** How long a point takes to move to a new position, in milliseconds (#138). */
  transition?: number | null;
  /** The property holding a point's heading, which turns during a move (#138). */
  transitionHeading?: string | null;
  /** The longest move, in metres on the ground: a longer one jumps (#138). */
  transitionMaxDistance?: number | null;
  /** Whether the layer keeps a source of label points, `<id>-labels` (#174); only `true` when set. */
  labelPoints?: boolean;
}

/** What server commands set, over the rendered config. A command for the filter or data is kept as `{ value }`. */
interface Commanded {
  paint: Record<string, unknown>;
  layout: Record<string, unknown>;
  filter?: { value: unknown };
  data?: { value: unknown };
}

interface GeoJSONLayerHookState {
  config: GeoJSONLayerConfig;
  /** The `data-config` that `config` was parsed from. */
  configText: string;
  /** The data, from `data-geojson` (#47). */
  data: ElementData;
  commanded: Commanded;
  source: ManagedSource;
  /** Gives the source its data; what #138 and #140 build on. */
  writer: FeatureWriter;
  /** Moves the points to their new positions over `transition` (#138). */
  transitions: PointTransitions;
  /** Where its points are drawn, for the rest of the library (#140). */
  published: PublishedPoints;
  /** Stops telling `published` of the writer's drawings. */
  stopPublishing: () => void;
  /** Stops telling `published` what MapLibre shows, while it is told (#172). */
  stopShowing: () => void;
  layer: ManagedLayer;
  /** Every click and hover listener of the layer, made once; those it asks for are on the map. */
  listeners: Record<string, LayerListener>;
  /** Where the layer's pointer events come from: MapLibre's layer listeners, or its hit width (#173). */
  pointer: LayerPointer;
  /** Stop taking the commands dispatched to the element. */
  stopCommands: () => void;
  /** Stop taking the pushes for the layer's id, for the check for unmounted layers. */
  stopTaking: () => void;
  /** The feature state attribute, from `data-feature-state` (#170). */
  featureState: ElementData;
  /** The feature state the layer sets on its source (#170). */
  featureStates: LayerFeatureState;
  /** The feature lit under the pointer, and from outside the map (#171). */
  hover?: LayerHover;
  /** The source of label points, `<id>-labels`, while `labelPoints` asks for it (#174). */
  labels?: LabelSource;
  /** The template of the clusters drawn as HTML, from `data-cluster-template`, while the component has the slot (#194). */
  clusterTemplate?: string;
  /** The clusters drawn as HTML, while the layer has a template and clusters (#194). */
  clusters?: HtmlClusters;
  /** What a click on a cluster drawn as HTML does: the layer's own click on it (#194). */
  clusterClick: HtmlClustersOptions['onClick'];
}

interface GeoJSONLayerHookContext extends HookContext {
  _maplibrex_geojson_layer?: GeoJSONLayerHookState;
}

const clusterOptionsOf = (spec: SourceSpec) => ({
  cluster: spec.cluster,
  clusterMaxZoom: spec.clusterMaxZoom,
  clusterRadius: spec.clusterRadius
});

/** What the source takes in place: new data and new cluster options, both through `writer`. */
function inPlaceUpdates(writer: FeatureWriter): InPlaceUpdates {
  const clusterOptions: InPlaceUpdate = {
    method: 'setClusterOptions',
    args: (spec) => [clusterOptionsOf(spec)],
    apply: (source, spec) => writer.clusterOptions(source, clusterOptionsOf(spec))
  };
  return {
    data: { method: 'setData', args: (spec) => [spec.data], apply: (source, spec) => writer.write(source, spec) },
    cluster: clusterOptions,
    clusterMaxZoom: clusterOptions,
    clusterRadius: clusterOptions
  };
}

const sourceIdOf = (config: GeoJSONLayerConfig) => `${config.id}-source`;

/** How the points move (#138). */
const transitionOptionsOf = (config: GeoJSONLayerConfig): TransitionOptions => ({
  duration: config.transition,
  maxDistance: config.transitionMaxDistance,
  heading: config.transitionHeading,
  cluster: config.source.cluster === true
});

/** The attribute the component renders its data in (#47). */
const DATA_ATTRIBUTE = 'data-geojson';

/** The attribute the component renders its `feature_state` in (#170). */
const FEATURE_STATE_ATTRIBUTE = 'data-feature-state';

/** Why a layer with `generateId` takes no feature state. */
const NUMBERED_IDS =
  'the layer has generate_id, which numbers the features in the order of the data, so that an id does not stay ' +
  'with its feature; give the features ids of their own (an "id", or promote_id)';

/**
 * An "id" of the features of `data` that MapLibre reports as 0 under the
 * pointer (#171): a string that is not a number, the same rule as the
 * warning for feature state (`needsPromoteId`), on a source that takes
 * the features' ids from neither `promoteId` nor `generateId`. None for
 * data the browser fetches, whose ids the layer does not know.
 */
function unreadableIdOf(config: GeoJSONLayerConfig, data: unknown): string | undefined {
  if (config.source.promoteId || config.source.generateId) return undefined;
  const given = data as { type?: unknown; features?: unknown } | null | undefined;
  const features =
    given?.type === 'FeatureCollection' && Array.isArray(given.features) ? given.features : given?.type === 'Feature' ? [given] : [];
  for (const feature of features as { id?: unknown }[]) {
    if (typeof feature?.id === 'string' && needsPromoteId(feature.id)) return feature.id;
  }
  return undefined;
}

/** What the feature state of a geojson layer is checked against: its own config (core/layer-feature-state.ts). */
const featureStateRules = (config: () => GeoJSONLayerConfig): FeatureStateRules => ({
  refusal: () => (config().source.generateId ? NUMBERED_IDS : undefined),
  promoted: () => !!config().source.promoteId,
  advice: 'give the layer promote_id to address its features by a string id.'
});

/**
 * Why the layer does not show the feature `id` as a Point, and will not as
 * it is now (#172): its features have no ids the browser can find them by,
 * or that feature is not a Point. Undefined when it is one, or not in the
 * data yet.
 */
function whyNotFollowable(state: GeoJSONLayerHookState, id: FeatureId): string | undefined {
  const { generateId, promoteId } = state.config.source;
  if (generateId) return NUMBERED_IDS;
  const data = state.commanded.data ? state.commanded.data.value : state.data.value;
  if (typeof data === 'string') return 'its data is a URL, which the browser fetches: the library does not hold its features';
  const index = indexFeatures(data, promoteId);
  if (!index) return `its data is not a FeatureCollection in which every feature has an id of its own (${idPlace(promoteId)})`;
  const feature = index.get(id);
  if (!feature || positionOf(feature.geometry)) return undefined;
  const type = feature.geometry?.type;
  if (!type) return 'the feature has no geometry';
  return type === 'Point' ? 'the coordinates of its Point are not a position' : `the feature is a ${type}, not a Point`;
}

/** Tell the layer's source, and the layers over it, whether MapLibre reports the ids of the data as 0 (#171). */
function noteIds(state: GeoJSONLayerHookState): void {
  const data = state.commanded.data ? state.commanded.data.value : state.data.value;
  state.featureStates.table.setUnreadableId(unreadableIdOf(state.config, data));
}

/**
 * Keep the source of label points while the layer asks for it, its points
 * those of the data the layer shows, and remove it otherwise (#174).
 */
function syncLabels(state: GeoJSONLayerHookState): void {
  if (state.config.labelPoints !== true) {
    state.labels?.destroy();
    state.labels = undefined;
    return;
  }
  const data = state.commanded.data ? state.commanded.data.value : state.data.value;
  if (state.labels) {
    state.labels.update(data, state.config.source);
  } else {
    state.labels = new LabelSource(state.source.mapId, state.config.id, data, state.config.source);
  }
}

/** `rendered` with the commanded properties on top; a commanded `null` removes the property. */
function withCommanded(rendered: Record<string, unknown> | undefined, commanded: Record<string, unknown>) {
  const properties = { ...rendered };
  for (const [name, value] of Object.entries(commanded)) {
    if (value == null) {
      delete properties[name];
    } else {
      properties[name] = value;
    }
  }
  return properties;
}

function desiredSource(config: GeoJSONLayerConfig, data: ElementData, commanded: Commanded): SourceSpec {
  return { ...config.source, data: commanded.data ? commanded.data.value : data.value };
}

/**
 * The layer as its config and the commands want it. With clusters drawn as
 * HTML (`htmlClusters`, #194), its filter leaves the clusters out, the
 * filter given or commanded kept for the single points.
 */
function desiredLayer(config: GeoJSONLayerConfig, commanded: Commanded, htmlClusters: boolean): DesiredLayer {
  const { id: _id, ...layer } = config.layer;
  const spec: LayerSpec = {
    ...layer,
    source: sourceIdOf(config),
    paint: withCommanded(layer.paint, commanded.paint),
    layout: withCommanded(layer.layout, commanded.layout)
  };
  if (commanded.filter) {
    if (commanded.filter.value == null) {
      delete spec.filter;
    } else {
      spec.filter = commanded.filter.value;
    }
  }
  if (htmlClusters) spec.filter = withoutClusters(spec.filter);
  return { spec, beforeId: config.beforeId ?? undefined };
}

/** The attribute the component renders the template of its `:cluster` slot in (#194). */
const CLUSTER_TEMPLATE_ATTRIBUTE = 'data-cluster-template';

/** Whether the layer of `config` draws its clusters as HTML from `template` (#194): it has one, and clusters. */
const htmlClustersOf = (config: GeoJSONLayerConfig, template: string | undefined): boolean =>
  template !== undefined && config.source.cluster === true;

/**
 * Keep the clusters drawn as HTML while the layer has a template and
 * clusters, with its template and how they answer the pointer, and take
 * them off otherwise (#194).
 */
function syncClusters(state: GeoJSONLayerHookState, hook: HookContext): void {
  const template = state.clusterTemplate;
  if (template === undefined || !htmlClustersOf(state.config, template)) {
    state.clusters?.destroy();
    state.clusters = undefined;
    return;
  }
  state.clusters ??= new HtmlClusters(state.source.mapId, { sourceId: sourceIdOf(state.config), onClick: state.clusterClick });
  const expand = expandsClusters(state.config);
  state.clusters.setSettings({ expand, cursor: cursorFor(hook, state.config.cursor) ?? (expand ? 'pointer' : undefined) });
  state.clusters.setTemplate(template);
}

/** Drop the commands whose property the new config renders differently: the re-render is newer. */
function dropOutdated(commanded: Commanded, previous: GeoJSONLayerConfig, next: GeoJSONLayerConfig): void {
  for (const kind of ['paint', 'layout'] as const) {
    for (const name of Object.keys(commanded[kind])) {
      if (!isEqual(previous.layer[kind]?.[name], next.layer[kind]?.[name])) delete commanded[kind][name];
    }
  }
  if (!isEqual(previous.layer.filter, next.layer.filter)) commanded.filter = undefined;
}

/**
 * The layer's click and hover listeners. A click on a cluster adds its
 * `cluster_id` and `point_count` to the payload (#178), and `clicked` gets
 * the feature clicked, for the layer to expand a cluster.
 */
function featureListeners(
  hook: HookContext,
  layerId: string,
  clicked: (feature: unknown, map: MapLibreMap) => void
): Record<string, LayerListener> {
  const ids = { layer_id: layerId, layerId };

  return {
    click: (e, map) => {
      if (e.features && e.features.length > 0) {
        const feature = e.features[0];
        pushClick(hook, layerId, feature, e.lngLat.toArray(), [e.point.x, e.point.y]);
        clicked(feature, map);
      }
    },
    mouseenter: (e) => {
      if (e.features && e.features.length > 0) {
        push(hook, 'layer:feature_mouseenter', { ...ids, feature: e.features[0] });
      }
    },
    mouseleave: () => {
      push(hook, 'layer:feature_mouseleave', ids);
    }
  };
}

/**
 * The layer's `layer:feature_clicked` for a click on `feature` at `lngLat`
 * and `point`; with a cluster's `cluster_id` and `point_count` (#178).
 */
function pushClick(hook: HookContext, layerId: string, feature: unknown, lngLat: number[], point: number[]): void {
  push(hook, 'layer:feature_clicked', { layer_id: layerId, layerId, feature, lngLat, point, ...clusterKeys(feature) });
}

/** Whether a click on a cluster of the layer of `config` moves the camera to where it breaks apart (#178). */
const expandsClusters = (config: GeoJSONLayerConfig): boolean =>
  config.clusterExpandOnClick === true && config.source.cluster === true;

/**
 * The pointer listeners and cursor the layer wants: those of the events its
 * component asks for, and the click for a layer that expands its clusters
 * (#178), which changes neither the events nor the cursor.
 */
function pointerWants(hook: HookContext, listeners: Record<string, LayerListener>, config: GeoJSONLayerConfig): PointerWants {
  const wanted = featureListenersFor(hook, listeners);
  if (expandsClusters(config)) wanted.click = listeners.click;
  return { listeners: wanted, cursor: cursorFor(hook, config.cursor) };
}

export const GeoJSONLayerHook: LiveViewHook = {
  mounted(this: GeoJSONLayerHookContext) {
    try {
      const configText = this.el.dataset.config;
      if (!configText) {
        console.error('[MaplibreX] No config found on GeoJSON layer element');
        return;
      }
      const config: GeoJSONLayerConfig = JSON.parse(configText);
      const data = readData(this.el, DATA_ATTRIBUTE, config.source.data);
      const clusterTemplate = this.el.getAttribute(CLUSTER_TEMPLATE_ATTRIBUTE) ?? undefined;

      const mapId = config.mapId || 'default';
      const layerId = config.id;
      const sourceId = sourceIdOf(config);
      const commanded: Commanded = { paint: {}, layout: {} };
      let sourceLoaded = false;

      let managed: ManagedSource | undefined;
      const writer = new FeatureWriter(() => managed?.ownSource());
      const transitions = new PointTransitions(writer, sourceId);
      transitions.configure(transitionOptionsOf(config));
      // Before the source: its first add tells where the points are. What MapLibre shows is
      // worked out only while something follows it, a camera that follows a feature (#172).
      let stopShowing: (() => void) | undefined;
      const watchShown = (watching: boolean) => {
        stopShowing?.();
        stopShowing = watching ? writer.onShown((ids) => published.shown(ids)) : undefined;
      };
      const hook = this;
      const published = publishPoints(mapId, layerId, {
        ids: () => writer.ids(),
        position: (id) => positionOf(writer.drawnGeometry(id)),
        moving: () => transitions.moving,
        shown: (id) => positionOf(writer.shownGeometry(id)),
        watchShown,
        // From the layer's state, once it has one.
        whyNotShown: (id) => {
          const layerState = hook._maplibrex_geojson_layer;
          return layerState && whyNotFollowable(layerState, id);
        }
      });
      const stopPublishing = writer.onDrawn((ids) => published.moved(ids));
      // The feature state the layer sets on its source, through the record of that source (#170).
      const stateTable = new FeatureStateTable(mapId, { source: sourceId });
      const source = new ManagedSource(mapId, sourceId, desiredSource(config, data, commanded), {
        label: `GeoJSON source "${sourceId}"`,
        inPlace: inPlaceUpdates(writer),
        onAdd: (added, spec, map) => {
          transitions.sourceAdded(() => writer.added(added, spec), map);
          // A source added anew has no feature state: what each key shows comes back (#170).
          stateTable.check();
        },
        listeners: {
          sourcedata: (e, map) => {
            try {
              // What MapLibre shows from its next render, before anything new goes to the source (#172).
              // Not at `metadata`: once its worker is done with a write, the source fires it right before
              // `content`, on which the tiles start reloading, so it finds the source settled before the
              // tiles have the write (`GeoJSONSource._dispatchWorkerUpdate`, maplibre-gl 5.15.0 and 6.5.0).
              if (e?.sourceDataType !== 'metadata') writer.shownIf(() => sourceSettled(map, sourceId));
              // Data that waited for MapLibre to be done with the last goes now; not during `metadata`,
              // before the last write's tiles are marked to reload (`FeatureWriter.sourceData`).
              writer.sourceData(e);
            } catch (error) {
              console.error(`[MaplibreX] Error updating GeoJSON source "${sourceId}":`, error);
            }
            // The `sourcedata` of a removal carries the source id too.
            if (sourceLoaded || !e.isSourceLoaded || !map.getSource(sourceId)) return;
            sourceLoaded = true;
            push(this, 'layer:source_loaded', { layer_id: layerId, layerId, sourceId });
          },
          sourcedataloading: (e) => writer.loading(e)
        }
      });
      managed = source;
      // A click on a cluster of a layer that expands them: the camera goes where it breaks apart, unless
      // the layer, the setting or the source is not the same by the time MapLibre answers (#178).
      const clicked = (feature: unknown, map: MapLibreMap) => {
        const layerState = hook._maplibrex_geojson_layer;
        const asked = source.ownSource();
        if (!layerState || !asked || !expandsClusters(layerState.config)) return;
        expandCluster(map, asked as ClusterSource, feature, () => {
          const now = hook._maplibrex_geojson_layer;
          return now === layerState && expandsClusters(now.config) && source.ownSource() === asked;
        });
      };
      const listeners = featureListeners(this, layerId, clicked);
      const wants = pointerWants(this, listeners, config);
      const pointer = new LayerPointer(mapId, layerId);
      const kept = pointer.layerOptions(hitWidthOf(config.hitWidth), wants);
      const layer = new ManagedLayer(mapId, layerId, desiredLayer(config, commanded, htmlClustersOf(config, clusterTemplate)), {
        label: `GeoJSON layer "${layerId}"`,
        listeners: kept.listeners,
        cursor: kept.cursor
      });
      pointer.set(layer, hitWidthOf(config.hitWidth), wants);
      const state: GeoJSONLayerHookState = {
        config,
        configText,
        data,
        commanded,
        source,
        writer,
        transitions,
        published,
        stopPublishing,
        stopShowing: () => watchShown(false),
        layer,
        listeners,
        pointer,
        stopCommands: () => {},
        stopTaking: () => {},
        clusterTemplate,
        // A cluster drawn as HTML is clicked as a drawn one is (#194).
        clusterClick: (feature, map, at) => {
          pushClick(this, layerId, feature, at.lngLat, at.point);
          clicked(feature, map);
        },
        featureState: readData(this.el, FEATURE_STATE_ATTRIBUTE, undefined),
        featureStates: new LayerFeatureState(
          `<.geojson_layer id="${layerId}">`,
          layerId,
          stateTable,
          featureStateRules(() => state.config)
        )
      };
      this._maplibrex_geojson_layer = state;
      // With the source kept: set at once when it is on the map, and kept for its add otherwise.
      state.featureStates.attribute(state.featureState.value);
      noteIds(state);
      state.hover = new LayerHover(this, mapId, layerId, { source: sourceId }, {
        component: `<.geojson_layer id="${layerId}">`,
        idAdvice:
          'give the features ids: an "id" that is a number, or a string of one, promote_id for ids such as "V-21", ' +
          'or generate_id.',
        checks: state.featureStates
      });
      state.hover.setHitWidth(hitWidthOf(config.hitWidth));
      state.hover.setEnabled(config.hover === true);
      syncLabels(state);
      syncClusters(state, this);

      const updateLayer = () =>
        layer.update(desiredLayer(state.config, commanded, htmlClustersOf(state.config, state.clusterTemplate)));
      const commands: [string, (payload: any) => void][] = [
        ['set_paint_property', (payload) => {
          commanded.paint[payload.property] = payload.value;
          updateLayer();
        }],
        ['set_layout_property', (payload) => {
          commanded.layout[payload.property] = payload.value;
          updateLayer();
        }],
        ['set_filter', (payload) => {
          commanded.filter = { value: payload.filter };
          updateLayer();
        }],
        ['set_data', (payload) => {
          commanded.data = { value: payload.data };
          noteIds(state);
          source.update(desiredSource(state.config, state.data, commanded));
          syncLabels(state);
        }],
        ['set_feature_state', (payload) => state.featureStates.set(payload)],
        ['remove_feature_state', (payload) => state.featureStates.remove(payload)],
        // The leaves of a cluster, answered with `layer:cluster_leaves_loaded` (#178).
        [
          'cluster_leaves',
          (payload) =>
            askLeaves(
              {
                layerId,
                hook,
                clustered: () => state.config.source.cluster === true,
                source: () => source.ownSource() as ClusterSource | undefined,
                mounted: () => hook._maplibrex_geojson_layer === state,
                ids: () => ({ promoteId: state.config.source.promoteId, generateId: state.config.source.generateId })
              },
              payload
            )
        ]
      ];

      for (const [name, apply] of commands) {
        this.handleEvent(`layer:${name}`, (payload: any) => {
          if (payload.layer_id !== layerId || this._maplibrex_geojson_layer !== state) return;
          apply(payload);
        });
      }

      // Part of the data, from the server (#137): kept as the data a command set.
      const updateData = (payload: unknown) => {
        const promoteId = state.config.source.promoteId;
        const current = commanded.data ? commanded.data.value : state.data.value;
        if (typeof current === 'string') {
          refuse(UPDATE_DATA, layerId, 'its data is a URL, which the browser fetches; update_data changes data given as a FeatureCollection');
          return;
        }
        if (!indexFeatures(current, promoteId)) {
          refuse(UPDATE_DATA, layerId, `its data is not a FeatureCollection in which every feature has an id of its own (${idPlace(promoteId)})`);
          return;
        }
        const changes = readChanges(payload, promoteId);
        if (typeof changes === 'string') {
          refuse(UPDATE_DATA, layerId, changes);
          return;
        }
        if (noChanges(changes)) return;
        commanded.data = { value: withChanges(current as FeatureCollection, changes, promoteId) };
        noteIds(state);
        source.update(desiredSource(state.config, state.data, commanded));
        syncLabels(state);
      };
      this.handleEvent(UPDATE_DATA, (payload: any) => {
        if (payload?.layer_id !== layerId || this._maplibrex_geojson_layer !== state) return;
        updateData(payload);
      });
      listenForUnmountedLayerUpdates();
      state.stopTaking = takePushes(this.el, layerId, { updates: true, featureState: true, clusterLeaves: true });
      // Dispatched to this element, so meant for this layer whatever their `layer_id`. The
      // feature state commands and `cluster_leaves`, which refuse keys they do not take, leave
      // out what LiveView's JS.dispatch adds to the detail, `dispatcher` and `done`, and call
      // `done` (#170, #178).
      const strict = [...FEATURE_STATE_COMMANDS, 'cluster_leaves'];
      const fromDispatch = (name: string, apply: (payload: any) => void) =>
        strict.includes(name) ? dispatchedCommand(apply) : apply;
      state.stopCommands = listenForCommands(
        this.el,
        Object.fromEntries(commands.map(([name, apply]) => [`maplibrex:layer_${name}`, fromDispatch(name, apply)]))
      );

      logger.debug(`[MaplibreX] GeoJSON Layer "${layerId}" created`);
    } catch (error) {
      console.error('[MaplibreX] Error mounting GeoJSON layer:', error);
    }
  },

  updated(this: GeoJSONLayerHookContext) {
    const state = this._maplibrex_geojson_layer;
    if (!state) return;

    try {
      const configText = this.el.dataset.config;
      if (!configText) return;
      // Each attribute is parsed only when LiveView sent it again (#47).
      const config: GeoJSONLayerConfig = configText === state.configText ? state.config : JSON.parse(configText);
      const data = readData(this.el, DATA_ATTRIBUTE, config.source.data, state.data);
      const featureState = readData(this.el, FEATURE_STATE_ATTRIBUTE, undefined, state.featureState);
      const clusterTemplate = this.el.getAttribute(CLUSTER_TEMPLATE_ATTRIBUTE) ?? undefined;
      const previous = { config: state.config, featureState: state.featureState };

      dropOutdated(state.commanded, previous.config, config);
      // New data from the server is newer than data a command set.
      if (data !== state.data) state.commanded.data = undefined;
      Object.assign(state, { config, configText, data, featureState, clusterTemplate });
      // Before the source changes, the one it adds getting what the layer holds: with generate_id
      // turned on, the ids held address other features, and go; a new promote_id, or none, decides
      // whether the ids held are drawn.
      const numbered = (layer: GeoJSONLayerConfig) => layer.source.generateId === true;
      if (numbered(config) && !numbered(previous.config)) state.featureStates.table.clear();
      state.featureStates.checkHeld();
      // Before the data: new data moves as the new options say.
      state.transitions.configure(transitionOptionsOf(config));
      noteIds(state);
      state.source.update(desiredSource(config, data, state.commanded));
      syncLabels(state);
      state.layer.update(desiredLayer(config, state.commanded, htmlClustersOf(config, clusterTemplate)));
      syncClusters(state, this);
      // On the source as it is now; again when generate_id changes, which decides whether the layer takes it.
      if (featureState !== previous.featureState || numbered(config) !== numbered(previous.config)) {
        state.featureStates.attribute(featureState.value);
      }
      state.pointer.set(state.layer, hitWidthOf(config.hitWidth), pointerWants(this, state.listeners, config));
      state.hover?.setHitWidth(hitWidthOf(config.hitWidth));
      state.hover?.setEnabled(config.hover === true);
    } catch (error) {
      console.error('[MaplibreX] Error updating GeoJSON layer:', error);
    }
  },

  destroyed(this: GeoJSONLayerHookContext) {
    const state = this._maplibrex_geojson_layer;
    if (!state) return;
    this._maplibrex_geojson_layer = undefined;
    state.stopTaking();
    // A hover ends, the page told (#171); what it set comes off its source, as it goes, or off one a
    // style change keeps (#170).
    state.hover?.destroy();
    state.featureStates.table.release();

    try {
      // Its points went with it: what follows them hears so first.
      state.stopPublishing();
      state.published.unpublish();
      state.stopShowing();
      state.stopCommands();
      state.pointer.destroy();
      state.transitions.destroy();
      // The layer first: its source cannot go while it uses it.
      state.layer.destroy();
      state.source.destroy();
      state.labels?.destroy();
      state.clusters?.destroy();
      logger.debug(`[MaplibreX] GeoJSON Layer "${state.layer.id}" destroyed`);
    } catch (error) {
      console.error('[MaplibreX] Error destroying GeoJSON layer:', error);
    }
  }
};
