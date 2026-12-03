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
import { listenForCommands } from '../core/dom-commands';
import { isEqual } from '../core/managed-item';
import { type ElementData, readData } from '../core/element-data';
import { type FeatureCollection, indexFeatures } from '../core/feature-diff';
import { idPlace, noChanges, readChanges, withChanges } from '../core/feature-changes';
import { FeatureWriter } from '../core/feature-writer';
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

/**
 * The elements of the mounted layers, with their layer ids, and whether the
 * page listens for pushes to a layer none has: one for the page, whatever
 * the copies of the bundle on it (core/shared-state.ts).
 */
const updates = sharedState('geojsonLayerUpdates', () => ({ listening: false, layers: new Map<Element, string>() }));

function refuseUpdate(layerId: string | undefined, reason: string): void {
  const layer = layerId === undefined ? '' : ` for layer "${layerId}"`;
  console.error(`[MaplibreX] ${UPDATE_DATA}${layer} refused: ${reason}.`);
}

/**
 * Refuse, with a log line, each `layer:update_data` for a layer that no
 * mounted hook has: LiveView dispatches a push on the window too
 * (`phx:layer:update_data`), whatever hooks handle it. Once for the page.
 */
export function listenForUnmountedLayerUpdates(): void {
  if (typeof window === 'undefined' || updates.listening) return;
  updates.listening = true;
  window.addEventListener(`phx:${UPDATE_DATA}`, (event) => {
    const layerId = (event as CustomEvent<{ layer_id?: unknown } | null>).detail?.layer_id;
    if (typeof layerId !== 'string') {
      refuseUpdate(undefined, 'its payload has no layer_id, the id of the <.geojson_layer> to update');
      return;
    }
    for (const [el, id] of updates.layers) {
      // An element gone from the page without its hook's `destroyed()` holds no layer.
      if (!el.isConnected) updates.layers.delete(el);
      else if (id === layerId) return;
    }
    refuseUpdate(layerId, 'no <.geojson_layer> with that id is mounted on the page');
  });
}

/** The attribute the component renders its data in (#47). */
const DATA_ATTRIBUTE = 'data-geojson';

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
      const source = new ManagedSource(mapId, sourceId, desiredSource(config, data, commanded), {
        label: `GeoJSON source "${sourceId}"`,
        inPlace: inPlaceUpdates(writer),
        onAdd: (added, spec, map) => transitions.sourceAdded(() => writer.added(added, spec), map),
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
        stopCommands: () => {}
      };
      this._maplibrex_geojson_layer = state;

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
        }]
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
          refuseUpdate(layerId, 'its data is a URL, which the browser fetches; update_data changes data given as a FeatureCollection');
          return;
        }
        if (!indexFeatures(current, promoteId)) {
          refuseUpdate(layerId, `its data is not a FeatureCollection in which every feature has an id of its own (${idPlace(promoteId)})`);
          return;
        }
        const changes = readChanges(payload, promoteId);
        if (typeof changes === 'string') {
          refuseUpdate(layerId, changes);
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
      // Dispatched to this element, so meant for this layer whatever their `layer_id`.
      state.stopCommands = listenForCommands(
        this.el,
        Object.fromEntries(commands.map(([name, apply]) => [`maplibrex:layer_${name}`, apply]))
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

      dropOutdated(state.commanded, state.config, config);
      // New data from the server is newer than data a command set.
      if (data !== state.data) state.commanded.data = undefined;
      Object.assign(state, { config, configText, data });
      // Before the data: new data moves as the new options say.
      state.transitions.configure(transitionOptionsOf(config));
      state.source.update(desiredSource(config, data, state.commanded));
      state.layer.update(desiredLayer(config, state.commanded));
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
