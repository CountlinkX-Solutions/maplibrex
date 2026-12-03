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
 * (core/feature-state-table.ts), gives it to each source it adds, and never
 * touches a key it did not set. A layer with `generateId` refuses them with
 * a log line: its ids follow the order of the data. A string id that is not
 * a number needs `promoteId` for MapLibre to draw its state: the layer warns
 * once when one gets state without it. A feature state push for a layer no
 * mounted hook has is refused as `layer:update_data` is.
 *
 * Events pushed to the server, all with both `layer_id` and `layerId`
 * (through `push`, core/push.ts: only those the component's `events` list
 * names, or all with `"all"`):
 * - `layer:feature_clicked`, `layer:feature_mouseenter`,
 *   `layer:feature_mouseleave`;
 * - `layer:source_loaded` (also with `sourceId`), once, the first time the
 *   layer's own source reports that it has loaded (#20).
 *
 * The click and hover listeners are on the map only while the component
 * asks for their events, and the cursor over the features is the one its
 * `cursor` attribute gives (#114), or else the pointer while it asks for a
 * feature event, as for the other layers (`featureListenersFor` and
 * `cursorFor`, layer-hook.ts); both follow `updated()`. The `sourcedata` listener behind `layer:source_loaded` stays:
 * it does nothing once the source has loaded.
 */

import type { HookContext, LiveViewHook } from '../types';
import { type DesiredLayer, type LayerListener, type LayerSpec, ManagedLayer } from '../core/managed-layer';
import { type InPlaceUpdate, type InPlaceUpdates, ManagedSource, type SourceSpec } from '../core/managed-source';
import { listenForCommands, withoutDispatcher } from '../core/dom-commands';
import { isEqual } from '../core/managed-item';
import { type ElementData, readData } from '../core/element-data';
import { type FeatureCollection, indexFeatures } from '../core/feature-diff';
import { idPlace, noChanges, readChanges, withChanges } from '../core/feature-changes';
import { FeatureWriter } from '../core/feature-writer';
import { FeatureStateTable, needsPromoteId, readRemoval, readSetPayload, readStates } from '../core/feature-state-table';
import { MapManager } from '../core/map-manager';
import { PointTransitions, type TransitionOptions, positionOf } from '../core/point-transitions';
import { type PublishedPoints, publishPoints } from '../core/point-positions';
import { sharedState } from '../core/shared-state';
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
  /** How long a point takes to move to a new position, in milliseconds (#138). */
  transition?: number | null;
  /** The property holding a point's heading, which turns during a move (#138). */
  transitionHeading?: string | null;
  /** The longest move, in metres on the ground: a longer one jumps (#138). */
  transitionMaxDistance?: number | null;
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
  layer: ManagedLayer;
  /** Every click and hover listener of the layer, made once; those it asks for are on the map. */
  listeners: Record<string, LayerListener>;
  /** Stop taking the commands dispatched to the element. */
  stopCommands: () => void;
  /** The feature state attribute, from `data-feature-state` (#170). */
  featureState: ElementData;
  /** The feature state the layer sets on its source (#170). */
  featureStates: LayerFeatureState;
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

/** The server command that changes part of the data (#137). */
const UPDATE_DATA = 'layer:update_data';

/** The commands that set and remove feature state (#170), from the server and as DOM events. */
const SET_FEATURE_STATE = 'layer:set_feature_state';
const REMOVE_FEATURE_STATE = 'layer:remove_feature_state';
/** Their names among the layer's commands. */
const FEATURE_STATE_COMMANDS = ['set_feature_state', 'remove_feature_state'];

/**
 * The elements of the mounted layers, with their layer ids, and whether the
 * page listens for pushes to a layer none has: one for the page, whatever
 * the copies of the bundle on it (core/shared-state.ts).
 */
const updates = sharedState('geojsonLayerUpdates', () => ({ listening: false, layers: new Map<Element, string>() }));

/** Log that `what`, a push or an attribute, for `layerId` is refused, and why. */
function refuse(what: string, layerId: string | undefined, reason: string): void {
  const layer = layerId === undefined ? '' : ` for layer "${layerId}"`;
  console.error(`[MaplibreX] ${what}${layer} refused: ${reason}.`);
}

/**
 * Refuse, with a log line, each `layer:update_data`, `layer:set_feature_state`
 * and `layer:remove_feature_state` for a layer that no mounted hook has:
 * LiveView dispatches a push on the window too (`phx:layer:update_data`, ...),
 * whatever hooks handle it. Once for the page.
 */
export function listenForUnmountedLayerUpdates(): void {
  if (typeof window === 'undefined' || updates.listening) return;
  updates.listening = true;
  for (const pushed of [UPDATE_DATA, SET_FEATURE_STATE, REMOVE_FEATURE_STATE]) {
    window.addEventListener(`phx:${pushed}`, (event) => {
      const layerId = (event as CustomEvent<{ layer_id?: unknown } | null>).detail?.layer_id;
      if (typeof layerId !== 'string') {
        refuse(pushed, undefined, 'its payload has no layer_id, the id of the <.geojson_layer> to update');
        return;
      }
      for (const [el, id] of updates.layers) {
        // An element gone from the page without its hook's `destroyed()` holds no layer.
        if (!el.isConnected) updates.layers.delete(el);
        else if (id === layerId) return;
      }
      refuse(pushed, layerId, 'no <.geojson_layer> with that id is mounted on the page');
    });
  }
}

/** The attribute the component renders its data in (#47). */
const DATA_ATTRIBUTE = 'data-geojson';

/** The attribute the component renders its `feature_state` in (#170). */
const FEATURE_STATE_ATTRIBUTE = 'data-feature-state';

/** Why a layer with `generateId` takes no feature state. */
const NUMBERED_IDS =
  'the layer has generate_id, which numbers the features in the order of the data, so that an id does not stay ' +
  'with its feature; give the features ids of their own (an "id", or promote_id)';

/**
 * The feature state of a geojson layer (#170): its attribute and its
 * commands, checked against the layer's config, over the table of the state
 * it sets on its source.
 */
class LayerFeatureState {
  /** A string id that MapLibre cannot draw state for was reported: once while the layer has no `promoteId` is enough. */
  private warned = false;

  constructor(
    private readonly layerId: string,
    private readonly table: FeatureStateTable,
    private readonly config: () => GeoJSONLayerConfig
  ) {}

  /** The attribute's value, as `data-feature-state` gives it: `undefined` for none. */
  attribute(value: unknown): void {
    if (value === undefined) {
      this.table.setAttribute(undefined);
      return;
    }
    const states = this.refused('feature_state') ? undefined : this.read('feature_state', readStates(value));
    if (!states) return;
    this.checkIds(Object.keys(states));
    this.table.setAttribute(states);
  }

  /** `layer:set_feature_state`, or its DOM event. */
  set(payload: unknown): void {
    const states = this.refused(SET_FEATURE_STATE) ? undefined : this.read(SET_FEATURE_STATE, readSetPayload(payload));
    if (!states) return;
    this.checkIds(Object.keys(states));
    this.table.set(states);
  }

  /** `layer:remove_feature_state`, or its DOM event. */
  remove(payload: unknown): void {
    const removal = this.refused(REMOVE_FEATURE_STATE) ? undefined : this.read(REMOVE_FEATURE_STATE, readRemoval(payload));
    if (removal) this.table.remove(removal.ids, removal.key);
  }

  /**
   * The layer's config went from `previous` to `next`. With `generateId`
   * turned on, the ids held address other features: they go. With
   * `promoteId` taken off, the ids held are read from the features' "id"
   * on the new source: those MapLibre cannot draw state for are reported.
   */
  configured(previous: GeoJSONLayerConfig, next: GeoJSONLayerConfig): void {
    if (next.source.generateId && !previous.source.generateId) this.table.clear();
    if (next.source.promoteId) {
      this.warned = false;
    } else if (previous.source.promoteId) {
      this.checkIds(this.table.ids(), next);
    }
  }

  /** Whether the layer's config takes no feature state, said with a log line for `what`. */
  private refused(what: string): boolean {
    if (!this.config().source.generateId) return false;
    refuse(what, this.layerId, NUMBERED_IDS);
    return true;
  }

  /** What a reader made of the value `what` gave, or `undefined` for a refusal, which it logs. */
  private read<T>(what: string, read: T | string): T | undefined {
    if (typeof read !== 'string') return read;
    refuse(what, this.layerId, read);
    return undefined;
  }

  /** Warn, once, of an id that gets state MapLibre will not draw on the layer as `config` has it (core/feature-state-table.ts). */
  private checkIds(ids: readonly string[], config = this.config()): void {
    if (this.warned || config.source.promoteId) return;
    const id = ids.find(needsPromoteId);
    if (id === undefined) return;
    this.warned = true;
    console.warn(
      `[MaplibreX] <.geojson_layer id="${this.layerId}">: feature state for "${id}": MapLibre draws the state of a ` +
        'feature by its "id" only when that is a number; give the layer promote_id to address its features by a string id.'
    );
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

function desiredLayer(config: GeoJSONLayerConfig, commanded: Commanded): DesiredLayer {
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
  return { spec, beforeId: config.beforeId ?? undefined };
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

function featureListeners(hook: HookContext, layerId: string): Record<string, LayerListener> {
  const ids = { layer_id: layerId, layerId };

  return {
    click: (e) => {
      if (e.features && e.features.length > 0) {
        push(hook, 'layer:feature_clicked', {
          ...ids,
          feature: e.features[0],
          lngLat: e.lngLat.toArray(),
          point: [e.point.x, e.point.y]
        });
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

      const mapId = config.mapId || 'default';
      const layerId = config.id;
      const sourceId = sourceIdOf(config);
      const commanded: Commanded = { paint: {}, layout: {} };
      let sourceLoaded = false;

      let managed: ManagedSource | undefined;
      const writer = new FeatureWriter(() => managed?.ownSource());
      const transitions = new PointTransitions(writer, sourceId);
      transitions.configure(transitionOptionsOf(config));
      // Before the source: its first add tells where the points are.
      const published = publishPoints(mapId, layerId, {
        ids: () => writer.ids(),
        position: (id) => positionOf(writer.drawnGeometry(id)),
        moving: () => transitions.moving
      });
      const stopPublishing = writer.onDrawn((ids) => published.moved(ids));
      // Before the source, whose first add may come at once: it gives each source added the state it holds.
      const stateTable = new FeatureStateTable({ source: sourceId }, () =>
        managed?.ownSource() ? MapManager.get(mapId) : undefined
      );
      const source = new ManagedSource(mapId, sourceId, desiredSource(config, data, commanded), {
        label: `GeoJSON source "${sourceId}"`,
        inPlace: inPlaceUpdates(writer),
        onAdd: (added, spec, map) => {
          transitions.sourceAdded(() => writer.added(added, spec), map);
          // A source added anew has no feature state: the layer's comes back (#170).
          stateTable.restore(map);
        },
        listeners: {
          sourcedata: (e, map) => {
            // Data that waited for MapLibre to be done with the last goes now.
            try {
              writer.flush();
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
      const listeners = featureListeners(this, layerId);
      const layer = new ManagedLayer(mapId, layerId, desiredLayer(config, commanded), {
        label: `GeoJSON layer "${layerId}"`,
        listeners: featureListenersFor(this, listeners),
        cursor: cursorFor(this, config.cursor)
      });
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
        layer,
        listeners,
        stopCommands: () => {},
        featureState: readData(this.el, FEATURE_STATE_ATTRIBUTE, undefined),
        featureStates: new LayerFeatureState(layerId, stateTable, () => state.config)
      };
      this._maplibrex_geojson_layer = state;
      // With the source kept: set at once when it is on the map, and kept for its add otherwise.
      state.featureStates.attribute(state.featureState.value);

      const updateLayer = () => layer.update(desiredLayer(state.config, commanded));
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
          source.update(desiredSource(state.config, state.data, commanded));
        }],
        ['set_feature_state', (payload) => state.featureStates.set(payload)],
        ['remove_feature_state', (payload) => state.featureStates.remove(payload)]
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
        source.update(desiredSource(state.config, state.data, commanded));
      };
      this.handleEvent(UPDATE_DATA, (payload: any) => {
        if (payload?.layer_id !== layerId || this._maplibrex_geojson_layer !== state) return;
        updateData(payload);
      });
      listenForUnmountedLayerUpdates();
      updates.layers.set(this.el, layerId);
      // Dispatched to this element, so meant for this layer whatever their `layer_id`. The
      // feature state commands, which refuse keys they do not take, leave out the element
      // that ran them, which LiveView's JS.dispatch adds as `dispatcher` (#170).
      const fromDispatch = (name: string, apply: (payload: any) => void) =>
        FEATURE_STATE_COMMANDS.includes(name) ? (detail: unknown) => apply(withoutDispatcher(detail)) : apply;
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
      const previous = { config: state.config, featureState: state.featureState };

      dropOutdated(state.commanded, previous.config, config);
      // New data from the server is newer than data a command set.
      if (data !== state.data) state.commanded.data = undefined;
      // Before the source changes: the one it adds gets what the layer holds.
      state.featureStates.configured(previous.config, config);
      Object.assign(state, { config, configText, data, featureState });
      // Before the data: new data moves as the new options say.
      state.transitions.configure(transitionOptionsOf(config));
      state.source.update(desiredSource(config, data, state.commanded));
      state.layer.update(desiredLayer(config, state.commanded));
      // On the source as it is now; again when generate_id changes, which decides whether the layer takes it.
      const numbered = (layer: GeoJSONLayerConfig) => layer.source.generateId === true;
      if (featureState !== previous.featureState || numbered(config) !== numbered(previous.config)) {
        state.featureStates.attribute(featureState.value);
      }
      state.layer.setListeners(featureListenersFor(this, state.listeners));
      state.layer.setCursor(cursorFor(this, config.cursor));
    } catch (error) {
      console.error('[MaplibreX] Error updating GeoJSON layer:', error);
    }
  },

  destroyed(this: GeoJSONLayerHookContext) {
    const state = this._maplibrex_geojson_layer;
    if (!state) return;
    this._maplibrex_geojson_layer = undefined;
    updates.layers.delete(this.el);

    try {
      // Its points went with it: what follows them hears so first.
      state.stopPublishing();
      state.published.unpublish();
      state.stopCommands();
      state.transitions.destroy();
      // The layer first: its source cannot go while it uses it.
      state.layer.destroy();
      state.source.destroy();
      logger.debug(`[MaplibreX] GeoJSON Layer "${state.layer.id}" destroyed`);
    } catch (error) {
      console.error('[MaplibreX] Error destroying GeoJSON layer:', error);
    }
  }
};
