/**
 * NavigationControlHook - Hook for the NavigationControl component
 *
 * Keeps MapLibre's navigation control (zoom buttons and compass) on the map,
 * through the shared control lifecycle (hooks/map-control-hook.ts). MapLibre
 * builds the control's buttons in its constructor, so a new `show_compass`,
 * `show_zoom` or `visualize_pitch` replaces the control, in the same place;
 * a new `position` moves it.
 */

// maplibre-gl v6 is ESM-only and no longer has a default export.
import * as maplibregl from 'maplibre-gl';
import type { NavigationControlConfig } from '../types';
import type { ManagedControlConfig } from '../core/managed-control';
import { createControlHook } from './map-control-hook';

export const NavigationControlHook = createControlHook<NavigationControlConfig & ManagedControlConfig, maplibregl.NavigationControl>({
  name: 'navigation control',
  defaultPosition: 'top-right',
  behaviour: () => ({
    create: (config) =>
      new maplibregl.NavigationControl({
        showCompass: config.showCompass !== false,
        showZoom: config.showZoom !== false,
        visualizePitch: config.visualizePitch || false
      }),
    replaceOn: ['showCompass', 'showZoom', 'visualizePitch']
  })
});
