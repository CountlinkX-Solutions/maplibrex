/**
 * PointTransitions - moves the points of a GeoJSON layer to their new
 * positions over a time (#138)
 *
 * A `<.geojson_layer>` with `transition` draws each Point feature that has
 * an id of its own on its way from where it is drawn to the position new
 * data gives it, on the rules of core/movement.ts that a `<.marker>` with
 * `transition` follows (#136): a straight line on the Mercator map, linear
 * in time, a jump for a move longer than `maxDistance` and under reduced
 * motion. With `heading`, the numeric property of that name turns the short
 * way over the same time, so that an `icon-rotate` that reads it turns with
 * the point; a heading that is not a number at either end changes at once,
 * as does a heading without `heading`. A new position, or heading, during a
 * move goes on from where the point is by the clock.
 *
 * What changes, and how it reaches the source. The layer's FeatureWriter
 * (core/feature-writer.ts) tells which features moved before the source
 * gets the new data (`onMoves`); this class then draws each point it moves
 * where it is now (`FeatureWriter.draw`), so that the write that follows
 * keeps the point there and gives it the rest of its new data (its other
 * properties) at once. On each frame it draws all its moving points, one
 * Movers group for the layer, and the writer gives the source one
 * difference of those points only. While MapLibre still works on the last
 * one, which with thousands of points takes longer than a frame, no frame
 * is worked out at all; the next frame after it is done draws the points
 * where the clock has them then. At the end of a move a point is drawn as
 * its data has it again.
 *
 * When the source is written (#181). While new positions move, or points
 * still move, the writer's writes are paced by the renders of the map the
 * source is on (core/render-pacing.ts): after a write, the next waits for a
 * render that saw the source settled, and then the moving points are drawn
 * where the clock has them (`Movers.drawNow`), right after that render, with
 * whatever else waits for the source. Written before MapLibre's render
 * instead, on the frame loop, the source would never be settled at the end
 * of one, and the map would neither load nor go idle while points move.
 * The pacing starts over on each source put on the map, and stops with the
 * layer, or once there is no `transition` and nothing moves.
 *
 * What applies at once, as without `transition`: every geometry but a
 * Point, a feature that comes or goes (and the move of one that goes), a
 * point that turns into another geometry, data whose features have no ids
 * of their own (the writer then has no features by id, which ends every
 * move), and every point of a clustered source. MapLibre clusters the whole
 * collection again for each difference it gets (`ClusterTileIndex.updateIndex`
 * in `@maplibre/geojson-vt` 6.1, maplibre-gl 6.5.0; a new index from all of
 * the data in maplibre-gl 5), and a point inside a cluster is not drawn, so
 * moving the points of a clustered source frame by frame is work without a
 * picture: they jump, and clustering turned on ends the moves in progress.
 *
 * Ends. A source put on the map (`sourceAdded`: after a style change, on a
 * map rendered again, or replaced under the layer) holds all of the data as
 * it is: the moves in progress end, and data that changed meanwhile applies
 * at once. `destroy()`, for the layer's removal, ends them too.
 *
 * Nothing listens for moves while there is no `transition` and nothing
 * moves, so that a layer without it does no more work than before 0.6.0.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';
import type { FeatureWriter } from './feature-writer';
import type { Drawing, Feature, FeatureId, FeatureMove, Geometry } from './feature-diff';
import { type MoveOf, Movers, type Pose, type Position } from './movement';
import { type PacedWrites, paceWrites } from './render-pacing';

export interface TransitionOptions {
  /** How long a move takes, in milliseconds. None, or 0: new positions apply at once. */
  duration?: number | null;
  /** The longest move, in metres on the ground: a longer one jumps. None: no limit. */
  maxDistance?: number | null;
  /** The property that holds a point's heading, which turns the short way. */
  heading?: string | null;
  /** The source clusters its points: they jump. */
  cluster?: boolean;
}

/** Where a moving point goes, and the property of its heading that turns on the way, if one does. */
interface Target {
  geometry: Geometry;
  turning?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The position of a Point geometry, or undefined for anything else. */
export function positionOf(geometry: unknown): Position | undefined {
  if (!isObject(geometry) || geometry.type !== 'Point' || !Array.isArray(geometry.coordinates)) return undefined;
  const [lng, lat] = geometry.coordinates;
  return isNumber(lng) && isNumber(lat) ? [lng, lat] : undefined;
}

/** `lng` brought within [-180, 180]: a move across the antimeridian goes past it. */
const wrapped = (lng: number) => (lng >= -180 && lng <= 180 ? lng : ((((lng + 180) % 360) + 360) % 360) - 180);

export class PointTransitions {
  private options: TransitionOptions = {};
  /** A frame is drawn while the source can take it: the points are where the clock says once it can. */
  private readonly movers = new Movers<FeatureId>(
    (poses) => this.drawPoses(poses),
    () => this.writer.ready()
  );
  private readonly targets = new Map<FeatureId, Target>();
  /** Stops listening for moves, while listening. */
  private stopListening?: () => void;
  /** The heading property listened for. */
  private listenedHeading?: string | null;
  /** A source is being put on the map with all of the data: the moves it tells of apply at once. */
  private adding = false;
  /** The map the source was last put on, whose renders pace its writes (#181). */
  private map?: MapLibreMap;
  /** The pacing of the writes, and the map it follows, while one is wanted. */
  private pacing?: { map: MapLibreMap; writes: PacedWrites };

  /** @param sourceId the id of the source `writer` writes to, on its map */
  constructor(
    private readonly writer: FeatureWriter,
    private readonly sourceId: string
  ) {}

  /** Take new options: they apply to the moves that start from now on. Clustering ends the moves in progress. */
  configure(options: TransitionOptions): void {
    this.options = options;
    if (options.cluster) this.finish();
    this.listen();
  }

  /**
   * `add` puts a source on `map`, with all of the data as it is: the moves
   * it tells of apply at once, and those in progress end. The pacing of the
   * writes starts over, on that map: the new source holds none of them.
   */
  sourceAdded(add: () => void, map?: MapLibreMap): void {
    this.map = map;
    this.pace(this.wanted, true);
    this.adding = true;
    try {
      add();
    } finally {
      this.adding = false;
    }
    this.finish();
  }

  /** End the moves in progress, the points drawn as their data has them, and listen and pace no more. */
  destroy(): void {
    this.finish();
    this.stopListening?.();
    this.stopListening = undefined;
    this.map = undefined;
    this.pace(false);
  }

  /** Whether new positions move. */
  private get active(): boolean {
    const { duration, cluster } = this.options;
    return !cluster && isNumber(duration) && duration > 0;
  }

  /** Whether new positions move, or something moves. */
  private get wanted(): boolean {
    return this.active || this.movers.size > 0;
  }

  /**
   * Listen for moves, and pace the writes, while new positions move or
   * something moves; for the heading property of the options.
   */
  private listen(): void {
    const wanted = this.wanted;
    this.pace(wanted);
    const heading = this.options.heading || undefined;
    if (wanted && this.stopListening && heading === this.listenedHeading) return;
    this.stopListening?.();
    this.stopListening = undefined;
    if (!wanted) return;
    this.listenedHeading = heading;
    this.stopListening = this.writer.onMoves((moves) => this.moved(moves), heading ? [heading] : []);
  }

  private headingOf(feature: Feature | undefined): unknown {
    const heading = this.options.heading;
    return heading && feature && isObject(feature.properties) ? feature.properties[heading] : undefined;
  }

  /** Features of the data moved, came or went: move the points that moved, end the moves of the others. */
  private moved(moves: readonly FeatureMove[]): void {
    const animate = this.active && !this.adding;
    const starts: MoveOf<FeatureId>[] = [];
    const ends = new Map<FeatureId, Drawing | null>();
    for (const { id, from, to } of moves) {
      const start = animate && from && to ? this.startOf(id, from, to) : undefined;
      if (start) {
        starts.push(start);
      } else if (this.movers.moving(id)) {
        ends.set(id, null);
      }
    }
    this.movers.stop(ends.keys());
    for (const id of ends.keys()) this.targets.delete(id);

    if (starts.length > 0) {
      this.movers.moveTo(starts, { duration: this.options.duration, maxDistance: this.options.maxDistance });
    }
    // The new data goes to the source next: the points that move stay where they are.
    for (const [id, from] of starts) {
      if (this.movers.moving(id)) ends.set(id, this.drawingOf(id, from));
    }
    if (ends.size > 0) this.writer.draw(ends);
    this.listen();
  }

  /**
   * The move of the feature `id` from `from` (as the data had it) to `to`,
   * from where it is drawn now; undefined when it is not a point at both
   * ends, or nothing about it is to move.
   */
  private startOf(id: FeatureId, from: Feature, to: Feature): MoveOf<FeatureId> | undefined {
    const destination = positionOf(to.geometry);
    if (!destination) return undefined;
    const now = this.movers.pose(id);
    const position = now?.lngLat ?? positionOf(from.geometry);
    if (!position) return undefined;

    const heading = this.headingOf(to);
    const turned = now && this.options.heading && this.targets.get(id)?.turning === this.options.heading;
    const drawnHeading = turned ? now.rotation : this.headingOf(from);
    const turns = isNumber(drawnHeading) && isNumber(heading);
    const start: Pose = { lngLat: position, rotation: turns ? drawnHeading : 0 };
    const end: Pose = { lngLat: destination, rotation: turns ? heading : 0 };
    if (start.lngLat[0] === end.lngLat[0] && start.lngLat[1] === end.lngLat[1] && start.rotation === end.rotation) {
      return undefined;
    }
    this.targets.set(id, { geometry: to.geometry!, turning: turns ? this.options.heading! : undefined });
    return [id, start, end];
  }

  /** How the moving point `id` is drawn at `pose`. */
  private drawingOf(id: FeatureId, pose: Pose): Drawing {
    const target = this.targets.get(id)!;
    const coordinates = target.geometry.coordinates as unknown[];
    const drawing: Drawing = {
      geometry: { ...target.geometry, coordinates: [wrapped(pose.lngLat[0]), pose.lngLat[1], ...coordinates.slice(2)] }
    };
    if (target.turning) drawing.properties = { [target.turning]: pose.rotation };
    return drawing;
  }

  /** A frame of the moves, or their end: each point where it is, or, once it no longer moves, as its data has it. */
  private drawPoses(poses: ReadonlyMap<FeatureId, Pose>): void {
    const drawings = new Map<FeatureId, Drawing | null>();
    for (const [id, pose] of poses) {
      if (this.movers.moving(id)) {
        drawings.set(id, this.drawingOf(id, pose));
      } else {
        this.targets.delete(id);
        drawings.set(id, null);
      }
    }
    this.writer.draw(drawings);
    if (this.movers.size === 0) this.listen();
  }

  /**
   * Pace the writes by the renders of the map the source is on while
   * `wanted`, or no longer, which lets what waited go. `again`: with a new
   * pacing, also on the same map, for a source just put on it.
   */
  private pace(wanted: boolean, again = false): void {
    const map = wanted ? this.map : undefined;
    if (!again && this.pacing?.map === map) return;
    this.pacing?.writes.stop();
    this.pacing = map && { map, writes: paceWrites(map, this.sourceId, () => this.release()) };
    this.writer.pace(this.pacing?.writes);
  }

  /** A render let the writes go: a frame of the moves, where the clock has them, goes with what else waits. */
  private release(): void {
    this.movers.drawNow();
    this.writer.flush();
  }

  /** End every move in progress at its destination: the points drawn as their data has them. */
  private finish(): void {
    this.movers.finish();
  }
}
