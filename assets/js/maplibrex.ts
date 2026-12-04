/**
 * MaplibreX - MapLibre GL JS Components for Phoenix LiveView
 * 
 * @module maplibrex
 * @version 0.8.0
 * 
 * Entry point for MaplibreX. This module provides Phoenix LiveView hooks
 * for integrating MapLibre GL JS maps into your LiveView applications.
 * 
 * @example
 * ```javascript
 * // In your app.js
 * import { MapHooks } from "maplibrex"
 * 
 * let liveSocket = new LiveSocket("/live", Socket, {
 *   hooks: MapHooks,
 *   params: {_csrf_token: csrfToken}
 * })
 * ```
 */

// Export all hooks
import { 
  MapHook, 
  MarkerHook,
  PopupHook,
  GeoJSONLayerHook,
  NavigationControlHook,
  ScaleControlHook,
  FullscreenControlHook,
  GeolocateControlHook,
  AttributionControlHook,
  CircleLayerHook,
  LineLayerHook,
  FillLayerHook,
  SymbolLayerHook,
  HeatmapLayerHook,
  FillExtrusionLayerHook,
  BackgroundLayerHook,
  HillshadeLayerHook,
  RasterLayerHook,
  TrailHook,
  VectorTileSourceHook,
  RasterTileSourceHook,
  ImageSourceHook,
  RasterDEMSourceHook,
  VideoSourceHook,
  TerrainHook,
  TerrainControlHook,
  SkyHook,
  DeckGlLayerHook,
  CustomLayerHook,
  FlowLayerHook,
  ControlHook,
  ControlButtonHook,
  ControlGroupHook,
  ZoomRangeHook,
  ImageHook,
  LegendHook,
  LayerSwitcherHook
} from './maplibrex/hooks';
import { explainMissingHooks } from './maplibrex/core/missing-hooks';
import { listenForUnmountedLayerUpdates } from './maplibrex/core/layer-pushes';

// A <.draw> whose hook, from maplibrex/draw, the application did not add
// gets a message that says what to add (#121).
explainMissingHooks();
// A `layer:update_data` push for a <.geojson_layer> that is not mounted is
// refused with a message (#137), also before any geojson layer mounts; so
// are the feature state (#170) and hover (#171) pushes for a layer that is not.
listenForUnmountedLayerUpdates();

/**
 * Hooks object to be passed to LiveSocket
 * Contains all MaplibreX hooks
 */
export const MapHooks = {
  MapHook,
  MarkerHook,
  PopupHook,
  GeoJSONLayerHook,
  NavigationControlHook,
  ScaleControlHook,
  FullscreenControlHook,
  GeolocateControlHook,
  AttributionControlHook,
  CircleLayerHook,
  LineLayerHook,
  FillLayerHook,
  SymbolLayerHook,
  HeatmapLayerHook,
  FillExtrusionLayerHook,
  BackgroundLayerHook,
  HillshadeLayerHook,
  RasterLayerHook,
  TrailHook,
  VectorTileSourceHook,
  RasterTileSourceHook,
  ImageSourceHook,
  RasterDEMSourceHook,
  VideoSourceHook,
  TerrainHook,
  TerrainControlHook,
  SkyHook,
  DeckGlLayerHook,
  CustomLayerHook,
  FlowLayerHook,
  ControlHook,
  ControlButtonHook,
  ControlGroupHook,
  ZoomRangeHook,
  ImageHook,
  LegendHook,
  LayerSwitcherHook
};

// Export individual hooks for advanced usage
export { 
  MapHook, 
  MarkerHook,
  PopupHook,
  GeoJSONLayerHook,
  NavigationControlHook,
  ScaleControlHook,
  FullscreenControlHook,
  GeolocateControlHook,
  AttributionControlHook,
  CircleLayerHook,
  LineLayerHook,
  FillLayerHook,
  SymbolLayerHook,
  HeatmapLayerHook,
  FillExtrusionLayerHook,
  BackgroundLayerHook,
  HillshadeLayerHook,
  RasterLayerHook,
  TrailHook,
  VectorTileSourceHook,
  RasterTileSourceHook,
  ImageSourceHook,
  RasterDEMSourceHook,
  VideoSourceHook,
  TerrainHook,
  TerrainControlHook,
  SkyHook,
  DeckGlLayerHook,
  CustomLayerHook,
  FlowLayerHook,
  ControlHook,
  ControlButtonHook,
  ControlGroupHook,
  ZoomRangeHook,
  ImageHook,
  LegendHook,
  LayerSwitcherHook
} from './maplibrex/hooks';

// The JavaScript API for application code (guides/javascript-api.md, #101):
// `MapManager` (its `whenReady`, `whenNextRegistered`, `get` and
// `isRegistered`, and, for tests only, `register`, `unregister` and `clear`,
// #115), `useMap`, `requireMap` and `followMap`, with the types of their
// callbacks. `maplibrex/map-manager` exports the same, without the hooks.
export { MapManager, useMap, requireMap, followMap } from './maplibrex/core/map-manager';
export type { MapReadyCallback, MapAttach, MapDetach } from './maplibrex/core/map-manager';
// The detail of `maplibrex:feature_hovered`, which a layer with `hover` dispatches (#171).
export type { FeatureHoveredDetail } from './maplibrex/core/layer-hover';
export { EventDispatcher, createEventDispatcher } from './maplibrex/core/event-dispatcher';

// Export types
export type {
  LiveViewHook,
  HookContext,
  MapConfig,
  MarkerConfig,
  PopupConfig,
  LayerConfig,
  GeoJSONSourceConfig,
  ControlConfig,
  NavigationControlConfig,
  ScaleControlConfig,
  FullscreenControlConfig,
  GeolocateControlConfig,
  MapEventPayload,
  MapMoveEventPayload,
  MapClickEventPayload,
  MarkerDragEventPayload,
  Position,
  Bounds
} from './maplibrex/types';

// Default export
export default MapHooks;
