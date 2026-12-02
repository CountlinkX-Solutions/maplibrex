/**
 * `<.trail marker="...">`: the last positions of a marker, drawn as a line
 * (#140), with core/trail.ts.
 *
 * - The component owns a GeoJSON source `<id>-source`, with line metrics so
 *   that a `line-gradient` can fade the line, and a line layer `<id>`.
 * - It draws where the marker is drawn, frames of a move with `transition`
 *   included, so the line grows under the marker; and where it jumped,
 *   without `transition`. The server sends no history.
 * - The marker may come before or after it; when the marker goes, its
 *   trail goes too.
 * - `max_points`, `max_age` and `max_distance` bound and break the line.
 * - A style change puts the source back with the line it had.
 * - It follows its attributes, and its removal takes the source and the
 *   layer off the map and stops following the marker.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkerHook, TrailHook } from '../js/maplibrex/hooks';
import { type FrameClock, stubReducedMotion, useFrameClock } from './frame-clock';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';
import type { FakeMap } from './mocks/maplibre-gl';

const ID = 'truck-trail';
const SOURCE_ID = 'truck-trail-source';

/** 2πR / 360 with MapLibre's earth radius: a degree of longitude at the equator, in metres. */
const DEGREE = (2 * Math.PI * 6371008.8) / 360;

const TRUCK = {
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

/** The trail's config, as the component renders it. */
function trailConfig(options: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: ID, mapId: 'map', marker: 'truck', maxPoints: 100, paint: { 'line-color': '#2563eb' }, layout: {}, ...options };
}

/** The hooks a test mounted: destroyed after it, so that no trail of one test follows a marker of the next. */
const mounted: MountedHook[] = [];

function mount(definition: unknown, config: Record<string, unknown>): MountedHook {
  const m = mountHook(definition, config);
  mounted.push(m);
  return m;
}

const mountTrail = (options: Record<string, unknown> = {}) => mount(TrailHook, trailConfig(options));

/** A marker that moves over a second, unless `options` say otherwise. */
const mountTruck = (options: Record<string, unknown> = { transition: 1000 }) => mount(MarkerHook, { ...TRUCK, ...options });

/** Send the marker to `lngLat`, as a re-render does. */
function send(m: MountedHook, lngLat: [number, number], options: Record<string, unknown> = { transition: 1000 }): void {
  m.update({ ...TRUCK, ...options, lngLat });
}

/** The features the trail's source holds. */
const features = (map: FakeMap): any[] => map.getSource(SOURCE_ID).data.features;

/** The coordinates of the line drawn for the marker. */
function line(map: FakeMap): number[][] {
  const drawn = features(map);
  expect(drawn).toHaveLength(1);
  expect(drawn[0].id).toBe('truck');
  expect(drawn[0].geometry.type).toBe('LineString');
  return drawn[0].geometry.coordinates;
}

function expectLine(map: FakeMap, expected: number[][]): void {
  const coordinates = line(map);
  expect(coordinates).toHaveLength(expected.length);
  coordinates.forEach(([lng, lat], index) => {
    expect(lng).toBeCloseTo(expected[index][0], 9);
    expect(lat).toBeCloseTo(expected[index][1], 9);
  });
}

let map: FakeMap;
let clock: FrameClock;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clock = useFrameClock(0);
  stubReducedMotion(false);
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  map = registerMap('map');
});

afterEach(() => {
  for (const m of mounted.splice(0)) if (m.el.isConnected) m.destroy();
  expect(consoleError).not.toHaveBeenCalled();
  resetEnvironment();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a trail', () => {
  it('puts a GeoJSON source with line metrics and a line layer drawing it on the map, empty until the marker moves', () => {
    mountTruck();
    mountTrail();

    expect(map.getSource(SOURCE_ID).serialize()).toEqual({
      type: 'geojson',
      lineMetrics: true,
      data: { type: 'FeatureCollection', features: [] }
    });
    expect(map.getLayer(ID)).toMatchObject({ type: 'line', source: SOURCE_ID, paint: { 'line-color': '#2563eb' } });
  });

  it('draws where a marker moving with transition is drawn, frame by frame, with a corner where it turned', () => {
    const truck = mountTruck();
    mountTrail();

    send(truck, [10, 0]);
    clock.frame(250);
    expectLine(map, [[0, 0], [2.5, 0]]);
    clock.frame(500);
    expectLine(map, [[0, 0], [5, 0]]);
    clock.frame(1000);
    expectLine(map, [[0, 0], [10, 0]]);

    send(truck, [10, 10]);
    clock.frame(1500);
    clock.frame(2000);
    expectLine(map, [[0, 0], [10, 0], [10, 10]]);
  });

  it('draws the positions of a marker that jumps, without transition', () => {
    const truck = mountTruck({});
    mountTrail();

    send(truck, [1, 0], {});
    send(truck, [1, 1], {});
    expectLine(map, [[0, 0], [1, 0], [1, 1]]);
    expect(clock.requests()).toBe(0);
  });

  it('follows a marker mounted after it', () => {
    mountTrail();
    const truck = mountTruck({});
    send(truck, [1, 0], {});
    expectLine(map, [[0, 0], [1, 0]]);
  });

  it('forgets the line when the marker goes, and starts again for a marker of that id', () => {
    const first = mountTruck({});
    mountTrail();
    send(first, [1, 0], {});

    first.destroy();
    expect(features(map)).toEqual([]);

    const second = mountTruck({});
    send(second, [0, 5], {});
    expectLine(map, [[0, 0], [0, 5]]);
  });

  it('breaks the line at a jump longer than max_distance, instead of drawing across the map', () => {
    const options = { transition: 1000, transitionMaxDistance: 2 * DEGREE };
    const truck = mountTruck(options);
    mountTrail({ maxDistance: 2 * DEGREE });

    send(truck, [1, 0], options);
    clock.frame(1000);
    // A jump: the marker is there at once.
    send(truck, [30, 0], options);
    send(truck, [30, 1], options);
    clock.frame(2000);

    const [feature] = features(map);
    expect(feature.geometry.type).toBe('MultiLineString');
    expect(feature.geometry.coordinates).toEqual([
      [[0, 0], [1, 0]],
      [[30, 0], [30, 1]]
    ]);
  });

  it('keeps max_points positions', () => {
    const truck = mountTruck({});
    mountTrail({ maxPoints: 3 });
    send(truck, [1, 0], {});
    send(truck, [1, 1], {});
    send(truck, [2, 1], {});
    expectLine(map, [[1, 0], [1, 1], [2, 1]]);
  });

  it('drops what is older than max_age seconds, also while the marker stands still', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const truck = mountTruck({});
    mountTrail({ maxAge: 1 });
    clock.wait(500);
    send(truck, [1, 0], {});
    clock.wait(1000);
    send(truck, [1, 1], {});
    expectLine(map, [[0, 0], [1, 0], [1, 1]]);

    // A second after the marker reached [1, 0], the step from [0, 0] is gone.
    clock.wait(1500);
    vi.advanceTimersByTime(500);
    expectLine(map, [[1, 0], [1, 1]]);
    clock.wait(2000);
    vi.advanceTimersByTime(500);
    expect(features(map)).toEqual([]);
  });

  it('keeps its line through a style change', () => {
    const truck = mountTruck({});
    mountTrail();
    send(truck, [1, 0], {});

    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    map.finishStyleLoad();

    expect(map.getSource(SOURCE_ID).serialize()).toMatchObject({ lineMetrics: true });
    expectLine(map, [[0, 0], [1, 0]]);
    expect(map.getLayer(ID)).toMatchObject({ type: 'line', source: SOURCE_ID });

    send(truck, [1, 1], {});
    expectLine(map, [[0, 0], [1, 0], [1, 1]]);
  });

  it('gives the layer its paint, layout, filter, zoom range and place in the layer order', () => {
    map.addLayer({ id: 'labels', type: 'background' } as never);
    mountTrail({
      paint: { 'line-width': 3 },
      layout: { 'line-cap': 'round' },
      filter: ['==', ['id'], 'truck'],
      minZoom: 4,
      maxZoom: 18,
      beforeId: 'labels'
    });

    expect(map.getLayer(ID)).toMatchObject({
      type: 'line',
      source: SOURCE_ID,
      paint: { 'line-width': 3 },
      layout: { 'line-cap': 'round' },
      filter: ['==', ['id'], 'truck'],
      minzoom: 4,
      maxzoom: 18
    });
    expect(map.getLayersOrder()).toEqual([ID, 'labels']);
  });
});

describe('a trail re-rendered', () => {
  it('takes a new paint', () => {
    mountTruck({});
    const trail = mountTrail();
    trail.update(trailConfig({ paint: { 'line-color': '#dc2626' } }));
    expect(map.getLayer(ID).paint).toEqual({ 'line-color': '#dc2626' });
  });

  it('drops the positions a smaller max_points no longer allows, at once', () => {
    const truck = mountTruck({});
    const trail = mountTrail();
    send(truck, [1, 0], {});
    send(truck, [1, 1], {});
    trail.update(trailConfig({ maxPoints: 2 }));
    expectLine(map, [[1, 0], [1, 1]]);
  });

  it('follows another marker from scratch', () => {
    const truck = mountTruck({});
    const trail = mountTrail();
    send(truck, [1, 0], {});
    const van = mount(MarkerHook, { ...TRUCK, id: 'van', lngLat: [5, 5] });

    trail.update(trailConfig({ marker: 'van' }));
    expect(features(map)).toEqual([]);
    van.update({ ...TRUCK, id: 'van', lngLat: [6, 5] });
    const [feature] = features(map);
    expect(feature.id).toBe('van');
    expect(feature.geometry.coordinates).toEqual([[5, 5], [6, 5]]);

    // The first marker is no longer followed.
    send(truck, [2, 0], {});
    expect(features(map)).toHaveLength(1);
  });
});

describe('a trail removed', () => {
  it('takes its layer and source off the map and stops following the marker', () => {
    const truck = mountTruck({});
    const trail = mountTrail();
    send(truck, [1, 0], {});

    trail.destroy();
    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.getSource(SOURCE_ID)).toBeUndefined();

    send(truck, [1, 1], {});
    expect(map.getSource(SOURCE_ID)).toBeUndefined();
  });

  it('leaves no timer behind', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const truck = mountTruck({});
    const trail = mountTrail({ maxAge: 10 });
    send(truck, [1, 0], {});
    expect(vi.getTimerCount()).toBe(1);

    trail.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
