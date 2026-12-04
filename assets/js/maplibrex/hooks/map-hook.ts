/**
 * MapHook - Primary hook for the Map component
 * 
 * This hook is the main entry point for integrating MapLibre with LiveView.
 * It manages the full map lifecycle: creation, updates and teardown.
 */

// maplibre-gl v6 is ESM-only and no longer has a default export.
import * as maplibregl from 'maplibre-gl';
import type { LiveViewHook, MapConfig } from '../types';
import { MapManager } from '../core/map-manager';
import { createEventDispatcher } from '../core/event-dispatcher';
import { isEqual } from '../core/managed-item';
import { CAMERA_FIELDS, type CameraField, cameraOf, centreMayChangeZoom, sameCameraValue } from '../core/camera-reports';
import { commandMovesCentre, FollowCamera } from '../core/follow-camera';
import { announceStyleChanges, changeStyle, noteStyle } from '../core/style-change';
import { InitialFlight } from '../core/initial-flight';
import { MapProjection } from '../core/map-projection';
import { Curtain } from '../core/curtain';
import { Attribution } from '../core/attribution';
import { essentialOption, given } from '../core/options';
import { push } from '../core/push';

import { logger, requestDebug } from '../core/logger';

interface MapHookState {
  map: maplibregl.Map;
  dispatcher: ReturnType<typeof createEventDispatcher>;
  /**
   * The config the hook last applied, with the camera values it went by
   * (see `keepingCamera`), and the `data-config` it came from.
   */
  config: MapConfig;
  rawConfig: string;
  /** Whether the `data-config` last checked by `styleChangeComing` carries a new style. */
  checked?: { rawConfig: string; newStyle: boolean };
  /** The attribution control the hook added, while it is shown. */
  attribution?: maplibregl.AttributionControl;
  /** Withdraws the map's own attribution control, offered while `attributionControl` is on (#58). */
  withdrawAttribution?: () => void;
  /** The opening flight of a map with `fly` (#56), once the map is created. */
  flight?: InitialFlight;
  /** Puts the config's `projection` on the map, and on every new style (#68). */
  projection?: MapProjection;
  /** The loading curtain of a map with `curtain` (#57), until the map is removed. */
  curtain?: Curtain;
  /** The camera following the marker, or the feature of a layer (#172), `follow` names (#139). */
  follow?: FollowCamera;
  cleanup?: () => void;
}

/**
 * Whether the map element's `data-config` carries a style the hook has not
 * applied yet: LiveView has patched it in, and runs the hook's `updated()`
 * later in the same patch. Components updated or mounted before it hold
 * their changes meanwhile (#51; see core/style-change.ts).
 */
function styleChangeComing(el: HTMLElement, state: MapHookState): boolean {
  const rawConfig = el.dataset.config;
  if (!rawConfig || rawConfig === state.rawConfig) return false;
  if (state.checked?.rawConfig !== rawConfig) {
    let newStyle = false;
    try {
      newStyle = !isEqual((JSON.parse(rawConfig) as MapConfig).style, state.config.style);
    } catch {
      // updated() logs a config it cannot read.
    }
    state.checked = { rawConfig, newStyle };
  }
  return state.checked.newStyle;
}

/**
 * The handlers `interactive` turns on and off together. MapLibre 5 and 6
 * build all of them for every map and enable them only when the map is
 * interactive, so a map created with `interactive: false` can be made
 * interactive later. `cooperativeGestures` is not among them: MapLibre
 * enables it from its own option, whatever `interactive` says.
 */
const INTERACTION_HANDLERS = [
  'boxZoom',
  'doubleClickZoom',
  'touchPitch',
  'dragRotate',
  'dragPan',
  'touchZoomRotate',
  'scrollZoom',
  'keyboard'
] as const;

/**
 * The minimum zoom of a map without `min_zoom`, when it is created and once
 * `min_zoom` goes after mount (#59): 0, the minimum such a map has always
 * had (the hook used to pass MapLibre an undefined `minZoom`, which its
 * transform turns into 0), not the -2 of MapLibre's `setMinZoom(null)`, at
 * which a globe shrinks to a few pixels and a mercator map's zoom-out
 * button stops working at about -0.5. The other limits take MapLibre's
 * defaults both ways: maximum zoom 22, pitch 0 to 60.
 */
const MIN_ZOOM_WITHOUT_LIMIT = 0;

/**
 * The zoom and pitch ranges, with the setters and getter each needs, and the
 * minimum a range has when none is given (null: MapLibre's default).
 */
const RANGES = [
  { min: 'minZoom', max: 'maxZoom', setMin: 'setMinZoom', setMax: 'setMaxZoom', getMax: 'getMaxZoom', minWithout: MIN_ZOOM_WITHOUT_LIMIT },
  { min: 'minPitch', max: 'maxPitch', setMin: 'setMinPitch', setMax: 'setMaxPitch', getMax: 'getMaxPitch', minWithout: null }
] as const;

/** Whether `key` differs between the configs, by value; a key left out counts as null. */
function changed(newConfig: MapConfig, oldConfig: MapConfig, key: keyof MapConfig): boolean {
  return !isEqual(newConfig[key] ?? null, oldConfig[key] ?? null);
}

/**
 * Apply the zoom and pitch limits and max bounds that changed (#26). A limit
 * no longer given goes back to what a map without it has: minimum zoom 0
 * (#59), MapLibre's default for the others (its setters take null for
 * that); and max bounds no longer given are cleared. MapLibre refuses a minimum
 * above the current maximum, so when both limits of a range change and the
 * new minimum is above the current maximum, the maximum goes first.
 */
function applyLimits(map: maplibregl.Map, newConfig: MapConfig, oldConfig: MapConfig): void {
  for (const range of RANGES) {
    const min = newConfig[range.min] ?? range.minWithout;
    const max = newConfig[range.max] ?? null;
    const steps: (() => unknown)[] = [];
    if (changed(newConfig, oldConfig, range.min)) steps.push(() => map[range.setMin](min));
    if (changed(newConfig, oldConfig, range.max)) steps.push(() => map[range.setMax](max));
    if (steps.length === 2 && min !== null && min > map[range.getMax]()) steps.reverse();
    steps.forEach((step) => step());
    if (range.min === 'minZoom' && steps.length > 0) keepZoomInRange(map);
  }

  if (changed(newConfig, oldConfig, 'maxBounds')) {
    map.setMaxBounds((newConfig.maxBounds ?? null) as maplibregl.LngLatBoundsLike | null);
  }
}

/**
 * Bring the zoom into the map's zoom range, if a new limit left it outside
 * (#74). MapLibre moves a mercator map into a new range at once, but a globe
 * keeps its zoom past a new limit until the next camera change: its
 * GlobeTransform constrains the zoom with inner transforms that get the new
 * limit only afterwards (maplibre-gl 5.24.0 and 6.5.0,
 * `geo/transform_helper.ts` `setMaxZoom`, `geo/projection/globe_transform.ts`
 * `defaultConstrain`). Not while the map moves: the next frame of a flight
 * or a gesture is kept to the new limit, and a jump would stop it.
 */
function keepZoomInRange(map: maplibregl.Map): void {
  if (map.isMoving()) return;
  const zoom = map.getZoom();
  const inRange = Math.min(Math.max(zoom, map.getMinZoom()), map.getMaxZoom());
  if (inRange !== zoom) map.setZoom(inRange);
}

/** Whether `bounds` changed to a new value; bounds no longer given do not count. */
function newBounds(newConfig: MapConfig, oldConfig: MapConfig): boolean {
  return !!newConfig.bounds && changed(newConfig, oldConfig, 'bounds');
}

/**
 * Fit the map to `bounds` when they changed to a new value (#26), at once
 * and with no padding: what MapLibre does with `bounds` when it creates the
 * map, and what the hook does with a new `center` or `zoom`, which it jumps
 * to. Bounds no longer given change nothing.
 */
function applyBounds(map: maplibregl.Map, newConfig: MapConfig, oldConfig: MapConfig): void {
  if (newConfig.bounds && newBounds(newConfig, oldConfig)) {
    map.fitBounds(newConfig.bounds, { duration: 0 });
  }
}

/**
 * Turn the interaction handlers on or off (#26), and the two things MapLibre
 * sets up for an interactive map when it creates one: the grab cursor (the
 * `maplibregl-interactive` class) and the canvas's tab stop, for the keyboard.
 */
function setInteractive(map: maplibregl.Map, interactive: boolean): void {
  for (const name of INTERACTION_HANDLERS) {
    if (interactive) map[name].enable();
    else map[name].disable();
  }
  map.getCanvasContainer().classList.toggle('maplibregl-interactive', interactive);
  map.getCanvas().setAttribute('tabindex', interactive ? '0' : '-1');
}

/**
 * Offer or withdraw the map's own attribution control (#26). The hook adds
 * its own instead of MapLibre's, which MapLibre does not expose, so that it
 * can remove it; `{}` gives it the options MapLibre's had. An
 * `<.attribution_control>` on the map takes its place while it is there, so
 * that the map shows one attribution control (#58; see core/attribution.ts).
 */
function setAttribution(state: MapHookState, mapId: string, offered: boolean): void {
  if (offered && !state.withdrawAttribution) {
    state.withdrawAttribution = Attribution.offerOwn(mapId, {
      label: `the attribution control of map "${mapId}"`,
      show: () => {
        if (state.attribution) return;
        state.attribution = new maplibregl.AttributionControl({});
        state.map.addControl(state.attribution);
      },
      hide: () => {
        if (!state.attribution) return;
        state.map.removeControl(state.attribution);
        state.attribution = undefined;
      }
    });
  } else if (!offered && state.withdrawAttribution) {
    const withdraw = state.withdrawAttribution;
    state.withdrawAttribution = undefined;
    withdraw();
  }
}

/**
 * Whether the camera `field` of `newConfig` is the one in `oldConfig`: equal,
 * or the same camera value within the tolerance of `sameCameraValue`, the
 * one that also recognises the map's own reports (#67). A value that comes
 * back with float noise, its longitude wrapped, or rounded as `map:moved`
 * rounds it is the same value.
 */
function unchanged(field: CameraField, newConfig: MapConfig, oldConfig: MapConfig): boolean {
  return isEqual(newConfig[field], oldConfig[field]) || sameCameraValue(field, newConfig[field], oldConfig[field]);
}

/**
 * The camera fields of `newConfig` the server set: the values it changed
 * since `oldConfig` (#49). A value the server did not change does not count,
 * even when the map is elsewhere: a LiveView that sets only some of the
 * camera (a zoom, say) and leaves the rest to the user re-renders the others
 * unchanged, and one that keeps the camera in its assigns re-renders a
 * freshly mounted map's destination as the map it replaced reported it
 * (#67). Nor does a value the map itself reported in `map:moved` or
 * `map:zoom_changed` and the server has not answered yet: the echo of a
 * LiveView that keeps the camera in its assigns, which may arrive while the
 * user is still moving the map (see core/camera-reports.ts).
 */
function cameraSetByServer(state: MapHookState, newConfig: MapConfig, oldConfig: MapConfig): CameraField[] {
  return CAMERA_FIELDS.filter((field) => {
    const value = newConfig[field];
    return (
      value !== undefined &&
      value !== null &&
      !unchanged(field, newConfig, oldConfig) &&
      !state.dispatcher.cameraReports.isEcho(field, value)
    );
  });
}

/**
 * `newConfig`, with each camera value that is the same as in `oldConfig`,
 * within the tolerance of `sameCameraValue`, kept as it was there: the next
 * update is compared with the value the hook went by, so that steps too
 * small to count one by one still add up (#67).
 */
function keepingCamera(newConfig: MapConfig, oldConfig: MapConfig): MapConfig {
  const kept: MapConfig = { ...newConfig };
  for (const field of CAMERA_FIELDS) {
    if (sameCameraValue(field, newConfig[field], oldConfig[field])) Object.assign(kept, { [field]: oldConfig[field] });
  }
  return kept;
}

/**
 * Move the map to the camera `fields` of `newConfig` the server set (see
 * `cameraSetByServer`), except to a value where the map already is, within
 * the tolerance of `sameCameraValue`: moving it there would only fire
 * another `map:moved`. A new centre keeps the zoom the map has, as on
 * mercator, also on a globe, where MapLibre would otherwise change it by
 * the latitude (#74); a zoom set in the same update applies after it.
 */
function applyCamera(state: MapHookState, newConfig: MapConfig, fields: CameraField[]): void {
  const camera = cameraOf(state.map);
  const set: Record<CameraField, (value: any) => unknown> = {
    center: (center) =>
      centreMayChangeZoom(state.map)
        ? state.map.jumpTo({ center, zoom: state.map.getZoom() })
        : state.map.setCenter(center),
    zoom: (zoom) => state.map.setZoom(zoom),
    bearing: (bearing) => state.map.setBearing(bearing),
    pitch: (pitch) => state.map.setPitch(pitch)
  };

  for (const field of fields) {
    const value = newConfig[field];
    if (sameCameraValue(field, value, camera[field])) continue;
    set[field](value);
  }
}

export const MapHook: LiveViewHook = {
  mounted(this: any) {
    const el = this.el as HTMLElement;
    // The loading curtain the component rendered inside the map element, if
    // any (#57). Found first, so that it does not stay over a map that
    // cannot be created.
    let curtain: Curtain | undefined;

    try {
      // Read the configuration off the element
      const configStr = el.dataset.config;
      if (!configStr) {
        console.error('[MaplibreX] No config found on map element');
        return;
      }

      const config: MapConfig = JSON.parse(configStr);
      const mapId = config.id;
      curtain = Curtain.find(el, config);

      // Create the map instance. Without a `center` or `zoom`, it opens at the
      // configured defaults the component sends (#25); `bounds`, which
      // MapLibre fits after jumping to the centre and zoom, still wins. With
      // no default either, it gets `undefined`, never `null`: MapLibre throws
      // on a null centre, and leaves an undefined one to the style.
      const map = new maplibregl.Map({
        container: el,
        center: config.center ?? config.defaultCenter ?? undefined,
        zoom: config.zoom ?? config.defaultZoom ?? undefined,
        style: config.style as any,
        // Without `min_zoom`, 0, as once it goes after mount (#59). Of the
        // other limits, only those given: MapLibre's defaults for the rest.
        minZoom: config.minZoom ?? MIN_ZOOM_WITHOUT_LIMIT,
        ...given({
          maxZoom: config.maxZoom,
          minPitch: config.minPitch,
          maxPitch: config.maxPitch
        }),
        bearing: config.bearing || 0,
        pitch: config.pitch || 0,
        bounds: config.bounds as any,
        maxBounds: config.maxBounds as any,
        interactive: config.interactive !== false,
        // The hook adds the attribution control itself, below, so that it can
        // remove it again (#26).
        attributionControl: false
      });
      // The style the map was given, which a layer switcher shows the base of (#206).
      noteStyle(map, config.style as any);

      // With `fly`, the map now goes to its starting camera, before anything
      // reports the camera to the LiveView, and flies back on its first idle
      // (#56; see core/initial-flight.ts).
      const flight = InitialFlight.prepare(map, config);

      // Register the map with the manager
      MapManager.register(mapId, map);

      // Create the event dispatcher
      const dispatcher = createEventDispatcher(this, map, mapId, true);

      // Stash state on the hook
      const state: MapHookState = { map, dispatcher, config, rawConfig: configStr, flight, curtain };
      (this as any)._maplibrex = state;
      // Debug output is for the page: on while any map asks for it, so a map
      // without `debug` leaves another's, and the window flag, alone (#21).
      requestDebug(state, config.debug === true);
      announceStyleChanges(map, () => styleChangeComing(el, state));
      setAttribution(state, mapId, config.attributionControl !== false);
      // The projection the config asks for goes on once the style accepts it,
      // which is before the first idle, so before an opening flight, and back
      // on each new style. MapLibre fires no move event for it, so the flight
      // does not take it for a move (#68).
      state.projection = new MapProjection(map, mapId, () => state.config.projection);
      // The curtain lifts on the first idle, so over a map drawn in its
      // projection, and holds the opening flight until it is gone (#57).
      if (curtain) curtain.watch(map, flight?.hold());

      // The camera follows the marker, or the feature of a layer (#172),
      // `follow` names (#139). Going onto it is a camera move of its own: the
      // opening flight gives way, as to a command. When the user or a command
      // takes the camera, the LiveView is told, so that it can clear its
      // `follow`.
      const hook = this;
      state.follow = new FollowCamera(map, mapId, {
        ended: (target, reason) => {
          const followed =
            typeof target === 'string' ? { markerId: target } : { layerId: target.layerId, featureId: target.featureId };
          push(hook, 'map:follow_ended', { mapId, ...followed, reason });
        },
        taking: () => state.flight?.abandon()
      });
      state.follow.follow(config.follow);

      // A camera command, before or during the opening flight, wins over it
      // (#56), and over following a marker when it moves the centre (#139).
      // These listeners run before the commands' own, below.
      const beforeCommand = (command: string, payload: unknown) => {
        state.flight?.end();
        if (commandMovesCentre(command, payload)) state.follow?.end('command');
      };
      dispatcher.beforeCameraCommand = beforeCommand;
      for (const command of ['fly_to', 'jump_to', 'fit_bounds', 'zoom_in', 'zoom_out', 'reset_north']) {
        el.addEventListener(`maplibrex:${command}`, ((e: CustomEvent) => beforeCommand(command, e.detail)) as EventListener);
      }

      // Listen for JS command events
      // The animated commands are essential only when they say so, so that
      // MapLibre respects reduced motion otherwise (#61).
      el.addEventListener('maplibrex:fly_to', ((e: CustomEvent) => {
        const { center, zoom, duration, bearing, pitch, essential } = e.detail;
        map.flyTo({
          center: center as [number, number],
          zoom: zoom,
          duration: duration || 1000,
          ...(bearing !== undefined && { bearing }),
          ...(pitch !== undefined && { pitch }),
          ...essentialOption(essential)
        });
      }) as EventListener);

      el.addEventListener('maplibrex:jump_to', ((e: CustomEvent) => {
        const { center, zoom, bearing, pitch } = e.detail;
        map.jumpTo({
          center: center as [number, number],
          zoom: zoom,
          ...(bearing !== undefined && { bearing }),
          ...(pitch !== undefined && { pitch })
        });
      }) as EventListener);

      el.addEventListener('maplibrex:fit_bounds', ((e: CustomEvent) => {
        const { bounds, padding, duration, maxZoom, essential } = e.detail;
        map.fitBounds(bounds as [[number, number], [number, number]], {
          padding: padding || 50,
          duration: duration || 1000,
          ...(maxZoom !== undefined && { maxZoom }),
          ...essentialOption(essential)
        });
      }) as EventListener);

      el.addEventListener('maplibrex:set_style', ((e: CustomEvent) => {
        const { style } = e.detail;
        changeStyle(map, style);
      }) as EventListener);

      el.addEventListener('maplibrex:zoom_in', () => {
        map.zoomIn({ duration: 300 });
      });

      el.addEventListener('maplibrex:zoom_out', () => {
        map.zoomOut({ duration: 300 });
      });

      el.addEventListener('maplibrex:reset_north', () => {
        map.resetNorth({ duration: 300 });
      });

      // Report that the map is ready
      map.once('load', () => {
        logger.debug(`[MaplibreX] Map "${mapId}" loaded and ready`);
      });

      // Handle errors: the message as text, which a console shows whatever a
      // minified build named the error event's class, and the event after it.
      map.on('error', (e) => {
        const error = (e as { error?: unknown } | undefined)?.error;
        const message = error instanceof Error ? error.message : error === undefined ? 'an error event without an error' : String(error);
        console.error(`[MaplibreX] Map error: ${message}`, e);
      });

    } catch (error) {
      console.error('[MaplibreX] Error mounting map:', error);
      // Nothing is coming to lift the curtain for: show the map element as
      // it is (#57).
      curtain?.lift();
    }
  },

  updated(this: any) {
    const state: MapHookState | undefined = (this as any)._maplibrex;
    if (!state) return;

    try {
      const el = this.el as HTMLElement;
      const configStr = el.dataset.config;
      if (!configStr) return;

      const newConfig: MapConfig = JSON.parse(configStr);
      const oldConfig: MapConfig = state.config;
      const interactive = newConfig.interactive !== false;
      const attribution = newConfig.attributionControl !== false;
      const cameraFields = cameraSetByServer(state, newConfig, oldConfig);
      const setsCentre = cameraFields.includes('center') || newBounds(newConfig, oldConfig);
      const setsCamera = cameraFields.length > 0 || setsCentre;
      const followChanged = changed(newConfig, oldConfig, 'follow');
      // Stored first: components the steps below set going (the style
      // change's own events) must not see this config as still to come.
      state.config = keepingCamera(newConfig, oldConfig);
      state.rawConfig = configStr;

      // Each step applies only what changed. A camera the server sets ends
      // the opening flight first, and puts the map at its destination, so
      // that the new values apply to where the map would be without `fly`
      // (#56); `fly` itself is read at mount only. The limits go next, so
      // that a camera inside a new range is not cut to the old one, and the
      // bounds after the camera: they win over a centre or zoom of the same
      // update, as they do when the map is created. A step MapLibre refuses
      // (a minimum above the maximum, say) is logged and does not stop the
      // rest. A new `follow` goes on after the camera, so that it wins over a
      // centre of the same update; a centre or bounds the LiveView sets
      // otherwise end following (#139). A zoom, bearing or pitch keeps it.
      const steps: (() => void)[] = [
        () => {
          if (setsCamera) state.flight?.abandon();
        },
        () => {
          if (followChanged) state.follow?.follow(null);
          else if (setsCentre) state.follow?.end('command');
        },
        () => applyLimits(state.map, newConfig, oldConfig),
        () => applyCamera(state, newConfig, cameraFields),
        () => applyBounds(state.map, newConfig, oldConfig),
        // Both configs come from JSON.parse, so a style object is a new
        // object on every update: compare by value, or every update
        // re-applies it and the style diff drops what components added (#16).
        // Components hold their changes until the new style is in place (#51).
        () => {
          if (!isEqual(newConfig.style, oldConfig.style)) changeStyle(state.map, newConfig.style as any);
        },
        // After the style: a style change there has already asked for the
        // new projection, which it reads from `state.config` (#68); asking
        // again sets nothing twice.
        () => {
          if (changed(newConfig, oldConfig, 'projection')) state.projection?.update();
        },
        () => {
          if (interactive !== (oldConfig.interactive !== false)) setInteractive(state.map, interactive);
        },
        () => {
          if (attribution !== (oldConfig.attributionControl !== false)) setAttribution(state, newConfig.id, attribution);
        },
        () => {
          if (followChanged) state.follow?.follow(newConfig.follow);
        },
        () => requestDebug(state, newConfig.debug === true)
      ];
      for (const step of steps) {
        try {
          step();
        } catch (error) {
          console.error('[MaplibreX] Error updating map:', error);
        }
      }
    } catch (error) {
      console.error('[MaplibreX] Error updating map:', error);
    }
  },

  destroyed(this: any) {
    const state: MapHookState | undefined = (this as any)._maplibrex;
    if (!state) return;

    try {
      const mapId = state.config.id;

      // No opening flight from now on, and none of its listeners left (#56),
      // nor a projection still waiting for the style (#68), nor a curtain
      // still waiting to lift (#57)
      state.flight?.end();
      state.projection?.destroy();
      state.curtain?.destroy();
      // Nor a camera following a marker, which tells nothing (#139)
      state.follow?.destroy();
      // An <.attribution_control> waiting for the map's own to go has
      // nothing left to wait for.
      setAttribution(state, mapId, false);
      // A removed map asks for no debug output (#21).
      requestDebug(state, false);

      // Tear down the event dispatcher
      state.dispatcher.cleanup();

      // Unregister the map, then remove it: what follows the map id finds it
      // gone as the map fires `remove`, and moves to the map registered in
      // its place, if any. That map stays registered: LiveView mounts an
      // element that replaces this one under the same id before it destroys
      // this one (#82).
      MapManager.unregister(mapId, state.map);
      if (state.map && typeof state.map.remove === 'function') {
        state.map.remove();
      }

      logger.debug(`[MaplibreX] Map "${mapId}" destroyed`);

    } catch (error) {
      console.error('[MaplibreX] Error destroying map:', error);
    }
  },

  disconnected(this: any) {
    // Temporary disconnect, e.g. during live navigation
    logger.debug('[MaplibreX] Map disconnected (temporary)');
  },

  reconnected(this: any) {
    // Reconnected after a temporary disconnect
    const state: MapHookState | undefined = (this as any)._maplibrex;
    if (state && state.map) {
      // Resize in case the container changed size while disconnected
      state.map.resize();
      logger.debug('[MaplibreX] Map reconnected');
    }
  }
};
