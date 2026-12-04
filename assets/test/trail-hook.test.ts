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
 * - While what it follows moves with `transition`, the line goes to the
 *   source right after a MapLibre render that saw every moving source of
 *   the map settled, never on the frame loop before MapLibre renders
 *   (#185), so that MapLibre's `load` and `idle` can come while it moves.
 *   Positions that arrive meanwhile go in the next write; a write that
 *   waits for nothing else asks for the render; the end of the move, and
 *   a trail of something that does not move, are written as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { markerPosition } from '../js/maplibrex/core/marker-positions';
import { GeoJSONLayerHook, MarkerHook, TrailHook } from '../js/maplibrex/hooks';
import { type FrameClock, renderMap, stubReducedMotion, useFrameClock } from './frame-clock';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';
import { FakeMap } from './mocks/maplibre-gl';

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
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const truck = mountTruck();
    mountTrail();
    // Each frame of the page, then MapLibre's render, after which the line goes to the source (#185).
    const frame = (at: number) => {
      clock.frame(at);
      renderMap(map);
    };

    send(truck, [10, 0]);
    frame(250);
    expectLine(map, [[0, 0], [2.5, 0]]);
    frame(500);
    expectLine(map, [[0, 0], [5, 0]]);
    frame(1000);
    expectLine(map, [[0, 0], [10, 0]]);

    send(truck, [10, 10]);
    frame(1500);
    frame(2000);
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

/** How many times `source` was written, whole or by difference. */
const writesOf = (source: any): number => source.setData.mock.calls.length + source.updateData.mock.calls.length;

/** MapLibre renders the map; then the task after the render runs, which writes what the render let go (#181, #185). */
const render = () => renderMap(map);

/** A frame of the page at `at`: the frame loop's callbacks (a marker's move, a layer's), then MapLibre's render. */
function frame(at: number): void {
  clock.frame(at);
  render();
}

describe("the line of a moving marker, written after MapLibre's renders (#185)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  it('after a write, goes to the source only after a render, never on the frame loop before MapLibre renders', () => {
    const truck = mountTruck();
    mountTrail();
    const source = map.getSource(SOURCE_ID);
    send(truck, [10, 0]);
    clock.frame(100);
    expectLine(map, [[0, 0], [1, 0]]);

    for (const time of [200, 300, 400]) {
      const writes = writesOf(source);
      clock.frame(time);
      map.renderFrame();
      // The render ends with the source settled: MapLibre's `load` and `idle` can come.
      expect(writesOf(source)).toBe(writes);
      vi.advanceTimersByTime(0);
      expect(writesOf(source)).toBe(writes + 1);
    }
    expectLine(map, [[0, 0], [4, 0]]);
  });

  it('waits through renders that saw the source busy or its tiles loading, then goes where the marker is', () => {
    const truck = mountTruck();
    mountTrail();
    const source = map.getSource(SOURCE_ID);
    send(truck, [10, 0]);
    clock.frame(100);

    source.workerBusy = true;
    frame(200);
    source.workerBusy = false;
    map.setTilesLoading(true);
    frame(300);
    expectLine(map, [[0, 0], [1, 0]]);

    map.setTilesLoading(false);
    frame(400);
    expectLine(map, [[0, 0], [4, 0]]);
  });

  it('takes the positions that arrive while a write waits into the next write: no corner is lost, and the line ends under the marker', () => {
    const truck = mountTruck();
    mountTrail();
    const source = map.getSource(SOURCE_ID);
    send(truck, [10, 0]);
    clock.frame(100);
    const writes = writesOf(source);

    // A turn while the line waits: from [5, 0], at 500, to [5, 10].
    clock.frame(500);
    send(truck, [5, 10]);
    clock.frame(1000);
    expect(writesOf(source)).toBe(writes);

    render();
    expect(writesOf(source)).toBe(writes + 1);
    const coordinates = line(map);
    expect(coordinates).toHaveLength(3);
    expect(coordinates[1][0]).toBeCloseTo(5, 9);
    expect(coordinates[1][1]).toBeCloseTo(0, 9);
    expect(coordinates[2]).toEqual(markerPosition('map', 'truck')!.lngLat);
    expect(coordinates[2][1]).toBeGreaterThan(4);
  });

  it('ends exactly where the marker ends: the last frame of the move goes at once, with what waited, and nothing paces it after', () => {
    const truck = mountTruck();
    mountTrail();
    const source = map.getSource(SOURCE_ID);
    send(truck, [10, 0]);
    clock.frame(100);
    clock.frame(500);
    const writes = writesOf(source);

    // No render since the last write: the move is over, and its end is written as a jump is, in one write.
    clock.frame(1000);
    expect(writesOf(source)).toBe(writes + 1);
    expectLine(map, [[0, 0], [10, 0]]);
    expect(map.listenerCount('render')).toBe(0);
  });

  it('asks MapLibre for a render when the line waits for nothing else: a marker makes the map render nothing', () => {
    const truck = mountTruck();
    mountTrail();
    const source = map.getSource(SOURCE_ID);
    send(truck, [10, 0]);
    clock.frame(100);
    map.triggerRepaint.mockClear();

    // MapLibre is done with the write, and no render came: the next frame of the marker asks for one.
    clock.frame(200);
    expect(map.triggerRepaint).toHaveBeenCalled();
    render();
    expectLine(map, [[0, 0], [2, 0]]);

    // While MapLibre works on the write, it renders once it is done: nothing asks.
    source.workerBusy = true;
    map.triggerRepaint.mockClear();
    clock.frame(300);
    expect(map.triggerRepaint).not.toHaveBeenCalled();

    // Told it is done, the source asks for the render the waiting line needs.
    source.workerBusy = false;
    map.emit('sourcedata', { sourceId: SOURCE_ID, dataType: 'source', isSourceLoaded: true });
    expect(map.triggerRepaint).toHaveBeenCalled();
    render();
    expectLine(map, [[0, 0], [3, 0]]);
  });

  it('writes the line of a marker without transition as before: each jump at once, and leaves the renders of the map alone', () => {
    const truck = mountTruck({});
    mountTrail();
    const source = map.getSource(SOURCE_ID);
    send(truck, [1, 0], {});
    send(truck, [1, 1], {});

    expect(writesOf(source)).toBe(2);
    expectLine(map, [[0, 0], [1, 0], [1, 1]]);
    expect(map.listenerCount('render')).toBe(0);
    expect(map.triggerRepaint).not.toHaveBeenCalled();
  });

  it('a marker that jumps while MapLibre works on the line: the map draws the last line, never a write made during metadata', () => {
    // Not paced: the marker jumps. MapLibre reports the source idle during the `metadata` event of a write,
    // before `content` marks its tiles to reload; maplibre-gl 6.20.0 does not draw a write sent then (the
    // mock's `answerWorker`).
    const truck = mountTruck({});
    mountTrail();
    const source = map.getSource(SOURCE_ID);
    map.holdWorker(SOURCE_ID);

    // A corner at each jump, which the line keeps.
    for (const position of [[1, 0], [1, 1], [2, 1], [2, 2]] as [number, number][]) send(truck, position, {});
    while (source.held.length > 0) map.answerWorker(SOURCE_ID);

    const last = [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2]];
    expectLine(map, last);
    expect(source.drawn.features.map((feature: any) => feature.geometry.coordinates)).toEqual([last]);
    expect(source.writtenInMetadata).toBe(0);
  });

  it('listens for the renders of its map while the marker moves, and not once the trail is gone', () => {
    const truck = mountTruck();
    const trail = mountTrail();
    expect(map.listenerCount('render')).toBe(0);

    send(truck, [10, 0]);
    clock.frame(100);
    expect(map.listenerCount('render')).toBe(1);
    trail.destroy();
    expect(map.listenerCount('render')).toBe(0);
  });

  it('starts the pacing over on the source a style change puts back, which holds none of the writes', () => {
    const truck = mountTruck();
    mountTrail();
    send(truck, [10, 0]);
    clock.frame(100);

    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    map.finishStyleLoad();
    // No render since the last write, which went to the source the style change took away.
    clock.frame(200);
    expectLine(map, [[0, 0], [2, 0]]);
    expect(map.listenerCount('render')).toBe(1);
  });

  it('follows a map rendered again with the same id, and leaves the renders of the first', () => {
    const truck = mountTruck();
    mountTrail();
    send(truck, [10, 0]);
    clock.frame(100);
    const first = map;
    first.remove();
    MapManager.unregister('map', first as never);
    map = new FakeMap();
    MapManager.register('map', map as never);
    expect(first.listenerCount('render')).toBe(0);

    // On the new map the marker is at its destination; its next move paces the line there.
    send(truck, [20, 0]);
    clock.frame(200);
    expect(map.listenerCount('render')).toBe(1);
    clock.frame(300);
    expectLine(map, [[10, 0], [11, 0]]);
    render();
    expectLine(map, [[10, 0], [12, 0]]);
  });
});

describe('a trail of the points of a geojson layer', () => {
  const FLEET = 'fleet';

  type Feature = { type: 'Feature'; id?: unknown; geometry: any; properties: Record<string, unknown> };
  const vehicle = (id: unknown, x: number, y = 0, properties: Record<string, unknown> = {}): Feature => ({
    type: 'Feature',
    ...(id === undefined ? {} : { id }),
    geometry: { type: 'Point', coordinates: [x, y] },
    properties
  });
  const collection = (features: Feature[]) => ({ type: 'FeatureCollection', features });

  function fleetConfig(options: Record<string, unknown> = {}, source: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: FLEET,
      mapId: 'map',
      source: { type: 'geojson', generateId: false, ...source },
      layer: { id: FLEET, type: 'circle', source: `${FLEET}-source`, paint: {}, layout: {} },
      beforeId: null,
      ...options
    };
  }

  function mountFleet(data: unknown, options: Record<string, unknown> = {}, source?: Record<string, unknown>): MountedHook {
    const m = mountHook(GeoJSONLayerHook, fleetConfig(options, source), '', { attributes: { 'data-geojson': JSON.stringify(data) } });
    mounted.push(m);
    return m;
  }

  function sendFleet(m: MountedHook, data: unknown, options: Record<string, unknown> = {}, source?: Record<string, unknown>): void {
    m.update(fleetConfig(options, source), (el) => el.setAttribute('data-geojson', JSON.stringify(data)));
  }

  const mountFleetTrail = (options: Record<string, unknown> = {}) => mountTrail({ marker: undefined, layer: FLEET, ...options });

  /** The trails drawn, by the id of their point. */
  const trails = (): Record<string, number[][]> =>
    Object.fromEntries(features(map).map((feature) => [String(feature.id), feature.geometry.coordinates]));

  it('draws a line for each point with an id, its id the point\'s, and none for other features', () => {
    const fleet = mountFleet(
      collection([vehicle('a', 0), vehicle(7, 5), { type: 'Feature', id: 'road', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: {} }])
    );
    mountFleetTrail();
    sendFleet(fleet, collection([vehicle('a', 1), vehicle(7, 5, 1)]));

    expect(trails()).toEqual({ a: [[0, 0], [1, 0]], 7: [[5, 0], [5, 1]] });
    expect(features(map).map((feature) => feature.id)).toEqual(['a', 7]);
  });

  it('grows under a point moving with transition, on each frame', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fleet = mountFleet(collection([vehicle('a', 0), vehicle('b', 5)]), { transition: 1000 });
    mountFleetTrail();
    sendFleet(fleet, collection([vehicle('a', 10), vehicle('b', 5)]), { transition: 1000 });

    // Each frame of the layer is drawn once MapLibre has rendered the last (#181).
    clock.frame(500);
    renderMap(map);
    expect(trails().a[1][0]).toBeCloseTo(5, 9);
    clock.frame(1000);
    renderMap(map);
    expect(trails()).toEqual({ a: [[0, 0], [10, 0]] });
  });

  it('follows the points a layer:update_data push moves', () => {
    const fleet = mountFleet(collection([vehicle('a', 0), vehicle('b', 5)]));
    mountFleetTrail();
    fleet.pushFromServer('layer:update_data', { layer_id: FLEET, update: [vehicle('b', 6)] });
    expect(trails()).toEqual({ b: [[5, 0], [6, 0]] });
  });

  it('forgets the trail of a point that goes, and of every point when the layer goes', () => {
    const fleet = mountFleet(collection([vehicle('a', 0), vehicle('b', 5)]));
    mountFleetTrail();
    sendFleet(fleet, collection([vehicle('a', 1), vehicle('b', 6)]));

    sendFleet(fleet, collection([vehicle('a', 1)]));
    expect(trails()).toEqual({ a: [[0, 0], [1, 0]] });

    fleet.destroy();
    expect(features(map)).toEqual([]);
  });

  it('follows a layer mounted after it', () => {
    mountFleetTrail();
    const fleet = mountFleet(collection([vehicle('a', 0)]));
    sendFleet(fleet, collection([vehicle('a', 0, 1)]));
    expect(trails()).toEqual({ a: [[0, 0], [0, 1]] });
  });

  it('starts again from the points of a layer whose ids change meaning, a new promote_id', () => {
    const fleet = mountFleet(collection([vehicle(undefined, 0, 0, { vid: 'x', uid: 'u' })]), {}, { promoteId: 'vid' });
    mountFleetTrail();
    sendFleet(fleet, collection([vehicle(undefined, 1, 0, { vid: 'x', uid: 'u' })]), {}, { promoteId: 'vid' });
    expect(trails()).toEqual({ x: [[0, 0], [1, 0]] });

    sendFleet(fleet, collection([vehicle(undefined, 1, 0, { vid: 'x', uid: 'u' })]), {}, { promoteId: 'uid' });
    expect(features(map)).toEqual([]);
    sendFleet(fleet, collection([vehicle(undefined, 2, 0, { vid: 'x', uid: 'u' })]), {}, { promoteId: 'uid' });
    expect(trails()).toEqual({ u: [[1, 0], [2, 0]] });
  });

  it('gives its source the trails that changed only, while most did not', () => {
    const fleet = mountFleet(collection([vehicle('a', 0), vehicle('b', 5), vehicle('c', 9)]));
    mountFleetTrail();
    sendFleet(fleet, collection([vehicle('a', 1), vehicle('b', 6), vehicle('c', 10)]));
    const source = map.getSource(SOURCE_ID);
    source.setData.mockClear();

    sendFleet(fleet, collection([vehicle('a', 1, 1), vehicle('b', 6), vehicle('c', 10)]));
    expect(source.setData).not.toHaveBeenCalled();
    expect(source.updateData).toHaveBeenLastCalledWith(expect.objectContaining({ update: [expect.objectContaining({ id: 'a' })] }));
    expect(trails()).toEqual({ a: [[0, 0], [1, 0], [1, 1]], b: [[5, 0], [6, 0]], c: [[9, 0], [10, 0]] });
  });

  it('switches from a marker to a layer from scratch', () => {
    const truck = mountTruck({});
    const trail = mountTrail();
    send(truck, [1, 0], {});
    const fleet = mountFleet(collection([vehicle('a', 0)]));

    trail.update(trailConfig({ marker: undefined, layer: FLEET }));
    expect(features(map)).toEqual([]);
    sendFleet(fleet, collection([vehicle('a', 1)]));
    expect(trails()).toEqual({ a: [[0, 0], [1, 0]] });
    send(truck, [2, 0], {});
    expect(Object.keys(trails())).toEqual(['a']);
  });

  describe("written after MapLibre's renders while the points move (#185)", () => {
    const MOVING = { transition: 1000 };
    const FLEET_SOURCE_ID = `${FLEET}-source`;
    /** Where the layer's source has the point `id`. */
    const held = (id: string): number[] =>
      map.getSource(FLEET_SOURCE_ID).data.features.find((feature: any) => feature.id === id).geometry.coordinates;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    it("goes to the source with the layer's points, after a render that saw both sources settled, and ends where the points end", () => {
      const fleet = mountFleet(collection([vehicle('a', 0), vehicle('b', 5)]), MOVING);
      mountFleetTrail();
      const trailSource = map.getSource(SOURCE_ID);
      const fleetSource = map.getSource(FLEET_SOURCE_ID);
      // A new speed too, which the layer's source gets at once: its moves are then drawn after renders only.
      sendFleet(fleet, collection([vehicle('a', 10, 0, { speed: 10 }), vehicle('b', 5)]), MOVING);
      frame(100);
      expect(trails().a[1][0]).toBeCloseTo(1, 9);
      expect(held('a')[0]).toBeCloseTo(1, 9);

      // MapLibre still works on the trails: neither source is written, and the points wait for them.
      trailSource.workerBusy = true;
      const trailWrites = writesOf(trailSource);
      const fleetWrites = writesOf(fleetSource);
      frame(200);
      expect(writesOf(trailSource)).toBe(trailWrites);
      expect(writesOf(fleetSource)).toBe(fleetWrites);

      trailSource.workerBusy = false;
      frame(300);
      expect(trails().a[1][0]).toBeCloseTo(3, 9);
      expect(held('a')[0]).toBeCloseTo(3, 9);

      // The end of the move, on the frame loop: written at once, as without transition.
      clock.frame(1000);
      expect(trails().a).toEqual([[0, 0], [10, 0]]);
    });

    it('writes the trails of a layer without transition as before: each change at once, and leaves the renders of the map alone', () => {
      const fleet = mountFleet(collection([vehicle('a', 0)]));
      mountFleetTrail();
      const trailSource = map.getSource(SOURCE_ID);
      sendFleet(fleet, collection([vehicle('a', 1)]));
      sendFleet(fleet, collection([vehicle('a', 1, 1)]));

      expect(writesOf(trailSource)).toBe(2);
      expect(trails()).toEqual({ a: [[0, 0], [1, 0], [1, 1]] });
      expect(map.listenerCount('render')).toBe(0);
      expect(map.triggerRepaint).not.toHaveBeenCalled();
    });
  });
});
