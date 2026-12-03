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

/** What GeoJSONLayerHook tells about a layer it published. */
export interface PublishedPoints {
  /** The features `ids` may be drawn somewhere else; `undefined`: any feature may be. */
  moved(ids: Iterable<FeatureId> | undefined): void;
  /** The layer left its map. Idempotent. */
  unpublish(): void;
}

interface Entry {
  /** Where the layer's points are, while it is published. */
  source?: PointSource;
  listeners: Set<PointMoveListener>;
}

const entries = new Map<string, Entry>();

const keyOf = (mapId: string, layerId: string) => JSON.stringify([mapId, layerId]);

function entryOf(key: string): Entry {
  let entry = entries.get(key);
  if (!entry) {
    entry = { listeners: new Set() };
    entries.set(key, entry);
  }
  return entry;
}

function prune(key: string, entry: Entry): void {
  if (!entry.source && entry.listeners.size === 0 && entries.get(key) === entry) entries.delete(key);
}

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
 * For GeoJSONLayerHook: the layer `layerId` is on the map `mapId` now, its
 * points where `source` says. Its listeners hear all of them at once.
 */
export function publishPoints(mapId: string, layerId: string, source: PointSource): PublishedPoints {
  const key = keyOf(mapId, layerId);
  const entry = entryOf(key);
  entry.source = source;
  if (entry.listeners.size > 0) notify(entry, allOf(source), true);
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
    unpublish() {
      if (entry.source !== source) return;
      entry.source = undefined;
      notify(entry, new Map(), true);
      prune(key, entry);
    }
  };
}
