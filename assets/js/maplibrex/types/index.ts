/**
 * MaplibreX Type Definitions
 * 
 * Comprehensive type definitions for MapLibre GL JS integration with Phoenix LiveView
 */

import type { Map, Offset } from 'maplibre-gl';

/**
 * Phoenix LiveView Hook interface
 */
export interface LiveViewHook {
  mounted(this: HookContext): void;
  beforeUpdate?(this: HookContext): void;
  updated?(this: HookContext): void;
  destroyed?(this: HookContext): void;
  disconnected?(this: HookContext): void;
  reconnected?(this: HookContext): void;
}

/**
 * Context available within LiveView hooks
 */
export interface HookContext {
  el: HTMLElement;
  pushEvent(event: string, payload: Record<string, any>, callback?: () => void): void;
  pushEventTo(selector: string, event: string, payload: Record<string, any>, callback?: () => void): void;
  handleEvent(event: string, callback: (payload: any) => void): void;
  upload(name: string, files: FileList): void;
  uploadTo(selector: string, name: string, files: FileList): void;
}

/**
 * Base configuration for MaplibreX components
 */
export interface MaplibreXConfig {
  id: string;
  mapId?: string;
  debug?: boolean;
}

/**
 * Map component configuration
 */
export interface MapConfig extends MaplibreXConfig {
  /** `null` when the app gives none: after mount, the map stays where it is. */
  center: [number, number] | null;
  zoom: number | null;
  /** The configured defaults the map opens at when `center` or `zoom` is null (#25). */
  defaultCenter?: [number, number];
  defaultZoom?: number;
  style: string | object;
  minZoom?: number;
  maxZoom?: number;
  minPitch?: number;
  maxPitch?: number;
  bearing?: number;
  pitch?: number;
  bounds?: [[number, number], [number, number]];
  maxBounds?: [[number, number], [number, number]];
  controls?: string[];
  interactive?: boolean;
  attributionControl?: boolean;
  /** The opening camera flight (#56), when the component has `fly`. Read when the map mounts only. */
  fly?: FlightConfig;
  /**
   * The map's projection (#68): a projection name (`"globe"`), or MapLibre's
   * projection specification. Left out, the style decides.
   */
  projection?: string | object;
  /**
   * The loading curtain (#57), when the component has `curtain`: it renders
   * the curtain inside the map element. Read when the map mounts only.
   */
  curtain?: CurtainConfig;
  /**
   * What the camera follows, when the component has `follow`: the id of a
   * marker (#139), or a feature of a `<.geojson_layer>`, by the layer's id
   * and the feature's (#172).
   */
  follow?: string | FollowedFeatureConfig | null;
}

/** A feature of a `<.geojson_layer>` the camera follows (#172), as `follow={{layer_id, feature_id}}` renders it. */
export interface FollowedFeatureConfig {
  layerId: string;
  /** The feature's id as the layer's data has it: its `id`, or its `promote_id` property. */
  featureId: string | number;
}

/**
 * The loading curtain of a map (#57), as the component resolves `curtain`:
 * the longest it covers the map, in milliseconds.
 */
export interface CurtainConfig {
  timeout?: number;
}

/**
 * The opening camera flight of a map (#56), as the component resolves `fly`:
 * the camera the map starts from, and either a `duration` in milliseconds or
 * a `speed`, with an optional `curve` (MapLibre's flyTo options).
 */
export interface FlightConfig {
  from: { center: [number, number]; zoom: number; bearing: number; pitch: number };
  duration?: number;
  speed?: number;
  curve?: number;
}

/**
 * Marker configuration
 */
export interface MarkerConfig extends MaplibreXConfig {
  lngLat: [number, number];
  color?: string;
  scale?: number;
  rotation?: number;
  draggable?: boolean;
  pitchAlignment?: 'map' | 'viewport' | 'auto';
  rotationAlignment?: 'map' | 'viewport' | 'auto';
  popup?: PopupConfig;
  offset?: [number, number];
  anchor?: 'center' | 'top' | 'bottom' | 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  /** How long a move to a new `lngLat` or `rotation` takes, in milliseconds (#136); none, or 0: it jumps. */
  transition?: number | null;
  /** The longest move, in metres on the ground: a longer one jumps (#136). None: no limit. */
  transitionMaxDistance?: number | null;
}

/**
 * Popup configuration
 */
export interface PopupConfig extends MaplibreXConfig {
  lngLat?: [number, number];
  text?: string;
  html?: string;
  maxWidth?: string;
  closeButton?: boolean;
  closeOnClick?: boolean;
  closeOnMove?: boolean;
  /**
   * MapLibre's Popup `offset`: a number, a point, or a point for each anchor
   * (#125). MapLibre gives an anchor a map leaves out [0, 0]
   * (`normalizeOffset`, maplibre-gl 5 and 6), so `<.marker>`'s `popup_offset`
   * may name some anchors only, though MapLibre's type names all.
   */
  offset?: Offset;
  anchor?: 'center' | 'top' | 'bottom' | 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'auto';
  className?: string;
  open?: boolean;
  /** Whether the popup moves the focus into itself as it opens (#75); MapLibre's default, `true`, unless `false`. */
  focusAfterOpen?: boolean;
}

/**
 * Layer configuration
 */
export interface LayerConfig extends MaplibreXConfig {
  type: 'fill' | 'line' | 'symbol' | 'circle' | 'heatmap' | 'fill-extrusion' | 'raster' | 'hillshade' | 'background';
  sourceId: string;
  sourceLayer?: string;
  paint?: Record<string, any>;
  layout?: Record<string, any>;
  filter?: any[];
  minzoom?: number;
  maxzoom?: number;
  beforeId?: string;
}

/**
 * GeoJSON Source configuration
 */
export interface GeoJSONSourceConfig extends MaplibreXConfig {
  data: GeoJSON.GeoJSON | string;
  maxzoom?: number;
  attribution?: string;
  buffer?: number;
  tolerance?: number;
  cluster?: boolean;
  clusterRadius?: number;
  clusterMaxZoom?: number;
  clusterMinPoints?: number;
  clusterProperties?: Record<string, any>;
  lineMetrics?: boolean;
  generateId?: boolean;
  /** The feature property MapLibre takes each feature's id from (#108). */
  promoteId?: string;
}

/**
 * Control configuration
 */
export interface ControlConfig extends MaplibreXConfig {
  position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  className?: string;
}

/**
 * Navigation Control configuration
 */
export interface NavigationControlConfig extends ControlConfig {
  showCompass?: boolean;
  showZoom?: boolean;
  visualizePitch?: boolean;
}

/**
 * Scale Control configuration
 */
export interface ScaleControlConfig extends ControlConfig {
  maxWidth?: number;
  unit?: 'imperial' | 'metric' | 'nautical';
}

/**
 * Fullscreen Control configuration
 */
export interface FullscreenControlConfig extends ControlConfig {
  container?: HTMLElement;
  containerSelector?: string;
}

/**
 * Geolocate Control configuration
 */
export interface GeolocateControlConfig extends ControlConfig {
  positionOptions?: PositionOptions;
  fitBoundsOptions?: {
    maxZoom?: number;
    padding?: number | { top: number; bottom: number; left: number; right: number };
  };
  trackUserLocation?: boolean;
  showAccuracyCircle?: boolean;
  showUserLocation?: boolean;
  showUserHeading?: boolean;
}

/**
 * ZoomRange configuration
 */
export interface ZoomRangeConfig extends MaplibreXConfig {
  min?: number;
  max?: number;
}

/**
 * ControlButton configuration
 */
export interface ControlButtonConfig extends ControlConfig {
  tooltip?: string;
  active?: boolean;
  hasSlot?: boolean;
  icon?: string;
}

/**
 * ControlGroup configuration
 */
export interface ControlGroupConfig extends ControlConfig {
  orientation?: 'vertical' | 'horizontal';
}

/**
 * Map event payload sent to LiveView
 */
export interface MapEventPayload {
  mapId: string;
  type: string;
  [key: string]: any;
}

/**
 * Map move event payload
 */
export interface MapMoveEventPayload extends MapEventPayload {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
}

/**
 * Map click event payload
 */
export interface MapClickEventPayload extends MapEventPayload {
  lngLat: [number, number];
  point: [number, number];
}

/**
 * Map error event payload (`map:error`): the message of the error, and where
 * it came from when MapLibre's error event says so (#167). Each optional key
 * is there only when MapLibre gives a value of its type, never as `null`.
 */
export interface MapErrorEventPayload extends MapEventPayload {
  type: 'error';
  /** The message of the error, `'Unknown error'` when it has none. */
  error: string;
  /** The source the error belongs to: its TileJSON, its data, one of its tiles. */
  sourceId?: string;
  /** For a request that failed, the HTTP status of the response; 0 when none came. */
  status?: number;
  /** For a request that failed, the URL requested, as MapLibre gives it. */
  url?: string;
  /** For a tile that failed to load, its coordinates. */
  tile?: { z: number; x: number; y: number };
}

/**
 * Marker drag event payload
 */
export interface MarkerDragEventPayload extends MapEventPayload {
  markerId: string;
  lngLat: [number, number];
}

/**
 * Utility types
 */
export type Position = [number, number];
export type Bounds = [[number, number], [number, number]];
export type RGB = [number, number, number];
export type RGBA = [number, number, number, number];

/**
 * Map instance registry
 */
export interface MapRegistry {
  [mapId: string]: Map;
}

/**
 * Component registry for tracking markers, popups, etc.
 */
export interface ComponentRegistry<T = any> {
  [componentId: string]: T;
}

/**
 * Event handler type
 */
export type EventHandler<T = any> = (payload: T) => void;

/**
 * Cleanup function type
 */
export type CleanupFn = () => void;

/**
 * MapLibre's paint and layout property names.
 *
 * v6 narrowed `setPaintProperty`/`setLayoutProperty` from `string` to the
 * concrete key unions, but does not export those unions. Deriving them from
 * the method signatures keeps us correct without depending on an internal
 * type name.
 *
 * MaplibreX receives these names as plain strings from Elixir, so call sites
 * cast to them at the boundary.
 */
export type PaintPropertyName = Parameters<Map['setPaintProperty']>[1];
export type LayoutPropertyName = Parameters<Map['setLayoutProperty']>[1];
