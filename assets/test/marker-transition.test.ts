/**
 * `<.marker transition={ms}>`: a marker moves to a new `lng_lat` over that
 * time instead of jumping (#136), with the rules of core/movement.ts.
 *
 * - Without `transition` (or with 0), 0.5.0: a new position and rotation
 *   apply at once.
 * - With it, the marker goes from where it is drawn to the new position in
 *   a straight line on the map, linearly in time, and turns the short way
 *   over the same time. A new position during a move goes on from where
 *   the marker is by the clock: no jump, no queue.
 * - It jumps when the move is longer than `transition_max_distance`, and
 *   under `prefers-reduced-motion: reduce`, followed while it moves.
 * - The first position, on mount, when the map arrives, and on a map
 *   rendered again, is set at once; a style change leaves a move alone.
 * - The marker is never rebuilt to move; its popup follows it, and a slot
 *   content marker moves as the pin does.
 * - A drag stops a move, and a position sent during a drag is not applied.
 * - All moving markers share one animation frame loop, which stops when
 *   none moves.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { MarkerHook } from '../js/maplibrex/hooks';
import { type FrameClock, stubReducedMotion, useFrameClock } from './frame-clock';
import { mountHook, registerMap, resetEnvironment } from './helpers';
import { type FakeMap, Marker } from './mocks/maplibre-gl';

const base = {
  id: 'truck',
  mapId: 'map',
  lngLat: [0, 0],
  color: '#3FB1CE',
  scale: 1,
  rotation: 0,
  draggable: false,
  pitchAlignment: 'auto',
  rotationAlignment: 'auto'
};

/** A marker that moves over a second. */
const moving = { ...base, transition: 1000 };

/** 2πR / 360 with MapLibre's earth radius: a degree of longitude at the equator, in metres. */
const DEGREE = (2 * Math.PI * 6371008.8) / 360;

const marker = () => Marker.instances[Marker.instances.length - 1];
const lng = () => marker().lngLat[0];
const lat = () => marker().lngLat[1];

let map: FakeMap;
let clock: FrameClock;
let motion: ReturnType<typeof stubReducedMotion>;

beforeEach(() => {
  clock = useFrameClock(0);
  motion = stubReducedMotion(false);
  map = registerMap('map');
});

afterEach(() => {
  resetEnvironment();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a marker without transition', () => {
  it('jumps to a new position and rotation, as in 0.5.0, and asks for no frame', () => {
    const m = mountHook(MarkerHook, base);
    m.update({ ...base, lngLat: [1, 1], rotation: 90 });

    expect(marker().lngLat).toEqual([1, 1]);
    expect(marker().getRotation()).toBe(90);
    expect(clock.requests()).toBe(0);
  });

  it.each([['0', 0], ['null', null]])('jumps with a transition of %s', (_n, transition) => {
    const m = mountHook(MarkerHook, { ...base, transition });
    m.update({ ...base, transition, lngLat: [1, 1] });

    expect(marker().lngLat).toEqual([1, 1]);
    expect(clock.requests()).toBe(0);
  });
});

describe('a marker with transition', () => {
  it('moves from where it is drawn to the new position over that time, and arrives on time', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0] });
    expect(marker().lngLat).toEqual([0, 0]);

    clock.frame(250);
    expect(lng()).toBeCloseTo(2.5, 10);
    clock.frame(500);
    expect(lng()).toBeCloseTo(5, 10);
    clock.frame(1000);
    expect(marker().lngLat).toEqual([10, 0]);

    expect(clock.pending()).toBe(0);
    expect(Marker.instances).toHaveLength(1);
  });

  it('goes in a straight line on the map: Mercator, not longitude and latitude', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 60] });

    clock.frame(500);
    expect(lng()).toBeCloseTo(5, 10);
    // Halfway in latitude would be 30°.
    expect(lat()).toBeCloseTo(35.264, 3);
  });

  it('takes the short way round across the antimeridian', () => {
    const m = mountHook(MarkerHook, { ...moving, lngLat: [179, 0] });
    m.update({ ...moving, lngLat: [-179, 0] });

    clock.frame(500);
    expect(Math.abs(lng())).toBeCloseTo(180, 10);
    clock.frame(1000);
    expect(marker().lngLat).toEqual([-179, 0]);
  });

  it('turns the short way over the same time, with a move and on its own', () => {
    const m = mountHook(MarkerHook, { ...moving, rotation: 350 });
    m.update({ ...moving, lngLat: [2, 0], rotation: 10 });

    clock.frame(250);
    expect(marker().getRotation()).toBeCloseTo(355, 10);
    clock.frame(500);
    expect(marker().getRotation() % 360).toBeCloseTo(0, 10);
    expect(lng()).toBeCloseTo(1, 10);
    clock.frame(1000);
    expect(marker().getRotation()).toBe(10);

    m.update({ ...moving, lngLat: [2, 0], rotation: 100 });
    clock.frame(1500);
    expect(marker().getRotation()).toBeCloseTo(55, 10);
    expect(marker().lngLat).toEqual([2, 0]);
    clock.frame(2000);
    expect(marker().getRotation()).toBe(100);
  });

  it('goes on from where it is drawn when a new position arrives during a move, without a jump', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0] });
    clock.frame(500);

    m.update({ ...moving, lngLat: [5, 10] });
    clock.frame(516);
    expect(lng()).toBeCloseTo(5, 10);
    expect(lat()).toBeCloseTo(0.16, 2);

    clock.frame(1500);
    expect(marker().lngLat).toEqual([5, 10]);
  });

  it('keeps going to its position when only the rotation changes during a move', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0] });
    clock.frame(500);

    m.update({ ...moving, lngLat: [10, 0], rotation: 90 });
    clock.frame(1000);
    expect(lng()).toBeCloseTo(7.5, 10);
    expect(marker().getRotation()).toBeCloseTo(45, 10);
    clock.frame(1500);
    expect(marker().lngLat).toEqual([10, 0]);
  });

  it('is where the elapsed time says when frames stop coming, as in a hidden tab', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0] });
    clock.frame(100);

    // No frame while hidden; a report arrives meanwhile.
    clock.wait(600);
    m.update({ ...moving, lngLat: [20, 0] });
    clock.frame(600);
    expect(lng()).toBeCloseTo(6, 10);

    // Hidden past the end of the move: the first frame puts it there.
    clock.frame(5000);
    expect(marker().lngLat).toEqual([20, 0]);
    expect(clock.pending()).toBe(0);
  });

  it('jumps for a move longer than transition_max_distance, and moves for a shorter one', () => {
    const limited = { ...moving, transitionMaxDistance: DEGREE * 0.5 };
    const m = mountHook(MarkerHook, limited);

    m.update({ ...limited, lngLat: [1, 0] });
    expect(marker().lngLat).toEqual([1, 0]);
    expect(clock.requests()).toBe(0);

    m.update({ ...limited, lngLat: [1.4, 0] });
    clock.frame(500);
    expect(lng()).toBeCloseTo(1.2, 10);
  });

  it('jumps to a position when transition is taken away during a move', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0] });
    clock.frame(500);

    m.update({ ...base, lngLat: [20, 0] });
    expect(marker().lngLat).toEqual([20, 0]);
    expect(clock.pending()).toBe(0);
  });

  describe('under prefers-reduced-motion: reduce', () => {
    it('jumps', () => {
      motion.set(true);
      const m = mountHook(MarkerHook, moving);
      m.update({ ...moving, lngLat: [10, 0], rotation: 90 });

      expect(marker().lngLat).toEqual([10, 0]);
      expect(marker().getRotation()).toBe(90);
      expect(clock.requests()).toBe(0);
    });

    it('follows the setting while the page is open', () => {
      const m = mountHook(MarkerHook, moving);
      m.update({ ...moving, lngLat: [10, 0] });
      clock.frame(500);

      motion.set(true);
      expect(marker().lngLat).toEqual([10, 0]);
      expect(clock.pending()).toBe(0);

      motion.set(false);
      m.update({ ...moving, lngLat: [20, 0] });
      clock.frame(1000);
      expect(lng()).toBeCloseTo(15, 10);
    });
  });

  describe('is set at once, never moved from somewhere else', () => {
    it('at mount', () => {
      mountHook(MarkerHook, { ...moving, lngLat: [3, 4], rotation: 30 });

      expect(marker().lngLat).toEqual([3, 4]);
      expect(marker().getRotation()).toBe(30);
      expect(clock.requests()).toBe(0);
    });

    it('when its map arrives after it', () => {
      const later = { ...moving, mapId: 'later' };
      const m = mountHook(MarkerHook, later);
      m.update({ ...later, lngLat: [5, 6] });

      registerMap('later');
      expect(marker().lngLat).toEqual([5, 6]);
      expect(clock.requests()).toBe(0);
    });

    it('on a map rendered again under its id during a move: at its destination', () => {
      const m = mountHook(MarkerHook, { ...moving, popup: { id: 'truck-popup', text: 'Truck 7' } });
      m.update({ ...moving, lngLat: [10, 0], rotation: 90, popup: { id: 'truck-popup', text: 'Truck 7' } });
      clock.frame(500);
      const first = marker();

      MapManager.unregister('map', map as never);
      map.remove();
      const next = registerMap('map');

      expect(first.removed).toBe(true);
      expect(marker()).not.toBe(first);
      expect(marker().map).toBe(next);
      expect(marker().lngLat).toEqual([10, 0]);
      expect(marker().getRotation()).toBe(90);
      expect(clock.pending()).toBe(0);
    });
  });

  it('keeps moving through a map style change', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0] });
    clock.frame(250);

    changeStyle(map as never, 'https://example.com/style.json');
    clock.frame(500);
    expect(lng()).toBeCloseTo(5, 10);
    map.respondToStyleRequest();
    clock.frame(1000);

    expect(marker().lngLat).toEqual([10, 0]);
    expect(Marker.instances).toHaveLength(1);
  });

  it('moves its popup with it, open, without being rebuilt', () => {
    const popup = { id: 'truck-popup', text: 'Truck 7' };
    const m = mountHook(MarkerHook, { ...moving, popup });
    marker().getElement().click();
    const shown = marker().getPopup()!;
    expect(shown.isOpen()).toBe(true);

    m.update({ ...moving, popup, lngLat: [10, 0] });
    clock.frame(500);
    expect(shown.getLngLat()!.toArray()).toEqual(marker().lngLat);
    clock.frame(1000);
    expect(shown.getLngLat()!.toArray()).toEqual([10, 0]);
    expect(shown.isOpen()).toBe(true);
    expect(Marker.instances).toHaveLength(1);
  });

  it('moves a marker drawn as its slot content, in the same element', () => {
    const content = '<div data-marker-content style="display: contents;"><span id="dot"></span></div>';
    const m = mountHook(MarkerHook, moving, content);
    const element = marker().getElement();
    expect(element.querySelector('#dot')).not.toBeNull();

    m.update({ ...moving, lngLat: [10, 0], rotation: 45 });
    clock.frame(500);
    expect(lng()).toBeCloseTo(5, 10);
    clock.frame(1000);

    expect(Marker.instances).toHaveLength(1);
    expect(marker().getElement()).toBe(element);
    expect(element.querySelector('#dot')).not.toBeNull();
    expect(marker().lngLat).toEqual([10, 0]);
    expect(marker().getRotation()).toBe(45);
  });

  it('goes on moving on the marker rebuilt for a new anchor during a move, from where it was drawn', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0], rotation: 90 });
    clock.frame(500);
    const first = marker();

    m.update({ ...moving, lngLat: [10, 0], rotation: 90, anchor: 'bottom' });
    const second = marker();
    expect(second).not.toBe(first);
    expect(second.options.anchor).toBe('bottom');
    expect(second.lngLat[0]).toBeCloseTo(5, 10);
    expect(second.options.rotation).toBeCloseTo(45, 10);

    clock.frame(1000);
    expect(second.lngLat).toEqual([10, 0]);
    expect(second.getRotation()).toBe(90);
    expect(first.lngLat[0]).toBeCloseTo(5, 10);
  });

  it('moves from where it was drawn to a position that comes with a new anchor', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0] });
    clock.frame(500);

    m.update({ ...moving, lngLat: [0, 10], anchor: 'bottom' });
    expect(marker().lngLat[0]).toBeCloseTo(5, 10);
    clock.frame(1500);
    expect(marker().lngLat).toEqual([0, 10]);
  });

  describe('and a drag', () => {
    const draggable = { ...moving, draggable: true };

    it('stops a move: the pointer owns the position from then on, and the rotation is the one given', () => {
      const m = mountHook(MarkerHook, draggable);
      m.update({ ...draggable, lngLat: [10, 0], rotation: 90 });
      clock.frame(500);

      marker().pointerDown();
      map.emit('mousemove', { lngLat: [5, 1] });
      expect(clock.pending()).toBe(0);
      expect(marker().getRotation()).toBe(90);

      clock.frame(600);
      expect(marker().lngLat).toEqual([5, 1]);
      map.emit('mousemove', { lngLat: [6, 1] });
      expect(marker().lngLat).toEqual([6, 1]);
    });

    it('does not apply a position sent during it, and the next one moves the marker from where it was dropped', () => {
      const m = mountHook(MarkerHook, draggable);
      marker().pointerDown();
      map.emit('mousemove', { lngLat: [1, 1] });

      m.update({ ...draggable, lngLat: [20, 0], rotation: 30 });
      expect(clock.requests()).toBe(0);
      expect(marker().lngLat).toEqual([1, 1]);
      // A new rotation applies at once: the pointer only owns the position.
      expect(marker().getRotation()).toBe(30);

      map.emit('mousemove', { lngLat: [2, 2] });
      map.emit('mouseup');
      expect(marker().lngLat).toEqual([2, 2]);

      m.update({ ...draggable, lngLat: [4, 2], rotation: 30 });
      clock.frame(500);
      expect(lng()).toBeCloseTo(3, 10);
      clock.frame(1000);
      expect(marker().lngLat).toEqual([4, 2]);
    });
  });

  it('stops moving when it is destroyed', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0] });
    clock.frame(500);
    const moved = marker();

    m.destroy();
    expect(clock.pending()).toBe(0);
    expect(moved.removed).toBe(true);
    expect(motion.listeners.size).toBe(0);
  });

  it('moves every marker of the page on one loop, and stops asking for frames once none moves', () => {
    const hooks = [1, 2, 3].map((i) => mountHook(MarkerHook, { ...moving, id: `truck-${i}`, lngLat: [i, 0] }));
    hooks.forEach((m, i) => m.update({ ...moving, id: `truck-${i + 1}`, lngLat: [i + 1, 10] }));
    expect(clock.pending()).toBe(1);

    clock.frame(500);
    expect(clock.requests()).toBe(2);
    expect(Marker.instances.map((each) => each.lngLat[1])).toEqual([expect.closeTo(5, 0), expect.closeTo(5, 0), expect.closeTo(5, 0)]);

    clock.frame(1000);
    expect(clock.pending()).toBe(0);
    expect(motion.listeners.size).toBe(0);
  });
});
