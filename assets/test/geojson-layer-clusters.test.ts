/**
 * Acting on a cluster of a `<.geojson_layer cluster>` (#178).
 *
 * - The click payload of a cluster, `layer:feature_clicked`, gains two
 *   top-level keys, `cluster_id` and `point_count`; any other click is
 *   pushed as before, key for key. On both click paths: MapLibre's layer
 *   listener, and the `PointerTarget` of a layer with `hitWidth` (#173).
 * - `clusterExpandOnClick` in `data-config`: a click on a cluster moves
 *   the camera, in the browser, to the cluster at the zoom MapLibre says
 *   it breaks apart (`getClusterExpansionZoom`), with `easeTo`, which
 *   MapLibre makes a jump under reduced motion.
 *
 * The mock answers the cluster methods as maplibre-gl 6.5.0 does, or 5.15.0
 * with `useClustersOf5` (see mocks/maplibre-gl.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import { type FakeMap, useClustersOf5 } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const point = (id: number, lng: number) => ({
  type: 'Feature',
  id,
  properties: { name: `P${id}` },
  geometry: { type: 'Point', coordinates: [lng, 40.4] }
});
const DATA = { type: 'FeatureCollection', features: [point(1, -3.7), point(2, -3.6), point(3, -3.5)] };

/** The config of the clustered layer `places`, with `extra` over it. */
const config = (extra: Record<string, unknown> = {}, source: Record<string, unknown> = {}) => ({
  id: 'places',
  mapId: 'map',
  source: { type: 'geojson', generateId: false, cluster: true, clusterMaxZoom: 14, clusterRadius: 50, data: DATA, ...source },
  layer: { id: 'places', type: 'circle', source: 'places-source', paint: {}, layout: {} },
  beforeId: null,
  ...extra
});

/** A click event at `x`, `y` on the canvas, as MapLibre gives it to the map's listeners. */
const pointerEvent = (type: string, x: number, y = 0) => ({
  type,
  point: { x, y },
  lngLat: { lng: x / 10, lat: y / 10, toArray: () => [x / 10, y / 10] },
  originalEvent: { type }
});

/** The events `m` pushed, as the server gets them: JSON. */
const pushed = (m: MountedHook) => JSON.parse(JSON.stringify((m.hook.pushEvent as ReturnType<typeof vi.fn>).mock.calls));

/** Let the promises settle: MapLibre's answers come from its worker. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The map, the layer `places` mounted on it with `extra`, and its cluster 101 of the three points, drawn under any point. */
function setUp(extra: Record<string, unknown> = {}, source: Record<string, unknown> = {}, of5 = false) {
  const map = registerMap('map');
  if (of5) useClustersOf5(map);
  const m = mountHook(GeoJSONLayerHook, config(extra, source));
  map.defineCluster('places-source', 101, { position: [-3.6, 40.4], expansionZoom: 9, leaves: [0, 1, 2] });
  const cluster = map.clusterFeature('places-source', 101);
  map.drawFeatures('places', [cluster]);
  // `layer:source_loaded`, pushed as the source is added, is not what these tests watch.
  (m.hook.pushEvent as ReturnType<typeof vi.fn>).mockClear();
  return { map, m, cluster, source: map.getSource('places-source') };
}

/** A click on the feature `feature` through MapLibre's layer listener of `places`. */
const clickOn = (map: FakeMap, feature: unknown) =>
  map.emit('click', 'places', { ...pointerEvent('click', 8), features: [feature] });

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('the click payload of a cluster (#178)', () => {
  it('gains cluster_id and point_count, top level, beside the keys it had', () => {
    const { map, m, cluster } = setUp();

    clickOn(map, cluster);

    expect(pushed(m)).toEqual([
      [
        'layer:feature_clicked',
        {
          layer_id: 'places',
          layerId: 'places',
          feature: cluster,
          lngLat: [0.8, 0],
          point: [8, 0],
          cluster_id: 101,
          point_count: 3
        }
      ]
    ]);
  });

  it('of a single point is the payload of 0.6.3, key for key', () => {
    const { map, m } = setUp();

    clickOn(map, point(2, -3.6));

    const [[event, payload]] = pushed(m);
    expect(event).toBe('layer:feature_clicked');
    expect(Object.keys(payload)).toEqual(['layer_id', 'layerId', 'feature', 'lngLat', 'point']);
    expect(payload.feature).toEqual(point(2, -3.6));
  });

  it('takes the keys from the first feature, the one the payload carries', () => {
    const { map, m, cluster } = setUp();

    map.emit('click', 'places', { ...pointerEvent('click', 8), features: [point(2, -3.6), cluster] });

    expect(Object.keys(pushed(m)[0][1])).not.toContain('cluster_id');
  });

  it('is the same through the hit width of the layer (#173)', () => {
    const plain = setUp();
    clickOn(plain.map, plain.cluster);
    const expected = pushed(plain.m);
    plain.m.destroy();
    resetEnvironment();

    const { map, m } = setUp({ hitWidth: 12 });
    map.emit('click', pointerEvent('click', 8));

    expect(pushed(m)).toEqual(expected);
  });

  it('with promote_id: the cluster still has its cluster_id as its id', () => {
    const { map, m } = setUp({}, { promoteId: 'name' });

    // As MapLibre reports it: the cluster has no `name`, and its id is its cluster_id.
    const [reported] = map.queryRenderedFeatures([8, 0], { layers: ['places'] });
    clickOn(map, reported);

    expect(pushed(m)[0][1]).toMatchObject({ cluster_id: 101, point_count: 3, feature: { id: 101 } });
  });
});

describe('cluster_expand_on_click (#178)', () => {
  const EXPAND = { clusterExpandOnClick: true };

  it('moves the camera to the cluster at its expansion zoom, eased, with no push', async () => {
    const { map, m, cluster, source } = setUp({ ...EXPAND, events: [] });

    clickOn(map, cluster);
    expect(map.easeTo).not.toHaveBeenCalled();
    await settle();

    expect(source.getClusterExpansionZoom).toHaveBeenCalledWith(101);
    expect(map.easeTo).toHaveBeenCalledTimes(1);
    // Not essential: MapLibre makes it a jump under reduced motion, as for the map's commands.
    expect(map.easeTo).toHaveBeenCalledWith({ center: [-3.6, 40.4], zoom: 9 });
    expect(m.hook.pushEvent).not.toHaveBeenCalled();
  });

  it('listens for clicks for it alone, and only while it is on', () => {
    const { map, m } = setUp({ ...EXPAND, events: [] });
    expect(map.listenerCount('click', 'places')).toBe(1);

    m.update(config({ events: [] }));
    expect(map.listenerCount('click', 'places')).toBe(0);

    m.update(config({ ...EXPAND, events: [] }));
    expect(map.listenerCount('click', 'places')).toBe(1);
  });

  it('pushes layer:feature_clicked as well when the layer asks for it', async () => {
    const { map, m, cluster } = setUp({ ...EXPAND, events: ['layer:feature_clicked'] });

    clickOn(map, cluster);
    await settle();

    expect(pushed(m).map(([event]: [string]) => event)).toEqual(['layer:feature_clicked']);
    expect(map.easeTo).toHaveBeenCalledTimes(1);
  });

  it('a click on a single point does nothing new', async () => {
    const { map, source } = setUp({ ...EXPAND, events: [] });

    clickOn(map, point(2, -3.6));
    await settle();

    expect(source.getClusterExpansionZoom).not.toHaveBeenCalled();
    expect(map.easeTo).not.toHaveBeenCalled();
  });

  it('works through the hit width of the layer (#173)', async () => {
    const { map } = setUp({ ...EXPAND, events: [], hitWidth: 12 });

    map.emit('click', pointerEvent('click', 8));
    await settle();

    expect(map.easeTo).toHaveBeenCalledWith({ center: [-3.6, 40.4], zoom: 9 });
  });

  it('shows no cursor of its own: the cursor is as the events and `cursor` give it', () => {
    const { map } = setUp({ ...EXPAND, events: [] });

    map.emit('mouseenter', 'places', { ...pointerEvent('mouseenter', 8), features: [map.clusterFeature('places-source', 101)] });

    expect(map.getCanvas().style.cursor).toBe('');
  });

  it.each([
    ['maplibre-gl 6', false],
    ['maplibre-gl 5', true]
  ])('on %s, a cluster MapLibre no longer has moves nothing, and nothing throws', async (_major, of5) => {
    const { map, cluster } = setUp({ ...EXPAND, events: [] }, {}, of5);
    // New data clusters the points again, and MapLibre has no cluster 101 any more: on 6 it
    // answers a zoom worked out from the id all the same, and refuses its children; on 5 it
    // refuses both.
    map.getSource('places-source').setData(DATA);

    clickOn(map, cluster);
    await settle();

    expect(map.easeTo).not.toHaveBeenCalled();
  });

  it.each([
    ['the layer is removed', ({ m }: Setup) => m.destroy()],
    ['the expansion is turned off', ({ m }: Setup) => m.update(config({ events: [] }))],
    ['the source is replaced', ({ m }: Setup) => m.update(config({ ...EXPAND, events: [] }, { clusterProperties: { sum: ['+', 1] } }))],
    ['the style changes', ({ map }: Setup) => changeStyle(map as never, { version: 8, sources: {}, layers: [] })],
    ['a style is loading', ({ map }: Setup) => changeStyle(map as never, 'https://example.com/style.json')],
    [
      'the map is rendered again under its id',
      ({ map }: Setup) => {
        MapManager.unregister('map', map as never);
        map.remove();
        registerMap('map');
      }
    ]
  ])('drops the answer when, before it comes, %s', async (_what, meanwhile) => {
    const setup = setUp({ ...EXPAND, events: [] });

    clickOn(setup.map, setup.cluster);
    meanwhile(setup);
    await settle();

    expect(setup.map.easeTo).not.toHaveBeenCalled();
  });

  it('a layer without cluster does not expand, even when given the key by hand', async () => {
    const map = registerMap('map');
    mountHook(GeoJSONLayerHook, config({ ...EXPAND, events: [] }, { cluster: false }));
    map.drawFeatures('places', [{ ...point(1, -3.7), properties: { cluster: true, cluster_id: 5, point_count: 2 } }]);

    expect(map.listenerCount('click', 'places')).toBe(0);
  });
});

type Setup = ReturnType<typeof setUp>;
