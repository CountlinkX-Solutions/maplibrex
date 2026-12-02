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
import { FeatureWriter } from '../core/feature-writer';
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
      const source = new ManagedSource(mapId, sourceId, desiredSource(config, data, commanded), {
        label: `GeoJSON source "${sourceId}"`,
        inPlace: inPlaceUpdates(writer),
        onAdd: (added, spec) => writer.added(added, spec),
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

    try {
      state.stopCommands();
      // The layer first: its source cannot go while it uses it.
      state.layer.destroy();
      state.source.destroy();
      logger.debug(`[MaplibreX] GeoJSON Layer "${state.layer.id}" destroyed`);
    } catch (error) {
      console.error('[MaplibreX] Error destroying GeoJSON layer:', error);
    }
  }
};
