/**
 * Moving something drawn on the map to a new position over a time (#136):
 * core/movement.ts, with no dependency on markers, and the page's one
 * animation frame loop, core/frame-loop.ts.
 *
 * - A position moves in a straight line on the (Web Mercator) map, at a
 *   steady speed, the short way round across the antimeridian.
 * - An angle turns the short way (350° to 10° passes through 0°).
 * - A move is linear in time and ends exactly at its destination.
 * - A move jumps instead: without a duration, longer on the ground than
 *   its maximum distance, or under `prefers-reduced-motion: reduce`, which
 *   is followed while anything moves.
 * - Every move of the page runs on one `requestAnimationFrame` loop, and
 *   nothing runs while nothing moves. A frame draws where the clock says,
 *   so a tab hidden for a while is right again on its first frame.
 * - Many things move as one group (`Movers`, #138): one callback on the
 *   loop for all of them, and one call to draw a frame of all those that
 *   move, so that the work of a frame is in proportion to those moving.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onEveryFrame, whenFrameDrawn } from '../js/maplibrex/core/frame-loop';
import {
  groundDistance,
  interpolateAngle,
  interpolatePosition,
  mercatorOffset,
  Mover,
  Movers,
  offsetPosition,
  type Pose,
  stopAllMoves
} from '../js/maplibrex/core/movement';
import { type FrameClock, stubReducedMotion, useFrameClock } from './frame-clock';

/** Web Mercator `y` of `lat` (up to a scale): written out here, apart from the module's own. */
const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/** 2πR / 360, MapLibre's earth radius (6371008.8 m): a degree of a great circle, in metres. */
const DEGREE = (2 * Math.PI * 6371008.8) / 360;

const pose = (lng: number, lat: number, rotation = 0): Pose => ({ lngLat: [lng, lat], rotation });

describe('interpolatePosition', () => {
  it('starts at the first position and ends exactly at the second', () => {
    expect(interpolatePosition([1.5, 2.5], [3.25, -4.75], 0)).toEqual([1.5, 2.5]);
    expect(interpolatePosition([1.5, 2.5], [3.25, -4.75], 1)).toEqual([3.25, -4.75]);
  });

  it('goes along a parallel and along a meridian at a steady speed on the map', () => {
    expect(interpolatePosition([0, 10], [8, 10], 0.25)[0]).toBeCloseTo(2, 10);
    expect(interpolatePosition([0, 10], [8, 10], 0.25)[1]).toBeCloseTo(10, 10);
    const [, lat] = interpolatePosition([0, 0], [0, 60], 0.5);
    expect(mercatorY(lat)).toBeCloseTo(mercatorY(60) / 2, 10);
  });

  it('draws a straight line on the Mercator map, not on the longitude-latitude grid', () => {
    const from: [number, number] = [0, 0];
    const to: [number, number] = [10, 60];
    for (const t of [0.25, 0.5, 0.75]) {
      const [lng, lat] = interpolatePosition(from, to, t);
      expect(lng).toBeCloseTo(10 * t, 10);
      expect(mercatorY(lat)).toBeCloseTo(mercatorY(60) * t, 10);
    }
    // Halfway in latitude would be 30°.
    expect(interpolatePosition(from, to, 0.5)[1]).toBeCloseTo(35.264, 3);
  });

  it('takes the short way round across the antimeridian, both ways', () => {
    expect(interpolatePosition([179, 0], [-179, 0], 0.5)[0]).toBeCloseTo(180, 10);
    expect(interpolatePosition([-179, 0], [179, 0], 0.5)[0]).toBeCloseTo(-180, 10);
    expect(interpolatePosition([179, 0], [-179, 0], 0.25)[0]).toBeCloseTo(179.5, 10);
  });

  it('goes on from a longitude a whole number of turns away, as MapLibre gives one back', () => {
    // MapLibre may report a marker at 370° for 10°, on the next copy of the world.
    expect(interpolatePosition([370, 0], [11, 0], 0.5)[0]).toBeCloseTo(370.5, 10);
    expect(interpolatePosition([370, 0], [11, 0], 1)).toEqual([11, 0]);
  });
});

describe('mercatorOffset and offsetPosition (#139)', () => {
  it('give the offset from one position to another on the Mercator map, and move a position by one', () => {
    const offset = mercatorOffset([0, 0], [10, 60]);
    expect(offset[0]).toBeCloseTo(10 / 360, 12);
    expect(offsetPosition([0, 0], offset)[0]).toBeCloseTo(10, 10);
    expect(offsetPosition([0, 0], offset)[1]).toBeCloseTo(60, 10);
    // Half the offset is halfway on the map, as interpolatePosition goes.
    const half = offsetPosition([0, 0], [offset[0] / 2, offset[1] / 2]);
    expect(half[0]).toBeCloseTo(interpolatePosition([0, 0], [10, 60], 0.5)[0], 10);
    expect(half[1]).toBeCloseTo(interpolatePosition([0, 0], [10, 60], 0.5)[1], 10);
  });

  it('take the short way round across the antimeridian, and go on from the longitude given', () => {
    expect(mercatorOffset([179, 0], [-179, 0])[0]).toBeCloseTo(2 / 360, 12);
    expect(offsetPosition([370, 0], [1 / 360, 0])[0]).toBeCloseTo(371, 10);
    expect(offsetPosition([3, 4], [0, 0])).toEqual([3, 4]);
  });
});

describe('interpolateAngle', () => {
  it('turns the short way, through north when that is shorter', () => {
    expect(interpolateAngle(350, 10, 0.5) % 360).toBeCloseTo(0, 10);
    expect(interpolateAngle(350, 10, 0.25)).toBeCloseTo(355, 10);
    expect(interpolateAngle(10, 350, 0.25)).toBeCloseTo(5, 10);
    expect(interpolateAngle(0, 90, 0.5)).toBeCloseTo(45, 10);
    expect(interpolateAngle(-170, 170, 0.5) % 360).toBeCloseTo(-180, 10);
  });

  it('ends exactly at the angle given, whatever turn it is on', () => {
    expect(interpolateAngle(350, 10, 1)).toBe(10);
    expect(interpolateAngle(5, 725, 1)).toBe(725);
    expect(interpolateAngle(5, 725, 0.5)).toBeCloseTo(5, 10);
  });
});

describe('groundDistance', () => {
  it('measures along the great circle, in metres', () => {
    expect(groundDistance([0, 0], [1, 0])).toBeCloseTo(DEGREE, 3);
    expect(groundDistance([20, -10], [20, -9])).toBeCloseTo(DEGREE, 3);
    expect(groundDistance([0, 60], [1, 60])).toBeCloseTo(DEGREE * 0.5, -1);
    expect(groundDistance([3, 4], [3, 4])).toBe(0);
  });

  it('takes the short way round across the antimeridian', () => {
    expect(groundDistance([179.9, 0], [-179.9, 0])).toBeCloseTo(DEGREE * 0.2, 3);
    expect(groundDistance([370, 0], [11, 0])).toBeCloseTo(DEGREE, 3);
  });
});

describe('onEveryFrame', () => {
  let clock: FrameClock;

  beforeEach(() => {
    clock = useFrameClock(1000);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('calls every callback on each frame, with the time, on one requestAnimationFrame loop', () => {
    const a = vi.fn();
    const b = vi.fn();
    const stopA = onEveryFrame(a);
    const stopB = onEveryFrame(b);
    expect(clock.pending()).toBe(1);

    clock.frame(1016);
    clock.frame(1032);

    expect(a.mock.calls).toEqual([[1016], [1032]]);
    expect(b.mock.calls).toEqual([[1016], [1032]]);
    expect(clock.requests()).toBe(3);
    stopA();
    stopB();
  });

  it('asks for no frame once nothing is left to call', () => {
    const stop = onEveryFrame(vi.fn());
    stop();
    expect(clock.pending()).toBe(0);
    stop(); // idempotent

    const again = vi.fn();
    const stopAgain = onEveryFrame(again);
    clock.frame(1016);
    expect(again).toHaveBeenCalledTimes(1);
    stopAgain();
    clock.frame(1032);
    expect(clock.pending()).toBe(0);
  });

  it('lets a callback stop itself, or another, during a frame', () => {
    const calls: string[] = [];
    let stopB = () => {};
    const stopA = onEveryFrame(() => {
      calls.push('a');
      stopA();
      stopB();
    });
    stopB = onEveryFrame(() => calls.push('b'));

    clock.frame(1016);
    clock.frame(1032);

    expect(calls).toEqual(['a']);
    expect(clock.pending()).toBe(0);
  });

  it('keeps calling the others when one throws, and reports it', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stopBad = onEveryFrame(() => {
      throw new Error('boom');
    });
    const good = vi.fn();
    const stopGood = onEveryFrame(good);

    clock.frame(1016);
    clock.frame(1032);

    expect(good).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalled();
    stopBad();
    stopGood();
  });
});

describe('whenFrameDrawn (#139)', () => {
  let clock: FrameClock;

  beforeEach(() => {
    clock = useFrameClock(1000);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('runs a callback at once outside a frame', () => {
    const done = vi.fn();
    whenFrameDrawn(done);
    expect(done).toHaveBeenCalledTimes(1);
    expect(clock.pending()).toBe(0);
  });

  it('runs a callback asked for during a frame once, after every callback of that frame', () => {
    const calls: string[] = [];
    const done = () => calls.push('done');
    const stopA = onEveryFrame(() => {
      calls.push('a');
      whenFrameDrawn(done);
    });
    const stopB = onEveryFrame(() => {
      calls.push('b');
      whenFrameDrawn(done);
    });

    clock.frame(1016);
    clock.frame(1032);

    expect(calls).toEqual(['a', 'b', 'done', 'a', 'b', 'done']);
    stopA();
    stopB();
  });

  it('keeps the frame loop going when one throws, and reports it', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = vi.fn();
    const stop = onEveryFrame(() => {
      whenFrameDrawn(() => {
        throw new Error('boom');
      });
      whenFrameDrawn(good);
    });

    clock.frame(1016);
    clock.frame(1032);

    expect(good).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalled();
    stop();
  });
});

describe('Mover', () => {
  let clock: FrameClock;
  let motion: ReturnType<typeof stubReducedMotion>;
  const drawn: Pose[] = [];
  const mover = () => new Mover((p) => drawn.push(p));
  const last = () => drawn[drawn.length - 1];

  beforeEach(() => {
    drawn.length = 0;
    clock = useFrameClock(0);
    motion = stubReducedMotion(false);
  });
  afterEach(() => {
    stopAllMoves();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('moves linearly in time, arrives exactly on time, and then stops asking for frames', () => {
    const m = mover();
    m.moveTo(pose(0, 0, 350), pose(10, 0, 10), { duration: 1000 });
    expect(drawn).toEqual([]);
    expect(m.target()).toEqual(pose(10, 0, 10));

    clock.frame(250);
    expect(last().lngLat[0]).toBeCloseTo(2.5, 10);
    expect(last().rotation).toBeCloseTo(355, 10);
    clock.frame(500);
    expect(last().lngLat[0]).toBeCloseTo(5, 10);
    expect(last().rotation % 360).toBeCloseTo(0, 10);
    expect(m.pose()!.lngLat[0]).toBeCloseTo(5, 10);

    clock.frame(1000);
    expect(last()).toEqual(pose(10, 0, 10));
    expect(m.pose()).toBeUndefined();
    expect(m.target()).toBeUndefined();
    expect(clock.pending()).toBe(0);
  });

  it('reports the pose by the clock, between frames too', () => {
    const m = mover();
    m.moveTo(pose(0, 0), pose(10, 0), { duration: 1000 });
    clock.wait(600);
    expect(m.pose()!.lngLat[0]).toBeCloseTo(6, 10);
  });

  it('is where the elapsed time says on the first frame after frames stopped coming, as in a hidden tab', () => {
    const m = mover();
    m.moveTo(pose(0, 0), pose(10, 0), { duration: 1000 });
    clock.frame(100);

    clock.frame(5000);
    expect(last()).toEqual(pose(10, 0));
    expect(clock.pending()).toBe(0);
  });

  it.each([
    ['no duration', {}],
    ['a duration of 0', { duration: 0 }],
    ['a null duration', { duration: null }],
    ['a move longer than its maximum distance', { duration: 1000, maxDistance: DEGREE * 0.9 }]
  ])('jumps, drawing the destination at once, with %s', (_case, options) => {
    const m = mover();
    m.moveTo(pose(0, 0), pose(1, 0, 90), options);

    expect(drawn).toEqual([pose(1, 0, 90)]);
    expect(m.target()).toBeUndefined();
    expect(clock.pending()).toBe(0);
  });

  it('moves when the move is no longer than its maximum distance', () => {
    const m = mover();
    m.moveTo(pose(0, 0), pose(1, 0), { duration: 1000, maxDistance: DEGREE * 1.1 });
    expect(drawn).toEqual([]);
    expect(m.target()).toEqual(pose(1, 0));
  });

  it('turns in place over the time when only the angle changes, whatever the maximum distance', () => {
    const m = mover();
    m.moveTo(pose(3, 4, 0), pose(3, 4, 90), { duration: 1000, maxDistance: 1 });
    clock.frame(500);
    expect(last()).toEqual({ lngLat: [3, 4], rotation: 45 });
  });

  it('replaces the move in progress, from where the caller says it is', () => {
    const m = mover();
    m.moveTo(pose(0, 0), pose(10, 0), { duration: 1000 });
    clock.frame(500);

    m.moveTo(m.pose()!, pose(5, 10), { duration: 1000 });
    clock.frame(500);
    expect(last().lngLat[0]).toBeCloseTo(5, 10);
    expect(last().lngLat[1]).toBeCloseTo(0, 10);
    clock.frame(1000);
    expect(last().lngLat[0]).toBeCloseTo(5, 10);
    expect(last().lngLat[1]).toBeCloseTo(5, 0);
    clock.frame(1500);
    expect(last()).toEqual(pose(5, 10));
  });

  it('finish() draws the destination at once; stop() leaves the thing where it is', () => {
    const a = mover();
    a.moveTo(pose(0, 0), pose(10, 0), { duration: 1000 });
    clock.frame(500);
    a.finish();
    expect(last()).toEqual(pose(10, 0));

    const b = mover();
    b.moveTo(pose(0, 0), pose(10, 0), { duration: 1000 });
    const count = drawn.length;
    b.stop();
    clock.frame(600);
    expect(drawn).toHaveLength(count);
    expect(b.target()).toBeUndefined();
    expect(clock.pending()).toBe(0);
  });

  it('moves everything on one loop: one frame asked for at a time, however many move', () => {
    const movers = [mover(), mover(), mover()];
    movers.forEach((m, i) => m.moveTo(pose(i, 0), pose(i, 10), { duration: 1000 }));
    expect(clock.pending()).toBe(1);

    clock.frame(16);
    expect(drawn).toHaveLength(3);
    expect(clock.pending()).toBe(1);
    expect(clock.requests()).toBe(2);
  });

  describe('under prefers-reduced-motion: reduce', () => {
    it('jumps', () => {
      motion.set(true);
      const m = mover();
      m.moveTo(pose(0, 0), pose(1, 0), { duration: 1000 });

      expect(drawn).toEqual([pose(1, 0)]);
      expect(clock.pending()).toBe(0);
    });

    it('ends the moves in progress at their destinations when the setting turns on, and moves again once it is off', () => {
      const [a, b] = [mover(), mover()];
      a.moveTo(pose(0, 0), pose(10, 0), { duration: 1000 });
      b.moveTo(pose(0, 0), pose(0, 10), { duration: 1000 });
      clock.frame(100);

      motion.set(true);
      expect(drawn.slice(-2)).toEqual([pose(10, 0), pose(0, 10)]);
      expect(clock.pending()).toBe(0);

      motion.set(false);
      a.moveTo(pose(10, 0), pose(20, 0), { duration: 1000 });
      clock.frame(600);
      expect(last().lngLat[0]).toBeCloseTo(15, 10);
    });

    it('is followed only while something moves', () => {
      const m = mover();
      m.moveTo(pose(0, 0), pose(1, 0), { duration: 1000 });
      expect(motion.listeners.size).toBe(1);

      clock.frame(1000);
      expect(motion.listeners.size).toBe(0);
      m.moveTo(pose(1, 0), pose(2, 0), {});
      expect(motion.listeners.size).toBe(0);
    });
  });
});

describe('Movers', () => {
  let clock: FrameClock;
  let motion: ReturnType<typeof stubReducedMotion>;
  /** Each call to draw, as the keys and poses it drew, and which of them were still moving then. */
  const calls: { poses: Map<string, Pose>; moving: string[] }[] = [];
  let movers: Movers<string>;
  const last = () => calls[calls.length - 1];

  beforeEach(() => {
    calls.length = 0;
    clock = useFrameClock(0);
    motion = stubReducedMotion(false);
    movers = new Movers<string>((poses) =>
      calls.push({ poses: new Map(poses), moving: [...poses.keys()].filter((key) => movers.moving(key)) })
    );
  });
  afterEach(() => {
    stopAllMoves();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('moves many things on one callback of the loop, drawing each frame of all of them in one call', () => {
    movers.moveTo(
      [
        ['a', pose(0, 0, 350), pose(10, 0, 10)],
        ['b', pose(0, 0), pose(0, 10)]
      ],
      { duration: 1000 }
    );
    expect(calls).toEqual([]);
    expect(movers.size).toBe(2);
    expect(clock.pending()).toBe(1);

    clock.frame(250);
    expect(calls).toHaveLength(1);
    expect([...last().poses.keys()]).toEqual(['a', 'b']);
    expect(last().poses.get('a')!.lngLat[0]).toBeCloseTo(2.5, 10);
    expect(last().poses.get('a')!.rotation).toBeCloseTo(355, 10);
    expect(mercatorY(last().poses.get('b')!.lngLat[1])).toBeCloseTo(mercatorY(10) / 4, 10);
    expect(last().moving).toEqual(['a', 'b']);
    expect(clock.requests()).toBe(2);
  });

  it('ends each move exactly at its destination, is no longer moving it in that call, and stops asking for frames once none moves', () => {
    movers.moveTo([['a', pose(0, 0), pose(10, 0)]], { duration: 1000 });
    movers.moveTo([['b', pose(0, 0), pose(0, 10)]], { duration: 2000 });

    clock.frame(1000);
    expect(last().poses.get('a')).toEqual(pose(10, 0));
    expect(last().moving).toEqual(['b']);
    expect(movers.target('a')).toBeUndefined();
    expect(movers.size).toBe(1);

    clock.frame(1500);
    expect([...last().poses.keys()]).toEqual(['b']);

    clock.frame(2000);
    expect(last()).toEqual({ poses: new Map([['b', pose(0, 10)]]), moving: [] });
    expect(movers.size).toBe(0);
    expect(clock.pending()).toBe(0);
  });

  it('draws only those that move: the work of a frame is in proportion to them', () => {
    movers.moveTo([['a', pose(0, 0), pose(10, 0)]], { duration: 1000 });
    movers.moveTo([['b', pose(0, 0), pose(10, 0)]], { duration: 100 });
    clock.frame(100);
    clock.frame(200);

    expect([...last().poses.keys()]).toEqual(['a']);
  });

  it('reports where a thing is by the clock, and where it is going, between frames too', () => {
    movers.moveTo([['a', pose(0, 0, 0), pose(10, 0, 90)]], { duration: 1000 });
    clock.wait(600);

    expect(movers.pose('a')!.lngLat[0]).toBeCloseTo(6, 10);
    expect(movers.pose('a')!.rotation).toBeCloseTo(54, 10);
    expect(movers.target('a')).toEqual(pose(10, 0, 90));
    expect(movers.moving('a')).toBe(true);
    expect(movers.pose('b')).toBeUndefined();
    expect(movers.moving('b')).toBe(false);
  });

  it('replaces the move in progress of a thing given again, and leaves the others alone', () => {
    movers.moveTo(
      [
        ['a', pose(0, 0), pose(10, 0)],
        ['b', pose(0, 0), pose(0, 10)]
      ],
      { duration: 1000 }
    );
    clock.frame(500);

    movers.moveTo([['a', movers.pose('a')!, pose(5, 10)]], { duration: 1000 });
    clock.frame(1000);
    expect(last().poses.get('b')).toEqual(pose(0, 10));
    expect(last().poses.get('a')!.lngLat[0]).toBeCloseTo(5, 10);
    expect(last().moving).toEqual(['a']);
    clock.frame(1500);
    expect(last().poses.get('a')).toEqual(pose(5, 10));
  });

  it('draws the jumps of one call at once, in one call, none of them moving', () => {
    movers.moveTo([['moving', pose(0, 0), pose(0, 1)]], { duration: 1000 });

    movers.moveTo(
      [
        ['near', pose(0, 0), pose(0.5, 0)],
        ['far', pose(0, 0), pose(2, 0, 90)],
        ['moving', pose(0, 0.5), pose(0, 0.6)]
      ],
      { duration: 1000, maxDistance: DEGREE }
    );
    expect(calls).toEqual([{ poses: new Map([['far', pose(2, 0, 90)]]), moving: [] }]);
    expect(movers.moving('near')).toBe(true);
    expect(movers.moving('moving')).toBe(true);

    movers.moveTo(
      [
        ['near', pose(0, 0), pose(1, 0)],
        ['other', pose(0, 0), pose(3, 0)]
      ],
      {}
    );
    expect(last()).toEqual({ poses: new Map([['near', pose(1, 0)], ['other', pose(3, 0)]]), moving: [] });
    expect(movers.size).toBe(1);
  });

  it('finish() draws every destination at once, in one call; stop() leaves them where they are', () => {
    movers.moveTo(
      [
        ['a', pose(0, 0), pose(10, 0)],
        ['b', pose(0, 0), pose(0, 10)],
        ['c', pose(0, 0), pose(5, 5)]
      ],
      { duration: 1000 }
    );
    clock.frame(500);

    movers.stop(['c']);
    expect(movers.moving('c')).toBe(false);
    movers.finish();
    expect(last()).toEqual({ poses: new Map([['a', pose(10, 0)], ['b', pose(0, 10)]]), moving: [] });
    expect(clock.pending()).toBe(0);

    movers.moveTo([['a', pose(0, 0), pose(10, 0)]], { duration: 1000 });
    const count = calls.length;
    movers.stop();
    clock.frame(600);
    expect(calls).toHaveLength(count);
    expect(movers.size).toBe(0);
    expect(clock.pending()).toBe(0);
  });

  it('draws no frame while it is not ready, and draws where the clock says once it is', () => {
    let ready = false;
    const gated = new Movers<string>((poses) => calls.push({ poses: new Map(poses), moving: [] }), () => ready);
    gated.moveTo([['a', pose(0, 0), pose(10, 0)]], { duration: 1000 });

    clock.frame(100);
    clock.frame(200);
    expect(calls).toEqual([]);
    expect(clock.pending()).toBe(1);

    ready = true;
    clock.frame(300);
    expect(calls).toHaveLength(1);
    expect(last().poses.get('a')!.lngLat[0]).toBeCloseTo(3, 10);
  });

  it('ends the moves whose time is up while it is not ready, drawn at their destinations, and then asks for no frame', () => {
    const gated = new Movers<string>((poses) => calls.push({ poses: new Map(poses), moving: [] }), () => false);
    gated.moveTo([['a', pose(0, 0), pose(10, 0)]], { duration: 1000 });
    gated.moveTo([['b', pose(0, 0), pose(0, 10)]], { duration: 2000 });

    clock.frame(500);
    expect(calls).toEqual([]);
    clock.frame(1000);
    expect(calls).toEqual([{ poses: new Map([['a', pose(10, 0)]]), moving: [] }]);
    clock.frame(2500);
    expect(last()).toEqual({ poses: new Map([['b', pose(0, 10)]]), moving: [] });
    expect(gated.size).toBe(0);
    expect(clock.pending()).toBe(0);
  });

  it('draws a frame at once with drawNow(), apart from the loop, where the clock has the moves, as a frame would (#181)', () => {
    movers.moveTo(
      [
        ['a', pose(0, 0), pose(10, 0)],
        ['b', pose(0, 0), pose(0, 10)]
      ],
      { duration: 1000 }
    );
    movers.moveTo([['c', pose(0, 0), pose(5, 0)]], { duration: 100 });
    clock.wait(250);

    movers.drawNow();
    expect(calls).toHaveLength(1);
    expect([...last().poses.keys()]).toEqual(['a', 'b', 'c']);
    expect(last().poses.get('a')!.lngLat[0]).toBeCloseTo(2.5, 10);
    expect(last().poses.get('c')).toEqual(pose(5, 0));
    expect(last().moving).toEqual(['a', 'b']);
    // The loop goes on for the moves in progress.
    expect(clock.pending()).toBe(1);
  });

  it('draws nothing with drawNow() while nothing moves, and only the moves whose time is up while it is not ready', () => {
    movers.drawNow();
    expect(calls).toEqual([]);

    const gated = new Movers<string>((poses) => calls.push({ poses: new Map(poses), moving: [] }), () => false);
    gated.moveTo([['a', pose(0, 0), pose(10, 0)]], { duration: 1000 });
    gated.moveTo([['b', pose(0, 0), pose(0, 10)]], { duration: 100 });
    clock.wait(500);
    gated.drawNow();
    expect(calls).toEqual([{ poses: new Map([['b', pose(0, 10)]]), moving: [] }]);
  });

  it('shares the one loop with every other move of the page', () => {
    const drawn: Pose[] = [];
    new Mover((p) => drawn.push(p)).moveTo(pose(0, 0), pose(1, 0), { duration: 1000 });
    movers.moveTo([['a', pose(0, 0), pose(10, 0)]], { duration: 1000 });
    expect(clock.pending()).toBe(1);

    clock.frame(16);
    expect(drawn).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(clock.pending()).toBe(1);
  });

  it('is stopped with every other move by stopAllMoves()', () => {
    movers.moveTo([['a', pose(0, 0), pose(10, 0)]], { duration: 1000 });
    stopAllMoves();

    expect(movers.size).toBe(0);
    expect(clock.pending()).toBe(0);
  });

  describe('under prefers-reduced-motion: reduce', () => {
    it('jumps', () => {
      motion.set(true);
      movers.moveTo([['a', pose(0, 0), pose(1, 0)]], { duration: 1000 });

      expect(calls).toEqual([{ poses: new Map([['a', pose(1, 0)]]), moving: [] }]);
      expect(clock.pending()).toBe(0);
    });

    it('ends the moves in progress at their destinations, in one call, when the setting turns on', () => {
      movers.moveTo(
        [
          ['a', pose(0, 0), pose(10, 0)],
          ['b', pose(0, 0), pose(0, 10)]
        ],
        { duration: 1000 }
      );
      clock.frame(100);

      motion.set(true);
      expect(last()).toEqual({ poses: new Map([['a', pose(10, 0)], ['b', pose(0, 10)]]), moving: [] });
      expect(clock.pending()).toBe(0);
    });

    it('is followed only while something moves', () => {
      movers.moveTo([['a', pose(0, 0), pose(1, 0)]], { duration: 1000 });
      expect(motion.listeners.size).toBe(1);

      clock.frame(1000);
      expect(motion.listeners.size).toBe(0);
    });
  });
});
