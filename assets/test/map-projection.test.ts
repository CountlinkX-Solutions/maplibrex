/**
 * The `projection` attribute of `<.map>` (#68). Without it the style decides
 * the projection, and MapHook makes no projection call at all. With it,
 * MapHook sets it with `map.setProjection` once the style accepts it, and
 * again after every style change: in maplibre-gl 5 and 6 a style load or a
 * style diff puts the new style's own projection in place, or mercator, over
 * the one the map set (see the mock's `diffStyle` and `finishStyleLoad`). It
 * follows the attribute after mount; without it again, the map goes back to
 * the projection the style it shows declares, or mercator.
 *
 * `map.drawnProjection` (see the mock) is what MapLibre draws.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { STYLE_CHANGE_TIMEOUT } from '../js/maplibrex/core/style-change';
import { HillshadeLayerHook, MapHook, RasterDEMSourceHook, TerrainHook } from '../js/maplibrex/hooks';
import { type FakeMap, Map as MapLibreMap, type StyleSpec } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';

const STYLE: StyleSpec = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }] };
const DARK: StyleSpec = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#111' } }] };
const PERSPECTIVE_STYLE: StyleSpec = { ...DARK, projection: { type: 'vertical-perspective' } };
const GLOBE_STYLE: StyleSpec = { ...DARK, projection: { type: 'globe' } };
const STYLE_URL = 'https://tiles.example.com/light.json';
const DARK_URL = 'https://tiles.example.com/dark.json';
const INTERPOLATED = { type: ['interpolate', ['linear'], ['zoom'], 10, 'vertical-perspective', 12, 'mercator'] };
const LISBON: [number, number] = [-9.14, 38.72];
const FLY = { from: { center: [80, -20], zoom: 0.8, bearing: 0, pitch: 0 }, duration: 2800 };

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

function mountMap(extra: Record<string, unknown> = {}): { m: MountedHook; map: FakeMap } {
  const m = mountHook(MapHook, configFor(extra));
  return { m, map: MapManager.get('map') as unknown as FakeMap };
}

/** Mount the map with its style still loading, as MapLibre creates it; `map.finishStyleLoad()` loads it. */
function mountLoading(extra: Record<string, unknown> = {}): { m: MountedHook; map: FakeMap } {
  MapLibreMap.deferStyleLoad = true;
  return mountMap(extra);
}

/** The projections MapHook set, in order. */
function projectionsSet(map: FakeMap): unknown[] {
  return map.setProjection.mock.calls.map(([projection]) => projection);
}

/** The style calls made once the new style was in place. */
function callsAfterReady(map: FakeMap): string[] {
  return map.styleLog.slice(map.styleLog.indexOf('ready') + 1);
}

/** The style calls from the start of the update until the new style was in place. */
function callsUntilReady(map: FakeMap): string[] {
  const ready = map.styleLog.indexOf('ready');
  return map.styleLog.slice(0, ready === -1 ? undefined : ready);
}

/** The payloads of every map:moved the hook pushed. */
function moves(m: MountedHook): any[] {
  return m.hook.pushEvent.mock.calls.filter(([name]: [string]) => name === 'map:moved').map(([, payload]: [string, any]) => payload);
}

/** The ways the style of a map changes, each to DARK, and how each completes. */
const STYLE_CHANGES: [string, (m: MountedHook, map: FakeMap, extra: Record<string, unknown>) => void][] = [
  ['a new style object (diffed in at once)', (m, _map, extra) => m.update(configFor({ ...extra, style: DARK }))],
  [
    'a new style URL (fetched, then diffed in)',
    (m, map, extra) => {
      m.update(configFor({ ...extra, style: DARK_URL }));
      map.respondToStyleRequest(DARK);
    }
  ],
  [
    'the set_style JS command',
    (m, map) => {
      m.el.dispatchEvent(new CustomEvent('maplibrex:set_style', { detail: { style: DARK_URL } }));
      map.respondToStyleRequest(DARK);
    }
  ],
  [
    'push_event map:set_style',
    (m, map) => {
      m.pushFromServer('map:set_style', { style: DARK_URL });
      map.respondToStyleRequest(DARK);
    }
  ]
];

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('A map without projection (#68)', () => {
  it.each(STYLE_CHANGES)('makes no projection call at all, at mount, on updates, or after %s', (_how, change) => {
    const { m, map } = mountMap();

    m.update(configFor({ zoom: 8 }));
    change(m, map, {});

    expect(map.setProjection).not.toHaveBeenCalled();
    expect(map.getProjection).not.toHaveBeenCalled();
    expect(map.drawnProjection).toBe('mercator');
  });

  it('leaves the projection to the style: a style that declares a globe is drawn as one', () => {
    const { map } = mountMap({ style: GLOBE_STYLE });

    expect(map.drawnProjection).toBe('globe');
    expect(map.setProjection).not.toHaveBeenCalled();
  });
});

describe('A map with projection (#68)', () => {
  it('sets a named projection once its style has loaded, not before: MapLibre refuses it until then', () => {
    const { map } = mountLoading({ projection: 'globe' });
    expect(map.setProjection).not.toHaveBeenCalled();

    map.finishStyleLoad(STYLE);

    expect(projectionsSet(map)).toEqual([{ type: 'globe' }]);
    expect(map.drawnProjection).toBe('globe');
    expect(error).not.toHaveBeenCalled();
  });

  it('sets it at once when the style is already in place', () => {
    const { map } = mountMap({ projection: 'globe' });

    expect(projectionsSet(map)).toEqual([{ type: 'globe' }]);
    expect(map.drawnProjection).toBe('globe');
  });

  it('passes a map on as MapLibre’s projection specification', () => {
    const { map } = mountMap({ projection: INTERPOLATED });

    expect(projectionsSet(map)).toEqual([INTERPOLATED]);
    expect(map.getProjection()).toEqual(INTERPOLATED);
  });

  it('makes no call when the style already declares that projection', () => {
    const { map } = mountMap({ style: GLOBE_STYLE, projection: 'globe' });

    expect(map.setProjection).not.toHaveBeenCalled();
    expect(map.drawnProjection).toBe('globe');
  });

  it('a name MapLibre does not know reaches it as given: MapLibre warns and draws mercator', () => {
    const { map } = mountMap({ projection: 'a-projection-of-a-later-maplibre' });

    expect(projectionsSet(map)).toEqual([{ type: 'a-projection-of-a-later-maplibre' }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unknown projection name'));
    expect(map.drawnProjection).toBe('mercator');
  });
});

describe('The projection after a style change (#68)', () => {
  it.each(STYLE_CHANGES)('is set again on the new style after %s', (_how, change) => {
    const { m, map } = mountMap({ projection: 'globe' });
    map.styleLog.length = 0;

    change(m, map, { projection: 'globe' });

    expect(map.drawnProjection).toBe('globe');
    expect(map.getProjection()).toEqual({ type: 'globe' });
    expect(projectionsSet(map)).toEqual([{ type: 'globe' }, { type: 'globe' }]);
    expect(callsAfterReady(map)).toEqual(['setProjection globe']);
  });

  it('is not set again when the new style declares it too', () => {
    const { m, map } = mountMap({ projection: 'globe' });

    m.update(configFor({ projection: 'globe', style: GLOBE_STYLE }));

    expect(map.setProjection).toHaveBeenCalledTimes(1);
    expect(map.drawnProjection).toBe('globe');
  });

  /** A globe map with a DEM source, a hillshade layer on it and 3D terrain; the style log starts empty. */
  function globeWithTerrain(): { m: MountedHook; map: FakeMap } {
    const mounted = mountMap({ projection: 'globe' });
    mountHook(RasterDEMSourceHook, { id: 'dem', mapId: 'map', tiles: ['https://dem.example.com/{z}/{x}/{y}.png'], tileSize: 256 });
    mountHook(HillshadeLayerHook, { id: 'shade', mapId: 'map', sourceId: 'dem', paint: {}, layout: {} });
    mountHook(TerrainHook, { id: 'terrain', mapId: 'map', sourceId: 'dem', exaggeration: 1.5 });
    mounted.map.styleLog.length = 0;
    return mounted;
  }

  it('with 3D terrain on, is set again on the new style MapLibre diffs in, with the terrain (#51, #78)', () => {
    const { m, map } = globeWithTerrain();

    // The terrain goes off first, so MapLibre diffs the new style in.
    m.update(configFor({ projection: 'globe', style: DARK }));

    expect(callsUntilReady(map)).toEqual(['setTerrain null', 'setStyle']);
    expect(callsAfterReady(map)).toContain('setProjection globe');
    expect(map.drawnProjection).toBe('globe');
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(error).not.toHaveBeenCalled();
  });

  it('waits for a style MapLibre rebuilds, one with a terrain of its own: nothing reaches it while it loads (#51)', () => {
    const { m, map } = globeWithTerrain();
    const dem = { type: 'raster-dem', tiles: ['https://dem.example.com/{z}/{x}/{y}.png'], tileSize: 256 };
    const withTerrain: StyleSpec = { ...DARK, sources: { dem }, terrain: { source: 'dem', exaggeration: 1.5 } };

    m.update(configFor({ projection: 'globe', style: withTerrain }));
    expect(map.getStyle()).toBeUndefined();
    map.finishStyleLoad();

    expect(callsUntilReady(map)).toEqual(['setTerrain null', 'setStyle']);
    expect(callsAfterReady(map)).toContain('setProjection globe');
    expect(map.drawnProjection).toBe('globe');
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(error).not.toHaveBeenCalled();
  });

  it('stays, with no call, when the style URL cannot be fetched', () => {
    const { m, map } = mountMap({ projection: 'globe' });

    m.update(configFor({ projection: 'globe', style: DARK_URL }));
    map.failStyleRequest('Failed to fetch');

    expect(map.setProjection).toHaveBeenCalledTimes(1);
    expect(map.drawnProjection).toBe('globe');
  });

  // maplibre-gl 5.24.0 and 6.5.0: such a diff puts the style's projection in
  // place and fires no event, so the change only settles on its timeout.
  it('is set again after the style change timeout when the fetched style differs only by the projection', () => {
    vi.useFakeTimers();
    const { m, map } = mountMap({ projection: 'globe', style: STYLE_URL });

    m.update(configFor({ projection: 'globe', style: DARK_URL }));
    map.respondToStyleRequest({ version: 8, sources: {}, layers: [] });
    expect(map.drawnProjection).toBe('mercator');
    vi.advanceTimersByTime(STYLE_CHANGE_TIMEOUT);

    expect(map.drawnProjection).toBe('globe');
  });
});

describe('The projection follows the attribute after mount (#68)', () => {
  it('sets a new projection', () => {
    const { m, map } = mountMap({ projection: 'globe' });

    m.update(configFor({ projection: 'vertical-perspective' }));

    expect(projectionsSet(map)).toEqual([{ type: 'globe' }, { type: 'vertical-perspective' }]);
    expect(map.drawnProjection).toBe('vertical-perspective');
  });

  it('sets one added after mount', () => {
    const { m, map } = mountMap();

    m.update(configFor({ projection: 'globe' }));

    expect(projectionsSet(map)).toEqual([{ type: 'globe' }]);
  });

  it('makes no call for an update that does not change it', () => {
    const { m, map } = mountMap({ projection: INTERPOLATED });

    m.update(configFor({ projection: INTERPOLATED, zoom: 8 }));

    expect(map.setProjection).toHaveBeenCalledTimes(1);
  });

  it('without it again, goes back to the projection the style declares', () => {
    const { m, map } = mountMap({ style: PERSPECTIVE_STYLE, projection: 'globe' });
    expect(map.drawnProjection).toBe('globe');

    m.update(configFor({ style: PERSPECTIVE_STYLE }));

    expect(projectionsSet(map)).toEqual([{ type: 'globe' }, { type: 'vertical-perspective' }]);
    expect(map.drawnProjection).toBe('vertical-perspective');
  });

  it('without it again, goes back to mercator when the style declares none', () => {
    const { m, map } = mountMap({ projection: 'globe' });

    m.update(configFor());

    expect(projectionsSet(map)).toEqual([{ type: 'globe' }, { type: 'mercator' }]);
    expect(map.drawnProjection).toBe('mercator');
  });

  it('without it again, goes back to the projection of the style the map has changed to', () => {
    const { m, map } = mountMap({ projection: 'globe' });
    m.update(configFor({ projection: 'globe', style: PERSPECTIVE_STYLE }));

    m.update(configFor({ style: PERSPECTIVE_STYLE }));

    expect(map.drawnProjection).toBe('vertical-perspective');
    expect(map.getProjection()).toEqual({ type: 'vertical-perspective' });
  });

  it('without it again after a change to a style that declares the same projection, stays on that style’s', () => {
    const { m, map } = mountMap({ projection: 'globe' });
    m.update(configFor({ projection: 'globe', style: GLOBE_STYLE }));

    m.update(configFor({ style: GLOBE_STYLE }));

    expect(map.drawnProjection).toBe('globe');
    expect(map.setProjection).toHaveBeenCalledTimes(1);
  });

  it('without it again after a style URL that could not be fetched, goes back to the style the map still shows', () => {
    const { m, map } = mountMap({ style: PERSPECTIVE_STYLE, projection: 'globe' });
    m.update(configFor({ projection: 'globe', style: DARK_URL }));
    map.failStyleRequest('Failed to fetch');

    m.update(configFor({ style: DARK_URL }));

    expect(map.drawnProjection).toBe('vertical-perspective');
  });

  it('removed and the style changed in one update: the new style decides, with no call', () => {
    const { m, map } = mountMap({ projection: 'globe' });

    m.update(configFor({ style: PERSPECTIVE_STYLE }));

    expect(map.setProjection).toHaveBeenCalledTimes(1);
    expect(map.drawnProjection).toBe('vertical-perspective');
  });

  it.each([
    ['a new style object', DARK, undefined],
    ['a new style URL', DARK_URL, DARK]
  ])('changed together with %s in one update: set once, on the new style', (_what, style, fetched) => {
    const { m, map } = mountMap({ projection: 'globe' });
    map.styleLog.length = 0;

    m.update(configFor({ projection: 'vertical-perspective', style }));
    if (fetched) map.respondToStyleRequest(fetched);

    expect(callsUntilReady(map)).toEqual(['setStyle']);
    expect(callsAfterReady(map)).toEqual(['setProjection vertical-perspective']);
    expect(map.drawnProjection).toBe('vertical-perspective');
  });

  it('changed while the style loads: set once it has loaded', () => {
    const { m, map } = mountLoading({ projection: 'globe' });

    m.update(configFor({ projection: 'vertical-perspective' }));
    expect(map.setProjection).not.toHaveBeenCalled();
    map.finishStyleLoad(STYLE);

    expect(projectionsSet(map)).toEqual([{ type: 'vertical-perspective' }]);
    expect(error).not.toHaveBeenCalled();
  });

  it('removed before the style has loaded: never set, no call', () => {
    const { m, map } = mountLoading({ projection: 'globe' });

    m.update(configFor());
    map.finishStyleLoad(STYLE);

    expect(map.setProjection).not.toHaveBeenCalled();
    expect(map.getProjection).not.toHaveBeenCalled();
  });
});

describe('The projection and the opening flight (#68, #56)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  /** Mount a map with `fly`, its style still loading; its flyTo animates. */
  function mountFlying(extra: Record<string, unknown> = {}) {
    const mounted = mountLoading({ fly: FLY, ...extra });
    mounted.map.animateFlights = true;
    return mounted;
  }

  it('is in place before the flight starts, and is not taken for a move: one flight, one map:moved where it lands', () => {
    const { m, map } = mountFlying({ projection: 'globe' });

    map.finishStyleLoad(STYLE);
    expect(map.drawnProjection).toBe('globe');
    map.emit('idle');
    vi.advanceTimersByTime(2800 + 150);

    expect(map.setProjection.mock.invocationCallOrder[0]).toBeLessThan(map.flyTo.mock.invocationCallOrder[0]);
    expect(map.flyTo).toHaveBeenCalledTimes(1);
    expect(map.jumpTo).toHaveBeenCalledTimes(1);
    expect(moves(m)).toEqual([expect.objectContaining({ center: LISBON, zoom: 11 })]);
  });

  it.each([
    ['a projection set during the flight', {}, (m: MountedHook) => m.update(configFor({ fly: FLY, projection: 'globe' }))],
    [
      'a style change during the flight, which sets the projection again',
      { projection: 'globe' },
      (m: MountedHook) => m.update(configFor({ fly: FLY, projection: 'globe', style: DARK }))
    ]
  ])('%s neither stops the flight nor abandons it', (_what, mounted, change) => {
    const { m, map } = mountFlying(mounted);
    map.finishStyleLoad(STYLE);
    map.emit('idle');
    vi.advanceTimersByTime(1000);

    change(m);
    expect(map.isMoving()).toBe(true);
    vi.advanceTimersByTime(1800 + 150);

    expect(map.drawnProjection).toBe('globe');
    expect(map.flyTo).toHaveBeenCalledTimes(1);
    expect(map.jumpTo).toHaveBeenCalledTimes(1);
    expect(moves(m)).toEqual([expect.objectContaining({ center: LISBON, zoom: 11 })]);
  });
});

describe('The projection guards (#68)', () => {
  it('a map without setProjection: one warning, and the rest of the map goes on', () => {
    const { m, map } = mountLoading({ projection: 'globe' });
    delete (map as Partial<FakeMap>).setProjection;

    map.finishStyleLoad(STYLE);
    m.update(configFor({ projection: 'vertical-perspective', zoom: 8 }));
    m.update(configFor({ projection: 'vertical-perspective', zoom: 8, style: DARK }));

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"map" cannot set its projection'));
    expect(map.getZoom()).toBe(8);
    expect(map.getLayer('bg').paint).toEqual({ 'background-color': '#111' });
    expect(error).not.toHaveBeenCalled();
  });

  it('a map destroyed before its style has loaded sets nothing and leaves no listener behind', () => {
    const plain = mountLoading();
    plain.m.destroy();
    plain.map.finishStyleLoad(STYLE);
    const leftByPlainMap = plain.map.listenerKeys();
    resetEnvironment();

    const { m, map } = mountLoading({ projection: 'globe' });
    m.destroy();
    map.finishStyleLoad(STYLE);

    expect(map.listenerKeys()).toEqual(leftByPlainMap);
    expect(map.setProjection).not.toHaveBeenCalled();
  });
});
