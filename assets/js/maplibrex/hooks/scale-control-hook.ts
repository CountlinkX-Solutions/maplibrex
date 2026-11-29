/**
 * ScaleControlHook - Hook for the ScaleControl component
 *
 * Keeps MapLibre's scale bar on the map, through the shared control
 * lifecycle (hooks/map-control-hook.ts). MapLibre draws the scale from the
 * control's `options` on every map move, and `setUnit` draws it again, so a
 * new `unit` or `max_width` applies to the same control; a new `position`
 * moves it.
 */

// maplibre-gl v6 is ESM-only and no longer has a default export.
import * as maplibregl from 'maplibre-gl';
import type { ScaleControlConfig } from '../types';
import type { ManagedControlConfig } from '../core/managed-control';
import { createControlHook } from './map-control-hook';

type Config = ScaleControlConfig & ManagedControlConfig;

const maxWidthOf = (config: Config): number => config.maxWidth || 100;
const unitOf = (config: Config): maplibregl.Unit => config.unit || 'metric';

export const ScaleControlHook = createControlHook<Config, maplibregl.ScaleControl>({
  name: 'scale control',
  defaultPosition: 'bottom-left',
  behaviour: () => ({
    create: (config) => new maplibregl.ScaleControl({ maxWidth: maxWidthOf(config), unit: unitOf(config) }),
    update(control, next, prev) {
      if (maxWidthOf(next) === maxWidthOf(prev) && unitOf(next) === unitOf(prev)) return;
      control.options.maxWidth = maxWidthOf(next);
      control.setUnit(unitOf(next));
    }
  })
});
