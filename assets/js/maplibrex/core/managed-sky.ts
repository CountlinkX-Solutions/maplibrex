/**
 * ManagedSky - the sky a sky component keeps on a map for as long as it
 * lives (#14)
 *
 * MapLibre's sky is not a layer: it is a property of the style, which
 * `map.setSky()` sets and `map.getSky()` reports (maplibre-gl 5 and 6). The
 * terrain is the other such setting the components keep, and this class
 * follows ManagedTerrain (core/managed-terrain.ts) on the same ManagedItem
 * base (core/managed-item.ts):
 *
 * - it waits for the map to be registered (`MapManager.whenReady`, #17) and
 *   for its style to accept changes (`whenStyleReady`, #12): `setSky` throws
 *   "Style is not done loading." until then;
 * - `update()` sets the new sky in place, with one `setSky`;
 * - it sets the sky on the map rendered again under its map id after its map
 *   is removed (#82; see ManagedItem), as currently desired, without a second
 *   `onFirstSet`;
 * - it sets the sky again, as currently desired, after a style change takes
 *   it off. Every style change does: a style rebuilt from scratch loads the
 *   new style's sky (`Style._load`), usually none, and a diff that changes
 *   anything puts the new style's stylesheet in place, its sky, or none,
 *   with it (`Style.setState`). Unlike terrain, the sky does not keep
 *   MapLibre from diffing a style (`setSky` is one of the diff's
 *   operations), so nothing is taken off before a change;
 * - while the map hook changes the style (#51), an update waits until the new
 *   style is in place, and the sky is set once, then;
 * - `destroy()` takes the sky off (`setSky(undefined)`: no sky, as the
 *   terrain component leaves no terrain) if it is still the one this class
 *   set, and drops every listener and pending wait. A sky this class did not
 *   set stays (#46): one that already had the desired settings at mount, one
 *   with the same settings that a style change brought, or one set since by
 *   other code. While the map loads a style rebuilt from scratch, its sky
 *   went with the old style and MapLibre refuses `setSky`: `destroy()`
 *   leaves the sky to the new style, and reports it off all the same (#60).
 *
 * The component always gives every property of MapLibre's sky, so that
 * `setSky` replaces the whole sky: `Style.setSky` compares only the
 * properties it is given, and leaves those it is not given as they were
 * drawn.
 *
 * Ownership follows the object MapLibre holds for the sky (`getSky()`):
 * `Style.setSky` keeps the very object it is given, and anything else that
 * sets the sky, a style change included, puts another object there.
 *
 * Style changes are detected through `styledata`, which fires often, so
 * reconciling is idempotent and, in its common case (the sky is on), costs
 * one `getSky()` call and a comparison.
 */

import type { Map, SkySpecification } from 'maplibre-gl';

import { logger } from './logger';
import { ManagedItem, isEqual } from './managed-item';
import { isStyleReady } from './style-ready';

export interface ManagedSkyOptions {
  /** Called once, the first time this class sets the sky. */
  onFirstSet?: () => void;
}

/**
 * `undefined`, which `Style.setSky` takes as no sky (maplibre-gl 5.24.1 and
 * 6.5.0), although `Map.setSky` is typed to take a sky.
 */
const NO_SKY = undefined as unknown as SkySpecification;

export class ManagedSky extends ManagedItem {
  private desired: SkySpecification;
  /** `onFirstSet` has run. */
  private wasSet = false;
  /**
   * The sky object this class last gave `setSky`, while it may still be the
   * map's: `destroy()` takes it off if it is.
   */
  private applied?: SkySpecification;
  /**
   * MapLibre threw on the last attempt, or did not take the sky. Retrying on
   * every style event would only repeat that, so the next attempt waits for
   * a new desired sky.
   */
  private refused = false;

  /**
   * Start keeping `desired` as the sky of map `mapId`: it is set as soon as
   * the map is registered and its style accepts it.
   */
  constructor(
    mapId: string,
    desired: SkySpecification,
    private readonly options: ManagedSkyOptions = {}
  ) {
    super(mapId, 'sky', ['styledata']);
    this.desired = desired;
    this.start();
  }

  /**
   * Make `desired` the sky wanted; it is set now if the map and its style
   * allow it, or, while the map hook changes the style, once the new style is
   * in place (#51).
   */
  update(desired: SkySpecification): void {
    if (this.destroyed || isEqual(this.desired, desired)) return;
    this.desired = desired;
    this.refused = false;
    this.whenStyleSettles(() => this.reconcile());
  }

  /**
   * Stop keeping the sky: cancel every pending wait, detach every listener
   * and take the sky off if it is still the one this class set. Idempotent.
   *
   * @returns whether it took the sky off
   */
  destroy(): boolean {
    if (this.destroyed) return false;
    this.destroyed = true;
    this.stopWatching();

    const map = this.map;
    // A map removed by its own hook first has no style left to change.
    if (!map || !this.isRegistered(map) || !this.applied) return false;
    // A style rebuilt from scratch, still loading, has no sky yet and takes
    // no `setSky`; it brings its own sky when it loads (#60).
    if (!isStyleReady(map)) {
      logger.debug(`[MaplibreX] Sky on map "${this.mapId}" went with the style being replaced`);
      return true;
    }
    if (map.getSky() !== this.applied) return false;
    map.setSky(NO_SKY);
    logger.debug(`[MaplibreX] Sky on map "${this.mapId}" removed`);
    return true;
  }

  /** The map was removed (#82): the sky set on it went with it; set it again on the next map. */
  protected mapRemoved(_map: Map): void {
    this.applied = undefined;
    this.refused = false;
  }

  /** Bring the map in line with the desired sky: set it if the map's sky is another one and it can be set. */
  protected reconcile(): void {
    const map = this.map;
    if (!map || this.destroyed) return;

    try {
      if (isOn(map, this.desired)) {
        // A sky with these settings that this class did not set is not its own.
        if (map.getSky() !== this.applied) this.applied = undefined;
        return;
      }
      if (this.refused) return;
      if (!isStyleReady(map)) {
        this.waitForStyle(map);
        return;
      }
      this.set(map);
    } catch (error) {
      this.refused = true;
      console.error(`[MaplibreX] Error setting the sky on map "${this.mapId}":`, error);
    }
  }

  private set(map: Map): void {
    const sky = { ...this.desired };
    map.setSky(sky);
    if (map.getSky() !== sky) {
      this.refused = true;
      return;
    }
    this.applied = sky;
    logger.debug(`[MaplibreX] Sky set on map "${this.mapId}"`);

    if (!this.wasSet) {
      this.wasSet = true;
      this.options.onFirstSet?.();
    }
  }
}

/**
 * Whether the map's sky has the desired settings now: each property of
 * `desired` has its value, which is when `Style.setSky` would change
 * nothing.
 */
function isOn(map: Map, desired: SkySpecification): boolean {
  const current = map.getSky() as Record<string, unknown> | undefined;
  if (!current) return false;
  return Object.entries(desired).every(([key, value]) => isEqual(current[key], value));
}
