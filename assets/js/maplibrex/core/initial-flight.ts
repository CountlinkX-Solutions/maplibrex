/**
 * initial-flight - the opening camera flight of a `<.map fly>` (#56)
 *
 * A map with `fly` opens far out, at its starting camera (`fly.from`), and on
 * its first `idle`, once its first render is complete, flies to the camera it
 * would have opened at without `fly`. MapHook creates the map exactly as it
 * does without `fly`, so MapLibre itself works that camera out: the centre
 * and zoom, or the configured defaults the component sends (#25), or the fit
 * of `bounds`, kept within the limits and max bounds. `prepare()` reads it
 * back as the destination, then jumps the map to the starting camera before
 * MapHook attaches the listeners that report the camera to the LiveView, so
 * the LiveView never hears of the starting camera. The flight ends with one
 * `map:moved` where the map lands, like any move.
 *
 * The flight runs once per mount, and gives way to everyone else:
 *
 * - With prefers-reduced-motion, the map does not fly: it opens at its
 *   destination, as without `fly`. (MapLibre's own fallback, which turns a
 *   flyTo that is not `essential` into a jump, would show the starting camera
 *   until the first idle. `essential` is never set.)
 * - Before the flight starts, a gesture (a `movestart` with an original
 *   event) or a camera command (MapHook calls `end()`) leaves the map where
 *   it is put: no flight. A resize, which MapLibre reports as a move too,
 *   does not count.
 * - During the flight, a gesture or a command stops it, as MapLibre stops any
 *   camera animation for them; it does not resume.
 * - A camera the LiveView sets, before or during the flight, wins (MapHook
 *   calls `abandon()`): the map jumps to its destination, with no flight, and
 *   MapHook applies the new values on top, so that it ends where it would
 *   have without `fly`. A re-render that changes something else, or that
 *   renders back a camera the map reported, changes nothing (#49), and
 *   neither does one that renders the same camera again with float noise
 *   or rounded as `map:moved` rounds it: the camera a map replaced by this
 *   one reported, say (#67).
 * - A map removed before or during the flight drops its listeners (MapHook
 *   calls `end()`).
 * - Over a map with a loading curtain (#57), the flight waits for the
 *   curtain to be gone (`hold()`), so that the visitor sees it from its
 *   start: it then starts on the first idle, or at once when that has
 *   passed. Without a curtain nothing holds it, and it starts on the first
 *   idle.
 *
 * A map that has no camera to fly to (no centre, zoom or bounds, given or
 * configured) opens at the camera of its style; MapLibre only applies that
 * camera to a map nobody has moved, so such a map does not fly either.
 */

import type { FlyToOptions, Map as MapLibreMap } from 'maplibre-gl';
import type { FlightConfig, MapConfig } from '../types';
import { type Camera, cameraOf } from './camera-reports';
import { logger } from './logger';

/** Whether the user asked the browser for less motion. */
export function prefersReducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Whether the map has a camera of its own, or a configured one, to fly to. */
function hasDestination(config: MapConfig): boolean {
  return [config.center, config.defaultCenter, config.zoom, config.defaultZoom, config.bounds].some(
    (value) => value !== undefined && value !== null
  );
}

export class InitialFlight {
  private stage: 'waiting' | 'flying' | 'over' = 'waiting';
  /** The map has had its first idle. */
  private idled = false;
  /** Something the visitor must see go first holds the flight back; see `hold()`. */
  private held = false;

  private readonly onIdle = () => {
    this.map.off('idle', this.onIdle);
    this.idled = true;
    this.fly();
  };
  private readonly onMoveStart = (event?: { originalEvent?: unknown }) => {
    if (event?.originalEvent) this.end();
  };
  private readonly onFlightEnd = () => this.end();

  private constructor(
    private readonly map: MapLibreMap,
    private readonly destination: Camera,
    private readonly options: FlightConfig
  ) {}

  /**
   * The flight of `map`, just created from `config`, when its config asks
   * for one and it can fly: `map` is now at the starting camera, waiting for
   * its first idle. Call it before attaching any listener that reports the
   * camera.
   */
  static prepare(map: MapLibreMap, config: MapConfig): InitialFlight | undefined {
    const options = config.fly;
    if (!options || prefersReducedMotion()) return undefined;
    if (!hasDestination(config)) {
      logger.warn(
        `[MaplibreX] Map "${config.id}" does not fly: it has no center, zoom or bounds to fly to, ` +
          'and default_center and default_zoom are not configured, so it opens at the camera of its style.'
      );
      return undefined;
    }

    const flight = new InitialFlight(map, cameraOf(map), options);
    try {
      map.jumpTo(options.from);
    } catch (error) {
      logger.error(`[MaplibreX] Map "${config.id}" cannot start from its fly starting camera:`, error);
      map.jumpTo(flight.destination);
      return undefined;
    }
    map.on('idle', flight.onIdle);
    map.on('movestart', flight.onMoveStart);
    return flight;
  }

  /** Whether the flight is still to come or under way. */
  get active(): boolean {
    return this.stage !== 'over';
  }

  /**
   * Hold the flight back until the returned function is called: the loading
   * curtain (#57) holds it until it is gone, so that the visitor sees the
   * flight from its start. The flight then starts on the first idle, or at
   * once when that has passed. A gesture or command before it starts still
   * keeps it from starting.
   */
  hold(): () => void {
    this.held = true;
    return () => {
      this.held = false;
      this.fly();
    };
  }

  /**
   * No flight from now on. A flight under way is not stopped here: the
   * gesture or command that ends it stops it, as MapLibre stops any animation.
   */
  end(): void {
    if (this.stage === 'over') return;
    this.stage = 'over';
    this.map.off('idle', this.onIdle);
    this.map.off('movestart', this.onMoveStart);
    this.map.off('moveend', this.onFlightEnd);
  }

  /**
   * The LiveView sets a camera: no flight from now on, and the map jumps to
   * its destination (which stops a flight under way), for the new values to
   * be applied on.
   */
  abandon(): void {
    if (this.stage === 'over') return;
    this.end();
    this.map.jumpTo(this.destination);
  }

  private fly(): void {
    if (this.stage !== 'waiting' || !this.idled || this.held) return;
    this.map.off('movestart', this.onMoveStart);
    this.stage = 'flying';
    // Attached first: a flight MapLibre turns into a jump ends at once.
    this.map.on('moveend', this.onFlightEnd);

    // MapLibre ignores `speed` when `duration` is given; the component sends one or the other.
    const timing: Partial<FlyToOptions> = {};
    const { duration, speed, curve } = this.options;
    if (duration !== undefined && duration !== null) timing.duration = duration;
    if (speed !== undefined && speed !== null) timing.speed = speed;
    if (curve !== undefined && curve !== null) timing.curve = curve;
    this.map.flyTo({ ...this.destination, ...timing });
  }
}
