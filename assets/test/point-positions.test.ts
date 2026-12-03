/**
 * Where the point features of each GeoJSON layer are drawn, for the rest of
 * the library (#140): core/point-positions.ts. GeoJSONLayerHook publishes
 * each layer by map id and layer id, and its FeatureWriter says which
 * features may be drawn elsewhere: new data, a `layer:update_data` push,
 * each frame of a move with `transition`. A trail that follows the layer's
 * points (#140) asks where they are and listens for their moves.
 * Internal: not in the bundle's exports.
 *
 * - A Point feature with an id of its own (its `id`, or the `promote_id`
 *   property) has a position: where it is drawn, on its way during a move.
 * - A listener hears the positions of the features that may have moved,
 *   undefined for one gone or no longer a Point; with `all`, those are all
 *   of the layer's, and any other is gone: when the layer comes, when its
 *   ids change meaning (a new `promote_id`), and when it goes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { onPointMoves, pointPositions, publishPoints } from '../js/maplibrex/core/point-positions';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import { type FrameClock, renderMap, stubReducedMotion, useFrameClock } from './frame-clock';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';
import { FakeMap } from './mocks/maplibre-gl';

const ID = 'fleet';

type Feature = { type: 'Feature'; id?: unknown; geometry: any; properties: Record<string, unknown> };

const vehicle = (id: unknown, x: number, y = 0, properties: Record<string, unknown> = {}): Feature => ({
  type: 'Feature',
  ...(id === undefined ? {} : { id }),
  geometry: { type: 'Point', coordinates: [x, y] },
  properties
});
const road = (id: string): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] },
  properties: {}
});
const collection = (features: Feature[]) => ({ type: 'FeatureCollection', features });

function configWith(options: Record<string, unknown> = {}, source: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    mapId: 'map',
    source: { type: 'geojson', generateId: false, ...source },
    layer: { id: ID, type: 'circle', source: `${ID}-source`, paint: {}, layout: {} },
    beforeId: null,
    ...options
  };
}

function mountLayer(data: unknown, options: Record<string, unknown> = {}, source?: Record<string, unknown>): MountedHook {
  return mountHook(GeoJSONLayerHook, configWith(options, source), '', { attributes: { 'data-geojson': JSON.stringify(data) } });
}

function rerender(m: MountedHook, data: unknown, options: Record<string, unknown> = {}, source?: Record<string, unknown>): void {
  m.update(configWith(options, source), (el) => el.setAttribute('data-geojson', JSON.stringify(data)));
}

/** What the listener heard, as [positions by id, all]. */
type Heard = [Record<string, unknown>, boolean];

let map: FakeMap;
let clock: FrameClock;
const listening: (() => void)[] = [];
const mounted: MountedHook[] = [];

/** Listen for the moves of the layer's points, recording each call; stopped after the test. */
function listen(mapId = 'map', layerId = ID): Heard[] {
  const heard: Heard[] = [];
  listening.push(onPointMoves(mapId, layerId, (positions, all) => heard.push([Object.fromEntries(positions), all])));
  return heard;
}

function mountFleet(data: unknown, options: Record<string, unknown> = {}, source?: Record<string, unknown>): MountedHook {
  const m = mountLayer(data, options, source);
  mounted.push(m);
  return m;
}

beforeEach(() => {
  clock = useFrameClock(0);
  stubReducedMotion(false);
  map = new FakeMap();
  MapManager.register('map', map as never);
});

afterEach(() => {
  listening.splice(0).forEach((stop) => stop());
  for (const m of mounted.splice(0)) if (m.el.isConnected) m.destroy();
  resetEnvironment();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the registry', () => {
  it('gives the positions a publisher reads, and tells its listeners, all of them at publishing and none at the end', () => {
    const heard = listen('map', 'layer');
    const positions = new Map<string | number, [number, number]>([['a', [1, 2]]]);
    const published = publishPoints('map', 'layer', {
      ids: () => positions.keys(),
      position: (id) => positions.get(id)
    });
    expect(Object.fromEntries(pointPositions('map', 'layer')!)).toEqual({ a: [1, 2] });
    expect(pointPositions('map', 'other')).toBeUndefined();
    expect(heard).toEqual([[{ a: [1, 2] }, true]]);

    positions.set('a', [3, 4]);
    positions.delete('b');
    published.moved(['a', 'b']);
    expect(heard[1]).toEqual([{ a: [3, 4], b: undefined }, false]);

    published.moved(undefined);
    expect(heard[2]).toEqual([{ a: [3, 4] }, true]);

    published.unpublish();
    published.unpublish();
    expect(heard.slice(3)).toEqual([[{}, true]]);
    expect(pointPositions('map', 'layer')).toBeUndefined();
  });

  it('tells a listener added after the end nothing of an old publisher, and the new one once published', () => {
    const old = publishPoints('map', 'layer', { ids: () => [], position: () => undefined });
    old.unpublish();
    const heard = listen('map', 'layer');
    old.moved(['a']);
    expect(heard).toEqual([]);

    publishPoints('map', 'layer', { ids: () => ['a'], position: () => [0, 0] });
    expect(heard).toEqual([[{ a: [0, 0] }, true]]);
  });

  it('tells its listeners whether the publisher has points on their way, and none once it ends (#185)', () => {
    const heard: boolean[] = [];
    listening.push(onPointMoves('map', 'layer', (_positions, _all, moving) => heard.push(moving)));
    let moving = false;
    const published = publishPoints('map', 'layer', { ids: () => ['a'], position: () => [0, 0], moving: () => moving });

    moving = true;
    published.moved(['a']);
    published.moved(undefined);
    published.unpublish();
    expect(heard).toEqual([false, true, true, false]);
  });

  it('tells that a publisher that says nothing of moves has no points on their way', () => {
    const heard: boolean[] = [];
    listening.push(onPointMoves('map', 'layer', (_positions, _all, moving) => heard.push(moving)));
    publishPoints('map', 'layer', { ids: () => ['a'], position: () => [0, 0] }).moved(['a']);
    expect(heard).toEqual([false, false]);
  });

  it('keeps calling the other listeners when one throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    listening.push(
      onPointMoves('map', 'layer', () => {
        throw new Error('boom');
      })
    );
    const heard = listen('map', 'layer');
    publishPoints('map', 'layer', { ids: () => ['a'], position: () => [0, 0] }).unpublish();
    expect(heard).toHaveLength(2);
    expect(error).toHaveBeenCalledTimes(2);
  });
});

describe('a geojson layer', () => {
  it('publishes where its point features with ids are, once its source has its data', () => {
    const heard = listen();
    mountFleet(collection([vehicle('a', 1), vehicle('b', 2, 3), road('r')]));

    expect(Object.fromEntries(pointPositions('map', ID)!)).toEqual({ a: [1, 0], b: [2, 3] });
    expect(heard.at(-1)).toEqual([{ a: [1, 0], b: [2, 3], r: undefined }, false]);
  });

  it('tells which points new data moved, brought or took away', () => {
    const m = mountFleet(collection([vehicle('a', 1), vehicle('b', 2), vehicle('c', 3)]));
    const heard = listen();
    rerender(m, collection([vehicle('a', 5), vehicle('b', 2, 0, { speed: 1 }), vehicle('d', 4)]));
    expect(heard).toEqual([[{ a: [5, 0], c: undefined, d: [4, 0] }, false]]);
  });

  it('tells which points a layer:update_data push moved', () => {
    mountFleet(collection([vehicle('a', 1), vehicle('b', 2)]));
    const heard = listen();
    mounted[0].pushFromServer('layer:update_data', { layer_id: ID, update: [vehicle('b', 7)] });
    expect(heard).toEqual([[{ b: [7, 0] }, false]]);
  });

  it('finds the features by promote_id, and tells all of them anew when it changes', () => {
    const m = mountFleet(collection([vehicle(undefined, 1, 0, { vid: 'x' })]), {}, { promoteId: 'vid' });
    expect(Object.fromEntries(pointPositions('map', ID)!)).toEqual({ x: [1, 0] });

    const heard = listen();
    rerender(m, collection([vehicle(undefined, 1, 0, { vid: 'x', uid: 'u' })]), {}, { promoteId: 'uid' });
    expect(heard.at(-1)).toEqual([{ u: [1, 0] }, true]);
  });

  it('tells that every point went when generate_id numbers the features instead', () => {
    const data = collection([vehicle('a', 1)]);
    const m = mountFleet(data);
    const heard = listen();
    rerender(m, data, {}, { generateId: true });
    expect(heard).toEqual([[{}, true]]);
  });

  it('tells where a point moving with transition is drawn, on each frame', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const m = mountFleet(collection([vehicle('a', 0), vehicle('b', 5)]), { transition: 1000 });
    const heard = listen();
    rerender(m, collection([vehicle('a', 10), vehicle('b', 5)]), { transition: 1000 });
    // The point stays where it is drawn as the move starts.
    expect(heard.at(-1)).toEqual([{ a: [0, 0] }, false]);

    // Each frame is drawn once MapLibre has rendered the last (#181).
    clock.frame(500);
    renderMap(map);
    expect(heard.at(-1)![0].a[0]).toBeCloseTo(5, 9);
    clock.frame(1000);
    renderMap(map);
    expect(heard.at(-1)).toEqual([{ a: [10, 0] }, false]);
  });

  it('tells that points move while a move with transition draws them, and no more from its last frame (#185)', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const m = mountFleet(collection([vehicle('a', 0), vehicle('b', 5)]), { transition: 1000 });
    const heard: boolean[] = [];
    listening.push(onPointMoves('map', ID, (_positions, _all, moving) => heard.push(moving)));

    rerender(m, collection([vehicle('a', 10), vehicle('b', 5)]), { transition: 1000 });
    expect(heard.at(-1)).toBe(true);
    clock.frame(500);
    renderMap(map);
    expect(heard.at(-1)).toBe(true);
    // The move ends on the frame loop, at its destination.
    clock.frame(1000);
    expect(heard.at(-1)).toBe(false);
  });

  it('tells that no point moves without transition', () => {
    const m = mountFleet(collection([vehicle('a', 0)]));
    const heard: boolean[] = [];
    listening.push(onPointMoves('map', ID, (_positions, _all, moving) => heard.push(moving)));
    rerender(m, collection([vehicle('a', 10)]));
    expect(heard).toEqual([false]);
  });

  it('has no positions for data whose features have no ids of their own', () => {
    mountFleet(collection([vehicle(undefined, 1)]));
    expect(pointPositions('map', ID)!.size).toBe(0);
  });

  it('tells its listeners that every point went when it is removed', () => {
    const m = mountFleet(collection([vehicle('a', 1)]));
    const heard = listen();
    m.destroy();
    expect(heard).toEqual([[{}, true]]);
    expect(pointPositions('map', ID)).toBeUndefined();
  });

  it('keeps its positions through a style change', () => {
    mountFleet(collection([vehicle('a', 1)]));
    const heard = listen();
    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    map.finishStyleLoad();
    expect(Object.fromEntries(pointPositions('map', ID)!)).toEqual({ a: [1, 0] });
    expect(heard.filter(([, all]) => all)).toEqual([]);
  });
});
