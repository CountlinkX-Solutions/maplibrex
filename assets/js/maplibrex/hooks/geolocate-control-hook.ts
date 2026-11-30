/**
 * GeolocateControlHook - Hook for the GeolocateControl component
 *
 * Keeps MapLibre's geolocate control, which finds the user's location and
 * can track it, on the map, through the shared control lifecycle
 * (hooks/map-control-hook.ts):
 *
 * - MapLibre reads `trackUserLocation`, `showAccuracyCircle` and
 *   `showUserLocation` only when it creates the control, so a new
 *   `track_user_location`, `show_accuracy_circle` or `show_user_location`
 *   replaces the control, in the same place. A control that was following
 *   the user goes on following: its replacement starts tracking as soon as
 *   MapLibre has set it up, and the LiveView hears nothing of the swap. One
 *   that stops tracking because of the change (no more
 *   `track_user_location`) pushes `geolocate:tracking_stopped`.
 * - MapLibre reads `fitBoundsOptions` on every position, and
 *   `positionOptions` on every position request, so new
 *   `fit_bounds_options` and `position_options` apply to the same control.
 *   One the template does not give is MapLibre's own (#76), except that the
 *   position is asked for with high accuracy, as it always was: the control
 *   is created without the two, and what MapLibre fills in is kept for the
 *   control. `fit_bounds_options` replace MapLibre's, as MapLibre takes
 *   them; `position_options` override the defaults key by key, so that a
 *   `timeout` alone keeps high accuracy, and `enableHighAccuracy: false`
 *   alone keeps MapLibre's 6 second `timeout`.
 * - A new `position` moves the control, tracking and all.
 * - A control that leaves the map, removed or replaced, takes its accuracy
 *   circle with it, which MapLibre leaves behind for a control created with
 *   `showAccuracyCircle: false` (see `removeAccuracyCircle`).
 * - `show_user_heading` is not passed to MapLibre (#40): MapLibre GL JS 5
 *   and 6 draw no heading. It used to be passed as `showUserLocation`, which
 *   is the location dot, so `false` hid the dot.
 *
 * Events pushed to the server (through `push`, core/push.ts: only those the
 * component's `events` list names, or all with `"all"`), all from the control's
 * own events:
 * - `geolocate:location_found`, with `coords`, for every position MapLibre
 *   locates (`geolocate`);
 * - `geolocate:user_location_updated`, with the same `coords`, for every
 *   position while the control tracks the user (`track_user_location`),
 *   whether the camera follows or the user has moved the map away (#40: it
 *   reported the map's centre on every `moveend` the camera made while it
 *   followed, and a pan by hand);
 * - `geolocate:tracking_started` and `geolocate:tracking_stopped`
 *   (`trackuserlocationstart`, `trackuserlocationend`);
 * - `geolocate:location_error`, with `code` and `message` (`error`).
 *
 * maplibre-gl 6 copies a position or an error onto the control's event with
 * `Object.entries`, which misses a browser's `coords`, `timestamp`, `code`
 * and `message`: they are on the prototype (#91). Where the event has none,
 * they are taken from the control's private callbacks (see `hold`).
 */

// maplibre-gl v6 is ESM-only and no longer has a default export.
import * as maplibregl from 'maplibre-gl';
import type { ManagedControlConfig } from '../core/managed-control';
import { isEqual } from '../core/managed-item';
import { logger } from '../core/logger';
import { push } from '../core/push';
import { createControlHook } from './map-control-hook';

interface GeolocateControlConfig extends ManagedControlConfig {
  trackUserLocation: boolean;
  showAccuracyCircle: boolean;
  /** Read by nothing: MapLibre draws no heading (#40). */
  showUserHeading?: boolean;
  /** Left out by a component rendered before 0.3.0: the dot is shown, MapLibre's default. */
  showUserLocation?: boolean;
  /** Left out when the template gives none: MapLibre's own apply (#76). */
  fitBoundsOptions?: maplibregl.FitBoundsOptions;
  /** Left out when the template gives none: the defaults apply (#76). */
  positionOptions?: PositionOptions;
}

/**
 * The position options of a control, under those the template gives and
 * over MapLibre's (#76): high accuracy, which the control has always asked
 * for (MapLibre's own default is off).
 */
const POSITION_DEFAULTS: PositionOptions = { enableHighAccuracy: true };

type Control = maplibregl.GeolocateControl;

/** MapLibre's own `fitBoundsOptions` and `positionOptions`, as it filled them in for each control. */
const maplibreDefaults = new WeakMap<Control, { fitBoundsOptions?: maplibregl.FitBoundsOptions; positionOptions?: PositionOptions }>();

/**
 * Give `control` the `fitBoundsOptions` of `config`, or MapLibre's own, and
 * its `positionOptions` key by key over `POSITION_DEFAULTS` over MapLibre's
 * own (#76). MapLibre reads both when it uses them, so setting them on the
 * control's options is the same as creating it with them.
 */
function applyLiveOptions(control: Control, config: GeolocateControlConfig): void {
  const defaults = maplibreDefaults.get(control) ?? {};
  control.options.fitBoundsOptions = config.fitBoundsOptions ?? defaults.fitBoundsOptions;
  control.options.positionOptions = { ...defaults.positionOptions, ...POSITION_DEFAULTS, ...config.positionOptions };
}

/** The controls following the user: tracking, between `trackuserlocationstart` and `trackuserlocationend`. */
const following = new WeakSet<Control>();
/** Replacements resuming what the control they replaced was doing: their first `trackuserlocationstart` is no news. */
const resuming = new WeakSet<Control>();
/** Stops waiting for a replacement to be set up. */
const setUpWaits = new WeakMap<Control, () => void>();

/**
 * Call `callback` once MapLibre has set up the geolocate control whose
 * element is `element`: it builds the control's button disabled and enables
 * it a moment later, once it knows the browser lets the page locate the user
 * (`checkGeolocationSupport`), in the same step that lets `trigger()` work.
 * A button that stays disabled (the user denied the permission) never calls
 * back.
 *
 * @returns a function that stops waiting
 */
function whenSetUp(element: HTMLElement, callback: () => void): () => void {
  const ready = () => {
    const button = element.querySelector<HTMLButtonElement>('.maplibregl-ctrl-geolocate');
    return button !== null && !button.disabled;
  };
  if (ready()) {
    callback();
    return () => {};
  }
  const observer = new MutationObserver(() => {
    if (!ready()) return;
    observer.disconnect();
    callback();
  });
  observer.observe(element, { attributes: true, attributeFilter: ['disabled'], childList: true, subtree: true });
  return () => observer.disconnect();
}

/**
 * Take the accuracy circle of `control`, about to leave its map, off the
 * map. MapLibre GL JS 5 and 6 create the circle with the location dot and
 * place it with every position, whatever `showAccuracyCircle`, but their
 * `onRemove` takes it away only when that option is true: a control created
 * with `show_accuracy_circle={false}` would leave an element on the map,
 * still following the map's moves, each time it is removed or replaced.
 * The circle is a private field, absent without `showUserLocation` (and
 * maybe in a later MapLibre); removing it twice does nothing.
 */
function removeAccuracyCircle(control: Control): void {
  const circle = (control as unknown as { _accuracyCircleMarker?: { remove?: () => unknown } })._accuracyCircleMarker;
  if (typeof circle?.remove === 'function') circle.remove();
}

/**
 * Hold what the browser hands `control`'s private `name` callback in
 * `held.current` while the callback runs (#91). MapLibre GL JS 5 and 6 give
 * the browser's geolocation calls `_onSuccess` and `_onError`, read when
 * `trigger()` makes the call, and those fire the control's `geolocate`,
 * `outofmaxbounds` or `error` event before they return. A control without
 * the callback (a later MapLibre) is left as it is.
 *
 * @returns a function that puts the control's own callback back
 */
function hold(control: Control, name: '_onSuccess' | '_onError', held: { current?: any }): () => void {
  const callbacks = control as unknown as Record<string, unknown>;
  const callback = callbacks[name];
  if (typeof callback !== 'function') return () => {};
  const holding = (value: unknown) => {
    held.current = value;
    try {
      return callback.call(control, value);
    } finally {
      held.current = undefined;
    }
  };
  callbacks[name] = holding;
  return () => {
    if (callbacks[name] === holding) callbacks[name] = callback;
  };
}

export const GeolocateControlHook = createControlHook<GeolocateControlConfig, Control>({
  name: 'geolocate control',
  defaultPosition: 'top-right',
  behaviour: (hook) => ({
    create: (config) => {
      // Created without fitBoundsOptions and positionOptions, so that
      // MapLibre fills in its own, which `applyLiveOptions` falls back to.
      const control = new maplibregl.GeolocateControl({
        trackUserLocation: config.trackUserLocation,
        showAccuracyCircle: config.showAccuracyCircle,
        // MapLibre copies an undefined option over its default.
        showUserLocation: config.showUserLocation !== false
      });
      maplibreDefaults.set(control, {
        fitBoundsOptions: control.options.fitBoundsOptions,
        positionOptions: control.options.positionOptions
      });
      applyLiveOptions(control, config);
      return control;
    },
    replaceOn: ['trackUserLocation', 'showAccuracyCircle', 'showUserLocation'],

    update(control, next, prev) {
      if (!isEqual(next.fitBoundsOptions, prev.fitBoundsOptions) || !isEqual(next.positionOptions, prev.positionOptions)) {
        applyLiveOptions(control, next);
      }
    },

    listen(control, config) {
      // The position and the error: the event's on maplibre-gl 5, the ones
      // the control's callbacks were handed on 6 (#91).
      const position: { current?: GeolocationPosition } = {};
      const error: { current?: GeolocationPositionError } = {};
      const release = [hold(control, '_onSuccess', position), hold(control, '_onError', error)];
      let warned = false;
      const unreadable = (type: string, what: string) => {
        if (warned) return;
        warned = true;
        logger.warn(
          `[MaplibreX] Geolocate control "${config.id}": MapLibre's "${type}" event carries no ${what}, and the control's callbacks held none: not pushed (warned once, #91)`
        );
      };

      const handlers: Record<string, (event: any) => void> = {
        geolocate: (e) => {
          const located = e?.coords ? e : position.current;
          if (!located?.coords) return unreadable('geolocate', 'position');
          const coords = {
            latitude: located.coords.latitude,
            longitude: located.coords.longitude,
            accuracy: located.coords.accuracy,
            altitude: located.coords.altitude,
            altitudeAccuracy: located.coords.altitudeAccuracy,
            heading: located.coords.heading,
            speed: located.coords.speed,
            timestamp: located.timestamp
          };
          push(hook, 'geolocate:location_found', { coords });
          if (control.options.trackUserLocation) push(hook, 'geolocate:user_location_updated', { coords });
          logger.debug(`[MaplibreX] Geolocate control "${config.id}": Location found`, coords);
        },
        trackuserlocationstart: () => {
          following.add(control);
          if (resuming.delete(control)) return;
          push(hook, 'geolocate:tracking_started', {});
          logger.debug(`[MaplibreX] Geolocate control "${config.id}": Tracking started`);
        },
        trackuserlocationend: () => {
          following.delete(control);
          push(hook, 'geolocate:tracking_stopped', {});
          logger.debug(`[MaplibreX] Geolocate control "${config.id}": Tracking stopped`);
        },
        error: (e) => {
          const failed = e?.code !== undefined ? e : error.current;
          if (failed?.code === undefined) return unreadable('error', 'error');
          const payload = { code: failed.code, message: failed.message };
          push(hook, 'geolocate:location_error', payload);
          console.error(`[MaplibreX] Geolocate control "${config.id}": Error`, payload);
        }
      };
      for (const [type, handler] of Object.entries(handlers)) control.on(type as never, handler);
      return () => {
        for (const [type, handler] of Object.entries(handlers)) control.off(type as never, handler);
        release.forEach((put) => put());
        setUpWaits.get(control)?.();
        setUpWaits.delete(control);
        removeAccuracyCircle(control);
      };
    },

    handOver(from, to, { element }) {
      if (!following.has(from)) return;
      following.delete(from);
      if (!to.options.trackUserLocation) {
        push(hook, 'geolocate:tracking_stopped', {});
        return;
      }
      resuming.add(to);
      setUpWaits.set(
        to,
        whenSetUp(element, () => {
          setUpWaits.delete(to);
          if (!to.trigger()) resuming.delete(to);
        })
      );
    }
  })
});
