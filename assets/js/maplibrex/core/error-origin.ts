/**
 * errorOrigin - where an error that MapLibre reports came from
 *
 * The map's `error` event says more than the message of its error, the same
 * in maplibre-gl 5 and 6, and two events read it: `map:error`
 * (core/event-dispatcher.ts, #167) for every error of the map, and
 * `source:error` (hooks/source-hook.ts, #180) for the errors about one
 * source. Both take what they say of where the error came from from here, so
 * that they say it with the same keys and the same rules.
 *
 * A tile goes as its coordinates, never as the object MapLibre gives: that
 * object is MapLibre's own, undocumented, and a vector tile's refers back to
 * the window, so a payload holding it cannot be encoded as JSON, and its push
 * never reaches the LiveView (#180).
 */

import type { MapErrorEventPayload } from '../types';

/**
 * What MapLibre's `error` event carries that is read here. An error of a
 * source (its TileJSON or its data failed to load, or one of its tiles) has
 * the source's `sourceId`, and an error of one tile has the `tile` too. A
 * request that failed rejects with an AJAXError, the event's `error`, which
 * has the HTTP `status` (0 when no response came) and the `url` requested.
 * The other fields are typed `unknown` and checked before use: neither major
 * declares them on the event, and maplibre-gl 5 types the event as the DOM's
 * `ErrorEvent`.
 */
export interface MapLibreErrorEvent {
  error?: { message?: string; status?: unknown; url?: unknown } | null;
  sourceId?: unknown;
  tile?: { tileID?: { canonical?: { z?: unknown; x?: unknown; y?: unknown } | null } | null } | null;
}

/** Where an error came from: the source, the request that failed, the tile. */
export type ErrorOrigin = Pick<MapErrorEventPayload, 'sourceId' | 'status' | 'url' | 'tile'>;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Where the error of `event` came from, as far as MapLibre says: each key
 * only when MapLibre gives a value of its type, so that the LiveView never
 * gets a `nil` for one. The tile is its canonical coordinates, `{z, x, y}`.
 */
export function errorOrigin(event: MapLibreErrorEvent): ErrorOrigin {
  const origin: ErrorOrigin = {};
  if (typeof event.sourceId === 'string') origin.sourceId = event.sourceId;

  const { status, url } = event.error ?? {};
  if (isFiniteNumber(status)) origin.status = status;
  if (typeof url === 'string') origin.url = url;

  const { z, x, y } = event.tile?.tileID?.canonical ?? {};
  if (isFiniteNumber(z) && isFiniteNumber(x) && isFiniteNumber(y)) origin.tile = { z, x, y };
  return origin;
}
