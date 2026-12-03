/**
 * EventDispatcher - Bidirectional event plumbing between MapLibre and LiveView
 * 
 * This module handles communication in both directions:
 * 1. Map events → LiveView (via `push`, core/push.ts)
 * 2. LiveView events → map (via handleEvent)
 */

import type { Map as MapLibreMap, MapEventType } from 'maplibre-gl';
import type { 
  HookContext, 
  MapEventPayload, 
  MapMoveEventPayload, 
  MapClickEventPayload,
  MapErrorEventPayload,
  EventHandler
} from '../types';
import { debounce } from '../utils/debounce';
import { type Camera, CameraReports } from './camera-reports';
import { essentialOption, given } from './options';
import { type PushOutcome, push, request } from './push';
import { changeStyle } from './style-change';

/** The map event names MapLibre accepts. */
type MapEventName = keyof MapEventType;

/**
 * What MapLibre's `error` event carries that `map:error` reads (#167), the
 * same in maplibre-gl 5 and 6. An error of a source (its TileJSON or its data
 * failed to load, or one of its tiles) has the source's `sourceId`, and an
 * error of one tile has the `tile` too. A request that failed rejects with an
 * AJAXError, the event's `error`, which has the HTTP `status` (0 when no
 * response came) and the `url` requested. The other fields are typed
 * `unknown` and checked before use: neither major declares them on the
 * event, and maplibre-gl 5 types the event as the DOM's `ErrorEvent`.
 */
interface MapLibreErrorEvent {
  error?: { message?: string; status?: unknown; url?: unknown } | null;
  sourceId?: unknown;
  tile?: { tileID?: { canonical?: { z?: unknown; x?: unknown; y?: unknown } | null } | null } | null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Where the error of `event` came from, as far as MapLibre says: each key
 * only when MapLibre gives a value of its type, so that the LiveView never
 * gets a `nil` for one.
 */
function errorOrigin(event: MapLibreErrorEvent): Pick<MapErrorEventPayload, 'sourceId' | 'status' | 'url' | 'tile'> {
  const origin: Pick<MapErrorEventPayload, 'sourceId' | 'status' | 'url' | 'tile'> = {};
  if (typeof event.sourceId === 'string') origin.sourceId = event.sourceId;

  const { status, url } = event.error ?? {};
  if (isFiniteNumber(status)) origin.status = status;
  if (typeof url === 'string') origin.url = url;

  const { z, x, y } = event.tile?.tileID?.canonical ?? {};
  if (isFiniteNumber(z) && isFiniteNumber(x) && isFiniteNumber(y)) origin.tile = { z, x, y };
  return origin;
}

export class EventDispatcher {
  private hook: HookContext;
  private map: MapLibreMap;
  private mapId: string;
  private eventHandlers: Map<string, EventHandler[]> = new Map();
  private mapEventListeners: Map<string, any> = new Map();
  /** The camera values `map:moved` and `map:zoom_changed` sent that the server has not answered yet (#49). */
  readonly cameraReports = new CameraReports();
  /**
   * Called before a server-pushed command moves the map, with the command
   * and its payload: every command but `map:set_style`. MapHook ends the
   * opening flight with it (#56), and following a marker when the command
   * moves the centre (#139).
   */
  beforeCameraCommand?: (command: string, payload: unknown) => void;
  /** Drops the `map:moved` still waiting for its debounce; `cleanup()` calls it (#67). */
  private cancelPendingMove?: () => void;

  constructor(hook: HookContext, map: MapLibreMap, mapId: string) {
    this.hook = hook;
    this.map = map;
    this.mapId = mapId;
  }

  /**
   * Wires up the standard map events that get pushed to LiveView
   */
  setupDefaultMapEvents(): void {
    // Movement events, debounced (150ms)
    // Cuts LiveView round-trips during continuous pan/zoom
    const debouncedMoveEnd = debounce(() => {
      const center = this.map.getCenter();
      const zoom = this.map.getZoom();
      const bearing = this.map.getBearing();
      const pitch = this.map.getPitch();

      const payload: MapMoveEventPayload = {
        mapId: this.mapId,
        type: 'moveend',
        center: [center.lng, center.lat],
        zoom: Math.round(zoom * 100) / 100,
        bearing: Math.round(bearing * 100) / 100,
        pitch: Math.round(pitch * 100) / 100
      };

      this.reportCamera('map:moved', payload, {
        center: payload.center,
        zoom: payload.zoom,
        bearing: payload.bearing,
        pitch: payload.pitch
      });
    }, 150);

    this.onMapEvent('moveend', debouncedMoveEnd);
    this.cancelPendingMove = debouncedMoveEnd.cancel;

    // Click events
    this.onMapEvent('click', (e: any) => {
      const payload: MapClickEventPayload = {
        mapId: this.mapId,
        type: 'click',
        lngLat: [e.lngLat.lng, e.lngLat.lat],
        point: [e.point.x, e.point.y]
      };

      this.pushToLiveView('map:clicked', payload);
    });

    // Load event
    this.onMapEvent('load', () => {
      const payload: MapEventPayload = {
        mapId: this.mapId,
        type: 'load'
      };

      this.pushToLiveView('map:loaded', payload);
    });

    // Zoom events
    this.onMapEvent('zoomend', () => {
      const zoom = this.map.getZoom();
      const payload: MapEventPayload = {
        mapId: this.mapId,
        type: 'zoomend',
        zoom
      };

      this.reportCamera('map:zoom_changed', payload, { zoom });
    });

    // Error events, with where the error came from when MapLibre says (#167)
    this.onMapEvent('error', (e: MapLibreErrorEvent) => {
      const payload: MapErrorEventPayload = {
        mapId: this.mapId,
        type: 'error',
        error: e.error?.message || 'Unknown error',
        ...errorOrigin(e)
      };

      this.pushToLiveView('map:error', payload);
    });
  }

  /**
   * Wires up the handlers for events coming from LiveView into the map
   */
  setupLiveViewHandlers(): void {
    // Move the map to a location. Essential only when the payload says so,
    // so that MapLibre respects reduced motion otherwise (#61).
    this.onMapCommand('map:fly_to', (payload: any) => {
      const { center, zoom, duration, bearing, pitch, essential } = payload;
      
      this.map.flyTo({
        ...given({ center, zoom, bearing, pitch }),
        duration: duration || 1000,
        ...essentialOption(essential)
      });
    });

    // Jump straight to a location, no animation
    this.onMapCommand('map:jump_to', (payload: any) => {
      const { center, zoom, bearing, pitch } = payload;
      
      this.map.jumpTo(given({ center, zoom, bearing, pitch }));
    });

    // Fit the map to bounds
    this.onMapCommand('map:fit_bounds', (payload: any) => {
      const { bounds, padding, maxZoom, duration, essential } = payload;
      
      this.map.fitBounds(bounds, {
        ...given({ maxZoom }),
        padding: padding || 50,
        duration: duration || 1000,
        ...essentialOption(essential)
      });
    });

    // Update the map style; components hold their changes until it is in place (#51)
    this.onMapCommand('map:set_style', (payload: any) => {
      const { style } = payload;
      changeStyle(this.map, style);
    }, false);

    // Change the bearing
    this.onMapCommand('map:set_bearing', (payload: any) => {
      const { bearing, duration } = payload;
      this.map.rotateTo(bearing, { duration: duration || 1000 });
    });

    // Change the pitch
    this.onMapCommand('map:set_pitch', (payload: any) => {
      const { pitch } = payload;
      this.map.setPitch(pitch);
    });

    // Reset to north
    this.onMapCommand('map:reset_north', () => {
      this.map.resetNorth();
    });

    // Zoom in/out
    this.onMapCommand('map:zoom_in', () => {
      this.map.zoomIn();
    });

    this.onMapCommand('map:zoom_out', () => {
      this.map.zoomOut();
    });
  }

  /**
   * Subscribe to a map event
   */
  onMapEvent(event: string, handler: (e: any) => void): void {
    // Event names arrive as plain strings from the component layer, so they
    // cannot be narrowed to MapLibre's `keyof MapEventType` at compile time.
    this.map.on(event as MapEventName, handler);
    this.mapEventListeners.set(event, handler);
  }

  /**
   * Subscribe to a server-pushed map command.
   *
   * The payload may carry an optional `id`. When present and different from
   * this map's id the command is meant for another map and is ignored; when
   * absent the command applies to every map, as before. A command that
   * `movesCamera` calls `beforeCameraCommand` first.
   */
  private onMapCommand(event: string, handler: EventHandler, movesCamera = true): void {
    this.onLiveViewEvent(event, (payload: any) => {
      const target = payload?.id;
      if (target !== undefined && target !== null && target !== this.mapId) {
        return;
      }
      if (movesCamera) this.beforeCameraCommand?.(event, payload);
      handler(payload);
    });
  }

  /**
   * Subscribe to an event coming from LiveView
   */
  onLiveViewEvent(event: string, handler: EventHandler): void {
    this.hook.handleEvent(event, handler);
    
    // Keep a reference for cleanup
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, []);
    }
    this.eventHandlers.get(event)!.push(handler);
  }

  /**
   * Push an event to LiveView, dropped quietly if it cannot be delivered.
   * Without `callback` it is one of the map's events, through `push`
   * (core/push.ts): sent only if the map's `events` list names it, or is
   * `:all` (#45). With `callback` it is a request of the application's own,
   * through `request`: always sent, and `callback` gets the reply.
   */
  pushToLiveView(event: string, payload: any, callback?: () => void): PushOutcome {
    return callback ? request(this.hook, event, payload, callback) : push(this.hook, event, payload);
  }

  /**
   * Push an event that tells the server where the map is, and remember the
   * camera values it sent until the server has answered, so that MapHook does
   * not apply them back to the map (#49). Nothing is remembered when nothing
   * was sent.
   */
  private reportCamera(event: string, payload: any, camera: Partial<Camera>): void {
    const outcome = this.pushToLiveView(event, payload);
    if (outcome === false) return;
    this.cameraReports.record(camera, outcome === true ? undefined : outcome);
  }

  /**
   * Push an event of the application's own to a specific target selector in
   * LiveView, through `request` (core/push.ts): not one of the map's events,
   * so its `events` list does not filter it; dropped quietly if it cannot be
   * delivered. The library itself never calls this.
   */
  pushToLiveViewTarget(selector: string, event: string, payload: any, callback?: () => void): void {
    request(this.hook, event, payload, callback, selector);
  }

  /**
   * Remove every event listener, and drop the `map:moved` still waiting for
   * its debounce: the map is going, and the server must not hear from it
   * again (#67). Every other event is pushed as it happens, so nothing else
   * is left to come.
   */
  cleanup(): void {
    this.cancelPendingMove?.();

    // Remove the map's listeners
    this.mapEventListeners.forEach((handler, event) => {
      this.map.off(event as MapEventName, handler);
    });
    this.mapEventListeners.clear();

    // Remove the LiveView handlers
    this.eventHandlers.clear();
  }

  /**
   * Event statistics, useful when debugging
   */
  getStats(): {
    mapEventListeners: number;
    liveViewHandlers: number;
    events: string[];
  } {
    return {
      mapEventListeners: this.mapEventListeners.size,
      liveViewHandlers: Array.from(this.eventHandlers.values())
        .reduce((acc, handlers) => acc + handlers.length, 0),
      events: Array.from(this.eventHandlers.keys())
    };
  }
}

/**
 * Creates a dispatcher wired with the default event set
 */
export function createEventDispatcher(
  hook: HookContext, 
  map: MapLibreMap, 
  mapId: string,
  setupDefaults: boolean = true
): EventDispatcher {
  const dispatcher = new EventDispatcher(hook, map, mapId);
  
  if (setupDefaults) {
    dispatcher.setupDefaultMapEvents();
    dispatcher.setupLiveViewHandlers();
  }
  
  return dispatcher;
}
