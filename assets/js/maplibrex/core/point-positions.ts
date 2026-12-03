/**
 * Where the point features of each GeoJSON layer are drawn, for the rest of
 * the library (#140)
 *
 * GeoJSONLayerHook publishes here each layer it keeps, by the map's id and
 * the layer's, and says which of its features may be drawn somewhere else:
 * new data, a `layer:update_data` push, each frame of a move with
 * `transition` (#138), the end of a move. Other code of the library, such
 * as a trail that follows the points of a layer (#140), asks where they are
 * drawn now and listens for their moves without knowing about the hook,
 * as core/marker-positions.ts does for a marker. Internal: the bundle
 * exports none of it.
 *
 * A position is that of a Point feature with an id of its own (the ids the
 * layer's FeatureWriter finds its features by), where it is drawn: on its
 * way during a move. Other features have none. Each change also says
 * whether points of the layer are still on their way, so that a trail
 * writes its line as the layer writes its points while they move (#185).
 *
 * Where MapLibre shows a point (#172). The positions above are those the
 * layer gives its source, which MapLibre draws only once its worker is done
 * with them and the source's tiles have loaded again; until then the screen
 * shows the write before. A camera that keeps a point at the centre follows
 * the point as shown instead (`pointShown`, `onPointShown`), one feature at
 * a time. The publisher tells which features MapLibre shows anew (`shown`),
 * and keeps track of what MapLibre shows only while someone listens
 * (`watchShown`).
 */

import type { FeatureId } from './feature-diff';
import type { Position } from './movement';

/** Where the publisher's features are: the ids of its features, and the position of each Point among them. */
export interface PointSource {
  ids(): Iterable<FeatureId>;
  /** Where the feature `id` is drawn, for a Point; undefined for any other feature, or one the layer does not have. */
  position(id: FeatureId): Position | undefined;
  /** Whether points are on their way now, in moves with `transition` (#185). None: never. */
  moving?(): boolean;
  /**
   * Where MapLibre shows the feature `id` now, for a Point: its position in
   * the last write MapLibre has drawn (#172). None: as `position` says.
   */
  shown?(id: FeatureId): Position | undefined;
  /** Keep track of what MapLibre shows while `watching`: someone listens for it (#172). */
  watchShown?(watching: boolean): void;
  /**
   * Why MapLibre does not show the feature `id` as a Point, and will not
   * while the publisher stays as it is (#172), for the console; undefined
   * when it shows it, or may once the feature comes.
   */
  whyNotShown?(id: FeatureId): string | undefined;
}

/**
 * Called with where features are drawn now, by id: undefined for one gone,
 * or no longer a Point. With `all`, these are all of the layer's points,
 * and any other feature is gone: when the layer comes on its map, when its
 * ids change meaning, and, with none, when it goes. `moving`: whether
 * points of the layer are still on their way, false from the frame that
 * ends the last move (#185).
 */
export type PointMoveListener = (
  positions: ReadonlyMap<FeatureId, Position | undefined>,
  all: boolean,
  moving: boolean
) => void;

/** Called with where MapLibre shows a feature now, or undefined while it shows no Point of that id (#172). */
export type PointShownListener = (position: Position | undefined) => void;

/** What GeoJSONLayerHook tells about a layer it published. */
export interface PublishedPoints {
  /** The features `ids` may be drawn somewhere else; `undefined`: any feature may be. */
  moved(ids: Iterable<FeatureId> | undefined): void;
  /** MapLibre may show the features `ids` somewhere else now; `undefined`: any of them (#172). */
  shown(ids: Iterable<FeatureId> | undefined): void;
  /** The layer left its map. Idempotent. */
  unpublish(): void;
}

interface Entry {
  /** Where the layer's points are, while it is published. */
  source?: PointSource;
  listeners: Set<PointMoveListener>;
  /** Who listens for where MapLibre shows a feature, by the feature's id (#172). */
  shownListeners: Map<FeatureId, Set<PointShownListener>>;
}

const entries = new Map<string, Entry>();

const keyOf = (mapId: string, layerId: string) => JSON.stringify([mapId, layerId]);

function entryOf(key: string): Entry {
  let entry = entries.get(key);
  if (!entry) {
    entry = { listeners: new Set(), shownListeners: new Map() };
    entries.set(key, entry);
  }
  return entry;
}

function prune(key: string, entry: Entry): void {
  if (!entry.source && entry.listeners.size === 0 && entry.shownListeners.size === 0 && entries.get(key) === entry) {
    entries.delete(key);
  }
}

/** Where `source` has MapLibre show the feature `id`: as it says, or, saying nothing of it, at its position. */
const shownBy = (source: PointSource, id: FeatureId) => (source.shown ? source.shown(id) : source.position(id));

/** The position of every point of `source`, by id. */
function allOf(source: PointSource): Map<FeatureId, Position> {
  const positions = new Map<FeatureId, Position>();
  for (const id of source.ids()) {
    const position = source.position(id);
    if (position) positions.set(id, position);
  }
  return positions;
}

function notify(entry: Entry, positions: ReadonlyMap<FeatureId, Position | undefined>, all: boolean): void {
  const moving = entry.source?.moving?.() ?? false;
  for (const listener of [...entry.listeners]) {
    try {
      listener(positions, all, moving);
    } catch (error) {
      console.error('[MaplibreX] Error in a listener of point moves:', error);
    }
  }
}

/** Tell the listeners of the features `ids`, or of every feature, where MapLibre shows them now. */
function notifyShown(entry: Entry, ids: Iterable<FeatureId> | undefined): void {
  const heard = new Set<FeatureId>();
  for (const id of ids ?? entry.shownListeners.keys()) if (entry.shownListeners.has(id)) heard.add(id);
  for (const id of heard) {
    const listeners = entry.shownListeners.get(id);
    if (!listeners) continue;
    const position = entry.source && shownBy(entry.source, id);
    for (const listener of [...listeners]) {
      try {
        listener(position);
      } catch (error) {
        console.error('[MaplibreX] Error in a listener of a shown point:', error);
      }
    }
  }
}

/** Where the points of the layer `layerId` on the map `mapId` are drawn now, by id; undefined while no such layer is published. */
export function pointPositions(mapId: string, layerId: string): ReadonlyMap<FeatureId, Position> | undefined {
  const source = entries.get(keyOf(mapId, layerId))?.source;
  return source && allOf(source);
}

/**
 * Call `listener` each time points of the layer `layerId` on the map
 * `mapId` may be drawn somewhere else, come or go, until the returned
 * function is called; also when the layer is published (also before the
 * first call: the layer need not be there yet) and when it leaves. That
 * function is idempotent.
 */
export function onPointMoves(mapId: string, layerId: string, listener: PointMoveListener): () => void {
  const key = keyOf(mapId, layerId);
  const entry = entryOf(key);
  const own: PointMoveListener = (positions, all, moving) => listener(positions, all, moving);
  entry.listeners.add(own);
  return () => {
    entry.listeners.delete(own);
    prune(key, entry);
  };
}

/**
 * Where MapLibre shows the feature `featureId` of the layer `layerId` on
 * the map `mapId` now (#172); undefined while it shows no Point of that id,
 * or no such layer is published.
 */
export function pointShown(mapId: string, layerId: string, featureId: FeatureId): Position | undefined {
  const source = entries.get(keyOf(mapId, layerId))?.source;
  return source && shownBy(source, featureId);
}

/** Whether a layer of the id `layerId` publishes its points on the map `mapId` now. */
export function publishesPoints(mapId: string, layerId: string): boolean {
  return entries.get(keyOf(mapId, layerId))?.source !== undefined;
}

/**
 * Why MapLibre does not show the feature `featureId` of the layer `layerId`
 * on the map `mapId` as a Point, and will not while the layer stays as it is
 * (#172): its publisher says so. Undefined while it shows it, may once the
 * feature comes, or no such layer is published.
 */
export function whyPointNotShown(mapId: string, layerId: string, featureId: FeatureId): string | undefined {
  return entries.get(keyOf(mapId, layerId))?.source?.whyNotShown?.(featureId);
}

/**
 * Call `listener` each time MapLibre may show the feature `featureId` of
 * the layer `layerId` on the map `mapId` somewhere else (#172): when it
 * draws a write that moved, brought or took away that feature, when the
 * layer is published (also before the first call: the layer need not be
 * there yet), and when it leaves; until the returned function is called.
 * That function is idempotent. While anyone listens, the publisher keeps
 * track of what MapLibre shows.
 */
export function onPointShown(mapId: string, layerId: string, featureId: FeatureId, listener: PointShownListener): () => void {
  const key = keyOf(mapId, layerId);
  const entry = entryOf(key);
  const watched = entry.shownListeners.size > 0;
  const own: PointShownListener = (position) => listener(position);
  let listeners = entry.shownListeners.get(featureId);
  if (!listeners) {
    listeners = new Set();
    entry.shownListeners.set(featureId, listeners);
  }
  listeners.add(own);
  if (!watched) entry.source?.watchShown?.(true);
  return () => {
    if (!listeners.delete(own)) return;
    if (listeners.size === 0 && entry.shownListeners.get(featureId) === listeners) entry.shownListeners.delete(featureId);
    if (entry.shownListeners.size === 0) entry.source?.watchShown?.(false);
    prune(key, entry);
  };
}

/**
 * For GeoJSONLayerHook: the layer `layerId` is on the map `mapId` now, its
 * points where `source` says. Its listeners hear all of them at once.
 */
export function publishPoints(mapId: string, layerId: string, source: PointSource): PublishedPoints {
  const key = keyOf(mapId, layerId);
  const entry = entryOf(key);
  entry.source = source;
  if (entry.listeners.size > 0) notify(entry, allOf(source), true);
  if (entry.shownListeners.size > 0) {
    source.watchShown?.(true);
    notifyShown(entry, undefined);
  }
  return {
    moved(ids) {
      if (entry.source !== source || entry.listeners.size === 0) return;
      if (ids === undefined) {
        notify(entry, allOf(source), true);
        return;
      }
      const positions = new Map<FeatureId, Position | undefined>();
      for (const id of ids) positions.set(id, source.position(id));
      if (positions.size > 0) notify(entry, positions, false);
    },
    shown(ids) {
      if (entry.source === source && entry.shownListeners.size > 0) notifyShown(entry, ids);
    },
    unpublish() {
      if (entry.source !== source) return;
      entry.source = undefined;
      notify(entry, new Map(), true);
      notifyShown(entry, undefined);
      prune(key, entry);
    }
  };
}
