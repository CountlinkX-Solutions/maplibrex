/**
 * A map with `curtain` (#57): the component renders the curtain inside the
 * map element, over the map, from the first paint. MapHook takes it away
 * when the map's first render is complete (its first `idle`): the map is no
 * longer `aria-busy`, the curtain becomes `inert` (out of the way: not
 * focusable, no pointer events, hidden from assistive technology) and fades
 * out for the transition the stylesheet gives it, then becomes `hidden`.
 * jsdom has no stylesheet, so unless a test stubs the transition the
 * curtain is hidden at once, as in a page without the library's stylesheet.
 *
 * It lifts anyway after its timeout, at once when the style cannot load or
 * MapLibre cannot create the map, and never comes back. With `fly`, the
 * flight starts once the curtain is gone. A map without `curtain` behaves
 * exactly as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { MapHook } from '../js/maplibrex/hooks';
import { type FakeMap, Map as MapLibreMap, type StyleSpec } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';

const STYLE: StyleSpec = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }] };
const LISBON: [number, number] = [-9.14, 38.72];
const PARIS: [number, number] = [2.35, 48.85];
const FROM = { center: [80, -20] as [number, number], zoom: 0.8, bearing: 0, pitch: 0 };
const FLY = { from: FROM, duration: 2800 };
const DESTINATION = { center: LISBON, zoom: 11, bearing: 0, pitch: 0 };
const CURTAIN = { timeout: 8000 };

/** What `<.map curtain>` renders inside the map element (lib/maplibrex/components/map.ex). */
const CURTAIN_HTML =
  '<div class="maplibrex-curtain" role="status">' +
  '<span class="maplibrex-loader" aria-hidden="true"></span>' +
  '<span class="maplibrex-curtain-label">Loading map</span>' +
  '</div>';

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

/**
 * Mount the map hook on what the component renders for `extra`: with a
 * `curtain` in it, the curtain inside the map element and `aria-busy` on it.
 */
function mountMap(
  extra: Record<string, unknown> = { curtain: CURTAIN },
  markup = extra.curtain !== undefined
): { m: MountedHook; map: FakeMap; curtain: HTMLElement } {
  const m = mountHook(MapHook, configFor(extra), markup ? CURTAIN_HTML : '', {
    attributes: markup ? { 'aria-busy': 'true' } : {}
  });
  const map = MapManager.get('map') as unknown as FakeMap;
  if (map) map.animateFlights = true;
  return { m, map, curtain: m.el.querySelector<HTMLElement>('.maplibrex-curtain')! };
}

/** The state of the curtain and the map element. */
function stateOf({ m, curtain }: { m: MountedHook; curtain: HTMLElement }) {
  return { busy: m.el.getAttribute('aria-busy'), inert: curtain.hasAttribute('inert'), hidden: curtain.hidden };
}
const COVERING = { busy: 'true', inert: false, hidden: false };
const LIFTING = { busy: null, inert: true, hidden: false };
const LIFTED = { busy: null, inert: true, hidden: true };

/**
 * The transition the stylesheet gives the curtain, as the browser computes
 * it (jsdom computes none): `maplibrex.css` fades it for 300 ms.
 */
function stubFade(duration: string, delay = '0s'): void {
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) =>
    el.classList.contains('maplibrex-curtain')
      ? ({ transitionDuration: duration, transitionDelay: delay } as CSSStyleDeclaration)
      : real(el, pseudo)
  );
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

function cameraOf(map: FakeMap) {
  const { lng, lat } = map.getCenter();
  return { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
}

/** What a mount, then `destroy()`, of a map without curtain leaves behind. */
function leftByPlainMap(): { listeners: string[]; timers: number } {
  const plain = mountMap({});
  plain.m.destroy();
  const left = { listeners: plain.map.listenerKeys(), timers: vi.getTimerCount() };
  resetEnvironment();
  return left;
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

describe('A map without curtain (#57)', () => {
  it('is never marked busy and sets no timer: nothing changes when it idles', () => {
    const { m, map } = mountMap({});

    expect(vi.getTimerCount()).toBe(0);
    map.emit('idle');
    vi.advanceTimersByTime(10_000);

    expect(m.el.hasAttribute('aria-busy')).toBe(false);
    expect(m.el.querySelector('.maplibrex-curtain')).toBeNull();
    expect([...m.el.children].map((child) => child.className)).toEqual([
      'maplibregl-canvas-container maplibregl-interactive',
      'maplibregl-control-container'
    ]);
  });
});

describe('The curtain (#57)', () => {
  it('stays the first child of the map element: MapLibre adds its own elements after it', () => {
    const { m, curtain } = mountMap();

    expect(m.el.firstElementChild).toBe(curtain);
    expect(m.el.querySelector('.maplibregl-canvas-container')!.previousElementSibling).toBe(curtain);
    expect(m.el.querySelector('.maplibregl-control-container')).not.toBeNull();
  });

  it('covers the map, which is busy, until its first idle; then the map is no longer busy and the curtain is gone', () => {
    const mounted = mountMap();
    vi.advanceTimersByTime(5000);
    expect(stateOf(mounted)).toEqual(COVERING);

    mounted.map.emit('idle');

    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it('fades out for the transition the stylesheet gives it, out of the way from the start, then is hidden', () => {
    stubFade('0.3s');
    const mounted = mountMap();

    mounted.map.emit('idle');
    expect(stateOf(mounted)).toEqual(LIFTING);
    vi.advanceTimersByTime(299);
    expect(stateOf(mounted)).toEqual(LIFTING);
    vi.advanceTimersByTime(1);

    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it('waits for the longest transition, its delay included', () => {
    stubFade('0.2s, 500ms', '0.1s, 50ms');
    const mounted = mountMap();

    mounted.map.emit('idle');
    vi.advanceTimersByTime(549);
    expect(stateOf(mounted)).toEqual(LIFTING);
    vi.advanceTimersByTime(1);

    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it('with prefers-reduced-motion: reduce, does not fade: it is hidden at once', () => {
    stubReducedMotion(true);
    stubFade('0.3s');
    const mounted = mountMap();
    expect(stateOf(mounted)).toEqual(COVERING);

    mounted.map.emit('idle');

    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it.each([[8000], [2000]])('lifts after its timeout, %i ms, when the map never idles', (timeout) => {
    const mounted = mountMap({ curtain: { timeout } });

    vi.advanceTimersByTime(timeout - 1);
    expect(stateOf(mounted)).toEqual(COVERING);
    vi.advanceTimersByTime(1);

    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it('lifts after 8000 ms when the config gives no timeout', () => {
    const mounted = mountMap({ curtain: {} });

    vi.advanceTimersByTime(7999);
    expect(stateOf(mounted)).toEqual(COVERING);
    vi.advanceTimersByTime(1);

    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it('lifts at once when the style cannot be loaded: the map would never idle', () => {
    MapLibreMap.deferStyleLoad = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const mounted = mountMap({ curtain: CURTAIN, style: 'https://tiles.example.com/style.json' });
    expect(stateOf(mounted)).toEqual(COVERING);

    mounted.map.failStyleLoad('Failed to fetch');

    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it('keeps covering through an error about a tile or a source, or one once the style has loaded, until the first idle', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const mounted = mountMap();

    mounted.map.emit('error', { type: 'error', sourceId: 'base', error: new Error('404') });
    mounted.map.emit('error', { type: 'error', tile: {}, error: new Error('404') });
    mounted.map.emit('error', { type: 'error', error: new Error('Layer "x" already exists on this map.') });
    expect(stateOf(mounted)).toEqual(COVERING);

    mounted.map.emit('idle');
    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it('lifts at once when MapLibre cannot create the map (maplibre-gl 5 without WebGL)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    MapLibreMap.failToCreate = new Error('Failed to initialize WebGL');

    const mounted = mountMap();

    expect(error).toHaveBeenCalledWith('[MaplibreX] Error mounting map:', MapLibreMap.failToCreate);
    expect(stateOf(mounted)).toEqual(LIFTED);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lifts once: a later idle, timeout or style change does not bring it back', () => {
    const mounted = mountMap();
    mounted.map.emit('idle');

    mounted.m.update(configFor({ curtain: CURTAIN, style: 'https://tiles.example.com/other.json' }));
    mounted.map.respondToStyleRequest();
    mounted.map.emit('idle');
    vi.advanceTimersByTime(10_000);

    expect(mounted.map.setStyle).toHaveBeenCalledWith('https://tiles.example.com/other.json', { transformStyle: expect.any(Function) });
    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it('is read when the map mounts only: given later it does nothing, taken away later it still lifts', () => {
    const plain = mountMap({});
    plain.m.update(configFor({ curtain: CURTAIN }));
    plain.map.emit('idle');
    expect(plain.m.el.hasAttribute('aria-busy')).toBe(false);
    resetEnvironment();

    const mounted = mountMap();
    mounted.m.update(configFor());
    expect(stateOf(mounted)).toEqual(COVERING);
    vi.advanceTimersByTime(8000);

    expect(stateOf(mounted)).toEqual(LIFTED);
  });

  it.each([
    ['before it lifts', false],
    ['while it fades', true]
  ])('a map removed %s leaves no timer and no listener behind', (_when, fading) => {
    const left = leftByPlainMap();
    stubFade('0.3s');
    const mounted = mountMap();
    if (fading) mounted.map.emit('idle');
    const before = stateOf(mounted);

    mounted.m.destroy();

    expect(mounted.map.listenerKeys()).toEqual(left.listeners);
    expect(vi.getTimerCount()).toBe(left.timers);
    vi.advanceTimersByTime(10_000);
    expect(stateOf(mounted)).toEqual(before);
  });

  it('a curtain the config asks for but the map element does not hold is skipped, with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { m, map } = mountMap({ curtain: CURTAIN, fly: FLY }, false);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"map" has no curtain'));
    map.emit('idle');
    expect(map.flyTo).toHaveBeenCalledTimes(1);
    expect(m.el.hasAttribute('aria-busy')).toBe(false);
  });

  it('pushes the events a map without curtain pushes, when it pushes them', () => {
    const scenario = ({ map }: { map: FakeMap }) => {
      map.emit('load', { type: 'load' });
      map.emit('idle');
      map.userMove({ center: PARIS, zoom: 6 });
      vi.advanceTimersByTime(200);
    };
    const plain = mountMap({});
    scenario(plain);
    const plainPushes = plain.m.hook.pushEvent.mock.calls;
    resetEnvironment();

    const curtained = mountMap();
    scenario(curtained);

    expect(curtained.m.hook.pushEvent.mock.calls).toEqual(plainPushes);
    expect(plainPushes.map(([event]: [string]) => event)).toEqual(['map:loaded', 'map:zoom_changed', 'map:moved']);
  });
});

describe('The curtain and the opening flight (#56, #57)', () => {
  it('the flight starts once the curtain is gone, not while it fades: the visitor sees it from its start', () => {
    stubFade('0.3s');
    const { map, ...mounted } = mountMap({ curtain: CURTAIN, fly: FLY });

    map.emit('idle');
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(cameraOf(map)).toEqual(FROM);
    vi.advanceTimersByTime(300);

    expect(stateOf(mounted)).toEqual(LIFTED);
    expect(map.flyTo).toHaveBeenCalledTimes(1);
    expect(map.flyTo.mock.calls[0][0]).toEqual({ ...DESTINATION, duration: 2800 });
    vi.advanceTimersByTime(2800);
    expect(cameraOf(map)).toEqual(DESTINATION);
  });

  it('without a fade, the flight starts on the first idle, as without a curtain', () => {
    const { map } = mountMap({ curtain: CURTAIN, fly: FLY });

    map.emit('idle');

    expect(map.flyTo).toHaveBeenCalledTimes(1);
  });

  it('a curtain lifted by its timeout before the first idle: the flight waits for the first idle', () => {
    const { map, ...mounted } = mountMap({ curtain: CURTAIN, fly: FLY });

    vi.advanceTimersByTime(8000);
    expect(stateOf(mounted)).toEqual(LIFTED);
    expect(map.flyTo).not.toHaveBeenCalled();

    map.emit('idle');
    expect(map.flyTo).toHaveBeenCalledTimes(1);
  });

  it('a camera command while the curtain covers the map keeps the flight from starting', () => {
    stubFade('0.3s');
    const { m, map } = mountMap({ curtain: CURTAIN, fly: FLY });

    m.el.dispatchEvent(new CustomEvent('maplibrex:zoom_in'));
    const commanded = cameraOf(map);
    map.emit('idle');
    vi.advanceTimersByTime(5000);

    expect(map.flyTo).not.toHaveBeenCalled();
    expect(cameraOf(map)).toEqual(commanded);
  });

  it('a map removed while its curtain fades does not fly, and leaves nothing behind', () => {
    const left = leftByPlainMap();
    stubFade('0.3s');
    const { m, map } = mountMap({ curtain: CURTAIN, fly: FLY });
    map.emit('idle');

    m.destroy();
    vi.advanceTimersByTime(5000);

    expect(map.flyTo).not.toHaveBeenCalled();
    expect(map.listenerKeys()).toEqual(left.listeners);
  });

  it('with prefers-reduced-motion: reduce, the map opens at its camera and the curtain is hidden at once on the first idle', () => {
    stubReducedMotion(true);
    stubFade('0.3s');
    const { map, ...mounted } = mountMap({ curtain: CURTAIN, fly: FLY });

    map.emit('idle');

    expect(stateOf(mounted)).toEqual(LIFTED);
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(cameraOf(map)).toEqual(DESTINATION);
  });
});

describe('The curtain and the projection (#57, #68)', () => {
  it('the projection is in place when the curtain lifts', () => {
    MapLibreMap.deferStyleLoad = true;
    const { map, ...mounted } = mountMap({ curtain: CURTAIN, projection: 'globe' });
    const atLift: unknown[] = [];
    map.on('idle', () => atLift.push(stateOf(mounted), map.getProjection()));

    map.finishStyleLoad(STYLE);
    map.emit('idle');

    expect(atLift).toEqual([LIFTED, { type: 'globe' }]);
  });
});
