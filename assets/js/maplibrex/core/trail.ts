/**
 * The last positions of a moving thing, drawn as a line (#140)
 *
 * A `<.trail>` keeps, in the browser, where the thing it follows was drawn,
 * and draws that as a line from the oldest position to where the thing is
 * now: it grows at the head as the thing moves and shortens at the tail.
 * The positions are those the map drew, frames of a move included, so that
 * the line ends under a thing moving with `transition` (#136, #138) rather
 * than at its last report. The server sends no history.
 *
 * What a trail keeps. The frames of one move lie on a straight line on the
 * Mercator map (core/movement.ts), which is where a line layer draws a
 * straight segment too: a position that goes on in the direction of the
 * last segment, within MERGE_TOLERANCE of it, takes the place of the head
 * instead of being added. So a trail keeps a position where the thing
 * turned, stopped and started again, or jumped, and `maxPoints` counts
 * those, not frames. (Two reports exactly in line, as a test makes them,
 * are one segment too.)
 *
 * Bounds, so that memory cannot grow without limit:
 * - `maxPoints`, the most positions kept, the head included (at least 2);
 *   the oldest goes first.
 * - `maxAge`, in seconds: the line starts where the thing was that long
 *   ago, cut inside a segment it was travelling then (by the times the
 *   thing left one end and reached the other, which are right to a frame).
 *   The position the thing is at stays, however old: the next move draws
 *   from it. The cut is worked out each time the line is drawn: on every
 *   frame the thing moves, and, while it does not, when a position comes
 *   to its age (`nextExpiry`), so the tail of a still thing shortens one
 *   segment at a time.
 * - `maxDistance`, in metres on the ground: a step longer than that breaks
 *   the line instead of drawing a straight line across the map, as a
 *   vehicle that reappears far away does when it jumps (a move longer than
 *   its `transition_max_distance`). The line goes on from the new position,
 *   as another piece of the same feature (a MultiLineString); a piece of
 *   one position draws nothing.
 *
 * Longitudes. Each position is taken the short way from the one before
 * (179 to -179 goes through 180), and the whole trail is shifted by a turn
 * when the head goes past 180 or -180, so that MapLibre draws the line
 * across the antimeridian and its longitudes stay near the map's.
 */

import type { Feature, FeatureCollection, FeatureId, Geometry } from './feature-diff';
import { groundDistance, interpolatePosition, mercatorX, mercatorY, type Position } from './movement';

export interface TrailOptions {
  /** The most positions a trail keeps, its head included; fewer than 2 counts as 2. */
  maxPoints: number;
  /** How long ago, in seconds, the line starts. None: as far back as `maxPoints` goes. */
  maxAge?: number | null;
  /** The longest step between two positions, in metres on the ground: a longer one breaks the line. None: no break. */
  maxDistance?: number | null;
}

/** A trail's `maxPoints` when its component gives none. */
export const DEFAULT_MAX_POINTS = 100;

/**
 * How far off the line of the last segment, in Web Mercator units (a turn of
 * the world is 1), a position still counts as going on along it: about 4 mm
 * at the equator. The frames of a move are on that line to about 1e-15.
 */
const MERGE_TOLERANCE = 1e-10;

interface Point {
  /** The longitude, taken the short way from the position before. */
  lng: number;
  lat: number;
  /** When the thing was drawn here first, in milliseconds (`performance.now()`). */
  arrived: number;
  /** When it was last here: when it was drawn somewhere else next, or, for the head, last drawn. */
  left: number;
  /** The step to it was longer than `maxDistance`: it starts a new piece. */
  breaks: boolean;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Whether `head` lies on the way from `corner` to `next`, within MERGE_TOLERANCE, going forward. */
function onTheWay(corner: Point, head: Point, next: Point): boolean {
  const [cx, cy] = [mercatorX(corner.lng), mercatorY(corner.lat)];
  const [hx, hy] = [mercatorX(head.lng) - cx, mercatorY(head.lat) - cy];
  const [nx, ny] = [mercatorX(next.lng) - cx, mercatorY(next.lat) - cy];
  const length = Math.hypot(nx, ny);
  // `next` going on from `head`, not back towards `corner`.
  if (length === 0 || hx * (nx - hx) + hy * (ny - hy) < 0) return false;
  return Math.abs(hx * ny - hy * nx) / length <= MERGE_TOLERANCE;
}

/** The last positions of one thing. */
export class Trail {
  private points: Point[] = [];

  constructor(private options: TrailOptions) {}

  /** How many positions it keeps. */
  get size(): number {
    return this.points.length;
  }

  /**
   * The thing is drawn at `position` at `now` (milliseconds): whether the
   * trail changed. The same position again changes nothing.
   */
  add([lng, lat]: Position, now: number): boolean {
    const head = this.points.at(-1);
    if (!head) {
      this.points.push({ lng, lat, arrived: now, left: now, breaks: false });
      this.recentre();
      return true;
    }
    // A whole number of turns off is the same place: the short way from the head.
    const next: Point = { lng: lng + Math.round((head.lng - lng) / 360) * 360, lat, arrived: now, left: now, breaks: false };
    // It was at the head until now.
    head.left = now;
    if (next.lng === head.lng && next.lat === head.lat) return false;

    const { maxDistance } = this.options;
    next.breaks = isNumber(maxDistance) && groundDistance([head.lng, head.lat], [next.lng, next.lat]) > maxDistance;
    const corner = this.points.at(-2);
    if (!next.breaks && corner && !head.breaks && onTheWay(corner, head, next)) {
      this.points[this.points.length - 1] = next;
    } else {
      this.points.push(next);
    }
    this.recentre();
    this.trim(now);
    return true;
  }

  /** Take new options: what they no longer allow goes at once. Whether the trail changed. */
  configure(options: TrailOptions, now: number): boolean {
    this.options = options;
    return this.trim(now);
  }

  /** Drop what is older than `maxAge` at `now`: whether the trail changed. */
  expire(now: number): boolean {
    const cutoff = this.cutoff(now);
    if (cutoff === undefined) return false;
    const before = this.points.length;
    // The head stays.
    while (this.points.length > 1 && this.endOfFirst() <= cutoff) this.points.shift();
    return this.points.length !== before;
  }

  /** When the next position comes to its age, at which `expire` changes the trail; undefined when none will. */
  nextExpiry(): number | undefined {
    const { maxAge } = this.options;
    if (!isNumber(maxAge) || this.points.length < 2) return undefined;
    return this.endOfFirst() + maxAge * 1000;
  }

  /**
   * The line at `now`: a LineString, a MultiLineString when it is broken
   * into several pieces of two positions or more, or `null` while no piece
   * has two.
   */
  geometry(now: number): Geometry | null {
    const pieces: Position[][] = [];
    let piece: Position[] = [];
    for (const point of this.points) {
      if (point.breaks && piece.length > 0) {
        pieces.push(piece);
        piece = [];
      }
      piece.push([point.lng, point.lat]);
    }
    pieces.push(piece);

    const tail = this.tail(now);
    if (tail && pieces[0].length > 1) pieces[0][0] = tail;
    const drawn = pieces.filter((positions) => positions.length > 1);
    if (drawn.length === 0) return null;
    if (drawn.length === 1) return { type: 'LineString', coordinates: drawn[0] };
    return { type: 'MultiLineString', coordinates: drawn };
  }

  /** When the first position stops being drawn: once the thing reached the second, or, alone in its piece, left it. */
  private endOfFirst(): number {
    const [first, second] = this.points;
    return second.breaks ? first.left : second.arrived;
  }

  private cutoff(now: number): number | undefined {
    const { maxAge } = this.options;
    return isNumber(maxAge) ? now - maxAge * 1000 : undefined;
  }

  /** Where the line starts at `now`, when `maxAge` cuts it inside its first segment; undefined otherwise. */
  private tail(now: number): Position | undefined {
    const cutoff = this.cutoff(now);
    const [first, second] = this.points;
    if (cutoff === undefined || !second || second.breaks) return undefined;
    if (cutoff <= first.left || second.arrived <= first.left) return undefined;
    const t = (cutoff - first.left) / (second.arrived - first.left);
    return interpolatePosition([first.lng, first.lat], [second.lng, second.lat], t);
  }

  /** Bring the head back within [-180, 180], with the whole trail, once it goes past. */
  private recentre(): void {
    const { lng } = this.points[this.points.length - 1];
    if (lng >= -180 && lng <= 180) return;
    const turns = Math.floor((lng + 180) / 360);
    for (const point of this.points) point.lng -= turns * 360;
  }

  /** Drop what the options do not allow: whether anything went. */
  private trim(now: number): boolean {
    const before = this.points.length;
    const maxPoints = Math.max(2, Math.floor(this.options.maxPoints));
    if (this.points.length > maxPoints) this.points.splice(0, this.points.length - maxPoints);
    const expired = this.expire(now);
    return expired || this.points.length !== before;
  }
}

/**
 * The trails of several things by key (a marker's id, a feature's), drawn
 * as one FeatureCollection: a LineString or MultiLineString feature per
 * trail that has a line to draw, its `id` the key. `changed` is called once
 * per change of what is drawn. While a trail has positions that come to
 * their age, one timer drops them on time.
 */
export class Trails<K extends FeatureId> {
  private readonly trails = new Map<K, Trail>();
  /** The feature drawn for each key that has one; kept as the same object while its trail does not change. */
  private readonly features = new Map<K, Feature>();
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private options: TrailOptions,
    private readonly changed: () => void
  ) {}

  /** Each key was drawn at its position now, or, given none, is gone: its trail is forgotten. */
  update(changes: Iterable<readonly [K, Position | undefined]>): void {
    const now = performance.now();
    let changed = false;
    for (const [key, position] of changes) {
      if (position === undefined) {
        this.trails.delete(key);
        changed = this.features.delete(key) || changed;
        continue;
      }
      let trail = this.trails.get(key);
      if (!trail) {
        trail = new Trail(this.options);
        this.trails.set(key, trail);
      }
      if (trail.add(position, now)) changed = this.redraw(key, trail, now) || changed;
    }
    this.settle(changed);
  }

  /** Take new options for every trail. */
  configure(options: TrailOptions): void {
    this.options = options;
    const now = performance.now();
    let changed = false;
    for (const [key, trail] of this.trails) {
      if (trail.configure(options, now)) changed = this.redraw(key, trail, now) || changed;
    }
    this.settle(changed);
  }

  /** Forget every trail. */
  clear(): void {
    const drawn = this.features.size > 0;
    this.trails.clear();
    this.features.clear();
    this.settle(drawn);
  }

  /** The keys that have a trail. */
  keys(): IterableIterator<K> {
    return this.trails.keys();
  }

  /** The trails, as a FeatureCollection. */
  data(): FeatureCollection {
    return { type: 'FeatureCollection', features: [...this.features.values()] };
  }

  /** Stop the timer: the trails are no longer drawn. */
  destroy(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Draw the trail of `key` again: whether what is drawn changed. */
  private redraw(key: K, trail: Trail, now: number): boolean {
    const geometry = trail.geometry(now);
    if (!geometry) return this.features.delete(key);
    this.features.set(key, { type: 'Feature', id: key, properties: {}, geometry });
    return true;
  }

  private settle(changed: boolean): void {
    this.schedule();
    if (changed) this.changed();
  }

  /** Have the timer go off when the first position comes to its age, if any will. */
  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    let next: number | undefined;
    for (const trail of this.trails.values()) {
      const at = trail.nextExpiry();
      if (at !== undefined && (next === undefined || at < next)) next = at;
    }
    if (next === undefined) return;
    this.timer = setTimeout(() => this.expire(), Math.max(0, next - performance.now()));
  }

  private expire(): void {
    this.timer = undefined;
    const now = performance.now();
    let changed = false;
    for (const [key, trail] of this.trails) {
      if (trail.expire(now)) changed = this.redraw(key, trail, now) || changed;
    }
    this.settle(changed);
  }
}
