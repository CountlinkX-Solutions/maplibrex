/**
 * ZoomRangeHook - Hook for zoom-based visibility control
 *
 * Shows or hides the component's content (its `#<id>-content` element) as
 * the map's zoom enters and leaves the component's range: it hides the
 * content with `display: none` outside the range and shows it inside.
 *
 * It follows its map through `followMap` (core/map-manager.ts), as the
 * controls do (#3): it starts once the map is registered, in any template
 * order, and again on the map registered under the id in its place (#82). A new `min` or
 * `max` applies at once and to every zoom after it, and `destroyed()` stops
 * listening to the map.
 */

import type { Map } from 'maplibre-gl';

import type { HookContext, LiveViewHook, ZoomRangeConfig } from '../types';
import { renderedChild } from '../core/content-control';
import { logger } from '../core/logger';
import { followMap } from '../core/map-manager';
import { readConfig } from './map-control-hook';

interface ZoomRangeState {
  config: ZoomRangeConfig;
  content: HTMLElement;
  /** The map, while the component follows one. */
  map?: Map;
  stop: () => void;
}

interface ZoomRangeHookContext extends HookContext {
  _maplibrex_zoom_range?: ZoomRangeState;
}

/** Whether `zoom` is within the range; a bound that is not given does not count. */
function isZoomInRange(zoom: number, min?: number | null, max?: number | null): boolean {
  const minOk = min === undefined || min === null || zoom >= min;
  const maxOk = max === undefined || max === null || zoom <= max;
  return minOk && maxOk;
}

/** Show the content if the map's zoom is within the current range, hide it otherwise. */
function showForZoom(state: ZoomRangeState): void {
  if (!state.map) return;
  const visible = isZoomInRange(state.map.getZoom(), state.config.min, state.config.max);
  state.content.style.display = visible ? '' : 'none';
}

export const ZoomRangeHook: LiveViewHook = {
  mounted(this: ZoomRangeHookContext) {
    try {
      const config = readConfig<ZoomRangeConfig>(this.el);
      if (!config) {
        console.error('[MaplibreX] No config found on zoom range element');
        return;
      }

      const content = renderedChild(this.el, `${config.id}-content`);
      if (!content) {
        console.error(`[MaplibreX] Content element not found for zoom range "${config.id}"`);
        return;
      }

      const state: ZoomRangeState = { config, content, stop: () => {} };
      this._maplibrex_zoom_range = state;
      state.stop = followMap(config.mapId || 'default', (map) => {
        const onZoom = () => showForZoom(state);
        state.map = map;
        map.on('zoom', onZoom);
        showForZoom(state);
        return () => {
          map.off('zoom', onZoom);
          state.map = undefined;
        };
      });

      logger.debug(`[MaplibreX] ZoomRange "${config.id}" initialized (min: ${config.min ?? 'none'}, max: ${config.max ?? 'none'})`);
    } catch (error) {
      console.error('[MaplibreX] Error mounting zoom range:', error);
    }
  },

  updated(this: ZoomRangeHookContext) {
    const state = this._maplibrex_zoom_range;
    if (!state) return;

    try {
      const config = readConfig<ZoomRangeConfig>(this.el);
      if (!config) return;
      state.config = config;
      // LiveView renders the content again, with its server-rendered style.
      state.content = renderedChild(this.el, `${config.id}-content`) ?? state.content;
      showForZoom(state);
    } catch (error) {
      console.error('[MaplibreX] Error updating zoom range:', error);
    }
  },

  destroyed(this: ZoomRangeHookContext) {
    const state = this._maplibrex_zoom_range;
    if (!state) return;
    this._maplibrex_zoom_range = undefined;
    state.stop();
    logger.debug(`[MaplibreX] ZoomRange "${state.config.id}" removed`);
  }
};
