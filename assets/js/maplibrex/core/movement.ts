/**
 * Moving something drawn on the map to a new position over a time (#136)
 *
 * The rules a `<.marker>` with `transition` follows when its position or
 * rotation changes. They know nothing of markers, so that other things
 * drawn at a position, such as the points of a GeoJSON layer (#138), can
 * follow the same ones:
 *
 * - Position: a straight line on the map, at a steady speed. The position
 *   is interpolated in Web Mercator coordinates, the plane MapLibre draws
 *   the map in, which zooming only scales: a line straight there is
 *   straight at every zoom, where one straight in longitude and latitude
 *   bends away from the parallels and meridians. A line layer between the
 *   same two points is drawn straight in Mercator too, and so is a segment
 *   on the globe projection, which MapLibre draws from the same Mercator
 *   geometry: the moving thing stays on such a line in both projections.
 *   Longitude takes the short way round, across the antimeridian when that
 *   is shorter (179° to -179° passes through 180°, not 0°). Latitudes are
 *   clamped to the ±85.051129° Mercator stops at, as MapLibre clamps them.
 * - Angle (a marker's rotation): the short way, 350° to 10° through 0°.
 * - Timing: linear in time, from where the thing is when the move starts,
 *   ending exactly at the destination given.
 * - Jumps: a move without a duration (none, or 0), one longer on the
 *   ground than its maximum distance (a vehicle that reappears far away
 *   should not fly across the map), and every move under
 *   `prefers-reduced-motion: reduce`, are drawn at their destination at
 *   once. The setting is followed while anything moves (core/reduced-motion.ts):
 *   turning it on ends the moves in progress at their destinations.
 *
 * Every move of the page is drawn on the one animation frame loop
 * (core/frame-loop.ts), from the time on the clock: a move whose time has
 * passed while no frame was drawn, as in a hidden tab, ends on the next one.
 */

import { onEveryFrame } from './frame-loop';
import { followReducedMotion } from './reduced-motion';

/** `[longitude, latitude]`, in degrees. */
export type Position = [number, number];

/** Where something is drawn, and how it is turned. */
export interface Pose {
  lngLat: Position;
  /** Degrees, clockwise. */
  rotation: number;
}

export interface MoveOptions {
  /** How long a move takes, in milliseconds. None, or 0 or less: a jump. */
  duration?: number | null;
  /** The longest move, in metres on the ground: a longer one jumps. None: no limit. */
  maxDistance?: number | null;
}

/** MapLibre's earth radius, in metres (`earthRadius`, maplibre-gl 5 and 6). */
const EARTH_RADIUS = 6371008.8;

/** The latitude Web Mercator stops at (MapLibre's `MAX_VALID_LATITUDE`). */
const MAX_LATITUDE = 85.051129;

const RADIANS = Math.PI / 180;

/** Web Mercator x of `lng`: a turn of the world is 1. */
export const mercatorX = (lng: number) => (180 + lng) / 360;

/** Web Mercator y of `lat`, with the scale of x: 0 at the top of the map, 1 at the bottom. */
export function mercatorY(lat: number): number {
  const clamped = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
  return (180 - Math.log(Math.tan(Math.PI / 4 + (clamped * RADIANS) / 2)) / RADIANS) / 360;
}

const lngOf = (x: number) => x * 360 - 180;
const latOf = (y: number) => (2 * Math.atan(Math.exp((180 - y * 360) * RADIANS))) / RADIANS - 90;

/** `delta`, a difference on a circle `turn` round, brought to the short way: within [-turn / 2, turn / 2). */
function shortWay(delta: number, turn: number): number {
  return ((((delta + turn / 2) % turn) + turn) % turn) - turn / 2;
}

/**
 * The position `t` of the way (0 to 1) from `from` to `to`, on the straight
 * line between them on the Mercator map, the short way round. `t` of 1 or
 * more gives `to` itself, so a move ends exactly where it was sent; on the
 * way, the longitude goes on from `from`'s, which may be more than 180° or
 * less than -180°, as MapLibre gives a marker's back on a copy of the world.
 * A position that does not change stays exactly as it is.
 */
export function interpolatePosition(from: Position, to: Position, t: number): Position {
  if (t >= 1 || (from[0] === to[0] && from[1] === to[1])) return [to[0], to[1]];
  if (t <= 0) return [from[0], from[1]];
  const x = mercatorX(from[0]);
  const y = mercatorY(from[1]);
  const dx = shortWay(mercatorX(to[0]) - x, 1);
  const dy = mercatorY(to[1]) - y;
  return [lngOf(x + dx * t), latOf(y + dy * t)];
}

/**
 * Where `to` is from `from` on the Web Mercator map, the short way round,
 * a turn of the world being 1 (#139): what the camera that follows a
 * marker closes as it glides onto it.
 */
export function mercatorOffset(from: Position, to: Position): [number, number] {
  return [shortWay(mercatorX(to[0]) - mercatorX(from[0]), 1), mercatorY(to[1]) - mercatorY(from[1])];
}

/** `position` moved by `offset` on the Web Mercator map (see `mercatorOffset`); the longitude goes on from `position`'s. */
export function offsetPosition(position: Position, [dx, dy]: [number, number]): Position {
  if (dx === 0 && dy === 0) return [position[0], position[1]];
  return [lngOf(mercatorX(position[0]) + dx), latOf(mercatorY(position[1]) + dy)];
}

/** The angle `t` of the way (0 to 1) from `from` to `to`, in degrees, turning the short way; `t` of 1 or more gives `to`. */
export function interpolateAngle(from: number, to: number, t: number): number {
  if (t >= 1) return to;
  if (t <= 0) return from;
  return from + shortWay(to - from, 360) * t;
}

/** The distance from `from` to `to` on the ground, along the great circle, in metres. */
export function groundDistance(from: Position, to: Position): number {
  const [lat1, lat2] = [from[1] * RADIANS, to[1] * RADIANS];
  const a =
    Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(((to[0] - from[0]) * RADIANS) / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** A move from one pose to another, linear in time. */
class Move {
  constructor(
    readonly from: Pose,
    readonly to: Pose,
    private readonly start: number,
    private readonly duration: number
  ) {}

  /** The share of the move done at `now`, from 0 to 1. */
  progress(now: number): number {
    return Math.min(1, Math.max(0, (now - this.start) / this.duration));
  }

  at(now: number): Pose {
    const t = this.progress(now);
    return {
      lngLat: interpolatePosition(this.from.lngLat, this.to.lngLat, t),
      rotation: interpolateAngle(this.from.rotation, this.to.rotation, t)
    };
  }
}

/** What moves things: a Mover, or Movers. */
interface Moving {
  finish(): void;
  stop(): void;
}

/** What moves now: what reduced motion ends. */
const moving = new Set<Moving>();
/** Whether the visitor asks for less motion, while `stopFollowingMotion` is set. */
let reduced = false;
let stopFollowingMotion: (() => void) | undefined;

/** Whether the visitor asks for less motion now: followed while anything moves, read once otherwise. */
function motionReduced(): boolean {
  if (stopFollowingMotion) return reduced;
  let now = false;
  followReducedMotion((value) => (now = value))();
  return now;
}

function motionChanged(value: boolean): void {
  reduced = value;
  if (value) [...moving].forEach((mover) => mover.finish());
}

function startedMoving(mover: Moving): void {
  moving.add(mover);
  if (stopFollowingMotion) return;
  const stop = followReducedMotion(motionChanged);
  // The setting, given at once, may have ended every move already.
  if (moving.size > 0) stopFollowingMotion = stop;
  else stop();
}

function stoppedMoving(mover: Moving): void {
  if (!moving.delete(mover) || moving.size > 0) return;
  const stop = stopFollowingMotion;
  stopFollowingMotion = undefined;
  stop?.();
}

/**
 * Moves one thing from pose to pose, as these rules say, drawing it with
 * `draw` on each frame of a move, or once for a jump.
 */
export class Mover {
  private move?: Move;
  private stopFrames?: () => void;

  constructor(private readonly draw: (pose: Pose) => void) {}

  /**
   * Where the move in progress has the thing at `now`, by the clock, whether
   * or not a frame has drawn it there yet; undefined when it is not moving.
   */
  pose(now = performance.now()): Pose | undefined {
    return this.move?.at(now);
  }

  /** Where the move in progress ends; undefined when it is not moving. */
  target(): Pose | undefined {
    return this.move?.to;
  }

  /**
   * Move the thing from `from`, where it is now (`pose()` during a move), to
   * `to`, in place of any move in progress: over `options.duration` from
   * the next frame on, or, for a jump, drawn at `to` at once.
   */
  moveTo(from: Pose, to: Pose, options: MoveOptions): void {
    this.end();
    const duration = options.duration ?? 0;
    const maxDistance = options.maxDistance;
    if (
      duration <= 0 ||
      (maxDistance != null && groundDistance(from.lngLat, to.lngLat) > maxDistance) ||
      motionReduced()
    ) {
      this.draw(to);
      return;
    }
    this.move = new Move(from, to, performance.now(), duration);
    this.stopFrames = onEveryFrame((now) => this.step(now));
    startedMoving(this);
  }

  /** End the move in progress at its destination, drawn at once. */
  finish(): void {
    const to = this.move?.to;
    this.end();
    if (to) this.draw(to);
  }

  /** Stop the move in progress, leaving the thing where it was drawn last. */
  stop(): void {
    this.end();
  }

  private step(now: number): void {
    const move = this.move;
    if (!move) return;
    const pose = move.at(now);
    if (move.progress(now) >= 1) this.end();
    this.draw(pose);
  }

  private end(): void {
    this.move = undefined;
    this.stopFrames?.();
    this.stopFrames = undefined;
    stoppedMoving(this);
  }
}

/** A move to make: what moves, where it is now, and where it goes. */
export type MoveOf<K> = [key: K, from: Pose, to: Pose];

/**
 * Moves many things at once, each under its key, as these rules say (#138):
 * with one callback on the frame loop for all of them, and one call to
 * `draw` per frame, with the poses of those that moved. The work of a frame
 * is in proportion to the things moving, and the caller can write all of
 * them in one go, as the points of a GeoJSON layer go to their source in
 * one difference. During a call to `draw`, a key whose move has ended
 * there, at its destination or with a jump, is no longer `moving`.
 *
 * With `ready`, a frame is drawn only while it answers true: a GeoJSON
 * source still busy with the last difference cannot take the next one, so
 * working out where every point is would be work thrown away. The moves go
 * on by the clock meanwhile, as in a hidden tab, and those whose time is up
 * end, drawn at their destinations, so that they stop whether or not a
 * frame can be drawn again. `drawNow` draws a frame apart from the loop, as
 * soon as the caller knows one can be (#181): a GeoJSON layer's, right
 * after MapLibre rendered its source settled.
 */
export class Movers<K> {
  private readonly moves = new Map<K, Move>();
  private stopFrames?: () => void;

  constructor(
    private readonly draw: (poses: ReadonlyMap<K, Pose>) => void,
    private readonly ready?: () => boolean
  ) {}

  /** How many things are moving. */
  get size(): number {
    return this.moves.size;
  }

  /** Whether the thing of `key` is moving. */
  moving(key: K): boolean {
    return this.moves.has(key);
  }

  /** Where the move in progress of `key` has it at `now`, by the clock; undefined when it is not moving. */
  pose(key: K, now = performance.now()): Pose | undefined {
    return this.moves.get(key)?.at(now);
  }

  /** Where the move in progress of `key` ends; undefined when it is not moving. */
  target(key: K): Pose | undefined {
    return this.moves.get(key)?.to;
  }

  /**
   * Move each thing of `moves` from `from`, where it is now, to `to`, in
   * place of any move it has in progress: over `options.duration` from the
   * next frame on, or, for a jump, drawn at `to` at once. The jumps of one
   * call are drawn in one call to `draw`.
   */
  moveTo(moves: Iterable<MoveOf<K>>, options: MoveOptions): void {
    const duration = options.duration ?? 0;
    const maxDistance = options.maxDistance;
    const jumpAll = duration <= 0 || motionReduced();
    const start = performance.now();
    const jumps = new Map<K, Pose>();
    for (const [key, from, to] of moves) {
      this.moves.delete(key);
      if (jumpAll || (maxDistance != null && groundDistance(from.lngLat, to.lngLat) > maxDistance)) {
        jumps.set(key, to);
      } else {
        this.moves.set(key, new Move(from, to, start, duration));
      }
    }
    this.follow();
    if (jumps.size > 0) this.draw(jumps);
  }

  /** End every move in progress at its destination, drawn at once in one call. */
  finish(): void {
    const ends = new Map<K, Pose>();
    for (const [key, move] of this.moves) ends.set(key, move.to);
    this.moves.clear();
    this.follow();
    if (ends.size > 0) this.draw(ends);
  }

  /** Stop the moves in progress of `keys`, or of all, leaving them where they were drawn last. */
  stop(keys?: Iterable<K>): void {
    if (keys) {
      for (const key of keys) this.moves.delete(key);
    } else {
      this.moves.clear();
    }
    this.follow();
  }

  /**
   * Draw a frame now, apart from the frame loop, as a frame would: the
   * moves where the clock has them at `now` while `ready` says so, and those
   * whose time is up at their destinations. Nothing while nothing moves.
   */
  drawNow(now = performance.now()): void {
    if (this.moves.size > 0) this.step(now);
  }

  private step(now: number): void {
    const drawing = this.ready?.() ?? true;
    const poses = new Map<K, Pose>();
    for (const [key, move] of this.moves) {
      if (move.progress(now) >= 1) {
        poses.set(key, move.to);
        this.moves.delete(key);
      } else if (drawing) {
        poses.set(key, move.at(now));
      }
    }
    this.follow();
    if (poses.size > 0) this.draw(poses);
  }

  /** Ask for frames, and follow reduced motion, while anything moves; neither once nothing does. */
  private follow(): void {
    if (this.moves.size > 0) {
      this.stopFrames ??= onEveryFrame((now) => this.step(now));
      startedMoving(this);
      return;
    }
    this.stopFrames?.();
    this.stopFrames = undefined;
    stoppedMoving(this);
  }
}

/** Stop every move in progress, where it is. For tests, between them; the library never calls it. */
export function stopAllMoves(): void {
  [...moving].forEach((mover) => mover.stop());
}
