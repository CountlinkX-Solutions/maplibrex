/**
 * The label point of a polygon, and the label points of a layer's data (#174)
 *
 * A symbol layer drawn on a polygon source places its text where MapLibre
 * works it out for each tile's piece of the polygon: a name can repeat, sit
 * near an edge, or fall outside a concave shape. `<.geojson_layer
 * label_points>` gives a symbol layer one point for each polygon instead,
 * well inside it (core/label-source.ts).
 *
 * The point is the pole of inaccessibility: the point inside the polygon
 * farthest from its outline, holes included, found as the `polylabel`
 * algorithm finds it (Garcia-Castellanos and Lombardo, 2007, as Mapbox's
 * `polylabel` implements it): the polygon's bounds are covered with square
 * cells, and the cell whose centre could hold the farthest point is split
 * into four, again and again, keeping the best centre found, until no cell
 * can hold a point much farther than that. A cell can hold no point farther
 * than its centre's distance plus half its diagonal.
 *
 * - It is worked out as the map draws the polygon: on Web Mercator, where
 *   longitude and the Mercator y of latitude have the same scale, so that
 *   the point is the farthest from the outline as drawn, far from the
 *   equator too. The distances are in degrees of longitude.
 * - The precision follows the polygon's size: the search stops once no cell
 *   can hold a point farther than the best by more than PRECISION of the
 *   best distance found, so that a parcel and a country both get a point
 *   within a fraction of a percent of the best.
 * - The cost is bounded: each cell's distance visits every vertex, and a
 *   polygon gets at most MAX_PROBES cells, and at most WORK_BUDGET vertex
 *   visits in all, past which the best point found so far is the label
 *   point; the first cells (at most MAX_INITIAL_CELLS on the longer side,
 *   the centroid and the centre of the bounds) are always looked at. A long,
 *   thin polygon gets the same number of first cells as any other.
 *
 * A MultiPolygon gets the point of its largest polygon by area as drawn (its
 * outer ring less its holes). A polygon with no area gets the middle of its
 * bounds, one that cannot be read (a ring of fewer than three positions,
 * coordinates that are not numbers) none, and so does any other geometry.
 *
 * `LabelPoints` keeps the points of a layer's data (core/label-source.ts
 * writes them to the labels source): one Point feature for each Polygon or
 * MultiPolygon feature, with that feature's id and properties. When the
 * features have ids of their own (their `id`, or the `promoteId` property),
 * a point is worked out again only for a feature whose geometry changed;
 * one whose properties alone changed keeps its point; one as it was keeps
 * its label feature, the same object, so that the labels source gets only
 * what changed (core/feature-writer.ts). Without ids on every feature, every
 * point is worked out again.
 */

import { type Feature, type FeatureCollection, type FeatureId, featureIdOf, indexFeatures, sameJSON } from './feature-diff';

/** A position, `[x, y]`: `[longitude, latitude]` outside this module's plane. */
export type Position = [number, number];

/** How close to the best distance the search stops: a share of the best distance found. */
export const PRECISION = 0.005;
/** The most cells a polygon's search looks at. */
export const MAX_PROBES = 2000;
/** The most vertex visits a polygon's search makes, past its first cells. */
export const WORK_BUDGET = 2_000_000;
/** The most first cells on the longer side of a polygon's bounds. */
const MAX_INITIAL_CELLS = 16;

const DEG = Math.PI / 180;
/** Web Mercator's latitude limit, past which it has no y. */
const MAX_LATITUDE = 85.051129;

/** Web Mercator y of `latitude`, in the units of longitude. */
const toY = (latitude: number) => {
  const phi = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude)) * DEG;
  return Math.log(Math.tan(Math.PI / 4 + phi / 2)) / DEG;
};
/** The latitude of the Web Mercator `y`. */
const toLatitude = (y: number) => (2 * Math.atan(Math.exp(y * DEG)) - Math.PI / 2) / DEG;

/** A ring as `[x0, y0, x1, y1, ...]`, in the plane the search works in. */
type Ring = Float64Array;

/** A square cell of the search: its centre, half its side, its centre's signed distance to the outline, and the most a point in it can have. */
interface Cell {
  x: number;
  y: number;
  h: number;
  d: number;
  max: number;
}

/** The squared distance from `(x, y)` to the segment from `(ax, ay)` to `(bx, by)`. */
function segmentDistanceSq(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  let dx = bx - ax;
  let dy = by - ay;
  if (dx !== 0 || dy !== 0) {
    const t = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      ax = bx;
      ay = by;
    } else if (t > 0) {
      ax += dx * t;
      ay += dy * t;
    }
  }
  dx = x - ax;
  dy = y - ay;
  return dx * dx + dy * dy;
}

/** The distance from `(x, y)` to the outline of `rings`: positive inside the polygon, negative outside it or in a hole. */
function signedDistance(x: number, y: number, rings: readonly Ring[]): number {
  let inside = false;
  let least = Infinity;
  for (const ring of rings) {
    const n = ring.length;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const ax = ring[j];
      const ay = ring[j + 1];
      const bx = ring[i];
      const by = ring[i + 1];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
      least = Math.min(least, segmentDistanceSq(x, y, ax, ay, bx, by));
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(least);
}

/** Twice the signed area of `ring`, and its centroid; the first position for a ring of no area. */
function ringCentroid(ring: Ring): { area2: number; x: number; y: number } {
  let area2 = 0;
  let x = 0;
  let y = 0;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const f = ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
    x += (ring[j] + ring[i]) * f;
    y += (ring[j + 1] + ring[i + 1]) * f;
    area2 += f;
  }
  return area2 === 0 ? { area2, x: ring[0], y: ring[1] } : { area2, x: x / (3 * area2), y: y / (3 * area2) };
}

/** A max-heap of cells, by the most a point in each can have. */
class CellQueue {
  private readonly cells: Cell[] = [];

  get size(): number {
    return this.cells.length;
  }

  push(cell: Cell): void {
    const cells = this.cells;
    let i = cells.push(cell) - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (cells[parent].max >= cell.max) break;
      cells[i] = cells[parent];
      i = parent;
    }
    cells[i] = cell;
  }

  pop(): Cell {
    const cells = this.cells;
    const top = cells[0];
    const last = cells.pop()!;
    if (cells.length > 0) {
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        if (left >= cells.length) break;
        const right = left + 1;
        const child = right < cells.length && cells[right].max > cells[left].max ? right : left;
        if (cells[child].max <= last.max) break;
        cells[i] = cells[child];
        i = child;
      }
      cells[i] = last;
    }
    return top;
  }
}

/** The rings of `rings` as flat arrays, in the plane given. */
const flatten = (rings: readonly (readonly Position[])[]): Ring[] =>
  rings.map((ring) => {
    const flat = new Float64Array(ring.length * 2);
    ring.forEach(([x, y], k) => {
      flat[2 * k] = x;
      flat[2 * k + 1] = y;
    });
    return flat;
  });

/**
 * The pole of inaccessibility of the polygon `rings` (its outer ring, then
 * its holes), in the plane of their coordinates, and how many cells the
 * search looked at. See the module comment.
 */
export function poleOfInaccessibility(rings: readonly (readonly Position[])[]): { point: Position; probes: number } {
  return pole(flatten(rings));
}

function pole(rings: readonly Ring[]): { point: Position; probes: number } {
  const outer = rings[0];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < outer.length; i += 2) {
    minX = Math.min(minX, outer[i]);
    maxX = Math.max(maxX, outer[i]);
    minY = Math.min(minY, outer[i + 1]);
    maxY = Math.max(maxY, outer[i + 1]);
  }
  const width = maxX - minX;
  const height = maxY - minY;
  if (!(width > 0 && height > 0)) return { point: [(minX + maxX) / 2, (minY + maxY) / 2], probes: 0 };

  let vertices = 0;
  for (const ring of rings) vertices += ring.length / 2;
  const budget = Math.min(MAX_PROBES, Math.floor(WORK_BUDGET / vertices));
  let probes = 0;
  const probe = (x: number, y: number, h: number): Cell => {
    probes++;
    const d = signedDistance(x, y, rings);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };

  const centroid = ringCentroid(outer);
  let best = probe(centroid.x, centroid.y, 0);
  const middle = probe(minX + width / 2, minY + height / 2, 0);
  if (middle.d > best.d) best = middle;

  const queue = new CellQueue();
  const size = Math.max(Math.min(width, height), Math.max(width, height) / MAX_INITIAL_CELLS);
  const half = size / 2;
  for (let x = minX; x < maxX; x += size) {
    for (let y = minY; y < maxY; y += size) {
      const cell = probe(x + half, y + half, half);
      if (cell.d > best.d) best = cell;
      queue.push(cell);
    }
  }

  // No cell can hold a point much farther than the best: the search ends (see the module comment).
  const floor = Math.max(width, height) * 1e-9;
  while (queue.size > 0 && probes + 4 <= budget) {
    const cell = queue.pop();
    if (cell.max - best.d <= Math.max(best.d * PRECISION, floor)) break;
    const h = cell.h / 2;
    for (const [dx, dy] of [[-h, -h], [h, -h], [-h, h], [h, h]]) {
      const child = probe(cell.x + dx, cell.y + dy, h);
      if (child.d > best.d) best = child;
      queue.push(child);
    }
  }
  return { point: [best.x, best.y], probes };
}

/** The rings of a GeoJSON Polygon's coordinates, in Web Mercator; undefined when they cannot be read. */
function mercatorRings(coordinates: unknown): Ring[] | undefined {
  if (!Array.isArray(coordinates) || coordinates.length === 0) return undefined;
  const rings: Ring[] = [];
  for (const ring of coordinates) {
    if (!Array.isArray(ring) || ring.length < 3) return undefined;
    const flat = new Float64Array(ring.length * 2);
    for (let k = 0; k < ring.length; k++) {
      const position = ring[k];
      const x = Array.isArray(position) ? position[0] : undefined;
      const y = Array.isArray(position) ? position[1] : undefined;
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
      flat[2 * k] = x;
      flat[2 * k + 1] = toY(y);
    }
    rings.push(flat);
  }
  return rings;
}

/** The area of a polygon, its outer ring less its holes. */
function polygonArea(rings: readonly Ring[]): number {
  let area = Math.abs(ringCentroid(rings[0]).area2);
  for (let k = 1; k < rings.length; k++) area -= Math.abs(ringCentroid(rings[k]).area2);
  return area / 2;
}

/**
 * The label point of `geometry`, `[longitude, latitude]`: the pole of
 * inaccessibility of a Polygon, or of the largest polygon of a
 * MultiPolygon; undefined for any other geometry, or one that cannot be
 * read. See the module comment.
 */
export function labelPointOf(geometry: unknown): Position | undefined {
  if (typeof geometry !== 'object' || geometry === null) return undefined;
  const { type, coordinates } = geometry as { type?: unknown; coordinates?: unknown };

  let rings: Ring[] | undefined;
  if (type === 'Polygon') {
    rings = mercatorRings(coordinates);
  } else if (type === 'MultiPolygon' && Array.isArray(coordinates)) {
    let largest = -Infinity;
    for (const polygon of coordinates) {
      const candidate = mercatorRings(polygon);
      if (!candidate) return undefined;
      const area = polygonArea(candidate);
      if (area > largest) {
        largest = area;
        rings = candidate;
      }
    }
  }
  if (!rings) return undefined;

  const [x, y] = pole(rings).point;
  return [x, toLatitude(y)];
}

/** The features of `data`: those of a FeatureCollection, or a single Feature; none for anything else. */
function featuresOf(data: unknown): Feature[] {
  if (typeof data !== 'object' || data === null) return [];
  const given = data as { type?: unknown; features?: unknown };
  if (given.type === 'FeatureCollection' && Array.isArray(given.features)) return given.features as Feature[];
  return given.type === 'Feature' ? [data as Feature] : [];
}

const isPolygonal = (feature: Feature) => {
  const type = feature?.geometry?.type;
  return type === 'Polygon' || type === 'MultiPolygon';
};

/** What a feature with an id last gave: the feature, its point, and its label feature. */
interface Kept {
  feature: Feature;
  point: Position | undefined;
  label: Feature | undefined;
}

/** The label feature of `feature` at `point`: its id, if it has one, and its properties. */
function labelAt(feature: Feature, point: Position): Feature {
  const geometry = { type: 'Point', coordinates: point };
  const properties = feature.properties ?? {};
  return 'id' in feature ? { type: 'Feature', id: feature.id, geometry, properties } : { type: 'Feature', geometry, properties };
}

export class LabelPoints {
  private data: unknown = undefined;
  private promoteId?: string;
  private collection: FeatureCollection = { type: 'FeatureCollection', features: [] };
  /** What each feature with an id last gave, while the features have ids. */
  private kept = new Map<FeatureId, Kept>();

  /** @param pointOf works out a polygon's label point (`labelPointOf`); given otherwise to count the calls. */
  constructor(private readonly pointOf: (geometry: unknown) => Position | undefined = labelPointOf) {}

  /**
   * The label points of `data`, a FeatureCollection, with its features
   * found by `promoteId` when given: a Point feature for each Polygon or
   * MultiPolygon feature. The same collection for the same data. See the
   * module comment.
   */
  of(data: unknown, promoteId?: string): FeatureCollection {
    if (data === this.data && promoteId === this.promoteId) return this.collection;
    const kept = promoteId === this.promoteId ? this.kept : new Map<FeatureId, Kept>();
    const byId = indexFeatures(data, promoteId) !== undefined;
    const next = new Map<FeatureId, Kept>();
    const labels: Feature[] = [];

    for (const feature of featuresOf(data)) {
      if (!isPolygonal(feature)) continue;
      const id = byId ? featureIdOf(feature, promoteId) : undefined;
      const before = id === undefined ? undefined : kept.get(id);
      let now: Kept;
      if (before?.feature === feature) {
        now = before;
      } else if (before && sameJSON(before.feature.geometry, feature.geometry)) {
        const same = before.label && sameJSON(before.feature.properties, feature.properties) && before.feature.id === feature.id;
        now = { feature, point: before.point, label: same ? before.label : before.point && labelAt(feature, before.point) };
      } else {
        const point = this.pointOf(feature.geometry);
        now = { feature, point, label: point && labelAt(feature, point) };
      }
      if (id !== undefined) next.set(id, now);
      if (now.label) labels.push(now.label);
    }

    this.data = data;
    this.promoteId = promoteId;
    this.kept = next;
    this.collection = { type: 'FeatureCollection', features: labels };
    return this.collection;
  }
}
