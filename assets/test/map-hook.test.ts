/**
 * MapHook creates the map from its `data-config`, and `updated()` applies to
 * it what changed in that config, and only that. The config comes out of
 * `JSON.parse` on every update, so an object or array value is a new object
 * each time even when nothing changed: re-applying an unchanged style object
 * would make MapLibre diff the style and drop every source and layer the
 * components added (#16).
 *
 * Of the camera, it leaves alone a value the map itself reported and the
 * LiveView renders back, and a value where the map already is (#49): one
 * user move pushes one `map:moved`, and the answer never pulls the map back
 * while the user is moving it.
 *
 * Without a centre or zoom, the map opens at the configured defaults the
 * component sends (#25). The other attributes (limits, bounds, interaction,
 * attribution) follow the config after mount too (#26).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { isDebug } from '../js/maplibrex/core/logger';
import { CircleLayerHook, MapHook } from '../js/maplibrex/hooks';
import { type FakeMap, INTERACTION_HANDLERS, type StyleSpec } from './mocks/maplibre-gl';
import { type MountOptions, type MountedHook, mountHook, renderLiveView, resetEnvironment, withEvents } from './helpers';

const STYLE: StyleSpec = {
  version: 8,
  sources: { places: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#f8f4f0' } }]
};
const STYLE_URL = 'https://demotiles.maplibre.org/style.json';

/** The `data-config` the map component renders, plus `extra`. */
function configFor(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'map',
    center: [-3.7, 40.4],
    zoom: 5,
    style: STYLE,
    bearing: 0,
    pitch: 0,
    interactive: true,
    attributionControl: true,
    ...extra
  };
}

function mountMap(extra: Record<string, unknown> = {}, options?: MountOptions): { m: MountedHook; map: FakeMap } {
  const m = mountHook(MapHook, configFor(extra), '', options);
  return { m, map: MapManager.get('map') as unknown as FakeMap };
}

const SETTERS = [
  'setCenter',
  'setZoom',
  'setBearing',
  'setPitch',
  'setStyle',
  'setMinZoom',
  'setMaxZoom',
  'setMinPitch',
  'setMaxPitch',
  'setMaxBounds',
  'fitBounds',
  'addControl',
  'removeControl'
] as const;

afterEach(resetEnvironment);

describe('MapHook', () => {
  it('creates a map from its config and registers it', () => {
    const { map } = mountMap();

    expect((map as unknown as { options: Record<string, unknown> }).options).toMatchObject({
      center: [-3.7, 40.4],
      zoom: 5,
      style: STYLE
    });
    expect(map.getLayersOrder()).toEqual(['bg']);
  });

  it('unregisters its map before removing it: what listens for the removal finds it gone (#82)', () => {
    const { m, map } = mountMap();
    let registeredWhileRemoved: boolean | undefined;
    map.on('remove', () => {
      registeredWhileRemoved = MapManager.has('map');
    });

    m.destroy();

    expect(map.remove).toHaveBeenCalledTimes(1);
    expect(registeredWhileRemoved).toBe(false);
  });

  it('leaves registered the map of an element that replaced its own under the same id (#82)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { m: old, map: oldMap } = mountMap();
    // LiveView mounts the element that replaces a map element before it destroys the old one.
    const { map: replacement } = mountMap();
    expect(replacement).not.toBe(oldMap);

    old.destroy();

    expect(oldMap.remove).toHaveBeenCalledTimes(1);
    expect(MapManager.get('map')).toBe(replacement);
    expect(warn).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining('unregister'), expect.anything());
    warn.mockRestore();
  });

  // A console shows MapLibre's error event object by its class name, which
  // a minified build shortens to a letter or two: the message goes as text.
  it('logs the message of a MapLibre error as text, with the error event after it', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { map } = mountMap();
    const event = { type: 'error', error: new Error('Source "regions" cannot be removed while layer "fill" is using it.') };

    map.emit('error', event);
    map.emit('error', { type: 'error' });

    expect(error.mock.calls).toEqual([
      ['[MaplibreX] Map error: Source "regions" cannot be removed while layer "fill" is using it.', event],
      ['[MaplibreX] Map error: an error event without an error', { type: 'error' }]
    ]);
    error.mockRestore();
  });
});

/** Where the map is, as a config would give it. */
function cameraOf(map: FakeMap) {
  const { lng, lat } = map.getCenter();
  return { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
}

describe('MapHook opens the map at the defaults the component sends (#25)', () => {
  // What the component renders for a map without `center` and `zoom`.
  const WITHOUT_CAMERA = { center: null, zoom: null, defaultCenter: [2.35, 48.85], defaultZoom: 6 };

  it('opens at the default centre and zoom when the config gives none', () => {
    const { map } = mountMap(WITHOUT_CAMERA);

    expect(cameraOf(map)).toMatchObject({ center: [2.35, 48.85], zoom: 6 });
  });

  it('opens at the given centre and zoom over the defaults', () => {
    const { map } = mountMap({ ...WITHOUT_CAMERA, center: [-3.7, 40.4], zoom: 5 });

    expect(cameraOf(map)).toMatchObject({ center: [-3.7, 40.4], zoom: 5 });
  });

  it('opens on its bounds when it has bounds and no centre or zoom', () => {
    const { map } = mountMap({ ...WITHOUT_CAMERA, bounds: [[-10, 35], [5, 44]] });

    expect(map.getCenter()).toEqual({ lng: -2.5, lat: 39.5 });
  });

  it('creates the map when no default is configured either, and leaves the camera to MapLibre and the style', () => {
    const { map } = mountMap({ center: null, zoom: null });

    const options = (map as unknown as { options: Record<string, unknown> }).options;
    expect(options.center).toBeUndefined();
    expect(options.zoom).toBeUndefined();
  });

  it('does not move the map to the default centre or zoom after mount', () => {
    vi.useFakeTimers();
    try {
      const { m, map } = mountMap(WITHOUT_CAMERA);
      map.userMove({ center: [4.9, 52.37], zoom: 8 });
      vi.advanceTimersByTime(150);

      m.update(configFor(WITHOUT_CAMERA));
      m.update(configFor({ ...WITHOUT_CAMERA, pitch: 20 }));

      expect(map.setCenter).not.toHaveBeenCalled();
      expect(map.setZoom).not.toHaveBeenCalled();
      expect(cameraOf(map)).toEqual({ center: [4.9, 52.37], zoom: 8, bearing: 0, pitch: 20 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the map where it is when the centre and zoom become nil after mount', () => {
    const { m, map } = mountMap();
    map.userMove({ center: [4.9, 52.37], zoom: 8 });

    m.update(configFor(WITHOUT_CAMERA));

    expect(map.setCenter).not.toHaveBeenCalled();
    expect(map.setZoom).not.toHaveBeenCalled();
    expect(cameraOf(map)).toMatchObject({ center: [4.9, 52.37], zoom: 8 });
  });
});

describe('MapHook and debug output (#21)', () => {
  /** A second map on the page, with its own id. */
  function mountOther(extra: Record<string, unknown> = {}): MountedHook {
    return mountHook(MapHook, configFor({ id: 'other', ...extra }));
  }

  it('a map with debug turns on the library’s debug output', () => {
    expect(isDebug()).toBe(false);

    mountMap({ debug: true });

    expect(isDebug()).toBe(true);
  });

  it('a map without debug leaves debug output off', () => {
    mountMap();

    expect(isDebug()).toBe(false);
  });

  it('a map without debug does not turn off the debug output another map asked for', () => {
    mountMap({ debug: true });
    mountOther();

    expect(isDebug()).toBe(true);
  });

  it('follows debug after mount: on when it becomes true, off again when it is no longer given', () => {
    const { m } = mountMap();

    m.update(configFor({ debug: true }));
    expect(isDebug()).toBe(true);

    m.update(configFor());
    expect(isDebug()).toBe(false);
  });

  it('keeps debug output on while any map on the page asks for it, and turns it off once none does', () => {
    const { m } = mountMap({ debug: true });
    const other = mountOther({ debug: true });

    m.destroy();
    expect(isDebug()).toBe(true);

    other.destroy();
    expect(isDebug()).toBe(false);
  });
});

describe('MapHook.updated() applies what changed, and only that (#16)', () => {
  it.each([
    ['a style object', STYLE],
    ['a style URL', STYLE_URL]
  ])('re-applies nothing for an update that changes nothing, with %s', (_what, style) => {
    const all = { minZoom: 3, maxZoom: 15, minPitch: 10, maxPitch: 70 };
    const { m, map } = mountMap({ style, bounds: [[-10, 35], [5, 44]], maxBounds: [[-20, 30], [10, 50]], ...all });
    // Only what the update does counts (the mount adds the attribution control).
    vi.clearAllMocks();

    m.update(configFor({ style, bounds: [[-10, 35], [5, 44]], maxBounds: [[-20, 30], [10, 50]], ...all }));

    for (const setter of SETTERS) {
      expect(map[setter], setter).not.toHaveBeenCalled();
    }
    for (const name of INTERACTION_HANDLERS) {
      expect(map[name].enable, name).not.toHaveBeenCalled();
      expect(map[name].disable, name).not.toHaveBeenCalled();
    }
  });

  it('does not call setStyle for an unchanged style object when another assign changes', () => {
    const { m, map } = mountMap();

    m.update(configFor({ center: [2.35, 48.85], zoom: 6 }));

    expect(map.setCenter).toHaveBeenCalledWith([2.35, 48.85]);
    expect(map.setZoom).toHaveBeenCalledWith(6);
    expect(map.setStyle).not.toHaveBeenCalled();
  });

  it('does not call setStyle for the same style object with its keys in another order', () => {
    const { m, map } = mountMap();
    const { layers, sources, version } = STYLE;

    m.update(configFor({ style: { layers, sources, version } }));

    expect(map.setStyle).not.toHaveBeenCalled();
  });

  it('leaves the layers of the components alone when another assign changes', () => {
    const { m, map } = mountMap();
    mountHook(CircleLayerHook, { id: 'points', mapId: 'map', sourceId: 'places', paint: {}, layout: {} });

    m.update(configFor({ center: [2.35, 48.85] }));

    expect(map.getLayersOrder()).toEqual(['bg', 'points']);
    // Not removed by a style diff and put back.
    expect(map.addLayer).toHaveBeenCalledTimes(1);
  });

  it('calls setStyle when the style object changed', () => {
    const { m, map } = mountMap();
    const next = { ...STYLE, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#000' } }] };

    m.update(configFor({ style: next }));

    expect(map.setStyle).toHaveBeenCalledTimes(1);
    // With the `transformStyle` that keeps a late style of an earlier change off the map (#78).
    expect(map.setStyle).toHaveBeenCalledWith(next, { transformStyle: expect.any(Function) });
    expect(map.getLayer('bg').paint).toEqual({ 'background-color': '#000' });
  });

  it('calls setStyle when the style URL changed', () => {
    const { m, map } = mountMap({ style: STYLE_URL });

    m.update(configFor({ style: 'https://tiles.openfreemap.org/styles/liberty' }));

    expect(map.setStyle).toHaveBeenCalledWith('https://tiles.openfreemap.org/styles/liberty', { transformStyle: expect.any(Function) });
  });
});

describe('MapHook.updated() applies the zoom and pitch limits and max_bounds (#26)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies a new max_zoom: the map no longer zooms past it', () => {
    const { m, map } = mountMap({ maxZoom: 15 });

    m.update(configFor({ maxZoom: 8 }));
    map.userMove({ zoom: 12 });

    expect(map.setMaxZoom).toHaveBeenCalledWith(8);
    expect(map.getZoom()).toBe(8);
  });

  // [key, setter, getter, a value, the limit of a map without it]. Without
  // one, a map has the limit it had at mount in 0.2.x: maxZoom 22, minPitch
  // 0 and maxPitch 60, MapLibre's defaults, and minZoom 0, not MapLibre's
  // -2, which shrinks a globe to a few pixels and leaves a mercator map's
  // zoom-out button dead below about -0.5 (#59).
  const LIMITS = [
    ['minZoom', 'setMinZoom', (map: FakeMap) => map.getMinZoom(), 4, 0],
    ['maxZoom', 'setMaxZoom', (map: FakeMap) => map.getMaxZoom(), 12, 22],
    ['minPitch', 'setMinPitch', (map: FakeMap) => map.getMinPitch(), 10, 0],
    ['maxPitch', 'setMaxPitch', (map: FakeMap) => map.getMaxPitch(), 85, 60]
  ] as const;

  it.each(LIMITS)('opens a map without %s with the limit it gets back when the limit goes after mount', (_key, _setter, get, _value, absent) => {
    const { map } = mountMap();

    expect(get(map)).toBe(absent);
  });

  it('gives a map with min_zoom -2 that minimum, at mount and after an update, and 0 once it goes (#59)', () => {
    const { m, map } = mountMap({ minZoom: -2 });
    expect(map.getMinZoom()).toBe(-2);

    m.update(configFor({ minZoom: 3 }));
    m.update(configFor({ minZoom: -2 }));
    expect(map.getMinZoom()).toBe(-2);

    m.update(configFor());
    expect(map.getMinZoom()).toBe(0);
  });

  it.each(LIMITS)('applies a new %s', (key, setter, get, value) => {
    const { m, map } = mountMap();

    m.update(configFor({ [key]: value }));

    expect(map[setter]).toHaveBeenCalledTimes(1);
    expect(get(map)).toBe(value);
  });

  it.each(LIMITS)('puts %s back to the limit of a map without it when it is no longer given', (key, setter, get, value, absent) => {
    const { m, map } = mountMap({ [key]: value });

    m.update(configFor());

    expect(map[setter]).toHaveBeenCalledTimes(1);
    expect(get(map)).toBe(absent);
  });

  it.each([
    ['a zoom range moved up past its old maximum', { minZoom: 2, maxZoom: 6 }, { minZoom: 8, maxZoom: 14 }],
    ['a zoom range moved down past its old minimum', { minZoom: 8, maxZoom: 14 }, { minZoom: 2, maxZoom: 6 }],
    ['a pitch range moved up past its old maximum', { minPitch: 10, maxPitch: 20 }, { minPitch: 30, maxPitch: 50 }],
    ['a pitch range moved down past its old minimum', { minPitch: 30, maxPitch: 50 }, { minPitch: 10, maxPitch: 20 }]
  ])('applies %s, setting the two limits in an order MapLibre accepts', (_what, before, after) => {
    const { m, map } = mountMap(before);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    m.update(configFor(after));

    expect(errors).not.toHaveBeenCalled();
    const limits = { minZoom: map.getMinZoom(), maxZoom: map.getMaxZoom(), minPitch: map.getMinPitch(), maxPitch: map.getMaxPitch() };
    expect(limits).toMatchObject(after);
  });

  it('moves the camera into a narrower range and reports where it ends in map:moved', () => {
    vi.useFakeTimers();
    try {
      const { m, map } = mountMap({ zoom: 12 });

      m.update(configFor({ zoom: 12, maxZoom: 8 }));
      vi.advanceTimersByTime(150);

      expect(map.getZoom()).toBe(8);
      expect(pushed(m)).toEqual([expect.objectContaining({ zoom: 8 })]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('logs a limit MapLibre refuses and still applies the rest of the update', () => {
    const { m, map } = mountMap();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    m.update(configFor({ minZoom: 10, maxZoom: 5, center: PARIS }));

    expect(errors).toHaveBeenCalledWith('[MaplibreX] Error updating map:', expect.any(Error));
    expect(map.setCenter).toHaveBeenCalledWith(PARIS);
  });

  it('applies new max_bounds, and clears them when they are no longer given', () => {
    const { m, map } = mountMap();

    m.update(configFor({ maxBounds: [[-10, 35], [5, 44]] }));
    expect(map.setMaxBounds).toHaveBeenLastCalledWith([[-10, 35], [5, 44]]);
    expect(map.getCenter()).toEqual({ lng: -3.7, lat: 40.4 });

    m.update(configFor());
    expect(map.setMaxBounds).toHaveBeenLastCalledWith(null);
    expect(map.getMaxBounds()).toBeNull();
  });

  it('applies new limits before the camera of the same update, so a zoom inside a raised maximum is not cut', () => {
    const { m, map } = mountMap({ maxZoom: 10 });

    m.update(configFor({ maxZoom: 18, zoom: 16 }));

    expect(map.getZoom()).toBe(16);
  });
});

describe('MapHook.updated() fits the map to new bounds (#26)', () => {
  const SPAIN = [[-10, 35], [5, 44]];
  const FRANCE = [[-5, 42], [8, 51]];

  it('fits the map to new bounds at once, with no animation and no padding, as when it opens', () => {
    const { m, map } = mountMap({ bounds: SPAIN });

    m.update(configFor({ bounds: FRANCE }));

    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    expect(map.fitBounds).toHaveBeenCalledWith(FRANCE, { duration: 0 });
    expect(map.getCenter()).toEqual({ lng: 1.5, lat: 46.5 });
  });

  it('leaves the map where the user put it when the bounds did not change, or are no longer given', () => {
    const { m, map } = mountMap({ bounds: SPAIN });
    map.userMove({ center: PARIS, zoom: 9 });

    m.update(configFor({ bounds: [[-10, 35], [5, 44]], pitch: 10 }));
    m.update(configFor({ pitch: 10 }));

    expect(map.fitBounds).not.toHaveBeenCalled();
    expect(cameraOf(map)).toMatchObject({ center: PARIS, zoom: 9 });
  });

  it('fits the bounds after a centre changed in the same update: the bounds win, as when the map opens', () => {
    const { m, map } = mountMap({ bounds: SPAIN });

    m.update(configFor({ bounds: FRANCE, center: LONDON }));

    expect(map.getCenter()).toEqual({ lng: 1.5, lat: 46.5 });
  });
});

describe('MapHook.updated() turns the interaction on and off (#26)', () => {
  function expectInteractive(map: FakeMap, interactive: boolean): void {
    for (const name of INTERACTION_HANDLERS) expect(map[name].isEnabled(), name).toBe(interactive);
    expect(map.getCanvasContainer().classList.contains('maplibregl-interactive')).toBe(interactive);
    expect(map.getCanvas().getAttribute('tabindex')).toBe(interactive ? '0' : '-1');
  }

  it('disables every interaction handler when interactive becomes false, and enables them again', () => {
    const { m, map } = mountMap();

    m.update(configFor({ interactive: false }));
    expectInteractive(map, false);

    m.update(configFor({ interactive: true }));
    expectInteractive(map, true);
  });

  it('makes a map created with interactive false interactive', () => {
    const { m, map } = mountMap({ interactive: false });
    expectInteractive(map, false);

    m.update(configFor({ interactive: true }));

    expectInteractive(map, true);
    for (const name of INTERACTION_HANDLERS) expect(map[name].enable, name).toHaveBeenCalledTimes(1);
  });

  it('leaves cooperativeGestures alone, which interactive does not control in MapLibre either', () => {
    const { m, map } = mountMap();

    m.update(configFor({ interactive: false }));
    m.update(configFor({ interactive: true }));

    expect(map.cooperativeGestures.enable).not.toHaveBeenCalled();
    expect(map.cooperativeGestures.disable).not.toHaveBeenCalled();
  });
});

describe('MapHook.updated() adds and removes the attribution control (#26)', () => {
  const attributions = (m: MountedHook) => m.el.querySelectorAll('.maplibregl-ctrl-attrib');

  it('opens with one attribution control, or none for attribution_control false', () => {
    expect(attributions(mountMap().m)).toHaveLength(1);
    resetEnvironment();
    expect(attributions(mountMap({ attributionControl: false }).m)).toHaveLength(0);
  });

  it('removes it when attribution_control becomes false and adds one back, never two', () => {
    const { m } = mountMap();

    m.update(configFor({ attributionControl: false }));
    expect(attributions(m)).toHaveLength(0);

    m.update(configFor({ attributionControl: true }));
    m.update(configFor({ attributionControl: true, pitch: 10 }));
    expect(attributions(m)).toHaveLength(1);
  });

  it('adds one to a map created without', () => {
    const { m } = mountMap({ attributionControl: false });

    m.update(configFor({ attributionControl: true }));

    expect(attributions(m)).toHaveLength(1);
  });
});

const PARIS: [number, number] = [2.35, 48.85];
const LONDON: [number, number] = [-0.12, 51.5];
const AMSTERDAM: [number, number] = [4.9, 52.37];
const MADRID: [number, number] = [-3.7038, 40.4168];
/** Where MapLibre lands a flight to MADRID: within float noise of it, as seen in #67. The FakeMap lands exactly. */
const LANDED_AT_MADRID: [number, number] = [-3.703800000000001, 40.4168];
const CAMERA_SETTERS = ['setCenter', 'setZoom', 'setBearing', 'setPitch'] as const;

/** The payloads of every `event` a hook pushed through a `pushEvent` spy. */
function pushed(m: MountedHook, event = 'map:moved'): any[] {
  return m.hook.pushEvent.mock.calls.filter(([name]: [string]) => name === event).map(([, payload]: [string, any]) => payload);
}

/** The user moves the map; 150 ms later, the debounced map:moved is pushed. */
function userMoves(map: FakeMap, camera: Parameters<FakeMap['userMove']>[0]): void {
  map.userMove(camera);
  vi.advanceTimersByTime(150);
}

/**
 * What a LiveView with the README's handler renders in answer to map:moved:
 * `assign(socket, center: center, zoom: zoom)`.
 */
function readmeAnswer(moved: { center: unknown; zoom: unknown }, extra: Record<string, unknown> = {}) {
  return configFor({ center: moved.center, zoom: moved.zoom, ...extra });
}

describe('MapHook does not send the map its own camera back (#49)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('pushes map:moved once for one user move, and leaves the map alone when the LiveView assigns that camera', () => {
    const { m, map } = mountMap();

    userMoves(map, { center: PARIS, zoom: 6.123 });
    const [moved] = pushed(m);
    expect(moved).toMatchObject({ center: PARIS, zoom: 6.12 });

    m.update(readmeAnswer(moved));
    vi.advanceTimersByTime(1000);

    expect(pushed(m)).toHaveLength(1);
    for (const setter of CAMERA_SETTERS) expect(map[setter], setter).not.toHaveBeenCalled();
    expect(cameraOf(map)).toEqual({ center: PARIS, zoom: 6.123, bearing: 0, pitch: 0 });
  });

  it('does not move the map back when the answer arrives while the user is still moving it', () => {
    const { m, map } = mountMap();
    userMoves(map, { center: PARIS });
    const [moved] = pushed(m);

    map.userMove({ center: AMSTERDAM }, { ended: false });
    m.update(readmeAnswer(moved));
    expect(map.getCenter()).toEqual({ lng: AMSTERDAM[0], lat: AMSTERDAM[1] });

    map.userMove({ center: AMSTERDAM });
    vi.advanceTimersByTime(150);
    expect(map.setCenter).not.toHaveBeenCalled();
    expect(pushed(m).map((p) => p.center)).toEqual([PARIS, AMSTERDAM]);
  });

  it('recognises its own camera however late the answer comes, behind later moves', () => {
    const { m, map } = mountMap();
    userMoves(map, { center: PARIS, zoom: 6 });
    userMoves(map, { center: LONDON, zoom: 7 });
    userMoves(map, { center: AMSTERDAM, zoom: 8 });
    const [paris, london, amsterdam] = pushed(m);

    m.update(readmeAnswer(paris));
    m.update(readmeAnswer(london));
    expect(cameraOf(map)).toMatchObject({ center: AMSTERDAM, zoom: 8 });

    m.update(readmeAnswer(amsterdam));
    vi.advanceTimersByTime(1000);
    for (const setter of CAMERA_SETTERS) expect(map[setter], setter).not.toHaveBeenCalled();
    expect(pushed(m)).toHaveLength(3);
  });

  it('does not apply the zoom it reported in map:zoom_changed', () => {
    const { m, map } = mountMap();

    map.userMove({ zoom: 7.4567 });
    const [changed] = pushed(m, 'map:zoom_changed');
    m.update(configFor({ zoom: changed.zoom }));

    expect(map.setZoom).not.toHaveBeenCalled();
  });

  it.each([
    ['with float noise', LANDED_AT_MADRID],
    ['with its longitude wrapped around the world', [MADRID[0] + 360, MADRID[1]]]
  ])('does not apply the centre it reported when it comes back %s (#67)', (_how, echoed) => {
    const { m, map } = mountMap();
    userMoves(map, { center: MADRID });

    m.update(configFor({ center: echoed }));
    vi.advanceTimersByTime(1000);

    expect(map.setCenter).not.toHaveBeenCalled();
    expect(pushed(m)).toHaveLength(1);
  });

  it('does not apply the bearing and pitch it reported, rounded as map:moved sends them', () => {
    const { m, map } = mountMap();

    userMoves(map, { bearing: 30.456, pitch: 40.123 });
    const [moved] = pushed(m);
    m.update(configFor({ bearing: moved.bearing, pitch: moved.pitch }));

    expect(map.setBearing).not.toHaveBeenCalled();
    expect(map.setPitch).not.toHaveBeenCalled();
    expect(cameraOf(map)).toMatchObject({ bearing: 30.456, pitch: 40.123 });
  });

  it('after the user rotates the map, a pan does not turn it back to north (README handler, bearing not kept)', () => {
    const { m, map } = mountMap();
    // The README handler assigns the centre and zoom, unchanged by a
    // rotation: the config does not change, so LiveView does not call updated().
    userMoves(map, { bearing: 30 });

    userMoves(map, { center: PARIS });
    const moved = pushed(m)[1];
    // The re-render carries the component's default bearing, 0.
    m.update(readmeAnswer(moved));
    vi.advanceTimersByTime(1000);

    expect(map.getBearing()).toBe(30);
    for (const setter of CAMERA_SETTERS) expect(map[setter], setter).not.toHaveBeenCalled();
    expect(pushed(m)).toHaveLength(2);
  });

  it('leaves a value the LiveView did not change alone: an app that sets the zoom and lets the user pan', () => {
    // `center` is written in the template; only `zoom` follows the assigns.
    const { m, map } = mountMap();
    userMoves(map, { center: PARIS, zoom: 8 });
    const [moved] = pushed(m);

    m.update(configFor({ zoom: moved.zoom }));
    expect(map.setCenter).not.toHaveBeenCalled();
    expect(map.setZoom).not.toHaveBeenCalled();

    // A zoom level is chosen: the zoom moves, the centre stays where the user put it.
    m.update(configFor({ zoom: 12 }));
    expect(map.setZoom).toHaveBeenCalledWith(12);
    expect(map.setCenter).not.toHaveBeenCalled();
    expect(map.getCenter()).toEqual({ lng: PARIS[0], lat: PARIS[1] });
  });
});

describe('MapHook applies a camera the LiveView sets (#49)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves the map to a camera the server changes to, and pushes map:moved once where it ends', () => {
    const { m, map } = mountMap();

    m.update(configFor({ center: PARIS, zoom: 8, bearing: 20, pitch: 30 }));
    vi.advanceTimersByTime(150);

    expect(map.setCenter).toHaveBeenCalledWith(PARIS);
    expect(map.setZoom).toHaveBeenCalledWith(8);
    expect(map.setBearing).toHaveBeenCalledWith(20);
    expect(map.setPitch).toHaveBeenCalledWith(30);
    expect(pushed(m)).toEqual([{ mapId: 'map', type: 'moveend', center: PARIS, zoom: 8, bearing: 20, pitch: 30 }]);
  });

  it('does not apply a value equal to where the map already is: no move, no event', () => {
    // map:moved is not pushed here, so nothing the server sends is an echo.
    const { m, map } = mountMap({ events: ['map:clicked'] });
    m.pushFromServer('map:jump_to', { center: PARIS, zoom: 6.123, bearing: 10, pitch: 20 });
    const moveends = vi.fn();
    map.on('moveend', moveends);

    m.update(configFor({ events: ['map:clicked'], center: [PARIS[0] + 1e-9, PARIS[1]], zoom: 6.12, bearing: 10, pitch: 20 }));

    for (const setter of CAMERA_SETTERS) expect(map[setter], setter).not.toHaveBeenCalled();
    expect(moveends).not.toHaveBeenCalled();
  });

  it('applies a value that differs from where the map is by more than the rounding of map:moved', () => {
    const { m, map } = mountMap({ events: ['map:clicked'] });
    m.pushFromServer('map:jump_to', { center: PARIS, zoom: 6.123 });

    m.update(configFor({ events: ['map:clicked'], center: PARIS, zoom: 6.13 }));

    expect(map.setZoom).toHaveBeenCalledWith(6.13);
  });

  it('applies a centre a millionth of a degree (about 11 cm) from the one the map reported (#67)', () => {
    const { m, map } = mountMap();
    userMoves(map, { center: MADRID });
    const nudged = [MADRID[0], MADRID[1] + 1e-6];

    m.update(configFor({ center: nudged }));

    expect(map.setCenter).toHaveBeenCalledWith(nudged);
  });

  it('follows a zoom the server changes in steps too small to apply one by one: they add up', () => {
    const { m, map } = mountMap({ events: ['map:clicked'] });

    for (const zoom of [5.003, 5.006]) m.update(configFor({ events: ['map:clicked'], zoom }));

    expect(map.setZoom).toHaveBeenCalledTimes(1);
    expect(map.setZoom).toHaveBeenCalledWith(5.006);
  });

  it('moves the map back to a position it reported, once LiveView has answered that report', async () => {
    let m!: MountedHook;
    // A LiveView with the README handler; LiveView applies the re-render that
    // comes with the answer, then resolves the push's promise.
    const pushEvent = (event: string, payload: any) =>
      Promise.resolve().then(() => {
        if (event === 'map:moved') m.update(readmeAnswer(payload));
      });
    let map: FakeMap;
    ({ m, map } = mountMap({}, { pushEvent }));
    userMoves(map, { center: PARIS });
    await vi.advanceTimersByTimeAsync(0);
    userMoves(map, { center: LONDON });
    await vi.advanceTimersByTimeAsync(0);
    expect(map.setCenter).not.toHaveBeenCalled();

    // "Back to Paris": the LiveView assigns the centre the map reported first.
    m.update(configFor({ center: PARIS }));

    expect(map.setCenter).toHaveBeenCalledWith(PARIS);
    expect(map.getCenter()).toEqual({ lng: PARIS[0], lat: PARIS[1] });
  });

  it('moves the map back to a position the server set before (an app that does not keep map:moved)', async () => {
    const pushEvent = () => Promise.resolve();
    const { m, map } = mountMap({}, { pushEvent });

    for (const center of [PARIS, LONDON, PARIS]) {
      m.update(configFor({ center }));
      vi.advanceTimersByTime(150);
      await vi.advanceTimersByTimeAsync(0);
      expect(map.getCenter()).toEqual({ lng: center[0], lat: center[1] });
    }
    expect(map.setCenter).toHaveBeenCalledTimes(3);
  });

  const B = { center: PARIS, zoom: 8 };
  const commands: [string, (m: MountedHook) => void][] = [
    ['the fly_to JS command', (m) => m.el.dispatchEvent(new CustomEvent('maplibrex:fly_to', { detail: B }))],
    ['the jump_to JS command', (m) => m.el.dispatchEvent(new CustomEvent('maplibrex:jump_to', { detail: B }))],
    ['the fit_bounds JS command', (m) => m.el.dispatchEvent(new CustomEvent('maplibrex:fit_bounds', { detail: { bounds: [[2, 48], [3, 49]] } }))],
    ['the zoom_in JS command', (m) => m.el.dispatchEvent(new CustomEvent('maplibrex:zoom_in'))],
    ['the zoom_out JS command', (m) => m.el.dispatchEvent(new CustomEvent('maplibrex:zoom_out'))],
    ['the reset_north JS command', (m) => m.el.dispatchEvent(new CustomEvent('maplibrex:reset_north'))],
    ['push_event map:fly_to', (m) => m.pushFromServer('map:fly_to', B)],
    ['push_event map:jump_to', (m) => m.pushFromServer('map:jump_to', B)],
    ['push_event map:fit_bounds', (m) => m.pushFromServer('map:fit_bounds', { bounds: [[2, 48], [3, 49]] })],
    ['push_event map:set_bearing', (m) => m.pushFromServer('map:set_bearing', { bearing: 45 })],
    ['push_event map:set_pitch', (m) => m.pushFromServer('map:set_pitch', { pitch: 30 })],
    ['push_event map:reset_north', (m) => m.pushFromServer('map:reset_north', {})],
    ['push_event map:zoom_in', (m) => m.pushFromServer('map:zoom_in', {})],
    ['push_event map:zoom_out', (m) => m.pushFromServer('map:zoom_out', {})]
  ];

  it.each(commands)('%s moves the map and pushes map:moved once, and its answer does not move it again', (_name, command) => {
    const { m, map } = mountMap();

    command(m);
    vi.advanceTimersByTime(150);
    const after = cameraOf(map);
    expect(pushed(m)).toHaveLength(1);
    expect(pushed(m)[0]).toMatchObject({ center: after.center });

    m.update(readmeAnswer(pushed(m)[0]));
    vi.advanceTimersByTime(1000);
    expect(cameraOf(map)).toEqual(after);
    expect(pushed(m)).toHaveLength(1);
  });
});

describe('MapHook in a LiveView that keeps map:moved in its assigns, as the README shows (#49)', () => {
  // A data-config, as its component renders it with `events={:all}` (see withEvents).
  const attr = (config: Record<string, unknown>) => JSON.stringify(withEvents(config)).replace(/"/g, '&quot;');
  const mapElement = (config: Record<string, unknown>) =>
    `<div id="map" phx-hook="MapHook" phx-update="ignore" data-config="${attr(config)}"></div>`;
  const readme = (event: string, payload: any) => (event === 'map:moved' ? mapElement(readmeAnswer(payload)) : undefined);

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pushes one map:moved for one user move, through LiveView’s own patching', async () => {
    const lv = renderLiveView(mapElement(configFor()), { realMapHook: true, server: readme });
    vi.useFakeTimers();
    const map = MapManager.get('map') as unknown as FakeMap;

    userMoves(map, { center: PARIS, zoom: 6.123 });
    lv.answer();
    await vi.advanceTimersByTimeAsync(1000);
    lv.answer();

    expect(lv.pushes.filter(([event]) => event === 'map:moved')).toHaveLength(1);
    expect((document.getElementById('map') as HTMLElement).dataset.config).toContain('6.12');
    for (const setter of CAMERA_SETTERS) expect(map[setter], setter).not.toHaveBeenCalled();
  });

  it('does not move the map back when the answer comes while the user is still moving it', async () => {
    const lv = renderLiveView(mapElement(configFor()), { realMapHook: true, server: readme });
    vi.useFakeTimers();
    const map = MapManager.get('map') as unknown as FakeMap;

    userMoves(map, { center: PARIS });
    map.userMove({ center: AMSTERDAM }, { ended: false });
    lv.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(map.getCenter()).toEqual({ lng: AMSTERDAM[0], lat: AMSTERDAM[1] });

    map.userMove({ center: AMSTERDAM });
    await vi.advanceTimersByTimeAsync(150);
    lv.answer();
    await vi.advanceTimersByTimeAsync(1000);

    expect(lv.pushes.filter(([event]) => event === 'map:moved').map(([, p]: any) => p.center)).toEqual([PARIS, AMSTERDAM]);
    expect(map.setCenter).not.toHaveBeenCalled();
  });
});

const FLY = { from: { center: [80, -20], zoom: 0.8, bearing: 0, pitch: 0 }, duration: 2800 };

/**
 * The LiveView of #67: it keeps `center` and `zoom` from map:moved and
 * renders them to the map on the page, and `replay()` replaces that map with
 * a new one with the same id and `fly`, at MADRID. It answers each
 * map:moved at once or, with `answerLater`, when `answer()` is called.
 */
function replayingLiveView({ answerLater = false } = {}) {
  const pushes: [string, any][] = [];
  const answers: (() => void)[] = [];
  let onPage: MountedHook | undefined;
  const pushEvent = (event: string, payload: any) => {
    pushes.push([event, payload]);
    if (event !== 'map:moved') return;
    const render = () => onPage?.update(configFor({ fly: FLY, center: payload.center, zoom: payload.zoom }));
    if (answerLater) answers.push(render);
    else render();
  };
  const replay = () => {
    onPage?.destroy();
    const mounted = mountMap({ fly: FLY, center: MADRID, zoom: 11 }, { pushEvent });
    mounted.map.animateFlights = true;
    onPage = mounted.m;
    return mounted;
  };
  const answer = () => answers.splice(0).forEach((render) => render());
  return { pushes, replay, answer };
}

describe('MapHook pushes nothing once the map is destroyed (#67)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('drops the map:moved of a move made less than 150 ms before the map is destroyed', () => {
    const { m, map } = mountMap();

    map.userMove({ center: PARIS });
    vi.advanceTimersByTime(100);
    m.destroy();
    vi.advanceTimersByTime(1000);

    expect(pushed(m)).toEqual([]);
  });

  it('a map replaced by one with the same id right after its flight lands pushes nothing more, and the new one flies', () => {
    const lv = replayingLiveView();
    const old = lv.replay();
    old.map.emit('idle');
    vi.advanceTimersByTime(2800);
    old.map.center = LANDED_AT_MADRID;
    const pushedBeforeReplay = lv.pushes.length;

    vi.advanceTimersByTime(100);
    const fresh = lv.replay();
    vi.advanceTimersByTime(1000);
    expect(lv.pushes.slice(pushedBeforeReplay)).toEqual([]);

    fresh.map.emit('idle');
    vi.advanceTimersByTime(2800);
    expect(fresh.map.flyTo).toHaveBeenCalledTimes(1);
    expect(cameraOf(fresh.map)).toEqual({ center: MADRID, zoom: 11, bearing: 0, pitch: 0 });
  });
});

describe('A new map with fly is not cut by the camera of the map it replaced (#67)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['before', 0],
    ['during', 1000]
  ])(
    'the last map:moved of the old map, pushed before it was replaced and rendered to the new one %s its flight, does not cancel the flight',
    (_when, flown) => {
      const lv = replayingLiveView({ answerLater: true });
      const old = lv.replay();
      old.map.emit('idle');
      vi.advanceTimersByTime(2800);
      old.map.center = LANDED_AT_MADRID;
      vi.advanceTimersByTime(150);
      expect(lv.pushes.at(-1)).toEqual(['map:moved', expect.objectContaining({ center: LANDED_AT_MADRID, zoom: 11 })]);

      // The server handled "Replay" first, then that map:moved, whose answer
      // renders the old map's centre to the new map: the destination it has.
      const fresh = lv.replay();
      if (flown) {
        fresh.map.emit('idle');
        vi.advanceTimersByTime(flown);
      }
      lv.answer();
      if (!flown) fresh.map.emit('idle');
      vi.advanceTimersByTime(2800);

      expect(fresh.map.flyTo).toHaveBeenCalledTimes(1);
      // Only the jump to the starting camera: the flight was not abandoned.
      expect(fresh.map.jumpTo).toHaveBeenCalledTimes(1);
      expect(cameraOf(fresh.map)).toEqual({ center: MADRID, zoom: 11, bearing: 0, pitch: 0 });
    }
  );
});

/**
 * MapLibre turns a `flyTo`, or a `fitBounds`, whose options are not
 * `essential` into a jump when the visitor asks for reduced motion
 * (`prefers-reduced-motion: reduce`). The camera commands leave that to
 * MapLibre, as the opening flight does (#56), unless the application marks
 * the command `essential` (#61).
 */
describe('Animated camera commands respect reduced motion unless essential (#61)', () => {
  const BOUNDS = [[2, 48], [3, 49]];
  const animated: [string, (m: MountedHook, extra: Record<string, unknown>) => void, (map: FakeMap) => unknown][] = [
    [
      'the fly_to JS command',
      (m, extra) => m.el.dispatchEvent(new CustomEvent('maplibrex:fly_to', { detail: { center: [2.35, 48.85], zoom: 8, ...extra } })),
      (map) => map.flyTo.mock.calls[0][0]
    ],
    [
      'the fit_bounds JS command',
      (m, extra) => m.el.dispatchEvent(new CustomEvent('maplibrex:fit_bounds', { detail: { bounds: BOUNDS, ...extra } })),
      (map) => map.fitBounds.mock.calls[0][1]
    ],
    [
      'push_event map:fly_to',
      (m, extra) => m.pushFromServer('map:fly_to', { center: [2.35, 48.85], zoom: 8, ...extra }),
      (map) => map.flyTo.mock.calls[0][0]
    ],
    [
      'push_event map:fit_bounds',
      (m, extra) => m.pushFromServer('map:fit_bounds', { bounds: BOUNDS, ...extra }),
      (map) => map.fitBounds.mock.calls[0][1]
    ]
  ];

  it.each(animated)('%s is not essential unless asked', (_name, command, options) => {
    const { m, map } = mountMap();

    command(m, {});

    expect(options(map)).not.toHaveProperty('essential');
  });

  it.each(animated)('%s is essential when the command says essential: true', (_name, command, options) => {
    const { m, map } = mountMap();

    command(m, { essential: true });

    expect(options(map)).toMatchObject({ essential: true });
  });

  it.each(animated)('%s with essential: false is not essential', (_name, command, options) => {
    const { m, map } = mountMap();

    command(m, { essential: false });

    expect(options(map)).not.toHaveProperty('essential');
  });
});

// MapLibre's globe (maplibre-gl 5.24.0 and 6.5.0; see the mock's
// `zoomForCentre` and `setLimit`): a centre given alone changes the zoom by
// the latitude, and a new zoom limit leaves the zoom past it until the next
// camera change. The map still ends where the assigns say (#74).
describe('MapHook on a globe ends at the camera and limits the LiveView sets (#74)', () => {
  const NAIROBI: [number, number] = [36.8219, -1.2921];
  const globe = (extra: Record<string, unknown> = {}) => configFor({ center: MADRID, zoom: 11, projection: 'globe', ...extra });

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a new center keeps the zoom: Madrid to Nairobi at zoom 11 stays at 11, and map:moved says so', () => {
    const { m, map } = mountMap(globe());

    m.update(globe({ center: NAIROBI }));
    vi.advanceTimersByTime(150);

    expect(map.getZoom()).toBe(11);
    expect(map.getCenter()).toEqual({ lng: NAIROBI[0], lat: NAIROBI[1] });
    expect(pushed(m)).toEqual([expect.objectContaining({ center: NAIROBI, zoom: 11 })]);
    expect(pushed(m, 'map:zoom_changed')).toEqual([]);
  });

  it('the LiveView’s echo of that map:moved does not move it again', () => {
    const { m, map } = mountMap(globe());
    m.update(globe({ center: NAIROBI }));
    vi.advanceTimersByTime(150);
    const [moved] = pushed(m);
    for (const spy of [...CAMERA_SETTERS, 'jumpTo'] as const) map[spy].mockClear();

    m.update(readmeAnswer(moved, { projection: 'globe' }));
    vi.advanceTimersByTime(1000);

    for (const setter of CAMERA_SETTERS) expect(map[setter], setter).not.toHaveBeenCalled();
    expect(map.jumpTo).not.toHaveBeenCalled();
    expect(pushed(m)).toHaveLength(1);
  });

  it('a new center and a new zoom in one update end at both', () => {
    const { m, map } = mountMap(globe());

    m.update(globe({ center: NAIROBI, zoom: 9 }));

    expect(map.getZoom()).toBe(9);
    expect(map.getCenter()).toEqual({ lng: NAIROBI[0], lat: NAIROBI[1] });
  });

  it('a new center keeps a zoom the user chose and the LiveView did not store', () => {
    const { m, map } = mountMap(globe());
    map.userMove({ zoom: 10.5 });

    m.update(globe({ center: NAIROBI }));

    expect(map.getZoom()).toBe(10.5);
  });

  it('a lowered max_zoom zooms the map out at once, with one map:moved', () => {
    const { m, map } = mountMap(globe());

    m.update(globe({ maxZoom: 6 }));
    vi.advanceTimersByTime(150);

    expect(map.getZoom()).toBe(6);
    expect(pushed(m)).toEqual([expect.objectContaining({ zoom: 6 })]);
  });

  it('a raised min_zoom zooms the map in at once', () => {
    const { m, map } = mountMap(globe({ zoom: 4 }));

    m.update(globe({ zoom: 4, minZoom: 6 }));

    expect(map.getZoom()).toBe(6);
  });

  it('a limit changed while the user moves the map leaves the move to MapLibre, which keeps it to the limit', () => {
    const { m, map } = mountMap(globe());
    map.userMove({ center: MADRID }, { ended: false });

    m.update(globe({ maxZoom: 6 }));
    expect(map.setZoom).not.toHaveBeenCalled();
    map.userMove({ zoom: 10 });

    expect(map.getZoom()).toBe(6);
  });

  it('on mercator nothing changes: the centre is set alone and MapLibre keeps the zoom to a new limit itself', () => {
    const { m, map } = mountMap({ center: MADRID, zoom: 11 });

    m.update(configFor({ center: NAIROBI, zoom: 11 }));
    m.update(configFor({ center: NAIROBI, zoom: 11, maxZoom: 6 }));

    expect(map.setCenter).toHaveBeenCalledWith(NAIROBI);
    expect(map.jumpTo).not.toHaveBeenCalled();
    expect(map.setZoom).not.toHaveBeenCalled();
    expect(map.getZoom()).toBe(6);
  });
});
