/**
 * `<.geojson_layer transition={ms}>`: the point features of a layer move to
 * their new positions over that time instead of jumping (#138), with the
 * rules of core/movement.ts, as a `<.marker>` with `transition` does (#136).
 *
 * - Without `transition` (or with 0), 0.5.0: new data applies at once.
 * - With it, a Point feature with an id goes from where it is drawn to its
 *   new position in a straight line on the map, linearly in time; the rest
 *   of the feature (its other properties) changes at once. With
 *   `transition_heading`, the numeric property of that name turns the short
 *   way over the same time. A new position during a move goes on from
 *   where the feature is by the clock.
 * - Everything else applies at once: other geometries, features that come
 *   or go, data without ids, and every feature of a clustered source.
 * - It jumps when the move is longer than `transition_max_distance`, and
 *   under `prefers-reduced-motion: reduce`.
 * - Each frame gives the source the moving features only, as one
 *   difference, and waits while MapLibre works on the last one; nothing
 *   runs while nothing moves.
 * - It works for new `data` and for `layer:update_data` pushes alike.
 * - A style change, the source put back on a map, or the layer's removal,
 *   ends the moves with the source holding the data as it is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import { type FrameClock, stubReducedMotion, useFrameClock } from './frame-clock';
import { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';

const ID = 'fleet';
const SOURCE_ID = 'fleet-source';

/** 2πR / 360 with MapLibre's earth radius: a degree of longitude at the equator, in metres. */
const DEGREE = (2 * Math.PI * 6371008.8) / 360;

type Feature = { type: 'Feature'; id?: unknown; geometry: any; properties: Record<string, unknown> | null };

const point = (x: number, y = 0) => ({ type: 'Point', coordinates: [x, y] });
const vehicle = (id: unknown, x: number, properties: Record<string, unknown> = {}, y = 0): Feature => ({
  type: 'Feature',
  ...(id === undefined ? {} : { id }),
  geometry: point(x, y),
  properties
});
const collection = (features: Feature[]) => ({ type: 'FeatureCollection', features });
/** A fleet of `size` vehicles, `v0`, `v1`, ..., each at its number. */
const fleet = (size: number) => Array.from({ length: size }, (_, n) => vehicle(`v${n}`, n));

/** The layer's config; `transition` and the rest at its top level, as the component renders them. */
function configWith(options: Record<string, unknown> = {}, source: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    mapId: 'map',
    source: { type: 'geojson', generateId: false, ...source },
    layer: { id: ID, type: 'symbol', source: SOURCE_ID, paint: {}, layout: {} },
    beforeId: null,
    ...options
  };
}

/** Moves over a second. */
const MOVING = { transition: 1000 };

function mountLayer(data: unknown, options: Record<string, unknown> = MOVING, source?: Record<string, unknown>): MountedHook {
  return mountHook(GeoJSONLayerHook, configWith(options, source), '', { attributes: { 'data-geojson': JSON.stringify(data) } });
}

/** Re-render the component, as LiveView patches its element, with new `data`. */
function rerender(m: MountedHook, data: unknown, options: Record<string, unknown> = MOVING, source?: Record<string, unknown>): void {
  m.update(configWith(options, source), (el) => el.setAttribute('data-geojson', JSON.stringify(data)));
}

/** The features the source holds, by id. */
function held(map: FakeMap): Record<string, Feature> {
  return Object.fromEntries(map.getSource(SOURCE_ID).data.features.map((feature: Feature) => [String(feature.id), feature]));
}

/** Where the source has the feature `id`: `[lng, lat]`. */
const at = (map: FakeMap, id: string): [number, number] => held(map)[id].geometry.coordinates;

let map: FakeMap;
let clock: FrameClock;
let motion: ReturnType<typeof stubReducedMotion>;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clock = useFrameClock(0);
  motion = stubReducedMotion(false);
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  map = new FakeMap();
  MapManager.register('map', map as never);
});

afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled();
  resetEnvironment();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a layer without transition', () => {
  it('gives the source the new positions at once, as in 0.5.0, and asks for no frame', () => {
    const m = mountLayer(collection(fleet(5)), {});
    rerender(m, collection([vehicle('v0', 10), ...fleet(5).slice(1)]), {});

    expect(at(map, 'v0')).toEqual([10, 0]);
    expect(clock.requests()).toBe(0);
  });

  it.each([['0', 0], ['null', null]])('jumps with a transition of %s', (_n, transition) => {
    const m = mountLayer(collection(fleet(5)), { transition });
    rerender(m, collection([vehicle('v0', 10), ...fleet(5).slice(1)]), { transition });

    expect(at(map, 'v0')).toEqual([10, 0]);
    expect(clock.requests()).toBe(0);
  });
});

describe('a layer with transition', () => {
  it('moves a point from where it is to its new position over the time, linearly, and ends exactly there', () => {
    const m = mountLayer(collection(fleet(5)));
    rerender(m, collection([vehicle('v0', 10, { speed: 3 }), ...fleet(5).slice(1)]));

    // No jump: the source has the point where it was, with its new properties.
    expect(held(map).v0).toEqual(vehicle('v0', 0, { speed: 3 }));

    clock.frame(250);
    expect(at(map, 'v0')[0]).toBeCloseTo(2.5, 10);
    clock.frame(500);
    expect(at(map, 'v0')[0]).toBeCloseTo(5, 10);

    clock.frame(1000);
    expect(held(map).v0).toEqual(vehicle('v0', 10, { speed: 3 }));
    expect(clock.pending()).toBe(0);
  });

  it('moves in a straight line on the Mercator map', () => {
    const m = mountLayer(collection([vehicle('v0', 0)]));
    rerender(m, collection([vehicle('v0', 10, {}, 60)]));

    clock.frame(500);
    const [lng, lat] = at(map, 'v0');
    expect(lng).toBeCloseTo(5, 10);
    // Halfway in latitude would be 30°.
    expect(lat).toBeCloseTo(35.264, 3);
  });

  it('crosses the antimeridian the short way, with longitudes from -180 to 180', () => {
    const m = mountLayer(collection([vehicle('v0', 179)]));
    rerender(m, collection([vehicle('v0', -179)]));

    clock.frame(250);
    expect(at(map, 'v0')[0]).toBeCloseTo(179.5, 10);
    clock.frame(750);
    expect(at(map, 'v0')[0]).toBeCloseTo(-179.5, 10);
    clock.frame(1000);
    expect(at(map, 'v0')).toEqual([-179, 0]);
  });

  it('gives the source, on each frame, one difference of the moving features only', () => {
    const m = mountLayer(collection(fleet(20)));
    const source = map.getSource(SOURCE_ID);
    rerender(m, collection([vehicle('v0', 10), vehicle('v1', 11), ...fleet(20).slice(2)]));
    source.updateData.mockClear();

    clock.frame(100);
    expect(source.updateData).toHaveBeenCalledTimes(1);
    expect(source.updateData.mock.calls[0][0].update.map((update: { id: string }) => update.id)).toEqual(['v0', 'v1']);
    expect(source.setData).not.toHaveBeenCalled();
  });

  it('goes on from where the point is when a new position arrives during a move, without a jump', () => {
    const m = mountLayer(collection([vehicle('v0', 0)]));
    rerender(m, collection([vehicle('v0', 10)]));
    clock.frame(500);

    rerender(m, collection([vehicle('v0', 20)]));
    expect(at(map, 'v0')[0]).toBeCloseTo(5, 10);
    clock.frame(1000);
    expect(at(map, 'v0')[0]).toBeCloseTo(12.5, 10);
    clock.frame(1500);
    expect(at(map, 'v0')).toEqual([20, 0]);
    expect(clock.pending()).toBe(0);
  });

  it('is where the time elapsed puts it on the first frame after none came, as in a hidden tab', () => {
    const m = mountLayer(collection([vehicle('v0', 0)]));
    rerender(m, collection([vehicle('v0', 10)]));
    clock.frame(100);

    clock.frame(5000);
    expect(at(map, 'v0')).toEqual([10, 0]);
    expect(clock.pending()).toBe(0);
  });

  it('finds the features by the property promote_id names', () => {
    const before = [vehicle(undefined, 0, { vehicle_id: 7 })];
    const m = mountLayer(collection(before), MOVING, { promoteId: 'vehicle_id' });
    rerender(m, collection([vehicle(undefined, 10, { vehicle_id: 7 })]), MOVING, { promoteId: 'vehicle_id' });

    clock.frame(500);
    expect(map.getSource(SOURCE_ID).data.features[0].geometry.coordinates[0]).toBeCloseTo(5, 10);
  });

  it('moves the points of every layer of the page on one animation frame loop', () => {
    const m = mountLayer(collection([vehicle('v0', 0)]));
    const other = mountHook(
      GeoJSONLayerHook,
      { ...configWith(MOVING), id: 'other', layer: { id: 'other', type: 'circle', source: 'other-source', paint: {}, layout: {} } },
      '',
      { attributes: { 'data-geojson': JSON.stringify(collection([vehicle('w0', 0)])) } }
    );
    rerender(m, collection([vehicle('v0', 10)]));
    other.update(
      { ...configWith(MOVING), id: 'other', layer: { id: 'other', type: 'circle', source: 'other-source', paint: {}, layout: {} } },
      (el) => el.setAttribute('data-geojson', JSON.stringify(collection([vehicle('w0', 10)])))
    );

    expect(clock.pending()).toBe(1);
    clock.frame(500);
    expect(map.getSource('other-source').data.features[0].geometry.coordinates[0]).toBeCloseTo(5, 10);
    expect(at(map, 'v0')[0]).toBeCloseTo(5, 10);
  });

  it('moves the points a layer:update_data push moves, as new data', () => {
    const m = mountLayer(collection(fleet(5)));
    m.pushFromServer('layer:update_data', { layer_id: ID, update: [vehicle('v1', 11)] });

    expect(at(map, 'v1')).toEqual([1, 0]);
    clock.frame(500);
    expect(at(map, 'v1')[0]).toBeCloseTo(6, 10);
    m.pushFromServer('layer:update_data', { layer_id: ID, update: [vehicle('v1', 21)] });
    expect(at(map, 'v1')[0]).toBeCloseTo(6, 10);
    clock.frame(1500);
    expect(at(map, 'v1')).toEqual([21, 0]);
  });

  it('writes nothing while MapLibre works on the last difference, then the latest positions in one', () => {
    const m = mountLayer(collection(fleet(5)));
    const source = map.getSource(SOURCE_ID);
    rerender(m, collection([vehicle('v0', 10), ...fleet(5).slice(1)]));
    source.updateData.mockClear();

    source.workerBusy = true;
    clock.frame(100);
    clock.frame(200);
    expect(source.updateData).not.toHaveBeenCalled();

    source.workerBusy = false;
    map.emit('sourcedata', { sourceId: SOURCE_ID, dataType: 'source', isSourceLoaded: true });
    clock.frame(300);
    expect(source.updateData).toHaveBeenCalledTimes(1);
    expect(at(map, 'v0')[0]).toBeCloseTo(3, 10);
  });

  it('works out no position while MapLibre works on the last difference, and still ends the moves on time', () => {
    const m = mountLayer(collection(fleet(5)));
    const source = map.getSource(SOURCE_ID);
    const writer = m.hook._maplibrex_geojson_layer.writer;
    rerender(m, collection([vehicle('v0', 10), ...fleet(5).slice(1)]));
    const draw = vi.spyOn(writer, 'draw');

    source.workerBusy = true;
    clock.frame(100);
    clock.frame(500);
    expect(draw).not.toHaveBeenCalled();
    clock.frame(1000);
    expect(clock.pending()).toBe(0);

    source.workerBusy = false;
    map.emit('sourcedata', { sourceId: SOURCE_ID, dataType: 'source', isSourceLoaded: true });
    expect(held(map).v0).toEqual(vehicle('v0', 10));
  });
});

describe('the heading', () => {
  const HEADING = { ...MOVING, transitionHeading: 'heading' };

  it('turns the short way over the time of the move, with the position', () => {
    const m = mountLayer(collection([vehicle('v0', 0, { heading: 350 })]), HEADING);
    rerender(m, collection([vehicle('v0', 10, { heading: 10 })]), HEADING);

    expect(held(map).v0.properties).toEqual({ heading: 350 });
    clock.frame(250);
    expect(held(map).v0.properties!.heading).toBeCloseTo(355, 10);
    clock.frame(1000);
    expect(held(map).v0).toEqual(vehicle('v0', 10, { heading: 10 }));
  });

  it('turns over the time when it alone changes', () => {
    const m = mountLayer(collection([vehicle('v0', 0, { heading: 0 })]), HEADING);
    rerender(m, collection([vehicle('v0', 0, { heading: 90 })]), HEADING);

    clock.frame(500);
    expect(held(map).v0.properties!.heading).toBeCloseTo(45, 10);
    expect(at(map, 'v0')).toEqual([0, 0]);
  });

  it('goes on turning from where it is when a new heading arrives during a move', () => {
    const m = mountLayer(collection([vehicle('v0', 0, { heading: 0 })]), HEADING);
    rerender(m, collection([vehicle('v0', 10, { heading: 90 })]), HEADING);
    clock.frame(500);

    rerender(m, collection([vehicle('v0', 20, { heading: 0 })]), HEADING);
    expect(held(map).v0.properties!.heading).toBeCloseTo(45, 10);
    clock.frame(1000);
    expect(held(map).v0.properties!.heading).toBeCloseTo(22.5, 10);
  });

  it('changes at once when it is not a number at either end, while the point moves', () => {
    const m = mountLayer(collection([vehicle('v0', 0, { heading: 'north' })]), HEADING);
    rerender(m, collection([vehicle('v0', 10, { heading: 90 })]), HEADING);

    expect(held(map).v0.properties).toEqual({ heading: 90 });
    clock.frame(500);
    expect(held(map).v0.properties).toEqual({ heading: 90 });
    expect(at(map, 'v0')[0]).toBeCloseTo(5, 10);
  });

  it('keeps turning the property a move started with when transition_heading names another', () => {
    const before = collection([vehicle('v0', 0, { heading: 0, bearing: 5 })]);
    const after = collection([vehicle('v0', 10, { heading: 90, bearing: 5 })]);
    const m = mountLayer(before, HEADING);
    rerender(m, after, HEADING);
    clock.frame(500);

    m.update(configWith({ ...MOVING, transitionHeading: 'bearing' }));
    clock.frame(750);
    expect(held(map).v0.properties!.heading).toBeCloseTo(67.5, 10);
    expect(held(map).v0.properties!.bearing).toBe(5);
    clock.frame(1000);
    expect(held(map).v0).toEqual(after.features[0]);
  });

  it('changes at once without transition_heading', () => {
    const m = mountLayer(collection([vehicle('v0', 0, { heading: 0 })]));
    rerender(m, collection([vehicle('v0', 10, { heading: 90 })]));

    expect(held(map).v0.properties).toEqual({ heading: 90 });
  });
});

describe('what applies at once', () => {
  it('another geometry than a Point, and a point that becomes one or comes from one', () => {
    const line = (x: number) => ({ type: 'Feature', id: 'road', geometry: { type: 'LineString', coordinates: [[x, 0], [x + 1, 1]] }, properties: {} });
    const m = mountLayer(collection([line(0) as Feature, vehicle('v0', 0)]));
    rerender(m, collection([line(5) as Feature, { ...vehicle('v0', 0), geometry: { type: 'LineString', coordinates: [[1, 1], [2, 2]] } }]));

    expect(held(map).road.geometry.coordinates).toEqual([[5, 0], [6, 1]]);
    expect(held(map).v0.geometry.type).toBe('LineString');
    rerender(m, collection([line(5) as Feature, vehicle('v0', 3)]));
    expect(at(map, 'v0')).toEqual([3, 0]);
    expect(clock.requests()).toBe(0);
  });

  it('a feature that comes, and one that goes, also during its move', () => {
    const m = mountLayer(collection(fleet(3)));
    rerender(m, collection([vehicle('v0', 10), ...fleet(3).slice(1)]));
    clock.frame(500);

    rerender(m, collection([...fleet(3).slice(1), vehicle('v9', 9)]));
    expect(held(map).v0).toBeUndefined();
    expect(at(map, 'v9')).toEqual([9, 0]);
    expect(clock.pending()).toBe(0);
  });

  it('a point that turns into another geometry during its move', () => {
    const m = mountLayer(collection([vehicle('v0', 0)]));
    rerender(m, collection([vehicle('v0', 10)]));
    clock.frame(500);

    const polygon = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
    rerender(m, collection([{ ...vehicle('v0', 0), geometry: polygon }]));
    expect(held(map).v0.geometry).toEqual(polygon);
    clock.frame(600);
    expect(held(map).v0.geometry).toEqual(polygon);
    expect(clock.pending()).toBe(0);
  });

  it('data whose features have no ids, which also ends the moves in progress', () => {
    const m = mountLayer(collection(fleet(2)));
    rerender(m, collection([vehicle('v0', 10), vehicle('v1', 1)]));
    clock.frame(500);

    const anonymous = collection([vehicle(undefined, 20), vehicle(undefined, 21)]);
    rerender(m, anonymous);
    expect(map.getSource(SOURCE_ID).data).toEqual(anonymous);
    clock.frame(600);
    expect(map.getSource(SOURCE_ID).data).toEqual(anonymous);
    expect(clock.pending()).toBe(0);
  });

  it('every feature of a clustered source, whose moves in progress end when clustering turns on', () => {
    const clustered = { cluster: true, clusterMaxZoom: 14, clusterRadius: 50 };
    const m = mountLayer(collection(fleet(2)), MOVING, clustered);
    rerender(m, collection([vehicle('v0', 10), vehicle('v1', 1)]), MOVING, clustered);
    expect(at(map, 'v0')).toEqual([10, 0]);
    expect(clock.requests()).toBe(0);

    const plain = mountHook(GeoJSONLayerHook, { ...configWith(MOVING), id: 'plain', layer: { id: 'plain', type: 'circle', source: 'plain-source' } }, '', {
      attributes: { 'data-geojson': JSON.stringify(collection([vehicle('w0', 0)])) }
    });
    const plainConfig = { ...configWith(MOVING), id: 'plain', layer: { id: 'plain', type: 'circle', source: 'plain-source' } };
    plain.update(plainConfig, (el) => el.setAttribute('data-geojson', JSON.stringify(collection([vehicle('w0', 10)]))));
    clock.frame(500);
    plain.update({ ...plainConfig, source: { ...(plainConfig.source as object), ...clustered } });
    expect(map.getSource('plain-source').data.features[0].geometry.coordinates).toEqual([10, 0]);
    expect(clock.pending()).toBe(0);
  });

  it('a move longer than transition_max_distance', () => {
    const options = { ...MOVING, transitionMaxDistance: DEGREE * 5 };
    const m = mountLayer(collection(fleet(2)), options);
    rerender(m, collection([vehicle('v0', 4), vehicle('v1', 7)]), options);

    expect(at(map, 'v0')).toEqual([0, 0]);
    expect(at(map, 'v1')).toEqual([7, 0]);
    clock.frame(500);
    expect(at(map, 'v0')[0]).toBeCloseTo(2, 10);
  });

  it('a new position once transition is gone, while a move in progress goes on to its end', () => {
    const m = mountLayer(collection(fleet(2)));
    rerender(m, collection([vehicle('v0', 10), vehicle('v1', 11)]));
    clock.frame(500);

    rerender(m, collection([vehicle('v0', 10), vehicle('v1', 21)]), {});
    expect(at(map, 'v1')).toEqual([21, 0]);
    expect(at(map, 'v0')[0]).toBeCloseTo(5, 10);
    clock.frame(1000);
    expect(at(map, 'v0')).toEqual([10, 0]);
    expect(clock.pending()).toBe(0);
  });

  describe('under prefers-reduced-motion: reduce', () => {
    it('every move', () => {
      motion.set(true);
      const m = mountLayer(collection(fleet(2)));
      rerender(m, collection([vehicle('v0', 10), vehicle('v1', 1)]));

      expect(at(map, 'v0')).toEqual([10, 0]);
      expect(clock.requests()).toBe(0);
    });

    it('the moves in progress when the setting turns on', () => {
      const m = mountLayer(collection(fleet(2)));
      rerender(m, collection([vehicle('v0', 10), vehicle('v1', 11)]));
      clock.frame(100);

      motion.set(true);
      expect(held(map)).toEqual({ v0: vehicle('v0', 10), v1: vehicle('v1', 11) });
      expect(clock.pending()).toBe(0);
    });
  });
});

describe('the end of a move in progress', () => {
  it('comes with a style change: the new source holds the data as it is, and nothing moves on it', () => {
    const m = mountLayer(collection(fleet(2)));
    rerender(m, collection([vehicle('v0', 10), vehicle('v1', 1)]));
    clock.frame(500);

    changeStyle(map as never, 'https://example.com/style.json');
    clock.frame(600);
    map.respondToStyleRequest();
    clock.frame(700);

    expect(held(map)).toEqual({ v0: vehicle('v0', 10), v1: vehicle('v1', 1) });
    expect(clock.pending()).toBe(0);
  });

  it('comes with data that changed during a style change, which then applies at once', () => {
    const m = mountLayer(collection(fleet(2)));
    rerender(m, collection([vehicle('v0', 10), vehicle('v1', 1)]));
    clock.frame(500);

    changeStyle(map as never, 'https://example.com/style.json');
    rerender(m, collection([vehicle('v0', 20), vehicle('v1', 5)]));
    map.respondToStyleRequest();
    clock.frame(600);

    expect(held(map)).toEqual({ v0: vehicle('v0', 20), v1: vehicle('v1', 5) });
    expect(clock.pending()).toBe(0);
  });

  it('comes with the removal of the layer: no frame is asked for after it', () => {
    const m = mountLayer(collection(fleet(2)));
    rerender(m, collection([vehicle('v0', 10), vehicle('v1', 1)]));
    clock.frame(500);

    m.destroy();
    expect(clock.pending()).toBe(0);
    expect(map.getSource(SOURCE_ID)).toBeUndefined();
  });
});
