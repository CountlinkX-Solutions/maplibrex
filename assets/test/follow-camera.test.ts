/**
 * `<.map follow={marker_id}>`: the camera follows a marker (#139), with the
 * rules of core/follow-camera.ts.
 *
 * - Without `follow`, 0.5.0: nothing follows anything, and the map has no
 *   camera update function of the library's.
 * - With it, the marker is at the centre of the map, moved with it on every
 *   frame of a move (`transition`) and with every jump, by one `jumpTo` per
 *   frame at most and no camera animation. Zoom, bearing and pitch stay as
 *   they are. The camera goes onto the marker when following starts:
 *   gliding over half a second to one on screen, jumping to one off screen,
 *   before the map has loaded, or under reduced motion.
 * - The user's zoom, rotation and pitch keep following: their gestures and
 *   animations go through the camera update function, which keeps the
 *   marker at the centre on their every frame, and the camera does not
 *   stop them. A drag of the map, the keyboard's arrows, a box zoom and the
 *   geolocate control take the camera: following ends, and
 *   `map:follow_ended` says so, with `reason: "user"`.
 * - A new `center` or `bounds`, and a camera command with a centre or
 *   bounds, end following too, with `reason: "command"`; a new zoom,
 *   bearing or pitch, and a command without a centre, keep it.
 * - A marker not on the map is followed once it comes (again); while it is
 *   away, or dragged by the user, the camera stays where it is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { MapHook, MarkerHook } from '../js/maplibrex/hooks';
import { type FrameClock, stubReducedMotion, useFrameClock } from './frame-clock';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';
import {
  type FakeMap,
  Map as MapLibreMap,
  Marker,
  type StyleSpec,
  useCameraStopOf5,
  useCameraUpdateOf5
} from './mocks/maplibre-gl';

const STYLE: StyleSpec = { version: 8, sources: {}, layers: [] };

/** The `data-config` the map component renders, plus `extra`. */
function mapConfig(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'map',
    center: [0, 0],
    zoom: 10,
    style: STYLE,
    bearing: 0,
    pitch: 0,
    interactive: true,
    attributionControl: true,
    ...extra
  };
}

/** A marker on the map "map", near its centre: on screen at zoom 10. */
const truck = {
  id: 'truck',
  mapId: 'map',
  lngLat: [0.01, 0.01],
  color: '#3FB1CE',
  scale: 1,
  rotation: 0,
  draggable: false,
  pitchAlignment: 'auto',
  rotationAlignment: 'auto',
  transition: 1000
};

/** A degree away from the centre: off screen at zoom 10 (about 1,450 pixels). */
const FAR: [number, number] = [1, 0];

let clock: FrameClock;
let motion: ReturnType<typeof stubReducedMotion>;

/**
 * The hooks a test mounted, destroyed after it as LiveView would: a map
 * hook left mounted would follow the markers of the next test, which the
 * page-wide registry of core/marker-positions.ts names alike.
 */
const mounted: MountedHook[] = [];

function track(m: MountedHook): MountedHook {
  const destroy = m.destroy;
  let destroyed = false;
  m.destroy = () => {
    if (destroyed) return;
    destroyed = true;
    destroy();
  };
  mounted.push(m);
  return m;
}

beforeEach(() => {
  clock = useFrameClock(0);
  motion = stubReducedMotion(false);
});

afterEach(() => {
  mounted.splice(0).reverse().forEach((m) => m.destroy());
  resetEnvironment();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mountMap(extra: Record<string, unknown> = {}): { m: MountedHook; map: FakeMap } {
  const m = track(mountHook(MapHook, mapConfig(extra)));
  return { m, map: MapManager.get('map') as unknown as FakeMap };
}

function mountMarker(config: Record<string, unknown>): MountedHook {
  return track(mountHook(MarkerHook, config));
}

function mountTruck(extra: Record<string, unknown> = {}): MountedHook {
  return mountMarker({ ...truck, ...extra });
}

/** The `map:follow_ended` pushes of the map, as their payloads. */
const endings = (m: MountedHook) =>
  (m.hook.pushEvent as ReturnType<typeof vi.fn>).mock.calls.filter(([event]) => event === 'map:follow_ended').map(([, payload]) => payload);

const markerLngLat = () => Marker.instances[Marker.instances.length - 1].lngLat;
const cameraUpdate = (map: FakeMap) => map._camera?.transformCameraUpdate ?? null;

/**
 * A touch event on the map's canvas, with `count` fingers on it: the first
 * at `at` (client pixels), the others 50 pixels apart.
 */
function touch(map: FakeMap, type: string, count: number, at: [number, number] = [100, 100]): Event {
  const event = new Event(type, { bubbles: true });
  const canvas = map.getCanvas();
  const touches = Array.from({ length: count }, (_, i) => ({ target: canvas, identifier: i, clientX: at[0] + 50 * i, clientY: at[1] }));
  Object.defineProperty(event, 'touches', { value: touches });
  canvas.dispatchEvent(event);
  return event;
}

describe('a map without follow', () => {
  it('leaves the camera alone when a marker moves, and sets no camera update function', () => {
    const { map } = mountMap();
    const m = mountTruck();
    m.update({ ...truck, lngLat: [0.02, 0.02] });
    clock.framesUntil(1000);

    expect(map.center).toEqual([0, 0]);
    expect(map.jumpTo).not.toHaveBeenCalled();
    expect(map.setTransformCameraUpdate).not.toHaveBeenCalled();
  });
});

describe('following a marker', () => {
  it('jumps to a marker off screen, then keeps it at the centre on every frame of its move', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });
    expect(map.center).toEqual(FAR);

    t.update({ ...truck, lngLat: [1.01, 0.01] });
    map.jumpTo.mockClear();
    for (const at of [16, 250, 500, 1000]) {
      clock.frame(at);
      expect(map.center).toEqual(markerLngLat());
    }
    expect(map.center).toEqual([1.01, 0.01]);
    expect(map.jumpTo).toHaveBeenCalledTimes(4);
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(map.easeTo).not.toHaveBeenCalled();
    expect(endings(m)).toEqual([]);
  });

  it('glides onto a marker on screen over half a second, then stops asking for frames', () => {
    const { map } = mountMap({ follow: 'truck' });
    mountTruck();
    expect(map.center).toEqual([0, 0]);

    clock.frame(250);
    expect(map.center[0]).toBeCloseTo(0.005, 6);
    expect(map.center[1]).toBeCloseTo(0.005, 6);
    clock.frame(500);
    expect(map.center).toEqual([0.01, 0.01]);
    expect(clock.pending()).toBe(0);
  });

  it('jumps onto the marker while the map has not loaded yet', () => {
    MapLibreMap.deferStyleLoad = true;
    const { map } = mountMap({ follow: 'truck' });
    mountTruck();

    expect(map.center).toEqual([0.01, 0.01]);
  });

  it('keeps the zoom, bearing and pitch', () => {
    const { map } = mountMap({ follow: 'truck', zoom: 12, bearing: 30, pitch: 40 });
    const t = mountTruck({ lngLat: FAR });
    t.update({ ...truck, lngLat: [1.01, 0] });
    clock.framesUntil(1000);

    expect(map.center).toEqual([1.01, 0]);
    expect([map.zoom, map.bearing, map.pitch]).toEqual([12, 30, 40]);
  });

  it('jumps with a marker that jumps', () => {
    const { map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR, transition: null });
    t.update({ ...truck, transition: null, lngLat: [2, 2] });

    expect(map.center).toEqual([2, 2]);
    expect(clock.pending()).toBe(0);
  });

  it('does not move the camera when the marker only turns', () => {
    const { map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR, transition: null });
    map.jumpTo.mockClear();
    t.update({ ...truck, lngLat: FAR, transition: null, rotation: 90 });

    expect(map.jumpTo).not.toHaveBeenCalled();
  });

  it('keeps the zoom on a globe, where a centre alone would change it', () => {
    const { map } = mountMap({ follow: 'truck', projection: 'globe', zoom: 4 });
    const zoomed = vi.fn();
    map.on('zoomstart', zoomed);
    const t = mountTruck({ lngLat: [0, 60], transition: null });
    t.update({ ...truck, transition: null, lngLat: [0, 70] });

    expect(map.center).toEqual([0, 70]);
    expect(map.zoom).toBe(4);
    expect(zoomed).not.toHaveBeenCalled();
  });

  it('moves the camera once per frame while it glides and the marker moves', () => {
    const { map } = mountMap({ follow: 'truck' });
    const t = mountTruck();
    t.update({ ...truck, lngLat: [0.02, 0.02] });
    map.jumpTo.mockClear();
    clock.framesUntil(1000, 50);

    expect(map.jumpTo).toHaveBeenCalledTimes(20);
    expect(map.center).toEqual([0.02, 0.02]);
  });
});

describe('a followed marker that is not on the map', () => {
  it('is followed once it comes', () => {
    const { map } = mountMap({ follow: 'truck' });
    expect(cameraUpdate(map)).toBeNull();

    mountTruck({ lngLat: FAR });

    expect(map.center).toEqual(FAR);
  });

  it('leaves the camera where it is while it is away, and is followed again when it comes back', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });
    t.destroy();

    expect(map.center).toEqual(FAR);
    expect(cameraUpdate(map)).toBeNull();
    map.userMove({ zoom: 12 }, { handler: 'scrollZoom' });
    expect(map.center).toEqual(FAR);

    mountTruck({ lngLat: [-1, 0] });
    expect(map.center).toEqual([-1, 0]);
    expect(endings(m)).toEqual([]);
  });
});

describe('the user taking the camera', () => {
  it('a drag ends following, moves the map from its first step, and tells the LiveView', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });

    map.userMove({ center: [5, 5] }, { handler: 'dragPan' });

    expect(map.center).toEqual([5, 5]);
    expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'user' }]);
    expect(cameraUpdate(map)).toBeNull();
    t.update({ ...truck, lngLat: [1.01, 0] });
    clock.framesUntil(1000);
    expect(map.center).toEqual([5, 5]);
  });

  it('ends following without a push when the map does not ask for map:follow_ended', () => {
    const { m, map } = mountMap({ follow: 'truck', events: [] });
    mountTruck({ lngLat: FAR });

    map.userMove({ center: [5, 5] }, { handler: 'dragPan' });

    expect(m.hook.pushEvent).not.toHaveBeenCalled();
    expect(cameraUpdate(map)).toBeNull();
  });

  it('a drag ends following also while the marker is not on the map', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    map.userMove({ center: [5, 5] }, { handler: 'dragPan' });

    mountTruck({ lngLat: FAR });

    expect(map.center).toEqual([5, 5]);
    expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'user' }]);
  });

  it('a wheel zoom keeps following: the marker stays at the centre on its frames, and it is not stopped', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });
    t.update({ ...truck, lngLat: [1.01, 0] });
    clock.frame(100);
    map.jumpTo.mockClear();

    // Zooming around the cursor would move the centre: the marker stays there,
    // on every frame of the zoom, which the camera does not stop.
    map.userMove({ zoom: 11, center: [1.1, 0.1] }, { handler: 'scrollZoom', ended: false });
    expect(map.center).toEqual(markerLngLat());
    expect(map.zoom).toBe(11);
    for (const [at, zoom] of [[116, 11.2], [132, 11.4], [148, 11.5]] as const) {
      clock.frame(at);
      expect(map.jumpTo).not.toHaveBeenCalled();
      map.userMove({ zoom, center: [1.1, 0.1] }, { handler: 'scrollZoom', ended: false });
      expect(map.center).toEqual(markerLngLat());
    }

    // The zoom ends: the camera follows the marker, which moved on meanwhile.
    clock.frame(164);
    map.userMove({ zoom: 11.5 }, { handler: 'scrollZoom' });
    clock.framesUntil(1000);
    expect(map.center).toEqual([1.01, 0]);
    expect(map.zoom).toBe(11.5);
    expect(endings(m)).toEqual([]);
    expect(cameraUpdate(map)).not.toBeNull();
  });

  it('keeps the marker at the centre on every frame after a wheel zoom’s last one, at once, until MapLibre ends the zoom', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });
    t.update({ ...truck, lngLat: [1.01, 0] });
    clock.frame(100);
    const wheel = new WheelEvent('wheel');
    map.userMove({ zoom: 11, center: [1.1, 0.1] }, { handler: 'scrollZoom', ended: false, originalEvent: wheel });

    // Its last frame is drawn: MapLibre counts the wheel as active and
    // zooming for 200 ms more, with no frame to come (maplibre-gl 5.24, 6.5
    // and 6.20). The camera is on the marker on the next frame, and on every
    // one after, with no glide: the zoom's frames had it at the centre.
    map.scrollZoom.active = false;
    map.scrollZoom.settling = true;
    expect(map.isMoving()).toBe(true);
    for (let at = 116; at <= 300; at += 16) {
      clock.frame(at);
      expect(map.center).toEqual(markerLngLat());
    }

    // The 200 ms are over: maplibre-gl 6.20 counts the map as moving until
    // its next frame, which fires zoomend and moveend.
    map.scrollZoom.settling = false;
    expect(map.isMoving()).toBe(true);
    clock.frame(316);
    expect(map.center).toEqual(markerLngLat());
    map.userMove({}, { originalEvent: wheel });

    for (let at = 332; at <= 1004; at += 16) {
      clock.frame(at);
      expect(map.center).toEqual(markerLngLat());
    }
    expect(map.center).toEqual([1.01, 0]);
    expect(map.zoom).toBe(11);
    expect(endings(m)).toEqual([]);
    expect(clock.pending()).toBe(0);
  });

  it('a rotation let go, its end still to come, is not stopped: the camera waits for it', () => {
    // MapLibre ends a gesture, or starts its inertia, on the frame after the
    // handler lets go; a jump meanwhile would stop it on maplibre-gl 5 and 6.5.
    const { map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });
    t.update({ ...truck, lngLat: [1.01, 0] });
    map.userMove({ bearing: 10 }, { handler: 'dragRotate', ended: false });
    map.dragRotate.active = false;
    map.jumpTo.mockClear();

    clock.frame(100);
    expect(map.jumpTo).not.toHaveBeenCalled();
    map.userMove({ bearing: 10 });
    clock.framesUntil(1000);
    expect(map.center).toEqual([1.01, 0]);
  });

  it('a rotation held still is not stopped: the camera waits for its next frame', () => {
    const { map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });
    t.update({ ...truck, lngLat: [1.01, 0] });
    map.userMove({ bearing: 10 }, { handler: 'dragRotate', ended: false });
    map.jumpTo.mockClear();

    clock.frame(100);
    expect(map.jumpTo).not.toHaveBeenCalled();
    map.userMove({ bearing: 20 }, { handler: 'dragRotate' });
    expect(map.center).toEqual(markerLngLat());
  });

  it('a pinch keeps following; a finger lifted and the other dragging ends it', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    const twoFingers = touch(map, 'touchstart', 2);
    map.userMove({ zoom: 11, center: [1.2, 0.2] }, { handler: 'dragPan', ended: false, originalEvent: twoFingers });
    expect(map.center).toEqual(FAR);
    expect(map.zoom).toBe(11);
    expect(endings(m)).toEqual([]);

    const oneFinger = touch(map, 'touchend', 1);
    map.userMove({ center: [3, 3] }, { handler: 'dragPan', originalEvent: oneFinger });
    expect(map.center).toEqual([3, 3]);
    expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'user' }]);
  });

  describe.each([
    ['maplibre-gl 6, whose camera methods leave the gesture handlers alone', (_map: FakeMap) => {}],
    [
      'maplibre-gl 5, whose camera methods reset them (#193)',
      (map: FakeMap) => {
        useCameraUpdateOf5(map);
        useCameraStopOf5(map);
      }
    ]
  ])('fingers on the map while the marker moves, on %s', (_, asMajor) => {
    /** A map following the truck, which moves on from FAR over a second, the camera on it at 100 ms. */
    function followMoving(): { m: MountedHook; map: FakeMap } {
      const { m, map } = mountMap({ follow: 'truck' });
      asMajor(map);
      const t = mountTruck({ lngLat: FAR });
      t.update({ ...truck, lngLat: [1.01, 0] });
      clock.frame(100);
      expect(map.center).toEqual(markerLngLat());
      return { m, map };
    }

    it('a pinch zooms and rotates, with the marker at the centre on its frames; the camera follows on once the fingers are lifted', () => {
      const { m, map } = followMoving();

      // MapLibre zooms once the fingers have moved apart far enough: frames
      // of the marker's move come before that.
      const fingers = touch(map, 'touchstart', 2);
      clock.frame(116);
      clock.frame(132);
      touch(map, 'touchmove', 2, [60, 100]);
      map.userMove({ zoom: 11, bearing: 10, center: [1.2, 0.2] }, { handler: 'touchZoomRotate', ended: false, originalEvent: fingers });
      expect([map.zoom, map.bearing]).toEqual([11, 10]);
      expect(map.center).toEqual(markerLngLat());
      clock.frame(148);
      map.userMove({ zoom: 12, bearing: 20, center: [1.2, 0.2] }, { handler: 'touchZoomRotate', originalEvent: fingers });
      expect([map.zoom, map.bearing]).toEqual([12, 20]);
      expect(map.center).toEqual(markerLngLat());
      touch(map, 'touchend', 0, [60, 100]);

      // A pinch is no tap: the camera goes back onto the marker at once.
      map.jumpTo.mockClear();
      clock.framesUntil(196);
      expect(map.jumpTo).toHaveBeenCalled();
      clock.framesUntil(1600);
      expect(map.center).toEqual([1.01, 0]);
      expect([map.zoom, map.bearing]).toEqual([12, 20]);
      expect(endings(m)).toEqual([]);
      expect(clock.pending()).toBe(0);
    });

    it('fingers resting on the map: the camera leaves them the map, and goes back onto the marker once they are lifted', () => {
      const { m, map } = followMoving();
      map.jumpTo.mockClear();

      touch(map, 'touchstart', 2);
      clock.framesUntil(1000);
      expect(map.jumpTo).not.toHaveBeenCalled();
      touch(map, 'touchend', 1);
      clock.framesUntil(1100);
      expect(map.jumpTo).not.toHaveBeenCalled();

      touch(map, 'touchend', 0);
      clock.framesUntil(1700);
      expect(map.center).toEqual([1.01, 0]);
      expect(endings(m)).toEqual([]);
      expect(clock.pending()).toBe(0);
    });

    it('a tap then a drag of the next finger zooms, with the marker at the centre: the camera holds still from the tap on', () => {
      const { m, map } = followMoving();
      map.jumpTo.mockClear();

      touch(map, 'touchstart', 1);
      clock.frame(116);
      touch(map, 'touchend', 0);
      // The marker moves on before the next finger comes, within MapLibre's
      // tap interval and near the tap.
      clock.framesUntil(300);
      const finger = touch(map, 'touchstart', 1, [105, 110]);
      clock.frame(316);
      touch(map, 'touchmove', 1, [105, 160]);
      map.userMove({ zoom: 11 }, { handler: 'touchZoomRotate', ended: false, originalEvent: finger });
      expect(map.zoom).toBe(11);
      expect(map.center).toEqual(markerLngLat());
      clock.frame(332);
      touch(map, 'touchmove', 1, [105, 210]);
      map.userMove({ zoom: 12 }, { handler: 'touchZoomRotate', originalEvent: finger });
      expect(map.center).toEqual(markerLngLat());
      expect(map.jumpTo).not.toHaveBeenCalled();
      touch(map, 'touchend', 0, [105, 210]);

      clock.framesUntil(1600);
      expect(map.center).toEqual([1.01, 0]);
      expect(map.zoom).toBe(12);
      expect(endings(m)).toEqual([]);
      expect(clock.pending()).toBe(0);
    });

    it('a tap, or a double tap, holds the camera still for MapLibre’s tap interval after it; then the camera glides back onto the marker', () => {
      const { m, map } = followMoving();
      map.jumpTo.mockClear();

      touch(map, 'touchstart', 1);
      clock.frame(116);
      touch(map, 'touchend', 0);
      clock.framesUntil(300);
      touch(map, 'touchstart', 1, [110, 100]);
      clock.frame(316);
      touch(map, 'touchend', 0, [110, 100]);
      clock.framesUntil(812);
      expect(map.jumpTo).not.toHaveBeenCalled();

      clock.framesUntil(1600);
      expect(map.center).toEqual([1.01, 0]);
      expect(endings(m)).toEqual([]);
      expect(clock.pending()).toBe(0);
    });

    it('a drag with one finger ends following', () => {
      const { m, map } = followMoving();

      const finger = touch(map, 'touchstart', 1);
      clock.frame(116);
      touch(map, 'touchmove', 1, [100, 160]);
      map.userMove({ center: [3, 3] }, { handler: 'dragPan', originalEvent: finger });
      touch(map, 'touchend', 0, [100, 160]);
      clock.framesUntil(1000);

      expect(map.center).toEqual([3, 3]);
      expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'user' }]);
    });
  });

  it('a rotation or a pitch keeps following, with the marker at the centre', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    map.userMove({ bearing: 30, pitch: 20, center: [1.5, 0] }, { handler: 'dragRotate' });

    expect(map.center).toEqual(FAR);
    expect([map.bearing, map.pitch]).toEqual([30, 20]);
    expect(endings(m)).toEqual([]);
  });

  it('a double-click zoom keeps following, with the marker at the centre', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    map.easeTo({ zoom: 11, center: [1.5, 0] }, { originalEvent: new MouseEvent('dblclick') });

    expect(map.center).toEqual(FAR);
    expect(map.zoom).toBe(11);
    expect(endings(m)).toEqual([]);
  });

  it('the arrow keys end following; the zoom keys do not', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    map.easeTo({ zoom: 11 }, { originalEvent: new KeyboardEvent('keydown', { key: '+' }) });
    map.easeTo({ bearing: 15 }, { originalEvent: new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true }) });
    expect(endings(m)).toEqual([]);

    map.easeTo({ center: [1.1, 0] }, { originalEvent: new KeyboardEvent('keydown', { key: 'ArrowRight' }) });
    expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'user' }]);
    expect(cameraUpdate(map)).toBeNull();
  });

  it('a box zoom ends following', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    map.emit('boxzoomend', { type: 'boxzoomend', originalEvent: new MouseEvent('mouseup') });

    expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'user' }]);
  });

  it('the geolocate control ends following', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    map.emit('movestart', { type: 'movestart', geolocateSource: true });

    expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'user' }]);
  });

  it('stays ended when the LiveView renders the same follow again, and starts again when it changes', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });
    map.userMove({ center: [5, 5] }, { handler: 'dragPan' });

    m.update(mapConfig({ follow: 'truck', zoom: 11 }));
    expect(map.center).toEqual([5, 5]);

    m.update(mapConfig({ follow: null, zoom: 11 }));
    m.update(mapConfig({ follow: 'truck', zoom: 11 }));
    expect(map.center).toEqual(FAR);
    expect(endings(m)).toHaveLength(1);
  });
});

describe('the LiveView moving the camera', () => {
  it('a new center ends following, the map goes there, and the LiveView is told', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    m.update(mapConfig({ follow: 'truck', center: [8, 8] }));

    expect(map.center).toEqual([8, 8]);
    expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'command' }]);
  });

  it('new bounds end following', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    m.update(mapConfig({ follow: 'truck', bounds: [[6, 6], [8, 8]] }));

    expect(map.center).toEqual([7, 7]);
    expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'command' }]);
  });

  it('a new zoom, bearing or pitch keeps following, with the marker at the centre', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    m.update(mapConfig({ follow: 'truck', zoom: 13, bearing: 45, pitch: 30 }));

    expect(map.center).toEqual(FAR);
    expect([map.zoom, map.bearing, map.pitch]).toEqual([13, 45, 30]);
    expect(endings(m)).toEqual([]);
  });

  it('a pushed map:fly_to or map:jump_to with a center, or map:fit_bounds, ends following, and the map goes there', () => {
    for (const [event, payload, centre] of [
      ['map:fly_to', { center: [8, 8] }, [8, 8]],
      ['map:jump_to', { center: [8, 8] }, [8, 8]],
      ['map:fit_bounds', { bounds: [[6, 6], [8, 8]] }, [7, 7]]
    ] as const) {
      const { m, map } = mountMap({ follow: 'truck' });
      const t = mountTruck({ lngLat: FAR });

      m.pushFromServer(event, payload);

      expect(map.center).toEqual(centre);
      expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'command' }]);
      t.destroy();
      m.destroy();
    }
  });

  it('a pushed command without a center keeps following', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    m.pushFromServer('map:fly_to', { zoom: 12 });
    m.pushFromServer('map:zoom_in', {});
    m.pushFromServer('map:set_bearing', { bearing: 20 });

    expect(map.center).toEqual(FAR);
    expect([map.zoom, map.bearing]).toEqual([13, 20]);
    expect(endings(m)).toEqual([]);
  });

  it('a JS command with a center ends following; one without keeps it', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });

    m.el.dispatchEvent(new CustomEvent('maplibrex:zoom_in'));
    expect(endings(m)).toEqual([]);
    expect(map.center).toEqual(FAR);

    m.el.dispatchEvent(new CustomEvent('maplibrex:fly_to', { detail: { center: [8, 8], zoom: 9 } }));
    expect(map.center).toEqual([8, 8]);
    expect(endings(m)).toEqual([{ mapId: 'map', markerId: 'truck', reason: 'command' }]);
  });

  it('a new follow in the same render as a new center wins, and nothing is pushed', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ lngLat: FAR });
    mountMarker({ ...truck, id: 'van', lngLat: [-1, 0] });

    m.update(mapConfig({ follow: 'van', center: [8, 8] }));

    expect(map.center).toEqual([-1, 0]);
    expect(endings(m)).toEqual([]);
  });
});

describe('the LiveView changing follow', () => {
  it('to another marker: the camera goes to it, and nothing is pushed', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });
    mountMarker({ ...truck, id: 'van', lngLat: [-1, 0] });

    m.update(mapConfig({ follow: 'van' }));
    expect(map.center).toEqual([-1, 0]);
    t.update({ ...truck, lngLat: [1.01, 0] });
    clock.framesUntil(1000);
    expect(map.center).toEqual([-1, 0]);
    expect(endings(m)).toEqual([]);
  });

  it('to none: the camera stays where it is, without its camera update function, and nothing is pushed', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });

    m.update(mapConfig({ follow: null }));
    t.update({ ...truck, lngLat: [1.01, 0] });
    clock.framesUntil(1000);

    expect(map.center).toEqual(FAR);
    expect(cameraUpdate(map)).toBeNull();
    map.userMove({ center: [5, 5] }, { handler: 'dragPan' });
    expect(endings(m)).toEqual([]);
  });
});

describe('the user dragging the followed marker', () => {
  it('holds the camera during the drag, and glides onto the marker where it is dropped', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    mountTruck({ draggable: true, lngLat: [0, 0] });
    const marker = Marker.instances[0];

    marker.pointerDown();
    map.emit('mousemove', { lngLat: [0.01, 0] });
    map.emit('mousemove', { lngLat: [0.02, 0] });
    expect(map.center).toEqual([0, 0]);

    map.emit('mouseup');
    clock.frame(250);
    expect(map.center[0]).toBeCloseTo(0.01, 6);
    clock.frame(500);
    expect(map.center).toEqual([0.02, 0]);
    expect(endings(m)).toEqual([]);
  });
});

describe('under reduced motion', () => {
  it('jumps onto a marker on screen instead of gliding', () => {
    motion.set(true);
    const { map } = mountMap({ follow: 'truck' });
    mountTruck();

    expect(map.center).toEqual([0.01, 0.01]);
    expect(clock.pending()).toBe(0);
  });

  it('jumps with the marker, which jumps', () => {
    motion.set(true);
    const { map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });
    t.update({ ...truck, lngLat: [1.01, 0] });

    expect(map.center).toEqual([1.01, 0]);
    expect(clock.pending()).toBe(0);
  });
});

describe('a map with an opening flight', () => {
  it('does not fly once it follows a marker', () => {
    const from = { center: [80, -20], zoom: 0.8, bearing: 0, pitch: 0 };
    const { map } = mountMap({ follow: 'truck', fly: { from, duration: 1000 } });
    mountTruck({ lngLat: FAR });

    map.emit('idle', { type: 'idle' });

    expect(map.flyTo).not.toHaveBeenCalled();
    expect(map.center).toEqual(FAR);
  });
});

describe('the camera update function', () => {
  it('goes after the application’s own, and gives that back when following stops', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    const own = vi.fn(() => ({ zoom: 9 }));
    map.setTransformCameraUpdate?.(own);
    mountTruck({ lngLat: FAR });

    map.userMove({ zoom: 12, center: [1.5, 0] }, { handler: 'scrollZoom' });
    expect(own).toHaveBeenCalled();
    expect(map.center).toEqual(FAR);
    expect(map.zoom).toBe(9);

    m.update(mapConfig({ follow: null }));
    expect(cameraUpdate(map)).toBe(own);
  });

  it('is set as maplibre-gl 5 takes it, on its property', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    useCameraUpdateOf5(map);
    mountTruck({ lngLat: FAR });

    map.userMove({ zoom: 12, center: [1.5, 0] }, { handler: 'scrollZoom' });
    expect(map.center).toEqual(FAR);

    m.update(mapConfig({ follow: null }));
    expect(map.transformCameraUpdate).toBeNull();
  });
});

describe('a map that is removed', () => {
  it('stops following, without a push and without moving the removed map', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    const t = mountTruck({ lngLat: FAR });
    m.destroy();
    map.jumpTo.mockClear();

    t.update({ ...truck, lngLat: [1.01, 0] });
    clock.framesUntil(1000);

    expect(map.jumpTo).not.toHaveBeenCalled();
    expect(endings(m)).toEqual([]);
  });
});
