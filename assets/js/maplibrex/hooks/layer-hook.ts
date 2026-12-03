/**
 * createLayerHook - the LiveView hook shared by the layer components with a
 * fixed layer type
 *
 * The circle, line, fill, symbol, fill-extrusion, heatmap, hillshade, raster
 * and background layer components render the same kind of `data-config`. This
 * hook turns it into a layer specification and hands it to a `ManagedLayer`
 * (core/managed-layer.ts), which keeps the layer on the map: it is added once
 * the map, its style and its source are ready, follows `updated()`, comes back
 * after a style change and is removed by `destroyed()`. A layer with its id
 * that was already on the map is taken over and left there (#46).
 *
 * Each component's hook only declares what is its own: the layer type, the
 * spec keys its component does not have, and whether and how it reports
 * clicks and hovers.
 *
 * Events pushed to the server, all with both `layer_id` and `layerId`
 * (through `push`, core/push.ts: only those the component's `events` list
 * names, or all with `"all"`):
 * - `layer:added`, once, the first time the layer is on the map (not again
 *   when a style change puts it back);
 * - `layer:removed`, from `destroyed()`, if `layer:added` was pushed;
 * - `layer:feature_clicked`, `layer:feature_mouseenter` and
 *   `layer:feature_mouseleave`, for layers that report clicks and hovers.
 *
 * Each of the three listeners behind them is on the map only while the
 * component asks for its event (`featureListenersFor`): MapLibre runs a
 * layer's hover listeners on every pointer move over the map.
 *
 * The cursor over the layer's features (`cursorFor`) is the one the
 * component's `cursor` attribute gives, which needs no event (#114), or else
 * the pointer while it asks for any of the three. ManagedLayer shows it,
 * through the same hover listeners, attached for the cursor alone when the
 * component asks for no hover event. A layer that reports no features shows
 * none. Listeners and cursor follow `updated()`.
 *
 * Feature state (#170). The layers whose paint can read feature state take
 * the `feature_state` attribute and the commands `set_feature_state` and
 * `remove_feature_state`, from the server and as DOM events, and set it on
 * the source they name (hooks/named-source-feature-state.ts).
 *
 * Hover (#171). Those of them that report clicks and hovers also take
 * `hover`, which gives the feature under the pointer the feature state
 * `hover`, and the commands `hover` and `unhover` (core/layer-hover.ts).
 * Its listeners are the map's own, apart from the three above, which it
 * leaves as they are: the events, and the cursor, are the same with it or
 * without it.
 *
 * Hit width (#173). With `hitWidth`, a number of pixels, the layer answers
 * the pointer within that many pixels of what it draws: its click, hover
 * and leave events and its cursor come from a `PointerTarget`
 * (core/layer-pointer.ts), and the ManagedLayer keeps no listener of
 * MapLibre's; the hover asks the same function. Without it, nothing
 * changes. The width follows `updated()`.
 */

import type { HookContext, LiveViewHook } from '../types';
import { type DesiredLayer, type LayerListener, type LayerSpec, ManagedLayer } from '../core/managed-layer';
import { LayerPointer, type PointerWants, hitWidthOf } from '../core/layer-pointer';
import { type EventPusher, push, wantsEvent } from '../core/push';
import { NamedSourceFeatureState } from './named-source-feature-state';

/** The `data-config` of a layer component; keys whose assign is nil are left out. */
export interface LayerConfig {
  id: string;
  mapId: string;
  sourceId?: string;
  sourceLayer?: string;
  paint?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  filter?: unknown;
  minZoom?: number;
  maxZoom?: number;
  beforeId?: string;
  /** The CSS cursor over the layer's features (#114); see `cursorFor`. */
  cursor?: string;
  /** Whether the feature under the pointer has the feature state `hover` (#171); only `true` when set. */
  hover?: boolean;
  /** How many pixels around what the layer draws answer the pointer (#173); only when set. */
  hitWidth?: number;
}

/** A layer spec key that some layer components do not have. */
export type OptionalLayerKey = 'source' | 'sourceLayer' | 'layout' | 'filter';

export interface LayerHookDefinition {
  /** The MapLibre layer type. */
  type: string;
  /** Names the layer in console messages, e.g. "circle layer". */
  name: string;
  /** The spec keys this layer type does not take from its config. */
  without?: OptionalLayerKey[];
  /**
   * The feature part of the click and hover payloads, from the MapLibre
   * event. A layer without it reports no clicks or hovers.
   */
  featurePayload?: (event: any) => Record<string, unknown>;
  /**
   * The component's name, such as `fill_layer`, for a layer whose paint can
   * read feature state: it then takes feature state (#170), and, with
   * `featurePayload`, hover (#171). A layer without it takes neither.
   */
  featureState?: string;
}

/** Click and hover payloads carry the first feature under the pointer. */
export const firstFeature = (event: any): Record<string, unknown> => ({ feature: event.features[0] });

/** Click and hover payloads carry every feature under the pointer, and where it is. */
export const allFeaturesAndLngLat = (event: any): Record<string, unknown> => ({
  features: event.features,
  lngLat: event.lngLat
});

/** The feature event each of a layer's click and hover listeners pushes. */
const FEATURE_EVENTS: Record<string, string> = {
  click: 'layer:feature_clicked',
  mouseenter: 'layer:feature_mouseenter',
  mouseleave: 'layer:feature_mouseleave'
};

/**
 * The listeners of `all` that the component on `hook.el` asks for: each one
 * while it asks for the event it pushes. Shared with the GeoJSON layer hook.
 */
export function featureListenersFor(
  hook: EventPusher,
  all: Record<string, LayerListener>
): Record<string, LayerListener> {
  const listeners: Record<string, LayerListener> = {};
  for (const [type, event] of Object.entries(FEATURE_EVENTS)) {
    if (all[type] && wantsEvent(hook, event)) listeners[type] = all[type];
  }
  return listeners;
}

/**
 * The cursor to show over the layer's features: `cursor`, from the
 * component's `cursor` attribute (#114), when it is a non-empty string, which
 * goes to the canvas as given, a CSS cursor; otherwise the pointer while the
 * component on `hook.el` asks for a feature event, as in 0.4.0, and none
 * without one. Shared with the GeoJSON layer hook.
 */
export function cursorFor(hook: EventPusher, cursor: unknown): string | undefined {
  if (typeof cursor === 'string' && cursor !== '') return cursor;
  return Object.values(FEATURE_EVENTS).some((event) => wantsEvent(hook, event)) ? 'pointer' : undefined;
}

interface LayerHookContext extends HookContext {
  _maplibrex_layer?: ManagedLayer;
  /** Every click and hover listener of the layer, made once; those it asks for are on the map. */
  _maplibrex_layer_listeners?: Record<string, LayerListener>;
  /** The feature state the layer sets on its source, for a layer that takes it (#170). */
  _maplibrex_feature_state?: NamedSourceFeatureState;
  /** Where the layer's pointer events come from: MapLibre's layer listeners, or its hit width (#173). */
  _maplibrex_pointer?: LayerPointer;
}

export function createLayerHook(definition: LayerHookDefinition): LiveViewHook {
  const without = new Set(definition.without);

  function desiredLayer(config: LayerConfig): DesiredLayer {
    const spec: LayerSpec = { type: definition.type };
    if (!without.has('source') && config.sourceId !== undefined) spec.source = config.sourceId;
    if (!without.has('sourceLayer') && config.sourceLayer) spec['source-layer'] = config.sourceLayer;
    spec.paint = config.paint || {};
    if (!without.has('layout')) spec.layout = config.layout || {};
    if (!without.has('filter') && config.filter) spec.filter = config.filter;
    if (config.minZoom != null) spec.minzoom = config.minZoom;
    if (config.maxZoom != null) spec.maxzoom = config.maxZoom;
    return { spec, beforeId: config.beforeId ?? undefined };
  }

  function readConfig(el: HTMLElement): LayerConfig | undefined {
    const config = el.dataset.config;
    return config ? JSON.parse(config) : undefined;
  }

  function featureListeners(hook: HookContext, id: string): Record<string, LayerListener> | undefined {
    const featurePayload = definition.featurePayload;
    if (!featurePayload) return undefined;
    const ids = { layer_id: id, layerId: id };

    return {
      click: (e) => {
        if (e.features && e.features.length > 0) {
          push(hook, 'layer:feature_clicked', { ...ids, ...featurePayload(e) });
        }
      },
      mouseenter: (e) => {
        if (e.features && e.features.length > 0) {
          push(hook, 'layer:feature_mouseenter', { ...ids, ...featurePayload(e) });
        }
      },
      mouseleave: () => {
        push(hook, 'layer:feature_mouseleave', ids);
      }
    };
  }

  /** The cursor over the features, for `config`; none for a layer that reports no features. */
  function cursor(hook: HookContext, config: LayerConfig | undefined): string | undefined {
    return definition.featurePayload ? cursorFor(hook, config?.cursor) : undefined;
  }

  /** The listeners and cursor the component wants, and its hit width, if the layer reports features. */
  function pointer(hook: LayerHookContext, config: LayerConfig | undefined): [number | undefined, PointerWants] {
    const wants = { listeners: featureListenersFor(hook, hook._maplibrex_layer_listeners ?? {}), cursor: cursor(hook, config) };
    return [definition.featurePayload ? hitWidthOf(config?.hitWidth) : undefined, wants];
  }

  return {
    mounted(this: LayerHookContext) {
      try {
        const config = readConfig(this.el);
        if (!config) {
          console.error(`[MaplibreX] No config found on ${definition.name} element`);
          return;
        }

        this._maplibrex_layer_listeners = featureListeners(this, config.id) ?? {};
        const [hitWidth, wants] = pointer(this, config);
        const layerPointer = new LayerPointer(config.mapId, config.id);
        const kept = layerPointer.layerOptions(hitWidth, wants);
        const layer = new ManagedLayer(config.mapId, config.id, desiredLayer(config), {
          label: `${definition.name} "${config.id}"`,
          onFirstAdd: () => push(this, 'layer:added', { layer_id: config.id, layerId: config.id }),
          listeners: kept.listeners,
          cursor: kept.cursor
        });
        this._maplibrex_layer = layer;
        this._maplibrex_pointer = layerPointer;
        layerPointer.set(layer, hitWidth, wants);
        if (definition.featureState) {
          this._maplibrex_feature_state = new NamedSourceFeatureState(
            this,
            config,
            definition.featureState,
            definition.featurePayload !== undefined
          );
        }
      } catch (error) {
        console.error(`[MaplibreX] Error mounting ${definition.name}:`, error);
      }
    },

    updated(this: LayerHookContext) {
      const layer = this._maplibrex_layer;
      if (!layer) return;

      try {
        const config = readConfig(this.el);
        if (config) layer.update(desiredLayer(config));
        this._maplibrex_pointer?.set(layer, ...pointer(this, config));
        if (config) this._maplibrex_feature_state?.update(config);
      } catch (error) {
        console.error(`[MaplibreX] Error updating ${definition.name}:`, error);
      }
    },

    destroyed(this: LayerHookContext) {
      const layer = this._maplibrex_layer;
      if (!layer) return;
      this._maplibrex_layer = undefined;
      const featureState = this._maplibrex_feature_state;
      this._maplibrex_feature_state = undefined;

      try {
        this._maplibrex_pointer?.destroy();
        featureState?.destroy();
        layer.destroy();
      } catch (error) {
        console.error(`[MaplibreX] Error destroying ${definition.name}:`, error);
      }
      if (layer.added) {
        push(this, 'layer:removed', { layer_id: layer.id, layerId: layer.id });
      }
    }
  };
}
