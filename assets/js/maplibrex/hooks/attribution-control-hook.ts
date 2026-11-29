/**
 * AttributionControlHook - Hook for the AttributionControl component
 *
 * Keeps a MapLibre attribution control, which shows the attribution of the
 * map's style and sources, on the map, through the shared control lifecycle
 * (hooks/map-control-hook.ts). MapLibre reads `compact` and
 * `customAttribution` from options it does not let anyone change, so a new
 * `compact` or `custom_attribution` replaces the control, in the same place;
 * a new `position` moves it.
 */

// maplibre-gl v6 is ESM-only and no longer has a default export.
import * as maplibregl from 'maplibre-gl';
import type { ManagedControlConfig } from '../core/managed-control';
import { createControlHook } from './map-control-hook';

interface AttributionControlConfig extends ManagedControlConfig {
  compact: boolean;
  customAttribution: string | null;
}

export const AttributionControlHook = createControlHook<AttributionControlConfig, maplibregl.AttributionControl>({
  name: 'attribution control',
  defaultPosition: 'bottom-right',
  behaviour: () => ({
    create(config) {
      const options: maplibregl.AttributionControlOptions = { compact: config.compact };
      if (config.customAttribution) options.customAttribution = config.customAttribution;
      return new maplibregl.AttributionControl(options);
    },
    replaceOn: ['compact', 'customAttribution']
  })
});
