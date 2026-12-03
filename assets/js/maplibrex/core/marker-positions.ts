/**
 * Where each marker is drawn, for the rest of the library (#136)
 *
 * MarkerHook publishes here each marker it puts on a map, by the map's id
 * and the marker's, and says each time the marker is drawn somewhere else
 * or turned: on each frame of a move, on a jump, as the user drags it.
 * Other code of the library, such as a camera that follows a marker (#139),
 * or a trail (#140), asks where a marker is drawn now and listens for its
 * moves without knowing about the hook; a trail also hears whether a move
 * draws it (#185). Internal: the bundle exports none of it.
 *
 * The position is MapLibre's for the marker, whose longitude may be a whole
 * number of turns off the one given, on the copy of the world it is drawn on.
 */

/** Where a marker is drawn, and how it is turned (degrees, clockwise). */
export interface DrawnMarker {
  lngLat: [number, number];
  rotation: number;
  /** Set while the user drags the marker: the pointer places it (#139). */
  dragged?: true;
  /**
   * Set while a move with `transition` draws the marker, frame by frame, up
   * to its last frame, which is drawn without it (#185).
   */
  moving?: true;
}

/** Called with where the marker is drawn now, or `undefined` when it has left its map. */
export type MarkerMoveListener = (drawn: DrawnMarker | undefined) => void;

/** What MarkerHook tells about a marker it published. */
export interface PublishedMarker {
  /** The marker was drawn somewhere else, or turned. */
  moved(): void;
  /** The marker left its map. Idempotent. */
  unpublish(): void;
}

interface Entry {
  /** Where the marker is drawn, while it is on its map. */
  read?: () => DrawnMarker;
  listeners: Set<MarkerMoveListener>;
}

const entries = new Map<string, Entry>();

const keyOf = (mapId: string, markerId: string) => JSON.stringify([mapId, markerId]);

function entryOf(key: string): Entry {
  let entry = entries.get(key);
  if (!entry) {
    entry = { listeners: new Set() };
    entries.set(key, entry);
  }
  return entry;
}

function prune(key: string, entry: Entry): void {
  if (!entry.read && entry.listeners.size === 0 && entries.get(key) === entry) entries.delete(key);
}

function notify(entry: Entry): void {
  if (entry.listeners.size === 0) return;
  const drawn = entry.read?.();
  for (const listener of [...entry.listeners]) {
    try {
      listener(drawn);
    } catch (error) {
      console.error('[MaplibreX] Error in a listener of a marker move:', error);
    }
  }
}

/** Where the marker `markerId` is drawn on the map `mapId` now; `undefined` while it is not on that map. */
export function markerPosition(mapId: string, markerId: string): DrawnMarker | undefined {
  return entries.get(keyOf(mapId, markerId))?.read?.();
}

/**
 * Call `listener` each time the marker `markerId` on the map `mapId` is
 * drawn somewhere else or turned, comes on that map (also before the first
 * call: the marker need not be there yet) or leaves it, until the returned
 * function is called. That function is idempotent.
 */
export function onMarkerMove(mapId: string, markerId: string, listener: MarkerMoveListener): () => void {
  const key = keyOf(mapId, markerId);
  const entry = entryOf(key);
  const own: MarkerMoveListener = (drawn) => listener(drawn);
  entry.listeners.add(own);
  return () => {
    entry.listeners.delete(own);
    prune(key, entry);
  };
}

/**
 * For MarkerHook: the marker `markerId` is on the map `mapId` now, drawn
 * where `read` says. Its listeners hear it at once.
 */
export function publishMarker(mapId: string, markerId: string, read: () => DrawnMarker): PublishedMarker {
  const key = keyOf(mapId, markerId);
  const entry = entryOf(key);
  entry.read = read;
  notify(entry);
  return {
    moved() {
      if (entry.read === read) notify(entry);
    },
    unpublish() {
      if (entry.read !== read) return;
      entry.read = undefined;
      notify(entry);
      prune(key, entry);
    }
  };
}
