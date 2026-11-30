/**
 * SkyHook - Hook for the Sky component
 *
 * Sets MapLibre's sky, a property of the map's style that `map.setSky()`
 * sets (#14), and keeps it for as long as the component lives. The sky is
 * kept by a `ManagedSky` (core/managed-sky.ts), as the terrain component's
 * terrain is by a `ManagedTerrain`: it is set once the map is registered and
 * its style accepts it, in any template order; it follows `updated()`; it
 * comes back after a style change and on a map rendered again under the same
 * id; and `destroyed()` takes it off if it is still this component's sky.
 *
 * Events pushed to the server
 * (through `push`, core/push.ts: only those the component's `events` list
 * names, or all with `"all"`):
 * - `sky:enabled`, once, the first time the sky is set (not again when a
 *   style change, a new map or an update sets it again);
 * - `sky:disabled`, from `destroyed()`, when it took the sky off.
 */

import type { SkySpecification } from 'maplibre-gl';

import type { HookContext, LiveViewHook } from '../types';
import { ManagedSky } from '../core/managed-sky';
import { push } from '../core/push';

/** The `data-config` of the sky component. */
interface SkyConfig {
  mapId: string;
  /** Every property of MapLibre's sky, as `setSky` takes it. */
  sky: SkySpecification;
}

interface SkyHookContext extends HookContext {
  _maplibrex_sky?: ManagedSky;
}

function readConfig(el: HTMLElement): SkyConfig | undefined {
  const config = el.dataset.config;
  return config ? JSON.parse(config) : undefined;
}

export const SkyHook: LiveViewHook = {
  mounted(this: SkyHookContext) {
    try {
      const config = readConfig(this.el);
      if (!config) {
        console.error('[MaplibreX] No config found on sky element');
        return;
      }

      this._maplibrex_sky = new ManagedSky(config.mapId, config.sky, {
        onFirstSet: () => push(this, 'sky:enabled', {})
      });
    } catch (error) {
      console.error('[MaplibreX] Error mounting sky:', error);
    }
  },

  updated(this: SkyHookContext) {
    const sky = this._maplibrex_sky;
    if (!sky) return;

    try {
      const config = readConfig(this.el);
      if (config) sky.update(config.sky);
    } catch (error) {
      console.error('[MaplibreX] Error updating sky:', error);
    }
  },

  destroyed(this: SkyHookContext) {
    const sky = this._maplibrex_sky;
    if (!sky) return;
    this._maplibrex_sky = undefined;

    try {
      if (sky.destroy()) push(this, 'sky:disabled', {});
    } catch (error) {
      console.warn('[MaplibreX] Could not remove sky:', error);
    }
  }
};
