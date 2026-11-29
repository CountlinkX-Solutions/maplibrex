/**
 * A map with `fly` opens at a starting camera far out and, on its first
 * `idle`, flies to the camera it would have opened at without `fly`: its
 * centre, zoom, bearing and pitch, the configured defaults, or its bounds
 * (#56). The flight runs once per mount and never forces itself on anyone:
 * - with prefers-reduced-motion, the map opens at its camera and does not fly;
 * - a user, a command or a camera the LiveView sets, before or during the
 *   flight, wins over it, and it does not resume;
 * - its own camera reports, rendered back by the LiveView, do not cut it, nor
 *   does a re-render that changes something else (#49).
 * A map without `fly` behaves exactly as before.
 *
 * The FakeMap animates `flyTo` here (`animateFlights`), over its duration,
 * as MapLibre does; fake timers drive it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { MapHook } from '../js/maplibrex/hooks';
import type { FakeMap, StyleSpec } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';

const STYLE: StyleSpec = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }] };
const LISBON: [number, number] = [-9.14, 38.72];
/** LISBON moved a millionth of a degree (about 11 cm) north. */
const NUDGED_LISBON: [number, number] = [LISBON[0], LISBON[1] + 1e-6];
const PARIS: [number, number] = [2.35, 48.85];
const MADRID: [number, number] = [-3.7038, 40.4168];
/** MADRID as MapLibre reported it in #67, after landing there: float noise. */
const NOISY_MADRID: [number, number] = [-3.703800000000001, 40.4168];
/** What the component sends for `fly` alone. */
const FROM = { center: [80, -20] as [number, number], zoom: 0.8, bearing: 0, pitch: 0 };
const FLY = { from: FROM, duration: 2800 };
const DESTINATION = { center: LISBON, zoom: 11, bearing: 0, pitch: 0 };

/** The `data-config` the map component renders, plus `extra`. */
function configFor(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'map',
    center: LISBON,
    zoom: 11,
    style: STYLE,
    bearing: 0,
    pitch: 0,
    interactive: true,
    attributionControl: true,
    ...extra
  };
}

/** Mount the map hook; the map's flyTo animates. */
function mountMap(extra: Record<string, unknown> = { fly: FLY }): { m: MountedHook; map: FakeMap } {
  const m = mountHook(MapHook, configFor(extra));
  const map = MapManager.get('map') as unknown as FakeMap;
  map.animateFlights = true;
  return { m, map };
}

function cameraOf(map: FakeMap) {
  const { lng, lat } = map.getCenter();
  return { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
}

/** The payloads of every `event` a hook pushed. */
function pushed(m: MountedHook, event = 'map:moved'): any[] {
  return m.hook.pushEvent.mock.calls.filter(([name]: [string]) => name === event).map(([, payload]: [string, any]) => payload);
}

/** The options of every flyTo the map was given. */
function flights(map: FakeMap): any[] {
  return map.flyTo.mock.calls.map(([options]) => options);
}

/** What a LiveView with the README's `map:moved` handler renders back. */
function readmeAnswer(moved: { center: unknown; zoom: unknown }) {
  return configFor({ fly: FLY, center: moved.center, zoom: moved.zoom });
}

/** prefers-reduced-motion as the browser reports it. */
function stubReducedMotion(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)',
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('A map without fly (#56)', () => {
  it('opens at its camera and never flies, as before', () => {
    const { map } = mountMap({});

    map.emit('idle');
    map.emit('idle');

    expect(cameraOf(map)).toEqual(DESTINATION);
    expect(map.jumpTo).not.toHaveBeenCalled();
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(map.listenerCount('idle')).toBe(0);
  });
});

describe('A map with fly (#56)', () => {
  it('opens at the starting camera, created with the same options as without fly, and pushes nothing for it', () => {
    const { m, map } = mountMap();
    vi.advanceTimersByTime(1000);

    expect(cameraOf(map)).toEqual(FROM);
    expect((map as unknown as { options: Record<string, unknown> }).options).toMatchObject({ center: LISBON, zoom: 11 });
    expect(pushed(m)).toEqual([]);
  });

  it('flies to its camera on the first idle, once, without essential so that MapLibre respects reduced motion too', () => {
    const { map } = mountMap();

    map.emit('idle');

    expect(flights(map)).toEqual([{ ...DESTINATION, duration: 2800 }]);
    expect(map.isMoving()).toBe(true);
    vi.advanceTimersByTime(1400);
    expect(cameraOf(map).zoom).toBeGreaterThan(FROM.zoom);
    vi.advanceTimersByTime(1400);
    expect(cameraOf(map)).toEqual(DESTINATION);

    map.emit('idle');
    vi.advanceTimersByTime(5000);
    expect(map.flyTo).toHaveBeenCalledTimes(1);
  });

  it('sends speed and curve without a duration, so that MapLibre works the duration out from them', () => {
    const { map } = mountMap({ fly: { from: FROM, speed: 0.8, curve: 1.6 } });

    map.emit('idle');

    expect(flights(map)).toEqual([{ ...DESTINATION, speed: 0.8, curve: 1.6 }]);
    expect(flights(map)[0]).not.toHaveProperty('duration');
  });

  it('starts from the starting camera it is given, bearing and pitch included', () => {
    const from = { center: [10, 20], zoom: 2, bearing: 30, pitch: 40 };
    const { map } = mountMap({ fly: { from, duration: 1000 } });

    expect(cameraOf(map)).toEqual(from);
    map.emit('idle');
    vi.advanceTimersByTime(1000);
    expect(cameraOf(map)).toEqual(DESTINATION);
  });

  it('flies to the configured default camera when the map has no centre or zoom (#25)', () => {
    const { map } = mountMap({ fly: FLY, center: null, zoom: null, defaultCenter: PARIS, defaultZoom: 6 });

    expect(cameraOf(map)).toEqual(FROM);
    map.emit('idle');

    expect(flights(map)).toEqual([{ center: PARIS, zoom: 6, bearing: 0, pitch: 0, duration: 2800 }]);
  });

  it('flies to its bounds, fitted as the map opens on them', () => {
    // The FakeMap fits bounds by centring them.
    const { map } = mountMap({ fly: FLY, bounds: [[-10, 35], [5, 44]] });

    expect(cameraOf(map)).toEqual(FROM);
    map.emit('idle');

    expect(flights(map)).toEqual([{ center: [-2.5, 39.5], zoom: 11, bearing: 0, pitch: 0, duration: 2800 }]);
  });

  it('ends with one map:moved where it lands; the LiveView rendering that camera back leaves the map alone', () => {
    const { m, map } = mountMap();
    map.emit('idle');
    vi.advanceTimersByTime(2800 + 150);

    expect(pushed(m)).toEqual([expect.objectContaining({ center: LISBON, zoom: 11 })]);

    m.update(readmeAnswer(pushed(m)[0]));
    vi.advanceTimersByTime(1000);

    expect(map.setCenter).not.toHaveBeenCalled();
    expect(map.setZoom).not.toHaveBeenCalled();
    expect(pushed(m)).toHaveLength(1);
  });

  it.each([
    ['opens at its camera and does not fly when the user prefers reduced motion', true],
    ['flies when the user has no reduced-motion preference', false]
  ])('%s', (_what, reduce) => {
    stubReducedMotion(reduce);
    const { map } = mountMap();

    map.emit('idle');
    vi.advanceTimersByTime(2800);

    expect(cameraOf(map)).toEqual(DESTINATION);
    expect(map.flyTo).toHaveBeenCalledTimes(reduce ? 0 : 1);
    if (reduce) {
      expect(map.jumpTo).not.toHaveBeenCalled();
      expect(map.listenerCount('idle')).toBe(0);
    }
  });

  it('does not fly, and says why, when there is nowhere to fly to: no camera, no defaults, no bounds', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { map } = mountMap({ fly: FLY, center: null, zoom: null });

    map.emit('idle');

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"map" does not fly'));
    expect(map.jumpTo).not.toHaveBeenCalled();
    expect(map.flyTo).not.toHaveBeenCalled();
  });
});

describe('The opening flight and the LiveView (#56, #49)', () => {
  it('a re-render that changes something else before the flight leaves the map at the starting camera; it still flies', () => {
    const { m, map } = mountMap();

    m.update(configFor({ fly: FLY, attributionControl: false }));
    expect(cameraOf(map)).toEqual(FROM);

    map.emit('idle');
    vi.advanceTimersByTime(2800);
    expect(cameraOf(map)).toEqual(DESTINATION);
    expect(map.setCenter).not.toHaveBeenCalled();
  });

  it('a re-render that changes something else during the flight does not cut it', () => {
    const { m, map } = mountMap();
    map.emit('idle');
    vi.advanceTimersByTime(1000);

    m.update(configFor({ fly: FLY, attributionControl: false }));
    expect(map.isMoving()).toBe(true);

    vi.advanceTimersByTime(1800);
    expect(cameraOf(map)).toEqual(DESTINATION);
    expect(map.setCenter).not.toHaveBeenCalled();
    expect(map.setZoom).not.toHaveBeenCalled();
  });

  it('a map:moved of its own, answered during the flight, does not pull the map back or cut the flight', () => {
    const { m, map } = mountMap();
    // A resize before the first idle: MapLibre fires these, with no original event.
    ['movestart', 'move', 'resize', 'moveend'].forEach((type) => map.emit(type, { type }));
    vi.advanceTimersByTime(150);
    const [moved] = pushed(m);
    expect(moved).toMatchObject({ center: FROM.center, zoom: FROM.zoom });

    map.emit('idle');
    vi.advanceTimersByTime(1000);
    m.update(readmeAnswer(moved));
    expect(map.isMoving()).toBe(true);

    vi.advanceTimersByTime(1800);
    expect(cameraOf(map)).toEqual(DESTINATION);
    expect(map.setCenter).not.toHaveBeenCalled();
    expect(map.setZoom).not.toHaveBeenCalled();
  });

  it.each([
    ['a centre', { center: PARIS }, { ...DESTINATION, center: PARIS }],
    ['a centre a millionth of a degree away (#67)', { center: NUDGED_LISBON }, { ...DESTINATION, center: NUDGED_LISBON }],
    ['a zoom', { zoom: 8 }, { ...DESTINATION, zoom: 8 }],
    ['a bearing', { bearing: 20 }, { ...DESTINATION, bearing: 20 }],
    ['new bounds', { bounds: [[0, 40], [4, 50]] }, { ...DESTINATION, center: [2, 45] }]
  ])('%s the LiveView sets during the flight wins: the flight stops and the map goes there, at the rest of its camera', (_what, change, expected) => {
    const { m, map } = mountMap();
    map.emit('idle');
    vi.advanceTimersByTime(1000);

    m.update(configFor({ fly: FLY, ...change }));

    expect(map.isMoving()).toBe(false);
    expect(cameraOf(map)).toEqual(expected);
    vi.advanceTimersByTime(5000);
    map.emit('idle');
    expect(cameraOf(map)).toEqual(expected);
    expect(map.flyTo).toHaveBeenCalledTimes(1);
    expect(pushed(m)).toEqual([expect.objectContaining({ center: expected.center, zoom: expected.zoom })]);
  });

  // A LiveView that keeps the camera in its assigns renders back what the
  // map it replaced reported, or its own camera, as the map has it; a value
  // differing from the map's only by float noise or the rounding of
  // map:moved is the destination the map already has (#67).
  const AT_MADRID = { fly: FLY, center: MADRID, zoom: 11 };
  const sameCamera: [string, Record<string, unknown>, (m: MountedHook) => void][] = [
    ['its centre with float noise', AT_MADRID, (m) => m.update(configFor({ ...AT_MADRID, center: NOISY_MADRID }))],
    ['its centre with the longitude wrapped around the world', AT_MADRID, (m) => m.update(configFor({ ...AT_MADRID, center: [MADRID[0] + 360, MADRID[1]] }))],
    ['its zoom rounded to 0.01, as map:moved sends it', { ...AT_MADRID, zoom: 11.123 }, (m) => m.update(configFor({ ...AT_MADRID, zoom: 11.12 }))],
    [
      'its zoom written as Elixir writes a float, 11.0 for 11',
      AT_MADRID,
      (m) => {
        m.el.dataset.config = JSON.stringify(configFor(AT_MADRID)).replace('"zoom":11,', '"zoom":11.0,');
        expect(m.el.dataset.config).toContain('"zoom":11.0,');
        m.hook.updated();
      }
    ]
  ];

  describe.each([
    ['before', 0],
    ['during', 1000]
  ])('a re-render of the camera the map already has, %s the flight (#67)', (_when, flown) => {
    it.each(sameCamera)('%s, does not cancel the flight', (_what, mounted, rerender) => {
      const { m, map } = mountMap(mounted);
      if (flown) {
        map.emit('idle');
        vi.advanceTimersByTime(flown);
      }

      rerender(m);
      if (!flown) map.emit('idle');
      vi.advanceTimersByTime(2800);

      expect(map.flyTo).toHaveBeenCalledTimes(1);
      // Only the jump to the starting camera: the flight was not abandoned.
      expect(map.jumpTo).toHaveBeenCalledTimes(1);
      expect(cameraOf(map)).toEqual({ center: MADRID, zoom: mounted.zoom, bearing: 0, pitch: 0 });
      expect(map.setCenter).not.toHaveBeenCalled();
      expect(map.setZoom).not.toHaveBeenCalled();
    });
  });

  it('a camera the LiveView sets before the flight wins: the map goes there and does not fly', () => {
    const { m, map } = mountMap();

    m.update(configFor({ fly: FLY, zoom: 8 }));
    expect(cameraOf(map)).toEqual({ ...DESTINATION, zoom: 8 });

    map.emit('idle');
    vi.advanceTimersByTime(5000);
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(cameraOf(map)).toEqual({ ...DESTINATION, zoom: 8 });
  });

  it('reads fly when the map mounts only: adding it later does not fly', () => {
    const { m, map } = mountMap({});

    m.update(configFor({ fly: FLY }));
    map.emit('idle');

    expect(map.flyTo).not.toHaveBeenCalled();
    expect(cameraOf(map)).toEqual(DESTINATION);
  });

  it('reads fly when the map mounts only: changing or removing it later keeps the flight it mounted with', () => {
    const { m, map } = mountMap();

    m.update(configFor({ fly: { from: { ...FROM, zoom: 3 }, duration: 500 } }));
    m.update(configFor());
    expect(cameraOf(map)).toEqual(FROM);
    map.emit('idle');

    expect(flights(map)).toEqual([{ ...DESTINATION, duration: 2800 }]);
  });
});

describe('The opening flight and other moves (#56)', () => {
  it('a user who moves the map during the flight stops it, and it does not resume', () => {
    const { map } = mountMap();
    map.emit('idle');
    vi.advanceTimersByTime(1000);

    map.userMove({ center: PARIS, zoom: 4 });
    vi.advanceTimersByTime(5000);
    map.emit('idle');
    vi.advanceTimersByTime(5000);

    expect(cameraOf(map)).toMatchObject({ center: PARIS, zoom: 4 });
    expect(map.flyTo).toHaveBeenCalledTimes(1);
    expect(map.isMoving()).toBe(false);
  });

  it('a user who moves the map before the flight keeps it where they put it: no flight', () => {
    const { map } = mountMap();

    map.userMove({ center: PARIS, zoom: 3 });
    map.emit('idle');
    vi.advanceTimersByTime(5000);

    expect(map.flyTo).not.toHaveBeenCalled();
    expect(cameraOf(map)).toMatchObject({ center: PARIS, zoom: 3 });
  });

  const commands: [string, (m: MountedHook) => void][] = [
    ['the fly_to JS command', (m) => m.el.dispatchEvent(new CustomEvent('maplibrex:fly_to', { detail: { center: PARIS, zoom: 8 } }))],
    ['the zoom_in JS command', (m) => m.el.dispatchEvent(new CustomEvent('maplibrex:zoom_in'))],
    ['push_event map:jump_to', (m) => m.pushFromServer('map:jump_to', { center: PARIS, zoom: 8 })],
    ['push_event map:fly_to', (m) => m.pushFromServer('map:fly_to', { center: PARIS, zoom: 8 })]
  ];

  it.each(commands)('%s before the flight wins: the map stays where it put it, with no flight', (_name, command) => {
    const { m, map } = mountMap();
    command(m);
    vi.advanceTimersByTime(1000);
    const commanded = cameraOf(map);
    const calls = map.flyTo.mock.calls.length;

    map.emit('idle');
    vi.advanceTimersByTime(5000);

    expect(map.flyTo).toHaveBeenCalledTimes(calls);
    expect(cameraOf(map)).toEqual(commanded);
  });

  it.each(commands)('%s during the flight stops it, as in MapLibre, and it does not resume', (_name, command) => {
    const { m, map } = mountMap();
    map.emit('idle');
    vi.advanceTimersByTime(1000);

    command(m);
    vi.advanceTimersByTime(1000);
    const commanded = cameraOf(map);
    map.emit('idle');
    vi.advanceTimersByTime(5000);

    expect(cameraOf(map)).toEqual(commanded);
    expect(flights(map).filter((options) => options.duration === 2800)).toHaveLength(1);
  });

  it.each([
    ['a new style assign', (m: MountedHook) => m.update(configFor({ fly: FLY, style: 'https://tiles.openfreemap.org/styles/liberty' }))],
    ['the set_style JS command', (m: MountedHook) => m.el.dispatchEvent(new CustomEvent('maplibrex:set_style', { detail: { style: 'https://tiles.openfreemap.org/styles/liberty' } }))],
    ['push_event map:set_style', (m: MountedHook) => m.pushFromServer('map:set_style', { style: 'https://tiles.openfreemap.org/styles/liberty' })]
  ])('%s before the first idle: the map still flies, once (#51)', (_name, change) => {
    const { m, map } = mountMap();

    change(m);
    map.respondToStyleRequest();
    expect(cameraOf(map)).toEqual(FROM);
    map.emit('idle');
    vi.advanceTimersByTime(2800);
    map.emit('idle');

    expect(map.setStyle).toHaveBeenCalledWith('https://tiles.openfreemap.org/styles/liberty', { transformStyle: expect.any(Function) });
    expect(map.flyTo).toHaveBeenCalledTimes(1);
    expect(cameraOf(map)).toEqual(DESTINATION);
  });

  it.each([
    ['before its first idle', false],
    ['during the flight', true]
  ])('a map destroyed %s does not fly and leaves no listener behind', (_when, flying) => {
    const plain = mountMap({});
    plain.m.destroy();
    const leftByPlainMap = plain.map.listenerKeys();
    resetEnvironment();

    const { m, map } = mountMap();
    if (flying) {
      map.emit('idle');
      vi.advanceTimersByTime(1000);
    }
    m.destroy();
    map.emit('idle');
    vi.advanceTimersByTime(5000);

    expect(map.listenerKeys()).toEqual(leftByPlainMap);
    expect(map.flyTo).toHaveBeenCalledTimes(flying ? 1 : 0);
  });
});
