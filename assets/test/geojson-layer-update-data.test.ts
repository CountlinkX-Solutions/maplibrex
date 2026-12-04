/**
 * `layer:update_data` (#137): a LiveView that knows which features changed
 * pushes only those, and `<.geojson_layer>` applies them to the data it
 * holds, so that only the difference goes over the socket and to the map.
 *
 * The `data` attribute stays the whole truth: new `data` replaces
 * everything, pushes included. Until then the pushes are kept on top of it
 * (as the other server commands are), so a style change or a map rendered
 * again gets the data with them.
 *
 * A push LiveView delivers to every hook that handles the event, and as a
 * `phx:layer:update_data` window event: one that no mounted layer takes is
 * refused with a log line, as is one the layer cannot apply.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';

const ID = 'fleet';
const SOURCE_ID = 'fleet-source';

type Feature = { type: 'Feature'; id?: unknown; geometry: unknown; properties: Record<string, unknown> | null };

const point = (x: number, y = 0) => ({ type: 'Point', coordinates: [x, y] });
const vehicle = (id: unknown, x: number, properties: Record<string, unknown> = { driver: 'a' }): Feature => ({
  type: 'Feature',
  ...(id === undefined ? {} : { id }),
  geometry: point(x),
  properties
});
const collection = (features: Feature[]) => ({ type: 'FeatureCollection', features });
const fleet = (size: number) => Array.from({ length: size }, (_, n) => vehicle(`v${n}`, n));

/** The features of `data` by id, whatever their order. */
function byId(data: any, promoteId?: string): Record<string, unknown> {
  return Object.fromEntries(
    data.features.map((feature: Feature) => [JSON.stringify(promoteId ? feature.properties?.[promoteId] : feature.id), feature])
  );
}

function configWith(source: Record<string, unknown> = {}, paint: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    mapId: 'map',
    source: { type: 'geojson', generateId: false, ...source },
    layer: { id: ID, type: 'circle', source: SOURCE_ID, paint, layout: {} },
    beforeId: null
  };
}

function mountLayer(data: unknown, source?: Record<string, unknown>): MountedHook {
  return mountHook(GeoJSONLayerHook, configWith(source), '', { attributes: { 'data-geojson': JSON.stringify(data) } });
}

function rerender(m: MountedHook, data: unknown, paint?: Record<string, unknown>): void {
  m.update(configWith({}, paint), (el) => el.setAttribute('data-geojson', JSON.stringify(data)));
}

function register(map = new FakeMap()): FakeMap {
  MapManager.register('map', map as never);
  return map;
}

/** `push_event(socket, "layer:update_data", payload)`, as the hooks get it. */
const push = (m: MountedHook, payload: Record<string, unknown>) => m.pushFromServer('layer:update_data', { layer_id: ID, ...payload });

/** The same push as LiveView dispatches it on the window, where the check for an unmounted layer listens. */
const pushOnWindow = (payload: unknown) => window.dispatchEvent(new CustomEvent('phx:layer:update_data', { detail: payload }));

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('layer:update_data', () => {
  it('adds, updates and removes features by id, and the source gets only that', () => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));
    const source = map.getSource(SOURCE_ID);

    push(m, { add: [vehicle('v20', 20)], update: [vehicle('v1', 1.5)], remove: ['v2'] });

    expect(source.setData).not.toHaveBeenCalled();
    expect(source.updateData).toHaveBeenCalledWith({
      remove: ['v2'],
      add: [vehicle('v20', 20)],
      update: [{ id: 'v1', newGeometry: point(1.5), addOrUpdateProperties: [] }]
    });
    expect(byId(source.data)).toEqual(byId(collection([...fleet(20).filter((f) => f.id !== 'v2' && f.id !== 'v1'), vehicle('v1', 1.5), vehicle('v20', 20)])));
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('replaces the whole feature of an id in update, and adds one it does not have', () => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));

    push(m, { update: [vehicle('v1', 1, { speed: 5 }), vehicle('v99', 99)] });

    expect(map.getSource(SOURCE_ID).updateData).toHaveBeenCalledWith({
      remove: [],
      add: [vehicle('v99', 99)],
      update: [{ id: 'v1', removeProperties: ['driver'], addOrUpdateProperties: [{ key: 'speed', value: 5 }] }]
    });
  });

  it('replaces the feature of an id in add that it has, as MapLibre does', () => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));

    push(m, { add: [vehicle('v1', 7)] });

    expect(byId(map.getSource(SOURCE_ID).data)['"v1"']).toEqual(vehicle('v1', 7));
    expect(map.getSource(SOURCE_ID).data.features).toHaveLength(20);
  });

  it('finds the features by the property promote_id names', () => {
    const map = register();
    const features = Array.from({ length: 10 }, (_, n) => vehicle(undefined, n, { vehicle_id: n }));
    const m = mountLayer(collection(features), { promoteId: 'vehicle_id' });

    push(m, { update: [vehicle(undefined, 3.5, { vehicle_id: 3 })], remove: [4] });

    expect(map.getSource(SOURCE_ID).updateData).toHaveBeenCalledWith({
      remove: [4],
      add: [],
      update: [{ id: 3, newGeometry: point(3.5), addOrUpdateProperties: [] }]
    });
  });

  it('keeps the pushed features through a style change and on a map rendered again', () => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));
    push(m, { update: [vehicle('v1', 1.5)], remove: ['v2'] });
    const pushed = map.getSource(SOURCE_ID).data;

    changeStyle(map as never, { version: 8, sources: {}, layers: [] } as never);
    expect(byId(map.getSource(SOURCE_ID).serialize().data)).toEqual(byId(pushed));

    MapManager.unregister('map', map as never);
    map.remove();
    const next = register();
    expect(byId(next.getSource(SOURCE_ID).serialize().data)).toEqual(byId(pushed));
  });

  it('applies pushes made before the source is on the map once it is added', () => {
    const m = mountLayer(collection(fleet(20)));
    push(m, { update: [vehicle('v1', 1.5)] });

    const map = register();

    expect(byId(map.getSource(SOURCE_ID).serialize().data)['"v1"']).toEqual(vehicle('v1', 1.5));
  });

  it('gives way to new data, which replaces everything, pushes included', () => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));
    push(m, { update: [vehicle('v1', 1.5)], add: [vehicle('v20', 20)] });

    rerender(m, collection(fleet(10)));
    expect(byId(map.getSource(SOURCE_ID).data)).toEqual(byId(collection(fleet(10))));

    // The next push applies to the new data.
    push(m, { remove: ['v9'] });
    expect(byId(map.getSource(SOURCE_ID).data)).toEqual(byId(collection(fleet(9))));
  });

  it('keeps the pushes through a re-render that leaves the data alone', () => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));
    push(m, { update: [vehicle('v1', 1.5)] });

    rerender(m, collection(fleet(20)), { 'circle-radius': 9 });

    expect(byId(map.getSource(SOURCE_ID).data)['"v1"']).toEqual(vehicle('v1', 1.5));
  });

  it('applies to data a set_data command gave, which a later set_data replaces', () => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));
    m.pushFromServer('layer:set_data', { layer_id: ID, data: collection(fleet(5)) });

    push(m, { remove: ['v4'] });
    expect(byId(map.getSource(SOURCE_ID).data)).toEqual(byId(collection(fleet(4))));

    m.pushFromServer('layer:set_data', { layer_id: ID, data: collection(fleet(3)) });
    expect(byId(map.getSource(SOURCE_ID).data)).toEqual(byId(collection(fleet(3))));
  });

  it('is heard by who listens for moves (#138, #140)', () => {
    register();
    const m = mountLayer(collection(fleet(20)));
    const heard: unknown[] = [];
    m.hook._maplibrex_geojson_layer.writer.onMoves((moves: unknown) => heard.push(moves));

    push(m, { update: [vehicle('v1', 1.5)] });

    expect(heard).toEqual([[{ id: 'v1', from: vehicle('v1', 1), to: vehicle('v1', 1.5) }]]);
  });

  it('changes nothing for an empty push, or one for another layer', () => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));

    push(m, {});
    push(m, { add: [], update: [], remove: [] });
    m.pushFromServer('layer:update_data', { layer_id: 'other', remove: ['v1'] });

    expect(map.getSource(SOURCE_ID).updateData).not.toHaveBeenCalled();
    expect(map.getSource(SOURCE_ID).setData).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });
});

/*
 * MapLibre reports a GeoJSON source idle during the `metadata` event of a
 * write, before the `content` event that marks its tiles to reload; in
 * maplibre-gl 6.20.0 a write sent then reaches the worker before those
 * tiles are marked, and the map keeps drawing the write before it (the
 * mock's `answerWorker`). A write that waited for the source goes on a
 * later event of the source, never during `metadata`.
 */
describe('writes that wait for MapLibre, which answers as maplibre-gl 6.20.0 does', () => {
  /** Answer every write the worker holds for the layer's source. */
  const answerAll = (map: FakeMap) => {
    while (map.getSource(SOURCE_ID).held.length > 0) map.answerWorker(SOURCE_ID);
  };

  it.each([
    ['a layer', {}],
    ['a clustered layer', { cluster: true, clusterRadius: 50, clusterMaxZoom: 14 }]
  ])('%s: ten layer:update_data pushes back to back, and the map draws the last', (_what, options) => {
    const map = register();
    const m = mountLayer(collection(fleet(20)), options);
    const source = map.getSource(SOURCE_ID);
    map.holdWorker(SOURCE_ID);

    for (let x = 1; x <= 10; x++) push(m, { update: [vehicle('v1', 100 + x)] });
    answerAll(map);

    expect(byId(source.data)['"v1"']).toEqual(vehicle('v1', 110));
    expect(byId(source.drawn)['"v1"']).toEqual(vehicle('v1', 110));
    expect(source.writtenInMetadata).toBe(0);
  });

  it('new data rendered while MapLibre works on the last: the map draws the newest', () => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));
    const source = map.getSource(SOURCE_ID);
    map.holdWorker(SOURCE_ID);

    for (let x = 1; x <= 3; x++) rerender(m, collection([vehicle('v0', 100 + x), ...fleet(20).slice(1)]));
    answerAll(map);

    expect(byId(source.drawn)['"v0"']).toEqual(vehicle('v0', 103));
    expect(source.writtenInMetadata).toBe(0);
  });
});

describe('a layer:update_data that is refused', () => {
  /** What the layer logged, one line per refusal. */
  const logged = () => consoleError.mock.calls.map((call) => call.join(' '));

  it.each([
    ['its data is a URL', 'https://example.com/fleet.geojson', /data is a URL/],
    ['its data is a single Feature', vehicle('v1', 1), /its data is not a FeatureCollection in which every feature has an id of its own \(an "id"/],
    ['a feature of its data has no id', collection([vehicle(undefined, 1), vehicle('v1', 1)]), /every feature has an id of its own/]
  ])('when %s, with one log line, and nothing changes', (_what, data, reason) => {
    const map = register();
    const m = mountLayer(data);

    push(m, { remove: ['v1'] });

    expect(logged()).toHaveLength(1);
    expect(logged()[0]).toMatch(/^\[MaplibreX\] layer:update_data for layer "fleet" refused: /);
    expect(logged()[0]).toMatch(reason);
    expect(map.getSource(SOURCE_ID).setData).not.toHaveBeenCalled();
    expect(map.getSource(SOURCE_ID).updateData).not.toHaveBeenCalled();
  });

  it.each([
    ['a key it does not take', { updates: [] }, /it does not take "updates": it takes add, update and remove/],
    ['add that is not a list', { add: vehicle('v1', 1) }, /add is not a list of GeoJSON Features/],
    ['a feature that is not a GeoJSON Feature', { update: [point(1)] }, /update\[0\] is not a GeoJSON Feature/],
    ['a feature without an id', { add: [vehicle('v30', 1), vehicle(undefined, 2)] }, /add\[1\] has no id: give it an "id", a string or a number/],
    ['remove that is not a list of ids', { remove: ['v1', { id: 'v2' }] }, /remove\[1\] is not an id, a string or a number/]
  ])('for %s, whole, with one log line', (_what, payload, reason) => {
    const map = register();
    const m = mountLayer(collection(fleet(20)));

    push(m, payload);

    expect(logged()).toHaveLength(1);
    expect(logged()[0]).toMatch(/^\[MaplibreX\] layer:update_data for layer "fleet" refused: /);
    expect(logged()[0]).toMatch(reason);
    expect(map.getSource(SOURCE_ID).updateData).not.toHaveBeenCalled();
    expect(byId(map.getSource(SOURCE_ID).data)).toEqual(byId(collection(fleet(20))));
  });

  it('names the property promote_id names for a feature without an id', () => {
    register();
    const m = mountLayer(collection([vehicle(undefined, 1, { uuid: 'a' })]), { promoteId: 'uuid' });

    push(m, { add: [vehicle('v1', 2)] });

    expect(logged()).toEqual([
      '[MaplibreX] layer:update_data for layer "fleet" refused: add[0] has no id: give it a "uuid" property (promote_id), a string or a number.'
    ]);
  });

  it('for a layer that is not mounted, with one log line', () => {
    register();
    const m = mountLayer(collection(fleet(3)));

    pushOnWindow({ layer_id: 'fleet', remove: ['v1'] });
    expect(logged()).toEqual([]);

    pushOnWindow({ layer_id: 'feet', remove: ['v1'] });
    m.destroy();
    pushOnWindow({ layer_id: 'fleet', remove: ['v1'] });
    pushOnWindow({ remove: ['v1'] });

    expect(logged()).toEqual([
      '[MaplibreX] layer:update_data for layer "feet" refused: no <.geojson_layer> with that id is mounted on the page.',
      '[MaplibreX] layer:update_data for layer "fleet" refused: no <.geojson_layer> with that id is mounted on the page.',
      '[MaplibreX] layer:update_data refused: its payload has no layer_id, the id of the <.geojson_layer> to update.'
    ]);
  });
});
