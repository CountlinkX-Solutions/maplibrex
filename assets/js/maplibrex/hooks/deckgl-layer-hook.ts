/**
 * LiveView hook for deck.gl layers
 *
 * Every `<.deckgl_layer>` on a map draws through the map's one deck.gl
 * overlay (utils/deckgl-manager.ts): the component puts its layer in once
 * deck.gl has loaded and its map is there, replaces it when it is updated,
 * and takes it out when it goes. A picked object of its layer is pushed by
 * the component, as its `events` ask, through the layer's own picking
 * callbacks.
 *
 * It follows the map registered under its map id (`followMap`): the layer
 * waits for a map rendered after it, and moves to a map rendered again under
 * that id (#11).
 *
 * The data is in its own attribute, `data-records`, apart from the rest of
 * the config in `data-config` (#47), so that LiveView sends it again only
 * when it changes. Each attribute is parsed only when its text changed, and
 * every update builds a new deck.gl layer with the same data object while
 * `data-records` stays the same: deck.gl rebuilds a layer's buffers only for
 * a new data object (`props.data !== oldProps.data`), so a change to the
 * props alone recomputes only what they change. Markup written for 0.3.0,
 * with the data in `data-config`, keeps working (core/element-data.ts).
 *
 * deck.gl is imported on first use (utils/deckgl-lazy-loader.ts), which
 * keeps it out of the main bundle.
 */

import type { PickingInfo } from '@deck.gl/core';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { LiveViewHook } from '../types';
import { followMap } from '../core/map-manager';
import { removeDeckLayer, setDeckLayer } from '../utils/deckgl-manager';
import { createDeckLayer, type PickingCallbacks } from '../utils/deckgl-layer-factory';
import type { DeckGLLayerConfig } from '../types/deckgl';
import { loadDeckGL } from '../utils/deckgl-lazy-loader';
import { type ElementData, readData } from '../core/element-data';

import { logger } from '../core/logger';
import { push } from '../core/push';

/** The `data-config` of the component: the layer's config, without the data but in markup written for 0.3.0 (#47). */
type RenderedConfig = Omit<DeckGLLayerConfig, 'data'> & { data?: unknown[] };

/** The attribute the component renders its data in (#47). */
const DATA_ATTRIBUTE = 'data-records';

interface DeckGlLayerHookState {
  config: RenderedConfig;
  /** The `data-config` that `config` was parsed from. */
  configText: string;
  /** The data, from `data-records`: the same object while that attribute is the same (#47). */
  data: ElementData;
  /** The layer's picking callbacks, which push this component's events. */
  callbacks: PickingCallbacks;
  /** The map the layer follows, once it is there. */
  map?: MapLibreMap;
  /** Whether `deckgl:layer_loaded` went out: once, the first time the layer is on a map. */
  loaded: boolean;
  stopFollowing: () => void;
}

export const DeckGlLayerHook: LiveViewHook = {
  async mounted(this: any) {
    const el = this.el as HTMLElement;

    let state: DeckGlLayerHookState;
    try {
      const configStr = el.dataset.config;
      if (!configStr) {
        console.error('[MaplibreX] No config for DeckGL layer');
        return;
      }

      const config: RenderedConfig = JSON.parse(configStr);
      state = {
        config,
        configText: configStr,
        data: readData(el, DATA_ATTRIBUTE, config.data),
        callbacks: pickingCallbacks(this),
        loaded: false,
        stopFollowing: () => {}
      };
      this._maplibrex_deckgl = state;

      logger.debug(`[MaplibreX] Mounting DeckGL layer: ${config.id}`);

      // Lazy load deck.gl modules (only on first use)
      await loadDeckGL();
    } catch (error) {
      reportError(this, 'mounting', error);
      return;
    }

    // Destroyed while deck.gl loaded: nothing to put on the map.
    if (this._maplibrex_deckgl !== state) return;

    state.stopFollowing = followMap(state.config.mapId, (map) => {
      state.map = map;
      place(this, state);
      return () => {
        state.map = undefined;
        removeDeckLayer(map, el);
      };
    });
  },

  updated(this: any) {
    const el = this.el as HTMLElement;
    const state: DeckGlLayerHookState | undefined = this._maplibrex_deckgl;
    if (!state) return;

    try {
      const configStr = el.dataset.config;
      if (!configStr) return;

      // Each attribute is parsed only when LiveView sent it again (#47).
      const config: RenderedConfig = configStr === state.configText ? state.config : JSON.parse(configStr);
      const data = readData(el, DATA_ATTRIBUTE, config.data, state.data);
      Object.assign(state, { config, configText: configStr, data });
      logger.debug(`[MaplibreX] Updating DeckGL layer: ${config.id}`);
    } catch (error) {
      reportError(this, 'updating', error);
      return;
    }

    place(this, state);
  },

  destroyed(this: any) {
    const state: DeckGlLayerHookState | undefined = this._maplibrex_deckgl;
    if (!state) return;
    this._maplibrex_deckgl = undefined;

    try {
      logger.debug(`[MaplibreX] Destroying DeckGL layer: ${state.config.id}`);
      state.stopFollowing();
    } catch (error) {
      console.error('[MaplibreX] Error destroying DeckGL layer:', error);
    }
  }
};

/**
 * Put the layer, built afresh from the config and the data, on the map it
 * follows, in place of the one it had there. Nothing before the map is there.
 */
function place(hook: any, state: DeckGlLayerHookState): void {
  if (!state.map) return;

  try {
    const config: DeckGLLayerConfig = { ...state.config, data: state.data.value as unknown[] };
    setDeckLayer(state.map, hook.el, createDeckLayer(config, state.callbacks));
  } catch (error) {
    reportError(hook, state.loaded ? 'updating' : 'adding', error);
    return;
  }

  if (!state.loaded) {
    state.loaded = true;
    push(hook, 'deckgl:layer_loaded', { layerId: state.config.id });
  }
}

function reportError(hook: any, doing: string, error: unknown): void {
  console.error(`[MaplibreX] Error ${doing} DeckGL layer:`, error);
  push(hook, 'deckgl:error', {
    error: error instanceof Error ? error.message : String(error)
  });
}

/** The layer's picking callbacks: deck.gl calls them for the object it picked in this layer. */
function pickingCallbacks(hook: any): PickingCallbacks {
  return {
    onClick(info: PickingInfo) {
      if (info.object) {
        push(hook, 'deckgl:click', {
          layerId: info.layer?.id,
          object: info.object,
          x: info.x,
          y: info.y,
          coordinate: info.coordinate
        });
      }
    },

    onHover(info: PickingInfo) {
      if (info.object) {
        push(hook, 'deckgl:hover', {
          layerId: info.layer?.id,
          object: info.object,
          x: info.x,
          y: info.y
        });
      }
    },

    onDragStart(info: PickingInfo) {
      if (info.object) {
        push(hook, 'deckgl:drag_start', {
          layerId: info.layer?.id,
          object: info.object
        });
      }
    },

    onDrag(info: PickingInfo) {
      if (info.object) {
        push(hook, 'deckgl:drag', {
          layerId: info.layer?.id,
          object: info.object,
          coordinate: info.coordinate
        });
      }
    },

    onDragEnd(info: PickingInfo) {
      push(hook, 'deckgl:drag_end', {
        layerId: info.layer?.id
      });
    }
  };
}
