/**
 * The last positions of a moving thing, as a line (#140): core/trail.ts.
 *
 * - A trail keeps the positions where the thing was drawn, oldest first, and
 *   draws them as a line from the oldest to where the thing is now.
 * - The frames of one straight move (straight on the Mercator map, as
 *   core/movement.ts draws it) are one segment: the trail keeps the corner
 *   it started from and the head, so that `maxPoints` counts the places the
 *   thing turned, not the frames it was drawn on.
 * - It keeps at most `maxPoints` positions, and with `maxAge`, the path of
 *   the last `maxAge` seconds: the tail is where the thing was then, to a
 *   frame. The head stays.
 * - A step longer than `maxDistance` metres breaks the line.
 * - Across the antimeridian it goes the short way.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { interpolatePosition, type Position } from '../js/maplibrex/core/movement';
import { Trail, Trails } from '../js/maplibrex/core/trail';

/** 2πR / 360 with MapLibre's earth radius: a degree of longitude at the equator, in metres. */
const DEGREE = (2 * Math.PI * 6371008.8) / 360;

/** Add the frames of a move from `from` to `to` over `start` to `end`, every `step` ms, as a moving thing is drawn. */
function move(trail: Trail, from: Position, to: Position, start: number, end: number, step = 10): void {
  for (let now = start + step; now < end; now += step) {
    trail.add(interpolatePosition(from, to, (now - start) / (end - start)), now);
  }
  trail.add(to, end);
}

const line = (trail: Trail, now = 0) => trail.geometry(now);

describe('a trail', () => {
  it('draws nothing for one position, and a line from the oldest to the newest from two', () => {
    const trail = new Trail({ maxPoints: 10 });
    expect(trail.add([0, 0], 0)).toBe(true);
    expect(line(trail)).toBeNull();

    trail.add([1, 2], 100);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [1, 2]] });
  });

  it('keeps one segment for the frames of a straight move on the Mercator map, and a corner where it turns', () => {
    const trail = new Trail({ maxPoints: 10 });
    trail.add([0, 0], 0);
    // Straight on the map, though not in longitude and latitude.
    move(trail, [0, 0], [10, 40], 0, 1000);
    expect(trail.size).toBe(2);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [10, 40]] });

    move(trail, [10, 40], [20, 40], 2000, 3000);
    expect(trail.size).toBe(3);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [10, 40], [20, 40]] });
  });

  it('grows with each frame: the line ends where the thing is drawn now', () => {
    const trail = new Trail({ maxPoints: 10 });
    trail.add([0, 0], 0);
    trail.add([2.5, 0], 250);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [2.5, 0]] });
    trail.add([5, 0], 500);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [5, 0]] });
  });

  it('keeps the corner of a turn during a move, where the thing turned', () => {
    const trail = new Trail({ maxPoints: 10 });
    trail.add([0, 0], 0);
    trail.add([2, 0], 200);
    trail.add([4, 0], 400);
    // A new position mid-move: the thing turns where it is.
    trail.add([4, 1], 500);
    trail.add([4, 2], 600);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [4, 0], [4, 2]] });
  });

  it('keeps the corner where the thing goes back along the same line', () => {
    const trail = new Trail({ maxPoints: 10 });
    trail.add([0, 0], 0);
    trail.add([10, 0], 100);
    trail.add([5, 0], 200);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [10, 0], [5, 0]] });
  });

  it('changes nothing for the same position again', () => {
    const trail = new Trail({ maxPoints: 10 });
    trail.add([0, 0], 0);
    trail.add([1, 0], 100);
    expect(trail.add([1, 0], 200)).toBe(false);
    expect(trail.size).toBe(2);
  });

  it('keeps at most maxPoints positions, dropping the oldest', () => {
    const trail = new Trail({ maxPoints: 3 });
    trail.add([0, 0], 0);
    trail.add([1, 0], 100);
    trail.add([1, 1], 200);
    trail.add([2, 1], 300);
    expect(trail.size).toBe(3);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[1, 0], [1, 1], [2, 1]] });
  });

  it('takes new options at once: fewer points drop the oldest', () => {
    const trail = new Trail({ maxPoints: 10 });
    trail.add([0, 0], 0);
    trail.add([1, 0], 100);
    trail.add([1, 1], 200);
    expect(trail.configure({ maxPoints: 2 }, 300)).toBe(true);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[1, 0], [1, 1]] });
  });

  it('never keeps fewer than two positions', () => {
    const trail = new Trail({ maxPoints: 1 });
    trail.add([0, 0], 0);
    trail.add([1, 0], 100);
    expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [1, 0]] });
  });

  describe('with maxDistance', () => {
    const options = { maxPoints: 10, maxDistance: 2 * DEGREE };

    it('joins a step up to it', () => {
      const trail = new Trail(options);
      trail.add([0, 0], 0);
      trail.add([1.9, 0], 100);
      expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [1.9, 0]] });
    });

    it('breaks the line at a longer step, and draws a piece once it has two positions', () => {
      const trail = new Trail(options);
      trail.add([0, 0], 0);
      trail.add([1, 0], 100);
      trail.add([30, 0], 200);
      // A piece of one position draws nothing.
      expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[0, 0], [1, 0]] });

      trail.add([30, 1], 300);
      expect(line(trail)).toEqual({
        type: 'MultiLineString',
        coordinates: [
          [[0, 0], [1, 0]],
          [[30, 0], [30, 1]]
        ]
      });
    });

    it('does not take a step past the break as a straight move from before it', () => {
      const trail = new Trail(options);
      trail.add([0, 0], 0);
      trail.add([1, 0], 100);
      trail.add([30, 0], 200);
      trail.add([31, 0], 300);
      expect(line(trail)).toEqual({
        type: 'MultiLineString',
        coordinates: [
          [[0, 0], [1, 0]],
          [[30, 0], [31, 0]]
        ]
      });
    });
  });

  describe('with maxAge', () => {
    it('drops a position once the thing left the next one longer ago than maxAge, and keeps the head', () => {
      const trail = new Trail({ maxPoints: 10, maxAge: 1.5 });
      trail.add([0, 0], 0);
      trail.add([10, 0], 1000);
      trail.add([10, 10], 2000);
      expect(line(trail, 2000)).toEqual({ type: 'LineString', coordinates: [[0, 0], [10, 0], [10, 10]] });

      // At 2500 - 1500 the thing reached [10, 0]: the step from [0, 0] is past.
      expect(trail.nextExpiry()).toBe(2500);
      expect(trail.expire(2500)).toBe(true);
      expect(line(trail, 2500)).toEqual({ type: 'LineString', coordinates: [[10, 0], [10, 10]] });

      expect(trail.nextExpiry()).toBe(3500);
      expect(trail.expire(3400)).toBe(false);
      expect(trail.expire(3500)).toBe(true);
      expect(line(trail, 3500)).toBeNull();
      expect(trail.size).toBe(1);
      expect(trail.nextExpiry()).toBeUndefined();

      // The head stays: the next move draws from it.
      trail.add([11, 10], 5000);
      expect(line(trail, 5000)).toEqual({ type: 'LineString', coordinates: [[10, 10], [11, 10]] });
    });

    it('ends the line where the thing was maxAge ago, to a frame, during a move', () => {
      const trail = new Trail({ maxPoints: 10, maxAge: 0.5 });
      trail.add([0, 0], 0);
      move(trail, [0, 0], [10, 0], 0, 1000);
      const drawn = line(trail, 1000) as { type: string; coordinates: Position[] };
      expect(drawn.type).toBe('LineString');
      expect(drawn.coordinates).toHaveLength(2);
      expect(Math.abs(drawn.coordinates[0][0] - 5)).toBeLessThan(0.1);
      expect(drawn.coordinates[1]).toEqual([10, 0]);
    });

    it('has no expiry without maxAge', () => {
      const trail = new Trail({ maxPoints: 10 });
      trail.add([0, 0], 0);
      trail.add([1, 0], 100);
      expect(trail.nextExpiry()).toBeUndefined();
      expect(trail.expire(1e9)).toBe(false);
    });

    it('drops the positions past a new maxAge at once', () => {
      const trail = new Trail({ maxPoints: 10 });
      trail.add([0, 0], 0);
      trail.add([1, 0], 100);
      trail.add([1, 1], 2000);
      expect(trail.configure({ maxPoints: 10, maxAge: 1 }, 2000)).toBe(true);
      expect(line(trail, 2000)).toEqual({ type: 'LineString', coordinates: [[1, 0], [1, 1]] });
    });
  });

  describe('across the antimeridian', () => {
    it('goes the short way, and keeps its head within -180 and 180', () => {
      const trail = new Trail({ maxPoints: 10 });
      trail.add([178, 0], 0);
      trail.add([179, 1], 100);
      trail.add([-179, 1], 200);
      expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[-182, 0], [-181, 1], [-179, 1]] });
    });

    it('takes a longitude a whole turn off, as MapLibre gives a marker on a copy of the world, as the same place', () => {
      const trail = new Trail({ maxPoints: 10 });
      trail.add([10, 0], 0);
      trail.add([371, 0], 100);
      expect(line(trail)).toEqual({ type: 'LineString', coordinates: [[10, 0], [11, 0]] });
    });
  });
});

describe('trails by key', () => {
  let changed: ReturnType<typeof vi.fn>;
  let now: number;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    changed = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Let `ms` pass, timers included. */
  function wait(ms: number): void {
    now += ms;
    vi.advanceTimersByTime(ms);
  }

  it('draws a feature per key with two positions, its id the key, and says when that changed', () => {
    const trails = new Trails<string>({ maxPoints: 10 }, changed);
    trails.update([['a', [0, 0]], ['b', [5, 5]]]);
    expect(trails.data()).toEqual({ type: 'FeatureCollection', features: [] });
    expect(changed).not.toHaveBeenCalled();

    now = 100;
    trails.update([['a', [1, 0]]]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(trails.data()).toEqual({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', id: 'a', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [1, 0]] } }]
    });
  });

  it('keeps the feature object of a trail that did not change', () => {
    const trails = new Trails<string>({ maxPoints: 10 }, changed);
    trails.update([['a', [0, 0]], ['b', [5, 5]]]);
    now = 100;
    trails.update([['a', [1, 0]], ['b', [6, 5]]]);
    const [a] = trails.data().features;
    now = 200;
    trails.update([['b', [7, 6]]]);
    expect(trails.data().features[0]).toBe(a);
    expect(trails.data().features[1].geometry).toEqual({ type: 'LineString', coordinates: [[5, 5], [6, 5], [7, 6]] });
  });

  it('forgets the trail of a key given no position', () => {
    const trails = new Trails<string>({ maxPoints: 10 }, changed);
    trails.update([['a', [0, 0]]]);
    trails.update([['a', [1, 0]]]);
    changed.mockClear();
    trails.update([['a', undefined]]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(trails.data().features).toEqual([]);
    // It starts again from nothing.
    trails.update([['a', [5, 0]]]);
    expect(trails.data().features).toEqual([]);
  });

  it('forgets every trail on clear()', () => {
    const trails = new Trails<string>({ maxPoints: 10 }, changed);
    trails.update([['a', [0, 0]]]);
    trails.update([['a', [1, 0]]]);
    changed.mockClear();
    trails.clear();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(trails.data().features).toEqual([]);
    trails.clear();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('drops the positions that age, on a timer, while nothing moves', () => {
    const trails = new Trails<string>({ maxPoints: 10, maxAge: 1 }, changed);
    trails.update([['a', [0, 0]]]);
    now = 500;
    trails.update([['a', [1, 0]]]);
    now = 1000;
    trails.update([['a', [2, 1]]]);
    changed.mockClear();

    // [0, 0] goes at 1500, a second after the thing reached [1, 0]; [1, 0] a second after it reached [2, 1].
    wait(499);
    expect(changed).not.toHaveBeenCalled();
    wait(1);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(trails.data().features[0].geometry).toEqual({ type: 'LineString', coordinates: [[1, 0], [2, 1]] });

    wait(500);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(trails.data().features).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('takes new options for every trail', () => {
    const trails = new Trails<string>({ maxPoints: 10 }, changed);
    for (const [at, position] of [[0, [0, 0]], [100, [1, 0]], [200, [1, 1]]] as [number, Position][]) {
      now = at;
      trails.update([['a', position]]);
    }
    changed.mockClear();
    trails.configure({ maxPoints: 2 });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(trails.data().features[0].geometry).toEqual({ type: 'LineString', coordinates: [[1, 0], [1, 1]] });
  });

  it('stops its timer on destroy()', () => {
    const trails = new Trails<string>({ maxPoints: 10, maxAge: 1 }, changed);
    trails.update([['a', [0, 0]]]);
    trails.update([['a', [1, 0]]]);
    expect(vi.getTimerCount()).toBe(1);
    trails.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
