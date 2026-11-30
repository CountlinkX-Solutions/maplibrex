/**
 * Where a flow layer's particles start: the part of the field in view
 *
 * A particle starts at a random place in the seed region, the part of the
 * field inside the view with a tenth of the view's size added around it, so
 * that the particles are where the reader looks at every zoom, and come in
 * from the edges of the view rather than appear there. A particle that leaves
 * the seed region starts again inside it, so after the camera moves the
 * particles are in the new view from the next frame on.
 *
 * Longitudes are in the field's own range: from its west edge, which a
 * regional field across the antimeridian may give east of 180 (`[120, -60,
 * 300, 60]` goes from 120°E to 60°W). A field that wraps around takes the
 * view's longitudes as they are; the GPU wraps them.
 *
 * Latitudes stop where Mercator does (`MAX_LATITUDE`), on the globe too.
 */

import { type Bounds, wrapsAround } from './field';

/** The latitude at which Mercator ends, north and south. */
export const MAX_LATITUDE = 85.051129;

/** The view's geographic bounds, as `map.getBounds()` gives them (longitudes may go past 180). */
export interface View {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Where particles start: `width` degrees east from `west`, between `south` and `north`. */
export interface SeedRegion {
  west: number;
  width: number;
  south: number;
  north: number;
}

/** The share of the view's size added on each side of it. */
const MARGIN = 0.1;

/** Mercator's y of latitude `lat`: 0 at its north edge, 1 at its south edge. */
export function mercatorY(lat: number): number {
  const phi = (lat * Math.PI) / 180;
  return 0.5 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / (2 * Math.PI);
}

/** The seed region of a field over `bounds` seen in `view`, or null when none of the field is in view. */
export function seedRegion(view: View, bounds: Bounds): SeedRegion | null {
  const [west, southEdge, east, northEdge] = bounds;
  const latMargin = (view.north - view.south) * MARGIN;
  const south = Math.max(view.south - latMargin, southEdge, -MAX_LATITUDE);
  const north = Math.min(view.north + latMargin, northEdge, MAX_LATITUDE);
  if (south >= north) return null;

  const lngMargin = (view.east - view.west) * MARGIN;
  const from = view.west - lngMargin;
  const width = view.east - view.west + 2 * lngMargin;

  if (wrapsAround(bounds)) {
    return width >= 360 ? { west, width: 360, south, north } : { west: from, width, south, north };
  }

  // The view's longitudes, shifted by whole turns, that overlap the field most.
  let best: { west: number; width: number } | undefined;
  for (const turn of [-720, -360, 0, 360, 720]) {
    const lo = Math.max(from + turn, west);
    const hi = Math.min(from + turn + width, east);
    if (hi > lo && (!best || hi - lo > best.width)) best = { west: lo, width: hi - lo };
  }
  return best ? { ...best, south, north } : null;
}
