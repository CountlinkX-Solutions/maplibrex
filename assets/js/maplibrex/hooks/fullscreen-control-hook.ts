/**
 * FullscreenControlHook - Hook for the FullscreenControl component
 *
 * Keeps MapLibre's fullscreen control on the map, through the shared control
 * lifecycle (hooks/map-control-hook.ts). MapLibre takes the element to make
 * fullscreen only in the control's constructor, so a new `container_id`
 * replaces the control, in the same place; a new `position` moves it.
 *
 * Events pushed to the server, with `controlId` and `mapId` (through `push`,
 * core/push.ts: only those the component's `events` list names, when it has
 * one): `fullscreen:entered` and `fullscreen:exited`. FullscreenControl is
 * itself an Evented and fires them on the control, never on the map.
 */

// maplibre-gl v6 is ESM-only and no longer has a default export.
import * as maplibregl from 'maplibre-gl';
import type { FullscreenControlConfig } from '../types';
import type { ManagedControlConfig } from '../core/managed-control';
import { push } from '../core/push';
import { createControlHook } from './map-control-hook';

type Config = FullscreenControlConfig & ManagedControlConfig;

/** The element `container_id` names, if any; the map's container otherwise. */
function containerOf(config: Config): HTMLElement | undefined {
  if (!config.containerSelector) return undefined;
  const container = document.getElementById(config.containerSelector);
  if (!container) console.warn(`[MaplibreX] Container "${config.containerSelector}" not found, using map container`);
  return container ?? undefined;
}

export const FullscreenControlHook = createControlHook<Config, maplibregl.FullscreenControl>({
  name: 'fullscreen control',
  defaultPosition: 'top-right',
  behaviour: (hook) => ({
    create(config) {
      const container = containerOf(config);
      return new maplibregl.FullscreenControl(container ? { container } : {});
    },
    replaceOn: ['containerSelector'],
    listen(control, config) {
      const ids = { controlId: config.id, mapId: config.mapId };
      const entered = () => push(hook, 'fullscreen:entered', ids);
      const exited = () => push(hook, 'fullscreen:exited', ids);
      control.on('fullscreenstart', entered);
      control.on('fullscreenend', exited);
      return () => {
        control.off('fullscreenstart', entered);
        control.off('fullscreenend', exited);
      };
    }
  })
});
