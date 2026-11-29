/**
 * ManagedTerrain - the 3D terrain a terrain component keeps on a map for as
 * long as it lives
 *
 * The terrain counterpart of ManagedLayer (core/managed-layer.ts), on the same
 * ManagedItem base (core/managed-item.ts). The component describes the
 * terrain it wants (a raster-dem source and an exaggeration) and this class
 * keeps the map in line with it:
 *
 * - it waits for the map to be registered (`MapManager.whenReady`, #17) and
 *   for its style to accept changes (`whenStyleReady`, #12);
 * - it waits for the DEM source and enables the terrain once the source is on
 *   the map, in whatever order the two were mounted and however late the
 *   source comes (#5), with one console warning per missing source (none for
 *   a source a source component is about to add);
 * - `update()` applies a new source or exaggeration whenever it comes; while a
 *   new source is not there yet, the terrain set before stays;
 * - it sets the terrain on the map rendered again under its map id after its
 *   map is removed (#82; see ManagedItem), as currently desired, without a
 *   second `onFirstEnable`;
 * - it turns the terrain back on, as currently desired, after a style change
 *   turns it off (#4). MapLibre turns terrain off on every style change: a
 *   full rebuild loads the new style's terrain (usually none), and a diffing
 *   `setStyle` while terrain is on fails, with a warning, and falls back to
 *   a full rebuild (see core/style-change.ts). So before each style change
 *   the map hook makes, it takes the terrain it set off itself
 *   (`beforeStyleChanges`, #78): MapLibre diffs the new style in, and the
 *   terrain is set again once the change has settled and the DEM source is
 *   back. Removed meanwhile, it leaves the terrain off and reports it off;
 * - `destroy()` turns the terrain off if it is still the one this class set,
 *   and drops every listener and pending wait. A terrain this class did not
 *   set stays on (#46): one that was already on with the desired settings at
 *   mount, or one with the same settings that a style change loaded. While
 *   the map loads a style rebuilt from scratch, MapLibre refuses
 *   `setTerrain`, and the load takes the terrain off itself: `destroy()`
 *   leaves it to the load, and reports the terrain off all the same (#60);
 * - while the map hook changes the style (#51), an update waits until the new
 *   style is in place, and the terrain is set once, then. `destroy()` does
 *   not wait: with the terrain off, MapLibre draws a style still loading
 *   without throwing;
 * - a terrain control decides the terrain of the map it is on (#19): while
 *   one is there (`claimTerrain`), a terrain created with
 *   `standsByForControls` (the `<.terrain>` component's) stands by: it turns
 *   off the terrain it set, if it is still on, and sets none, until the last
 *   terrain control leaves the map; then it sets its terrain again.
 *
 * Style changes are detected through `styledata` and the arrival of the DEM
 * source through that source's `sourcedata`. Both fire often, so reconciling
 * is idempotent and, in its common case (the terrain is on), costs one
 * `getTerrain()` call.
 */

import type { Map, TerrainSpecification } from 'maplibre-gl';

import { logger } from './logger';
import { ManagedItem, isEqual } from './managed-item';
import { ManagedSource } from './managed-source';
import { beforeStyleChanges } from './style-change';
import { isStyleReady } from './style-ready';

/** The terrain a component wants on the map. */
export interface DesiredTerrain {
  /** The id of the raster-dem source to take elevations from. */
  source: string;
  exaggeration: number;
}

export interface ManagedTerrainOptions {
  /** Called once, the first time the terrain is actually on, with the terrain set. */
  onFirstEnable?: (terrain: DesiredTerrain) => void;
  /** Called when MapLibre throws while the terrain is set. */
  onError?: (error: unknown) => void;
  /** Stand by while a terrain control is on the map (see `claimTerrain`). */
  standsByForControls?: boolean;
}

/** How many terrain controls are on each map (#19). */
const controlsOn = new WeakMap<Map, number>();

/** The terrains that stand by while a terrain control is on their map. */
const standingBy = new WeakMap<Map, Set<ManagedTerrain>>();

/**
 * Note that a terrain control is on `map`: until the returned function is
 * called, every terrain on it created with `standsByForControls` stands by
 * (see the module comment). Idempotent release.
 */
export function claimTerrain(map: Map): () => void {
  const count = controlsOn.get(map) ?? 0;
  controlsOn.set(map, count + 1);
  if (count === 0) controlsChanged(map);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (controlsOn.get(map) ?? 1) - 1;
    controlsOn.set(map, left);
    if (left === 0) controlsChanged(map);
  };
}

function controlsChanged(map: Map): void {
  for (const terrain of [...(standingBy.get(map) ?? [])]) terrain.reconsider();
}

export class ManagedTerrain extends ManagedItem {
  private desired: DesiredTerrain;
  /** `onFirstEnable` has run. */
  private wasEnabled = false;
  /**
   * The terrain object this class last gave `setTerrain`, which `destroy()`
   * turns off if it is still the map's. MapLibre keeps that very object as its
   * terrain options (`getTerrain()`), and a style change that loads a terrain
   * of its own sets another one, even with the same settings (#46).
   */
  private applied?: TerrainSpecification;
  /**
   * MapLibre threw on the last attempt, or did not set the terrain. Retrying
   * on every map event would only repeat that, so the next attempt waits for
   * a new desired state.
   */
  private refused = false;
  /** The missing source already warned about, so each is reported once. */
  private warnedSource?: string;
  /**
   * The terrain this class set is off only because a style change in
   * progress took it off (#78): it is set again on the reconcile that
   * follows the change.
   */
  private takenOff = false;
  /** Stops taking the terrain off before each style change. */
  private stopPreparing?: () => void;

  /**
   * Start keeping `desired` as the terrain of map `mapId`: it is set as soon
   * as the map is registered, its style accepts it and the source is there.
   */
  constructor(
    mapId: string,
    desired: DesiredTerrain,
    private readonly options: ManagedTerrainOptions = {}
  ) {
    super(mapId, 'terrain', ['styledata', 'sourcedata']);
    this.desired = desired;
    this.start();
  }

  /** Whether the terrain has been on at least once (`onFirstEnable` has run). */
  get enabled(): boolean {
    return this.wasEnabled;
  }

  /** A terrain control came onto the map, or the last one left it: stand by, or set the terrain again. */
  reconsider(): void {
    if (this.destroyed) return;
    this.refused = false;
    this.whenStyleSettles(() => this.reconcile());
  }

  /**
   * Make `desired` the terrain wanted; it is set now if the map, its style and
   * the source allow it, or, while the map hook changes the style, once the
   * new style is in place (#51).
   */
  update(desired: DesiredTerrain): void {
    if (this.destroyed || isEqual(this.desired, desired)) return;
    this.desired = desired;
    this.refused = false;
    this.whenStyleSettles(() => this.reconcile());
  }

  /**
   * Stop keeping the terrain: cancel every pending wait, detach every
   * listener and turn the terrain off if it is still the one this class set.
   * Idempotent.
   *
   * @param mapRemoved the map was removed (`Map.remove()`), and may still
   *   be registered, as while its `remove` event fires: it is left as it is,
   *   its style being gone
   * @returns whether it turned the terrain off
   */
  destroy(mapRemoved = false): boolean {
    if (this.destroyed) return false;
    this.destroyed = true;
    this.stopWatching();
    this.stopPreparing?.();
    this.stopPreparing = undefined;

    const map = this.map;
    if (map) standingBy.get(map)?.delete(this);
    // A map removed by its own hook first has no style left to change.
    if (mapRemoved || !map || !this.isRegistered(map) || !this.applied) return false;
    // Off for the style change in progress, it stays off (#78).
    if (this.takenOff) {
      logger.debug(`[MaplibreX] Terrain on map "${this.mapId}" disabled`);
      return true;
    }
    if (map.getTerrain() !== this.applied) return false;
    // A style rebuilt from scratch that is still loading takes the terrain
    // off when it loads (`Style._load` sets the new style's terrain, usually
    // none), and MapLibre refuses `setTerrain` until then (#60).
    if (isStyleReady(map)) map.setTerrain(null);
    logger.debug(`[MaplibreX] Terrain on map "${this.mapId}" disabled`);
    return true;
  }

  protected attach(map: Map): void {
    if (this.options.standsByForControls) {
      let terrains = standingBy.get(map);
      if (!terrains) {
        terrains = new Set();
        standingBy.set(map, terrains);
      }
      terrains.add(this);
    }
    this.stopPreparing = beforeStyleChanges(map, () => this.takeOffForStyleChange(map));
    super.attach(map);
  }

  /** The map was removed (#82): the terrain set on it went with it; set it again on the next map. */
  protected mapRemoved(map: Map): void {
    standingBy.get(map)?.delete(this);
    this.stopPreparing?.();
    this.stopPreparing = undefined;
    this.applied = undefined;
    this.takenOff = false;
    this.refused = false;
  }

  /**
   * The map hook is about to change the style (#78): take off the terrain
   * this class set, if it is still on, so that MapLibre diffs the new style
   * in instead of rebuilding it, and set it again once the change has
   * settled. A style still loading cannot take `setTerrain`: the terrain
   * stays, and MapLibre does what it does with it.
   */
  private takeOffForStyleChange(map: Map): void {
    if (this.destroyed || !this.applied || map.getTerrain() !== this.applied || !isStyleReady(map)) return;
    map.setTerrain(null);
    this.takenOff = true;
    logger.debug(`[MaplibreX] Terrain on map "${this.mapId}" off until the new style is in place`);
    this.reconcileOnceSettled(false);
  }

  /** Only the `sourcedata` of the DEM source can let the terrain be set. */
  protected reactsTo(type: string, event: unknown): boolean {
    return type !== 'sourcedata' || (event as { sourceId?: unknown } | undefined)?.sourceId === this.desired.source;
  }

  /** Bring the map in line with the desired terrain: set it if it is not on and can be set. */
  protected reconcile(): void {
    const map = this.map;
    if (!map || this.destroyed) return;
    // Reconciles wait while a style change is in progress: this one follows
    // it, and sets the terrain again if it can.
    this.takenOff = false;

    try {
      if (this.options.standsByForControls && (controlsOn.get(map) ?? 0) > 0) {
        this.standBy(map);
        return;
      }
      if (isOn(map, this.desired) || this.refused) return;
      if (!isStyleReady(map)) {
        this.waitForStyle(map);
        return;
      }
      if (!map.getSource(this.desired.source)) {
        this.warnMissingSource(map, this.desired.source);
        return;
      }
      this.enable(map);
    } catch (error) {
      this.refused = true;
      console.error(`[MaplibreX] Error enabling terrain on map "${this.mapId}":`, error);
      this.options.onError?.(error);
    }
  }

  /** Turn off the terrain this class set, if it is still the map's, and set none. */
  private standBy(map: Map): void {
    if (!this.applied || map.getTerrain() !== this.applied) return;
    this.applied = undefined;
    map.setTerrain(null);
    logger.debug(`[MaplibreX] Terrain on map "${this.mapId}" stands by for a terrain control`);
  }

  private enable(map: Map): void {
    const terrain = { ...this.desired };
    const options: TerrainSpecification = { source: terrain.source, exaggeration: terrain.exaggeration };
    map.setTerrain(options);
    if (!isOn(map, terrain)) {
      this.refused = true;
      return;
    }
    this.applied = options;
    logger.debug(`[MaplibreX] Terrain enabled with source "${terrain.source}" and exaggeration ${terrain.exaggeration}`);

    if (!this.wasEnabled) {
      this.wasEnabled = true;
      this.options.onFirstEnable?.(terrain);
    }
  }

  /** One warning per missing source, unless a source component is about to add it. */
  private warnMissingSource(map: Map, source: string): void {
    if (this.warnedSource === source || ManagedSource.isManaged(map, this.mapId, source)) return;
    this.warnedSource = source;
    console.warn(
      `[MaplibreX] Source "${source}" not found for terrain on map "${this.mapId}". ` +
        'Terrain will be enabled when the source is available.'
    );
  }
}

/** Whether `terrain` is the map's terrain now. A terrain without an exaggeration has MapLibre's default, 1. */
function isOn(map: Map, terrain: DesiredTerrain): boolean {
  const current = map.getTerrain();
  return current?.source === terrain.source && (current.exaggeration ?? 1) === terrain.exaggeration;
}
