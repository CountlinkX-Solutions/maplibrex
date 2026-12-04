/**
 * `<.geojson_layer label_points>` (#174): beside its own source,
 * `"<id>-source"`, the layer keeps a second GeoJSON source, `"<id>-labels"`,
 * with one Point inside each Polygon or MultiPolygon feature of its data
 * (core/label-points.ts), carrying that feature's id and properties, for a
 * symbol layer to draw the polygons' names from:
 *
 *   <.symbol_layer id="zone-names" map_id="map" source_id="zones-labels"
 *     layout={%{"text-field" => ["get", "name"]}} />
 *
 * The labels source is kept as the layer's own is (a ManagedSource): it
 * waits for the map, comes back after a style change and on a map rendered
 * again, and goes once no layer uses it. Its points follow the data: new
 * `data`, `set_data` and `layer:update_data` work out again only the points
 * of the features that changed, and write only those (core/feature-writer.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { GeoJSONLayerHook, SymbolLayerHook } from '../js/maplibrex/hooks';
import { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';

const ID = 'zones';
const SOURCE_ID = 'zones-source';
const LABELS_ID = 'zones-labels';

type Feature = { type: 'Feature'; id?: unknown; geometry: unknown; properties: Record<string, unknown> | null };

/** A square zone 0.01 degrees wide, its lower left corner at `[x, 0]`. */
const square = (x: number) => ({
  type: 'Polygon',
  coordinates: [[[x, 0], [x + 0.01, 0], [x + 0.01, 0.01], [x, 0.01], [x, 0]]]
});
const zone = (id: unknown, x: number, properties: Record<string, unknown> = { name: `zone ${id}` }): Feature => ({
  type: 'Feature',
  ...(id === undefined ? {} : { id }),
  geometry: square(x),
  properties
});
const collection = (features: unknown[]) => ({ type: 'FeatureCollection', features });
const zones = (size: number) => Array.from({ length: size }, (_, n) => zone(n, n));

function configWith(extra: Record<string, unknown> = {}, source: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    mapId: 'map',
    source: { type: 'geojson', generateId: false, ...source },
    layer: { id: ID, type: 'fill', source: SOURCE_ID, paint: {}, layout: {} },
    beforeId: null,
    labelPoints: true,
    ...extra
  };
}

function mountLayer(data: unknown, extra?: Record<string, unknown>, source?: Record<string, unknown>): MountedHook {
  return mountHook(GeoJSONLayerHook, configWith(extra, source), '', { attributes: { 'data-geojson': JSON.stringify(data) } });
}

/** Re-render the component, as LiveView patches its element, with new `data`. */
function rerender(m: MountedHook, data: unknown, extra?: Record<string, unknown>, source?: Record<string, unknown>): void {
  m.update(configWith(extra, source), (el) => el.setAttribute('data-geojson', JSON.stringify(data)));
}

/** `<.symbol_layer id="zone-names" source_id="zones-labels">`, drawing the names. */
const mountNames = () =>
  mountHook(SymbolLayerHook, {
    id: 'zone-names',
    mapId: 'map',
    sourceId: LABELS_ID,
    paint: {},
    layout: { 'text-field': ['get', 'name'] }
  });

function register(map = new FakeMap()): FakeMap {
  MapManager.register('map', map as never);
  return map;
}

/** The centre of `square(x)`. */
const centre = (x: number) => [x + 0.005, 0.005];

/** The labels of `data` by id, each as [its coordinates, rounded, and its properties]. */
function labelsOf(data: any): Record<string, unknown> {
  return Object.fromEntries(
    data.features.map((label: Feature & { geometry: { type: string; coordinates: number[] } }) => {
      expect(label.geometry.type).toBe('Point');
      return [JSON.stringify(label.id), [label.geometry.coordinates.map((c) => Number(c.toFixed(4))), label.properties]];
    })
  );
}

let warn: ReturnType<typeof vi.spyOn>;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('<.geojson_layer label_points> (#174)', () => {
  it('keeps a second source, "<id>-labels", with a Point inside each polygon, its id and properties', () => {
    const map = register();
    const multi = { type: 'Feature', id: 'm', geometry: { type: 'MultiPolygon', coordinates: [square(5).coordinates] }, properties: { name: 'm' } };
    const road = { type: 'Feature', id: 'r', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: { name: 'road' } };
    const stop = { type: 'Feature', id: 's', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { name: 'stop' } };

    mountLayer(collection([zone(1, 1), road, multi, stop]));

    const labels = map.getSource(LABELS_ID);
    expect(labels.type).toBe('geojson');
    expect(labelsOf(labels.serialize().data)).toEqual({
      '1': [centre(1), { name: 'zone 1' }],
      '"m"': [centre(5), { name: 'm' }]
    });
    // The layer's own source and layer are as without it.
    expect(map.getSource(SOURCE_ID).serialize().data.features).toHaveLength(4);
    expect(map.getLayer(ID).source).toBe(SOURCE_ID);
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps none without label_points', () => {
    const map = register();

    mountLayer(collection(zones(3)), { labelPoints: undefined });

    expect(map.getSource(LABELS_ID)).toBeUndefined();
    expect(map.getSource(SOURCE_ID)).toBeDefined();
  });

  it("promotes the property promote_id names, as the layer's source does, so feature state finds a label", () => {
    const map = register();
    const features = [zone(undefined, 0, { code: 'A', name: 'a' }), zone(undefined, 1, { code: 'B', name: 'b' })];

    mountLayer(collection(features), {}, { promoteId: 'code' });

    const spec = map.getSource(LABELS_ID).serialize();
    expect(spec.promoteId).toBe('code');
    expect(spec.data.features.map((label: Feature) => label.properties)).toEqual([
      { code: 'A', name: 'a' },
      { code: 'B', name: 'b' }
    ]);
  });

  it('is not clustered with cluster, and takes none of its options', () => {
    const map = register();

    mountLayer(collection(zones(3)), {}, { cluster: true, clusterRadius: 50, clusterMaxZoom: 14 });

    const spec = map.getSource(LABELS_ID).serialize();
    expect(spec.cluster).toBeUndefined();
    expect(spec.clusterRadius).toBeUndefined();
    expect(spec.data.features).toHaveLength(3);
  });

  it.each([
    ['before the layer', true],
    ['after the layer', false]
  ])('a symbol layer on it, mounted %s, is drawn from it', (_when, namesFirst) => {
    const map = register();
    if (namesFirst) mountNames();
    mountLayer(collection(zones(3)));
    if (!namesFirst) mountNames();

    expect(map.getLayer('zone-names')).toMatchObject({ type: 'symbol', source: LABELS_ID });
  });

  it('comes back after a style change and on a map rendered again, with its points, and the symbol layer with it', () => {
    const map = register();
    mountLayer(collection(zones(3)));
    mountNames();
    const points = labelsOf(map.getSource(LABELS_ID).serialize().data);

    changeStyle(map as never, { version: 8, sources: {}, layers: [] } as never);
    expect(labelsOf(map.getSource(LABELS_ID).serialize().data)).toEqual(points);
    expect(map.getLayer('zone-names')).toBeDefined();

    MapManager.unregister('map', map as never);
    map.remove();
    const next = register();
    expect(labelsOf(next.getSource(LABELS_ID).serialize().data)).toEqual(points);
    expect(next.getLayer('zone-names')).toBeDefined();
  });

  it('new data: only the labels of the features that changed go to the labels source', () => {
    const map = register();
    const m = mountLayer(collection(zones(10)));
    const labels = map.getSource(LABELS_ID);

    // 1 moved, 2 renamed, 3 gone, 10 new; the others as they were.
    const after = zones(10).filter((z) => z.id !== 3);
    after[1] = zone(1, 20);
    after[2] = zone(2, 2, { name: 'renamed' });
    rerender(m, collection([...after, zone(10, 10)]));

    expect(labels.setData).not.toHaveBeenCalled();
    expect(labels.updateData).toHaveBeenCalledTimes(1);
    const diff = labels.updateData.mock.calls[0][0];
    expect(diff.remove).toEqual([3]);
    expect(labelsOf({ features: diff.add })).toEqual({ '10': [centre(10), { name: 'zone 10' }] });
    expect(diff.update.map((update: { id: unknown }) => update.id)).toEqual([1, 2]);
    expect(diff.update[0].newGeometry.coordinates.map((c: number) => Number(c.toFixed(4)))).toEqual(centre(20));
    expect(diff.update[1]).toEqual({ id: 2, addOrUpdateProperties: [{ key: 'name', value: 'renamed' }] });
    const x = (z: Feature) => (z.geometry as { coordinates: number[][][] }).coordinates[0][0][0];
    expect(labelsOf(labels.data)).toEqual(
      Object.fromEntries([...after, zone(10, 10)].map((z) => [JSON.stringify(z.id), [centre(x(z)), z.properties]]))
    );
  });

  it('a re-render that leaves the data alone writes nothing to the labels source', () => {
    const map = register();
    const m = mountLayer(collection(zones(5)));
    const labels = map.getSource(LABELS_ID);

    m.update(configWith({ layer: { id: ID, type: 'fill', source: SOURCE_ID, paint: { 'fill-color': '#f00' }, layout: {} } }));

    expect(labels.setData).not.toHaveBeenCalled();
    expect(labels.updateData).not.toHaveBeenCalled();
  });

  it('layer:update_data: what it adds, updates and removes reaches the labels too, and only that', () => {
    const map = register();
    const m = mountLayer(collection(zones(10)));
    const labels = map.getSource(LABELS_ID);

    m.pushFromServer('layer:update_data', { layer_id: ID, add: [zone(10, 10)], update: [zone(1, 20)], remove: [3] });

    expect(labels.setData).not.toHaveBeenCalled();
    const diff = labels.updateData.mock.calls[0][0];
    expect(diff.remove).toEqual([3]);
    expect(diff.add.map((label: Feature) => label.id)).toEqual([10]);
    expect(diff.update.map((update: { id: unknown }) => update.id)).toEqual([1]);
    expect(Object.keys(labelsOf(labels.data)).sort()).toEqual(['0', '1', '10', '2', '4', '5', '6', '7', '8', '9']);
  });

  it('ten layer:update_data pushes back to back, MapLibre 6.20 answering: the map draws the label where the data has it', () => {
    // MapLibre 6.20 reports the source idle during the `metadata` event of a write, before the `content`
    // event that marks its tiles to reload: a write sent then is not drawn (see the mock's `answerWorker`).
    const map = register();
    const m = mountLayer(collection(zones(3)));
    const labels = map.getSource(LABELS_ID);
    map.holdWorker(LABELS_ID);

    for (let x = 1; x <= 10; x++) m.pushFromServer('layer:update_data', { layer_id: ID, update: [zone(1, 10 + x)] });
    while (labels.held.length > 0) map.answerWorker(LABELS_ID);

    expect(labelsOf(labels.data)['1']).toEqual([centre(20), { name: 'zone 1' }]);
    expect(labelsOf(labels.drawn)['1']).toEqual([centre(20), { name: 'zone 1' }]);
    expect(labels.writtenInMetadata).toBe(0);
  });

  it('set_data: the labels follow the data the command gives', () => {
    const map = register();
    const m = mountLayer(collection(zones(3)));

    m.pushFromServer('layer:set_data', { layer_id: ID, data: collection([zone(7, 7)]) });

    expect(labelsOf(map.getSource(LABELS_ID).data)).toEqual({ '7': [centre(7), { name: 'zone 7' }] });
  });

  it('features without ids: all the points, given whole', () => {
    const map = register();
    const m = mountLayer(collection([zone(undefined, 0), zone(undefined, 1)]));
    const labels = map.getSource(LABELS_ID);

    rerender(m, collection([zone(undefined, 0), zone(undefined, 4)]));

    expect(labels.updateData).not.toHaveBeenCalled();
    expect(labels.setData).toHaveBeenCalledTimes(1);
    expect(labels.data.features.map((label: any) => label.geometry.coordinates.map((c: number) => Number(c.toFixed(4))))).toEqual([
      centre(0),
      centre(4)
    ]);
  });

  it('data given as a URL: no label points, and one warning in the console that says why', () => {
    const map = register();
    const m = mountLayer('https://example.com/zones.geojson');

    expect(map.getSource(LABELS_ID).serialize().data).toEqual({ type: 'FeatureCollection', features: [] });
    rerender(m, 'https://example.com/other.geojson');
    rerender(m, collection(zones(2)));
    expect(map.getSource(LABELS_ID).data.features).toHaveLength(2);
    rerender(m, 'https://example.com/zones.geojson');

    expect(map.getSource(LABELS_ID).data.features).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0].join(' ')).toMatch(/<\.geojson_layer id="zones">.*label_points.*URL/);
  });

  it('turned off, the labels source goes; turned on again, it comes back', () => {
    const map = register();
    const m = mountLayer(collection(zones(3)));

    rerender(m, collection(zones(3)), { labelPoints: undefined });
    expect(map.getSource(LABELS_ID)).toBeUndefined();

    rerender(m, collection(zones(4)), { labelPoints: true });
    expect(map.getSource(LABELS_ID).serialize().data.features).toHaveLength(4);
  });

  it('turned off while a symbol layer still draws it: the source stays, with its last points, until that layer goes', () => {
    const map = register();
    const m = mountLayer(collection(zones(3)));
    const names = mountNames();

    rerender(m, collection(zones(5)), { labelPoints: undefined });
    expect(map.getSource(LABELS_ID).serialize().data.features).toHaveLength(3);

    names.destroy();
    expect(map.getSource(LABELS_ID)).toBeUndefined();
  });

  it('the layer removed takes its labels source with it', () => {
    const map = register();
    const m = mountLayer(collection(zones(3)));

    m.destroy();

    expect(map.getSource(LABELS_ID)).toBeUndefined();
    expect(map.getSource(SOURCE_ID)).toBeUndefined();
  });

  it('waits for the map, as the layer does', () => {
    mountLayer(collection(zones(2)));

    const map = register();

    expect(map.getSource(LABELS_ID).serialize().data.features).toHaveLength(2);
  });
});
