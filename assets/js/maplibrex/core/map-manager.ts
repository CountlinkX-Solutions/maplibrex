/**
 * MapManager - Singleton registry of live map instances
 *
 * Inspired by svelte-maplibre's Context API, this manager keeps
 * a registry of every map instance active in the application, so that
 * multiple components (markers, popups, layers) can safely reach the
 * same map.
 *
 * A map element can be rendered again under the same id (#82): by `:if`, in
 * two patches (the old map goes, then the new one comes), or by a patch that
 * replaces the element, in which LiveView mounts the new element, so its map
 * is registered, before it destroys the old one. MapHook unregisters its map
 * before removing it, and only if it is still the one registered under its
 * id (`unregister(mapId, map)`), so the registry ends up with the new map
 * either way, and a map's `remove` listeners find it unregistered.
 * Components follow the map registered under their map id through
 * `followMap`, from one map to the next.
 *
 * The registry is one for the page, even with more than one copy of this
 * module loaded (the `maplibrex` bundle and `maplibrex/map-manager`, #115):
 * see `registryState`.
 */

import type { Map } from 'maplibre-gl';
import type { MapRegistry } from '../types';

import { logger, setDebug as setGlobalDebug } from './logger';

/** Called with the map once it is registered; see `MapManager.whenReady`. */
export type MapReadyCallback = (map: Map) => void;

/**
 * Called by `followMap` with each map it follows; returns what undoes it,
 * a `MapDetach`.
 */
export type MapAttach = (map: Map) => MapDetach;

/**
 * Undoes what a `MapAttach` did to its map: `mapRemoved` is true when the
 * map was removed, false when `followMap` was stopped and the map stays.
 */
export type MapDetach = (mapRemoved: boolean) => void;

/** A pending `whenReady` request; an object so the same callback can wait twice. */
interface MapWaiter {
  callback: MapReadyCallback;
}

/** What the registry holds: the maps, and the pending `whenReady` requests. */
interface RegistryState {
  maps: MapRegistry;
  /** Pending `whenReady` requests per map id, in the order they were made. */
  waiters: globalThis.Map<string, Set<MapWaiter>>;
}

/**
 * The key of the registry's state on `globalThis`. `Symbol.for` gives every
 * copy of this module the same key, and so the same state.
 */
const REGISTRY_STATE = Symbol.for('maplibrex.MapManager.registry');

/**
 * The registry's state, one for the whole page or Node process (#115).
 *
 * This module has more than one copy at runtime: the `maplibrex` bundle,
 * whose hooks register the maps, and `maplibrex/map-manager` are two built
 * files, each bundling it, and an application that imports both gets both
 * copies, in its own bundle as in Node. Were the state a module variable,
 * `followMap` from one would never see a map registered through the other.
 * So it is kept on `globalThis` instead, made by whichever copy loads first.
 *
 * Only the state is shared: each copy runs its own code, with its own
 * logger. The state's shape is a contract between copies; one that changes
 * it needs a new key.
 */
function registryState(): RegistryState {
  const holder = globalThis as typeof globalThis & { [REGISTRY_STATE]?: RegistryState };
  return (holder[REGISTRY_STATE] ??= { maps: {}, waiters: new globalThis.Map() });
}

class MapManagerClass {
  private readonly state = registryState();

  private get maps(): MapRegistry {
    return this.state.maps;
  }

  private get waiters(): RegistryState['waiters'] {
    return this.state.waiters;
  }

  /**
   * Register a new map instance, then call every `whenReady` waiter for its id
   */
  register(mapId: string, map: Map): void {
    if (this.maps[mapId]) {
      this.log('warn', `Map with id "${mapId}" already exists. Overwriting...`);
    }

    this.maps[mapId] = map;
    this.log('info', `Map "${mapId}" registered`, { map });

    const waiters = this.waiters.get(mapId);
    if (!waiters) return;
    this.waiters.delete(mapId);
    // Iterated live: a waiter cancelled by an earlier one is skipped.
    for (const waiter of waiters) {
      waiters.delete(waiter);
      this.callReady(mapId, waiter.callback, map);
    }
  }

  /**
   * Call `callback` with the map registered under `mapId`: right away
   * (synchronously) if it is registered, otherwise once it is.
   *
   * A pending waiter stays pending until a map with that id is registered or
   * the returned function cancels it; registering, unregistering or replacing
   * other maps never calls it, and it is called at most once. `clear()`
   * discards pending waiters without calling them. A callback that throws is
   * logged and does not stop the others.
   *
   * @returns a function that cancels the waiter; a no-op once it has run
   */
  whenReady(mapId: string, callback: MapReadyCallback): () => void {
    const map = this.maps[mapId];
    if (map) {
      this.callReady(mapId, callback, map);
      return () => {};
    }

    return this.whenNextRegistered(mapId, callback);
  }

  /**
   * Call `callback` with the next map registered under `mapId`, whether or
   * not one is registered now: for a component whose map was just removed,
   * which MapHook unregisters only afterwards. Otherwise as `whenReady`.
   *
   * @returns a function that cancels the waiter; a no-op once it has run
   */
  whenNextRegistered(mapId: string, callback: MapReadyCallback): () => void {
    const waiter: MapWaiter = { callback };
    let waiters = this.waiters.get(mapId);
    if (!waiters) {
      waiters = new Set();
      this.waiters.set(mapId, waiters);
    }
    waiters.add(waiter);
    this.log('info', `Waiting for map "${mapId}" to be registered`);

    const pending = waiters;
    return () => {
      pending.delete(waiter);
      if (pending.size === 0 && this.waiters.get(mapId) === pending) {
        this.waiters.delete(mapId);
      }
    };
  }

  private callReady(mapId: string, callback: MapReadyCallback, map: Map): void {
    try {
      callback(map);
    } catch (error) {
      this.log('error', `Error in a whenReady callback for map "${mapId}"`, error);
    }
  }

  /**
   * The map registered under `mapId` now, or `undefined`, quietly: a miss
   * is an answer, not a fault, so code can ask whether a map exists yet
   * without flooding the console (#109). `getOrThrow` is the lookup that
   * complains.
   */
  get(mapId: string): Map | undefined {
    return this.maps[mapId];
  }

  /**
   * The map registered under `mapId`. With none, it warns in the console,
   * then throws: the caller needs the map, so a miss is a mistake, such as
   * a wrong id.
   */
  getOrThrow(mapId: string): Map {
    const map = this.get(mapId);

    if (!map) {
      this.log('warn', `Map with id "${mapId}" not found`);
      throw new Error(`Map with id "${mapId}" not found. Make sure the map is mounted before accessing it.`);
    }

    return map;
  }

  /**
   * Whether a map with the given id is registered
   */
  has(mapId: string): boolean {
    return mapId in this.maps;
  }

  /**
   * Remove a map from the registry. With `map`, only if it is the map
   * registered under `mapId`: a map registered in its place since (an element
   * that replaced its own, #82) stays, and so does nothing at all, quietly.
   *
   * @returns whether a map was unregistered
   */
  unregister(mapId: string, map?: Map): boolean {
    if (map !== undefined && this.maps[mapId] !== map) return false;
    if (!this.maps[mapId]) {
      this.log('warn', `Attempted to unregister non-existent map "${mapId}"`);
      return false;
    }

    delete this.maps[mapId];
    this.log('info', `Map "${mapId}" unregistered`);
    return true;
  }

  /** Whether `map` is the map registered under `mapId`. */
  isRegistered(mapId: string, map: Map): boolean {
    return this.maps[mapId] === map;
  }

  /**
   * Every registered map
   */
  getAll(): MapRegistry {
    return { ...this.maps };
  }

  /**
   * The ids of every registered map
   */
  getAllIds(): string[] {
    return Object.keys(this.maps);
  }

  /**
   * How many maps are registered
   */
  count(): number {
    return Object.keys(this.maps).length;
  }

  /**
   * Remove every map and discard every pending `whenReady` waiter without
   * calling it, those the maps' removal sets waiting included. Useful in
   * tests
   */
  clear(): void {
    const ids = this.getAllIds();
    ids.forEach(id => {
      try {
        const map = this.maps[id];
        if (map && typeof map.remove === 'function') {
          map.remove();
        }
      } catch (error) {
        this.log('error', `Error removing map "${id}"`, error);
      }
    });
    
    this.state.maps = {};
    this.waiters.clear();
    this.log('info', 'All maps cleared');
  }

  /**
   * Enable or disable debug mode
   */
  setDebug(enabled: boolean): void {
    setGlobalDebug(enabled);
  }

  /**
   * Internal logger
   */
  private log(level: 'info' | 'warn' | 'error', message: string, data?: unknown): void {
    const prefix = '[MaplibreX MapManager]';
    
    switch (level) {
      case 'info':
        logger.debug(prefix, message, data || '');
        break;
      case 'warn':
        console.warn(prefix, message, data || '');
        break;
      case 'error':
        console.error(prefix, message, data || '');
        break;
    }
  }
}

/**
 * Singleton instance
 */
export const MapManager = new MapManagerClass();

/**
 * Follow the map registered under `mapId`, from one map to the next (#3,
 * #82): call `attach` with it as soon as it is registered (right away, if it
 * is), and, when that map is removed (its `remove` event), call what
 * `attach` returned with `true`, then `attach` again with the map registered
 * under the id in its place: the one registered already, when an element
 * replaced the map's own in one patch, or else the next one registered.
 *
 * The `remove` listener goes on the map before `attach` runs, so what
 * `attach` returned hears of the removal before any listener `attach` added
 * to the map (MapLibre's popup closes itself on its map's `remove`, say).
 * A map removed while still registered (by code other than MapHook, which
 * unregisters it first) is followed by the next map registered under the id.
 *
 * @returns a function that stops following: it calls what `attach` returned
 *   with `false` (the component goes, its map stays) when attached, and stops
 *   waiting otherwise. Idempotent.
 */
export function followMap(mapId: string, attach: MapAttach): () => void {
  let stopped = false;
  let cancelWait: () => void = () => {};
  /** The map followed now; `detach` is set once `attach` has returned. */
  let current: { map: Map; onRemove: () => void; detach?: MapDetach } | undefined;

  const follow = (map: Map): void => {
    if (stopped) return;
    const onRemove = (): void => {
      // MapLibre calls every listener of an event as it stood when the event fired.
      if (current?.map !== map) return;
      const { detach } = current;
      current = undefined;
      map.off('remove', onRemove);
      // A throw here would keep the map's other `remove` listeners from running.
      try {
        detach?.(true);
      } catch (error) {
        console.error(`[MaplibreX] Error leaving removed map "${mapId}":`, error);
      }
      if (stopped) return;
      cancelWait = MapManager.isRegistered(mapId, map)
        ? MapManager.whenNextRegistered(mapId, follow)
        : MapManager.whenReady(mapId, follow);
    };
    map.on('remove', onRemove);
    const following: NonNullable<typeof current> = { map, onRemove };
    current = following;
    following.detach = attach(map);
  };

  cancelWait = MapManager.whenReady(mapId, follow);
  return () => {
    if (stopped) return;
    stopped = true;
    cancelWait();
    if (!current) return;
    const { map, detach, onRemove } = current;
    current = undefined;
    map.off('remove', onRemove);
    detach?.(false);
  };
}

/**
 * The map registered under `mapId`, or `undefined`, quietly: the same as
 * `MapManager.get`
 */
export function useMap(mapId: string): Map | undefined {
  return MapManager.get(mapId);
}

/**
 * The map registered under `mapId`; with none, a warning in the console and
 * an `Error` (see `MapManager.getOrThrow`)
 */
export function requireMap(mapId: string): Map {
  return MapManager.getOrThrow(mapId);
}
