/**
 * `<.geolocate_control>` (#40):
 *
 * - `show_user_heading` is not MapLibre's `showUserLocation`: it used to be
 *   passed as that option, so `show_user_heading={false}` hid the user's
 *   location dot. MapLibre GL JS 5 and 6 draw no heading, so it now changes
 *   nothing; `show_user_location` is MapLibre's option.
 * - `geolocate:user_location_updated` carries the position MapLibre located,
 *   from the control's own `geolocate` event, for every position while the
 *   control tracks the user: not the map's centre on `moveend`, which a pan
 *   by hand also fired.
 * - The positions and errors reach the LiveView on maplibre-gl 6 as on 5
 *   (#91), though 6's events carry neither from a browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';
import { GeolocateControlHook } from '../js/maplibrex/hooks';
import { GeolocateControl } from './mocks/maplibre-gl';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function config(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'geo',
    mapId: 'map',
    position: 'top-right',
    trackUserLocation: true,
    showAccuracyCircle: true,
    showUserHeading: true,
    showUserLocation: true,
    ...extra
  };
}

/** MapLibre GL JS 5 and 6's own options for the geolocate control (`defaultOptions`). */
const MAPLIBRE_FIT_BOUNDS = { maxZoom: 15 };
const MAPLIBRE_POSITION = { enableHighAccuracy: false, maximumAge: 0, timeout: 6000 };
/** The position options of a control given none: MapLibre's, with high accuracy on, as in 0.2.x. */
const DEFAULT_POSITION = { ...MAPLIBRE_POSITION, enableHighAccuracy: true };

const COORDS = {
  latitude: 40.4168,
  longitude: -3.7038,
  accuracy: 12,
  altitude: 650,
  altitudeAccuracy: 5,
  heading: 90,
  speed: 1.5
};

/** The payloads `m` pushed for `event`. */
const pushed = (m: MountedHook, event: string) =>
  m.hook.pushEvent.mock.calls.filter(([name]: [string]) => name === event).map(([, payload]: [string, unknown]) => payload);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('show_user_heading and show_user_location (#40)', () => {
  it('show_user_heading={false} leaves the location dot on', () => {
    registerMap('map');
    mountHook(GeolocateControlHook, config({ showUserHeading: false }));

    expect(GeolocateControl.instances[0].options.showUserLocation).toBe(true);
  });

  it('a config without showUserLocation, from an older component, leaves the dot on too', () => {
    registerMap('map');
    const { showUserLocation: _, ...older } = config({ showUserHeading: false });
    mountHook(GeolocateControlHook, older);

    expect(GeolocateControl.instances[0].options.showUserLocation).toBe(true);
  });

  it('show_user_location is MapLibre\'s showUserLocation, and a new value replaces the control', () => {
    registerMap('map');
    const m = mountHook(GeolocateControlHook, config({ showUserLocation: false }));

    m.update(config({ showUserLocation: true }));

    expect(GeolocateControl.instances.map((g) => g.options.showUserLocation)).toEqual([false, true]);
  });

  it('a new show_user_heading changes nothing', () => {
    registerMap('map');
    const m = mountHook(GeolocateControlHook, config());

    m.update(config({ showUserHeading: false }));

    expect(GeolocateControl.instances).toHaveLength(1);
  });
});

describe('fit_bounds_options and position_options (#76)', () => {
  it('a control given neither has MapLibre\'s maximum zoom of 15 and 6 second timeout, with high accuracy on', () => {
    registerMap('map');
    mountHook(GeolocateControlHook, config());

    const { options } = GeolocateControl.instances[0];
    expect(options.fitBoundsOptions).toEqual(MAPLIBRE_FIT_BOUNDS);
    expect(options.positionOptions).toEqual(DEFAULT_POSITION);
  });

  it('fit_bounds_options given replace MapLibre\'s, as MapLibre takes them', () => {
    registerMap('map');
    mountHook(GeolocateControlHook, config({ fitBoundsOptions: { padding: 40 } }));

    expect(GeolocateControl.instances[0].options.fitBoundsOptions).toEqual({ padding: 40 });
  });

  it('position_options given override the defaults key by key: enableHighAccuracy false turns high accuracy off', () => {
    registerMap('map');
    mountHook(GeolocateControlHook, config({ positionOptions: { enableHighAccuracy: false } }));

    expect(GeolocateControl.instances[0].options.positionOptions).toEqual(MAPLIBRE_POSITION);
  });

  it('position_options without enableHighAccuracy keep high accuracy on', () => {
    registerMap('map');
    mountHook(GeolocateControlHook, config({ positionOptions: { timeout: 10000 } }));

    expect(GeolocateControl.instances[0].options.positionOptions).toEqual({ ...DEFAULT_POSITION, timeout: 10000 });
  });

  it('new values after mount apply to the same control, and options no longer given go back to the defaults', () => {
    registerMap('map');
    const m = mountHook(GeolocateControlHook, config({ fitBoundsOptions: { maxZoom: 12 } }));

    m.update(config({ positionOptions: { timeout: 10000 } }));

    expect(GeolocateControl.instances).toHaveLength(1);
    const { options } = GeolocateControl.instances[0];
    expect(options.fitBoundsOptions).toEqual(MAPLIBRE_FIT_BOUNDS);
    expect(options.positionOptions).toEqual({ ...DEFAULT_POSITION, timeout: 10000 });

    m.update(config());

    expect(options.positionOptions).toEqual(DEFAULT_POSITION);
  });

  it('a replacement control keeps the options the template gives', () => {
    registerMap('map');
    const m = mountHook(GeolocateControlHook, config({ fitBoundsOptions: { maxZoom: 12 }, positionOptions: { timeout: 1000 } }));

    m.update(config({ fitBoundsOptions: { maxZoom: 12 }, positionOptions: { timeout: 1000 }, trackUserLocation: false }));

    expect(GeolocateControl.instances).toHaveLength(2);
    const { options } = GeolocateControl.instances[1];
    expect(options.fitBoundsOptions).toEqual({ maxZoom: 12 });
    expect(options.positionOptions).toEqual({ ...DEFAULT_POSITION, timeout: 1000 });
  });
});

describe('geolocate:user_location_updated reports the located position (#40)', () => {
  async function tracking(): Promise<{ m: MountedHook; map: ReturnType<typeof registerMap>; control: GeolocateControl }> {
    const map = registerMap('map');
    const m = mountHook(GeolocateControlHook, config());
    await settle();
    const control = GeolocateControl.instances[0];
    control.trigger();
    return { m, map, control };
  }

  it('carries the coordinates, accuracy, heading and timestamp of each position while the control tracks', async () => {
    const { m, control } = await tracking();

    control.locate(COORDS, 1700000000000);
    control.locate({ ...COORDS, latitude: 40.42 }, 1700000001000);

    expect(pushed(m, 'geolocate:user_location_updated')).toEqual([
      { coords: { ...COORDS, timestamp: 1700000000000 } },
      { coords: { ...COORDS, latitude: 40.42, timestamp: 1700000001000 } }
    ]);
  });

  it('goes on while the user has moved the map away and the camera no longer follows', async () => {
    const { m, map, control } = await tracking();
    control.locate(COORDS);

    map.emit('movestart', {});
    control.locate({ ...COORDS, longitude: -3.7 }, 1700000002000);

    expect(pushed(m, 'geolocate:user_location_updated').at(-1)).toEqual({
      coords: { ...COORDS, longitude: -3.7, timestamp: 1700000002000 }
    });
  });

  it('is not the map centre: panning the map while the camera follows the user reports nothing', async () => {
    const { m, map, control } = await tracking();
    control.locate(COORDS);
    const before = pushed(m, 'geolocate:user_location_updated').length;

    map.center = [5, 6];
    map.emit('moveend');

    expect(pushed(m, 'geolocate:user_location_updated')).toHaveLength(before);
  });

  it('is not pushed for a single location found by a control that does not track', async () => {
    registerMap('map');
    const m = mountHook(GeolocateControlHook, config({ trackUserLocation: false }));
    await settle();

    GeolocateControl.instances[0].locate(COORDS);

    expect(pushed(m, 'geolocate:location_found')).toHaveLength(1);
    expect(pushed(m, 'geolocate:user_location_updated')).toEqual([]);
  });
});

describe('positions and errors on maplibre-gl 5 and 6 (#91)', () => {
  // maplibre-gl 6 copies a position or an error onto the control's event
  // with `Object.entries`, which misses a browser's `coords`, `timestamp`,
  // `code` and `message`: they are on the prototype. maplibre-gl 5 copied
  // them with `for...in`, which finds them.
  async function mounted(
    eventData: typeof GeolocateControl.eventData,
    extra: Record<string, unknown> = {}
  ): Promise<{ m: MountedHook; map: ReturnType<typeof registerMap>; control: GeolocateControl }> {
    GeolocateControl.eventData = eventData;
    const map = registerMap('map');
    const m = mountHook(GeolocateControlHook, config({ trackUserLocation: false, ...extra }));
    await settle();
    return { m, map, control: GeolocateControl.instances[0] };
  }

  describe.each(['for...in', 'Object.entries'] as const)('with event data copied by %s', (eventData) => {
    it('geolocate:location_found carries the coordinates and timestamp', async () => {
      const { m, control } = await mounted(eventData);

      control.locate(COORDS, 1700000000000);

      expect(pushed(m, 'geolocate:location_found')).toEqual([{ coords: { ...COORDS, timestamp: 1700000000000 } }]);
    });

    it('geolocate:user_location_updated carries each position while the control tracks', async () => {
      const { m, control } = await mounted(eventData, { trackUserLocation: true });
      control.trigger();

      control.locate(COORDS, 1700000000000);
      control.locate({ ...COORDS, latitude: 40.42 }, 1700000001000);

      expect(pushed(m, 'geolocate:user_location_updated')).toEqual([
        { coords: { ...COORDS, timestamp: 1700000000000 } },
        { coords: { ...COORDS, latitude: 40.42, timestamp: 1700000001000 } }
      ]);
      expect(pushed(m, 'geolocate:tracking_started')).toHaveLength(1);
    });

    it('geolocate:location_error carries the code and message', async () => {
      const { m, control } = await mounted(eventData);

      control.fail(1, 'User denied Geolocation');

      expect(pushed(m, 'geolocate:location_error')).toEqual([{ code: 1, message: 'User denied Geolocation' }]);
    });

    it('a position outside the max bounds pushes nothing; the next one inside pushes its own', async () => {
      const { m, map, control } = await mounted(eventData);
      map.setMaxBounds([[-10, 35], [5, 44]]);

      control.locate({ ...COORDS, latitude: 50 }, 1700000000000);
      control.locate(COORDS, 1700000001000);

      expect(pushed(m, 'geolocate:location_found')).toEqual([{ coords: { ...COORDS, timestamp: 1700000001000 } }]);
    });
  });

  describe('where neither the event nor the control gives them', () => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    it("maplibre-gl 6 without the control's private callbacks: nothing pushed, one warning, no error", async () => {
      GeolocateControl.privateCallbacks = false;
      const { m, control } = await mounted('Object.entries', { trackUserLocation: true });
      control.trigger();

      control.locate(COORDS);
      control.locate(COORDS);
      control.fail(1, 'User denied Geolocation');

      expect(pushed(m, 'geolocate:location_found')).toEqual([]);
      expect(pushed(m, 'geolocate:user_location_updated')).toEqual([]);
      expect(pushed(m, 'geolocate:location_error')).toEqual([]);
      expect(pushed(m, 'geolocate:tracking_started')).toHaveLength(1);
      expect(console.warn).toHaveBeenCalledTimes(1);
    });

    it("maplibre-gl 5 without the control's private callbacks still pushes, from the event", async () => {
      GeolocateControl.privateCallbacks = false;
      const { m, control } = await mounted('for...in');

      control.locate(COORDS, 1700000000000);
      control.fail(1, 'User denied Geolocation');

      expect(pushed(m, 'geolocate:location_found')).toEqual([{ coords: { ...COORDS, timestamp: 1700000000000 } }]);
      expect(pushed(m, 'geolocate:location_error')).toEqual([{ code: 1, message: 'User denied Geolocation' }]);
      expect(console.warn).not.toHaveBeenCalled();
    });

    it('an event fired outside the callbacks does not get the position they last had', async () => {
      const { m, control } = await mounted('Object.entries');
      control.locate(COORDS);

      control.emit('geolocate', { type: 'geolocate' });

      expect(pushed(m, 'geolocate:location_found')).toHaveLength(1);
      expect(console.warn).toHaveBeenCalledTimes(1);
    });
  });
});

describe('the accuracy circle MapLibre leaves behind', () => {
  // MapLibre GL JS 5 and 6 create the accuracy circle with the location dot
  // and place it with every position, whatever `showAccuracyCircle`, but
  // take it off the map in `onRemove` only when that option is true.
  async function located(extra: Record<string, unknown>): Promise<{ m: MountedHook; map: ReturnType<typeof registerMap>; control: GeolocateControl }> {
    const map = registerMap('map');
    const m = mountHook(GeolocateControlHook, config({ trackUserLocation: false, ...extra }));
    await settle();
    const control = GeolocateControl.instances[0];
    control.locate(COORDS);
    return { m, map, control };
  }

  it('show_accuracy_circle={false}: a replaced control leaves no accuracy circle on the map', async () => {
    const { m, map, control } = await located({ showAccuracyCircle: false });
    expect(control._accuracyCircleMarker?.map).toBe(map);

    m.update(config({ trackUserLocation: false, showAccuracyCircle: true }));

    expect(GeolocateControl.instances).toHaveLength(2);
    expect(control._accuracyCircleMarker?.map).toBeUndefined();
  });

  it('show_accuracy_circle={false}: a removed control leaves no accuracy circle on the map', async () => {
    const { m, control } = await located({ showAccuracyCircle: false });

    m.destroy();

    expect(control._accuracyCircleMarker?.map).toBeUndefined();
  });

  it('a control without the circle (show_user_location={false}) is replaced and removed without an error', async () => {
    const { m, control } = await located({ showUserLocation: false, showAccuracyCircle: false });
    expect(control._accuracyCircleMarker).toBeUndefined();

    m.update(config({ trackUserLocation: false, showUserLocation: false, showAccuracyCircle: true }));
    m.destroy();

    expect(GeolocateControl.instances).toHaveLength(2);
    expect(console.error).not.toHaveBeenCalled();
  });
});
