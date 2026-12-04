/**
 * `<.map follow={{layer_id, feature_id}}>`: the camera follows a point
 * feature of a `<.geojson_layer>` (#172), with the rules of following a
 * marker (#139, follow-camera.test.ts).
 *
 * - The map's config carries `{layerId, featureId}`; a string is a marker's
 *   id, as before.
 * - The camera keeps the point at the centre where MapLibre shows it: a
 *   write reaches the screen once MapLibre's worker is done with it and the
 *   source's tiles have loaded again, which a `sourcedata` event of the
 *   source tells. Until then the camera stays on the point as shown, so the
 *   point stays at the centre while each frame of a move with `transition`
 *   is drawn.
 * - The user's zoom, rotation and pitch keep following, a drag ends it, a
 *   camera command with a centre ends it; `map:follow_ended` then gives
 *   `layerId` and `featureId`. The camera glides onto a point on screen and
 *   jumps to one off screen or under reduced motion.
 * - A feature not in the data yet, or not a Point, is followed once it is
 *   one; one that leaves the data, or a layer that is removed, leaves the
 *   camera where it is, until it comes back. A layer with `generate_id`, or
 *   an id that is no geojson layer's, follows nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { CircleLayerHook, GeoJSONLayerHook, MapHook, MarkerHook } from '../js/maplibrex/hooks';
import { type FrameClock, renderMap, stubReducedMotion, useFrameClock } from './frame-clock';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';
import { type FakeMap, type StyleSpec, useCameraStopOf5, useCameraUpdateOf5 } from './mocks/maplibre-gl';

const STYLE: StyleSpec = { version: 8, sources: {}, layers: [] };
const FLEET = 'fleet';

/** A degree away from the centre: off screen at zoom 10. */
const FAR: [number, number] = [1, 0];
/** Near the centre: on screen at zoom 10. */
const NEAR: [number, number] = [0.01, 0.01];

type Feature = { type: 'Feature'; id?: unknown; geometry: any; properties: Record<string, unknown> };

const vehicle = (id: unknown, [x, y]: [number, number], properties: Record<string, unknown> = {}): Feature => ({
  type: 'Feature',
  ...(id === undefined ? {} : { id }),
  geometry: { type: 'Point', coordinates: [x, y] },
  properties
});
const road = (id: string): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'LineString', coordinates: [[1, 0], [2, 0]] },
  properties: {}
});
const collection = (features: Feature[]) => ({ type: 'FeatureCollection', features });

/** What `follow={{layer_id, feature_id}}` renders into the map's config. */
const feature = (featureId: string | number, layerId = FLEET) => ({ layerId, featureId });

function mapConfig(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'map',
    center: [0, 0],
    zoom: 10,
    style: STYLE,
    bearing: 0,
    pitch: 0,
    interactive: true,
    attributionControl: true,
    ...extra
  };
}

function layerConfig(id: string, options: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    mapId: 'map',
    source: { type: 'geojson', generateId: false, ...source },
    layer: { id, type: 'circle', source: `${id}-source`, paint: {}, layout: {} },
    beforeId: null,
    ...options
  };
}

/** A marker on the map "map". */
const truck = {
  id: 'truck',
  mapId: 'map',
  lngLat: FAR,
  color: '#3FB1CE',
  scale: 1,
  rotation: 0,
  draggable: false,
  pitchAlignment: 'auto',
  rotationAlignment: 'auto',
  transition: null
};

let clock: FrameClock;
let motion: ReturnType<typeof stubReducedMotion>;
let warn: ReturnType<typeof vi.spyOn>;
const mounted: MountedHook[] = [];

/** What the library warned about in the console, as the lines it logged. */
const warnings = () => warn.mock.calls.map((args: unknown[]) => args.map(String).join(' '));

function track(m: MountedHook): MountedHook {
  const destroy = m.destroy;
  let destroyed = false;
  m.destroy = () => {
    if (destroyed) return;
    destroyed = true;
    destroy();
  };
  mounted.push(m);
  return m;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  clock = useFrameClock(0);
  motion = stubReducedMotion(false);
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  mounted.splice(0).reverse().forEach((m) => m.destroy());
  resetEnvironment();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mountMap(extra: Record<string, unknown> = {}): { m: MountedHook; map: FakeMap } {
  const m = track(mountHook(MapHook, mapConfig(extra)));
  return { m, map: MapManager.get('map') as unknown as FakeMap };
}

interface LayerOptions {
  id?: string;
  options?: Record<string, unknown>;
  source?: Record<string, unknown>;
}

/**
 * Mount a geojson layer with `features`. MapLibre's worker takes each write
 * of its source: the source is busy from then until `settle()`.
 */
function mountLayer(features: Feature[], { id = FLEET, options = {}, source = {} }: LayerOptions = {}): MountedHook {
  const m = track(
    mountHook(GeoJSONLayerHook, layerConfig(id, options, source), '', {
      attributes: { 'data-geojson': JSON.stringify(collection(features)) }
    })
  );
  const map = MapManager.get('map') as unknown as FakeMap | undefined;
  const added = map?.getSource(`${id}-source`);
  if (added) slowWorker(added);
  return m;
}

function slowWorker(source: any): void {
  for (const method of ['setData', 'updateData'] as const) {
    const write = source[method];
    source[method] = vi.fn((data: unknown) => {
      source.workerBusy = true;
      return write(data);
    });
  }
}

function rerenderLayer(m: MountedHook, features: Feature[], { id = FLEET, options = {}, source = {} }: LayerOptions = {}): void {
  m.update(layerConfig(id, options, source), (el) => el.setAttribute('data-geojson', JSON.stringify(collection(features))));
}

/** MapLibre is done with the layer's source: its worker idle and its tiles loaded, as the source's last `sourcedata` says. */
function settle(map: FakeMap, id = FLEET): void {
  const sourceId = `${id}-source`;
  const source = map.getSource(sourceId);
  if (source) source.workerBusy = false;
  map.emit('sourcedata', { type: 'sourcedata', sourceId, dataType: 'source', isSourceLoaded: true, tile: {} });
}

/**
 * MapLibre takes the last write of the layer's source as maplibre-gl 5 and
 * 6 do (`GeoJSONSource._dispatchWorkerUpdate`): its worker done, the source
 * fires `metadata`, then `content`, on which the tiles that hold the
 * changed features start reloading; each of them fires once it has
 * loaded. `between` runs after each event before the last tile's.
 */
function mapLibreDrawsTheWrite(map: FakeMap, between: () => void, id = FLEET): void {
  const sourceId = `${id}-source`;
  const event = (extra: Record<string, unknown>) => map.emit('sourcedata', { type: 'sourcedata', sourceId, dataType: 'source', ...extra });
  map.getSource(sourceId).workerBusy = false;
  event({ sourceDataType: 'metadata', isSourceLoaded: true });
  between();
  map.setTilesLoading(true);
  event({ sourceDataType: 'content', isSourceLoaded: false });
  between();
  event({ tile: {}, isSourceLoaded: false });
  between();
  map.setTilesLoading(false);
  event({ tile: {}, isSourceLoaded: true });
}

/** Where the layer's source holds the feature `featureId`. */
function written(map: FakeMap, featureId: unknown, id = FLEET): [number, number] {
  return map.getSource(`${id}-source`).data.features.find((f: Feature) => f.id === featureId).geometry.coordinates;
}

/** A frame of the page at `at`: the frame loop, then MapLibre's render and the task after it (#181). */
function frame(map: FakeMap, at: number): void {
  clock.frame(at);
  renderMap(map);
}

const endings = (m: MountedHook) =>
  (m.hook.pushEvent as ReturnType<typeof vi.fn>).mock.calls.filter(([event]) => event === 'map:follow_ended').map(([, payload]) => payload);

const cameraUpdate = (map: FakeMap) => map._camera?.transformCameraUpdate ?? null;

/**
 * A touch event on the map's canvas, with `count` fingers on it: the first
 * at `at` (client pixels), the others 50 pixels apart.
 */
function touch(map: FakeMap, type: string, count: number, at: [number, number] = [100, 100]): Event {
  const event = new Event(type, { bubbles: true });
  const canvas = map.getCanvas();
  const touches = Array.from({ length: count }, (_, i) => ({ target: canvas, identifier: i, clientX: at[0] + 50 * i, clientY: at[1] }));
  Object.defineProperty(event, 'touches', { value: touches });
  canvas.dispatchEvent(event);
  return event;
}

describe('following a feature of a layer', () => {
  it('jumps to a point off screen once MapLibre shows it, then keeps it at the centre as MapLibre shows each frame of its move', () => {
    const { m, map } = mountMap({ follow: feature('v1') });
    const layer = mountLayer([vehicle('v1', FAR), vehicle('v2', [5, 5])], { options: { transition: 1000 } });
    expect(map.center).toEqual([0, 0]);
    settle(map);
    expect(map.center).toEqual(FAR);

    rerenderLayer(layer, [vehicle('v1', [1.04, 0]), vehicle('v2', [5, 5])], { options: { transition: 1000 } });
    settle(map);
    let shown = FAR;
    for (const at of [250, 500, 750, 1000]) {
      frame(map, at);
      // Written, and not drawn yet: the camera stays on the point as MapLibre shows it.
      expect(written(map, 'v1')).not.toEqual(shown);
      expect(map.center).toEqual(shown);
      settle(map);
      shown = written(map, 'v1');
      expect(map.center).toEqual(shown);
    }
    expect(map.center).toEqual([1.04, 0]);
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(map.easeTo).not.toHaveBeenCalled();
    expect(endings(m)).toEqual([]);
  });

  it('waits for the tiles of the source too', () => {
    const { map } = mountMap({ follow: feature('v1') });
    const layer = mountLayer([vehicle('v1', FAR)]);
    settle(map);

    rerenderLayer(layer, [vehicle('v1', [2, 0])]);
    map.getSource(`${FLEET}-source`).workerBusy = false;
    map.setTilesLoading(true);
    map.emit('sourcedata', { type: 'sourcedata', sourceId: `${FLEET}-source`, dataType: 'source', sourceDataType: 'content' });
    expect(map.center).toEqual(FAR);

    map.setTilesLoading(false);
    settle(map);
    expect(map.center).toEqual([2, 0]);
  });

  it('stays on the point MapLibre shows through the events MapLibre fires before it reloads the tiles of a write', () => {
    const { map } = mountMap({ follow: feature('v1') });
    const layer = mountLayer([vehicle('v1', FAR)]);
    settle(map);

    rerenderLayer(layer, [vehicle('v1', [2, 0])]);
    mapLibreDrawsTheWrite(map, () => expect(map.center).toEqual(FAR));
    expect(map.center).toEqual([2, 0]);
  });

  it('glides onto a point on screen over half a second, then stops asking for frames', () => {
    const { map } = mountMap({ follow: feature('v1') });
    mountLayer([vehicle('v1', NEAR)]);
    settle(map);
    expect(map.center).toEqual([0, 0]);

    clock.frame(250);
    expect(map.center[0]).toBeCloseTo(0.005, 6);
    expect(map.center[1]).toBeCloseTo(0.005, 6);
    clock.frame(500);
    expect(map.center).toEqual(NEAR);
    expect(clock.pending()).toBe(0);
  });

  it('keeps the zoom, bearing and pitch', () => {
    const { map } = mountMap({ follow: feature('v1'), zoom: 12, bearing: 30, pitch: 40 });
    const layer = mountLayer([vehicle('v1', FAR)]);
    settle(map);
    rerenderLayer(layer, [vehicle('v1', [1.5, 0])]);
    settle(map);

    expect(map.center).toEqual([1.5, 0]);
    expect([map.zoom, map.bearing, map.pitch]).toEqual([12, 30, 40]);
  });

  it('finds a feature by a number id, and by promote_id', () => {
    const { m, map } = mountMap({ follow: feature(21) });
    mountLayer([vehicle(21, FAR)]);
    settle(map);
    expect(map.center).toEqual(FAR);

    mountLayer([vehicle(undefined, [-1, 0], { vid: 'V-7' })], { id: 'buses', source: { promoteId: 'vid' } });
    m.update(mapConfig({ follow: feature('V-7', 'buses') }));
    settle(map, 'buses');
    expect(map.center).toEqual([-1, 0]);
  });

  it('finds a feature by its id as the data has it: a string is not a number', () => {
    const { map } = mountMap({ follow: feature('21') });
    mountLayer([vehicle(21, FAR)]);
    settle(map);
    expect(map.center).toEqual([0, 0]);
  });
});

describe('a followed feature that is not in the layer', () => {
  it('is followed once it arrives', () => {
    const { map } = mountMap({ follow: feature('v1') });
    const layer = mountLayer([vehicle('v2', [5, 5])]);
    settle(map);
    expect(map.center).toEqual([0, 0]);
    expect(cameraUpdate(map)).toBeNull();

    layer.pushFromServer('layer:update_data', { layer_id: FLEET, update: [vehicle('v1', FAR)] });
    expect(map.center).toEqual([0, 0]);
    settle(map);
    expect(map.center).toEqual(FAR);
  });

  it('leaves the camera where it is once it leaves the data, and is followed again when it comes back', () => {
    const { m, map } = mountMap({ follow: feature('v1') });
    const layer = mountLayer([vehicle('v1', FAR), vehicle('v2', [5, 5])]);
    settle(map);

    layer.pushFromServer('layer:update_data', { layer_id: FLEET, remove: ['v1'] });
    settle(map);
    expect(map.center).toEqual(FAR);
    expect(cameraUpdate(map)).toBeNull();
    map.userMove({ zoom: 12, center: [1.2, 0] }, { handler: 'scrollZoom' });
    expect(map.center).toEqual([1.2, 0]);

    layer.pushFromServer('layer:update_data', { layer_id: FLEET, update: [vehicle('v1', [-1, 0])] });
    settle(map);
    expect(map.center).toEqual([-1, 0]);
    expect(endings(m)).toEqual([]);
  });

  it('leaves the camera where it is when the layer is removed, and is followed again when the layer comes back', () => {
    const { m, map } = mountMap({ follow: feature('v1') });
    const layer = mountLayer([vehicle('v1', FAR)]);
    settle(map);

    layer.destroy();
    expect(map.center).toEqual(FAR);
    expect(cameraUpdate(map)).toBeNull();

    mountLayer([vehicle('v1', [-1, 0])]);
    settle(map);
    expect(map.center).toEqual([-1, 0]);
    expect(endings(m)).toEqual([]);
  });

  it('is not followed while it is not a Point, and is once it is one', () => {
    const { map } = mountMap({ follow: feature('r') });
    const layer = mountLayer([road('r')]);
    settle(map);
    expect(map.center).toEqual([0, 0]);

    rerenderLayer(layer, [vehicle('r', FAR)]);
    settle(map);
    expect(map.center).toEqual(FAR);
  });

  it('is not followed in a layer with generate_id, whose ids follow the order of the data', () => {
    const { map } = mountMap({ follow: feature(0) });
    mountLayer([vehicle('v1', FAR)], { source: { generateId: true } });
    settle(map);
    expect(map.center).toEqual([0, 0]);
    expect(cameraUpdate(map)).toBeNull();
  });

  it('is not followed when no geojson layer has that id', () => {
    const { map } = mountMap({ follow: feature('v1', 'buses') });
    mountLayer([vehicle('v1', FAR)]);
    settle(map);
    expect(map.center).toEqual([0, 0]);
  });

  it('is followed where its data has it in a clustered layer, inside a cluster or not', () => {
    const { map } = mountMap({ follow: feature('v1') });
    const layer = mountLayer([vehicle('v1', FAR), vehicle('v2', [1.0001, 0])], {
      options: { transition: 1000 },
      source: { cluster: true }
    });
    settle(map);
    expect(map.center).toEqual(FAR);

    layer.pushFromServer('layer:update_data', { layer_id: FLEET, update: [vehicle('v1', [-1, 0])] });
    settle(map);
    expect(map.center).toEqual([-1, 0]);
  });
});

describe('a feature that can never be followed as its layer is', () => {
  /** The line the map logs for the feature `featureId` of the layer `layerId`, not followed for `reason`. */
  const notFollowed = (featureId: string | number, reason: string, layerId = FLEET) =>
    `[MaplibreX] Map "map" does not follow feature ${JSON.stringify(featureId)} of layer "${layerId}": ${reason}.`;

  it('is a feature of a layer with generate_id: the map says so once, and the camera stays where it is', () => {
    const { m, map } = mountMap({ follow: feature(0) });
    const layer = mountLayer([vehicle('v1', FAR)], { source: { generateId: true } });
    settle(map);
    rerenderLayer(layer, [vehicle('v1', [2, 0])], { source: { generateId: true } });
    settle(map);

    expect(warnings()).toEqual([
      notFollowed(
        0,
        'the layer has generate_id, which numbers the features in the order of the data, so that an id does not stay ' +
          'with its feature; give the features ids of their own (an "id", or promote_id)'
      )
    ]);
    expect(map.center).toEqual([0, 0]);
    expect(endings(m)).toEqual([]);
  });

  it('is a feature that is not a Point: the map says so once, and follows it once it is one', () => {
    const { map } = mountMap({ follow: feature('r') });
    const layer = mountLayer([road('r')]);
    settle(map);
    expect(warnings()).toEqual([notFollowed('r', 'the feature is a LineString, not a Point')]);

    rerenderLayer(layer, [vehicle('r', FAR)]);
    settle(map);
    expect(map.center).toEqual(FAR);
    expect(warnings()).toHaveLength(1);
  });

  it('is a feature of a layer whose data is a URL', () => {
    const { map } = mountMap({ follow: feature('v1') });
    track(
      mountHook(GeoJSONLayerHook, layerConfig(FLEET, {}, {}), '', {
        attributes: { 'data-geojson': JSON.stringify('https://example.com/fleet.geojson') }
      })
    );
    settle(map);

    expect(warnings()).toEqual([
      notFollowed('v1', 'its data is a URL, which the browser fetches: the library does not hold its features')
    ]);
    expect(map.center).toEqual([0, 0]);
  });

  it('is a feature of a layer whose features do not all have ids of their own', () => {
    const { map } = mountMap({ follow: feature('v1') });
    mountLayer([vehicle('v1', FAR), vehicle(undefined, [2, 0])]);
    settle(map);

    expect(warnings()).toEqual([
      notFollowed('v1', 'its data is not a FeatureCollection in which every feature has an id of its own (an "id", a string or a number)')
    ]);
    expect(map.center).toEqual([0, 0]);
  });

  it('is a feature of a layer that is not a <.geojson_layer>, mounted after the map or before following starts', () => {
    const { m, map } = mountMap({ follow: feature(1, 'buses') });
    map.addSource('buses-source', { type: 'geojson', data: collection([vehicle(1, FAR)]) });
    track(mountHook(CircleLayerHook, { id: 'buses', mapId: 'map', sourceId: 'buses-source', paint: {}, layout: {}, events: [] }));
    expect(warnings()).toEqual([]);
    // MapLibre fires `styledata` in the render after a layer is added.
    map.emit('styledata', { type: 'styledata', dataType: 'style' });

    const reason = '"buses" is not a <.geojson_layer>, and the camera follows the features of a <.geojson_layer> only';
    expect(warnings()).toEqual([notFollowed(1, reason, 'buses')]);

    m.update(mapConfig({ follow: feature(2, 'buses') }));
    expect(warnings()).toEqual([notFollowed(1, reason, 'buses'), notFollowed(2, reason, 'buses')]);
    expect(map.center).toEqual([0, 0]);
  });

  it('says once per target, also when the LiveView follows it again', () => {
    const { m, map } = mountMap({ follow: feature('r') });
    mountLayer([road('r')]);
    settle(map);
    m.update(mapConfig({ follow: null }));
    m.update(mapConfig({ follow: feature('r') }));
    map.emit('styledata', { type: 'styledata', dataType: 'style' });

    expect(warnings()).toHaveLength(1);
  });

  it('says nothing of a feature, or a layer, that is not there yet: it may come', () => {
    const { m, map } = mountMap({ follow: feature('v9') });
    mountLayer([vehicle('v1', FAR)]);
    settle(map);
    m.update(mapConfig({ follow: feature('v1', 'buses') }));
    map.emit('styledata', { type: 'styledata', dataType: 'style' });

    expect(warnings()).toEqual([]);
  });
});

describe('ending the follow of a feature', () => {
  it('a drag ends it, and map:follow_ended gives the layer and the feature', () => {
    const { m, map } = mountMap({ follow: feature(21) });
    mountLayer([vehicle(21, FAR)]);
    settle(map);

    map.userMove({ center: [5, 5] }, { handler: 'dragPan' });

    expect(map.center).toEqual([5, 5]);
    expect(endings(m)).toEqual([{ mapId: 'map', layerId: FLEET, featureId: 21, reason: 'user' }]);
    expect(cameraUpdate(map)).toBeNull();
  });

  it('a camera command with a centre ends it, with reason "command"', () => {
    const { m, map } = mountMap({ follow: feature('v1') });
    mountLayer([vehicle('v1', FAR)]);
    settle(map);

    m.pushFromServer('map:fly_to', { center: [8, 8] });

    expect(map.center).toEqual([8, 8]);
    expect(endings(m)).toEqual([{ mapId: 'map', layerId: FLEET, featureId: 'v1', reason: 'command' }]);
  });

  it('a wheel zoom, a rotation or a pitch keep it, with the point at the centre', () => {
    const { m, map } = mountMap({ follow: feature('v1') });
    mountLayer([vehicle('v1', FAR)]);
    settle(map);

    map.userMove({ zoom: 12, center: [1.5, 0] }, { handler: 'scrollZoom' });
    map.userMove({ bearing: 30, pitch: 20, center: [1.5, 0] }, { handler: 'dragRotate' });

    expect(map.center).toEqual(FAR);
    expect([map.zoom, map.bearing, map.pitch]).toEqual([12, 30, 20]);
    expect(endings(m)).toEqual([]);
  });

  it('a pinch keeps it while the point moves on maplibre-gl 5, whose camera methods reset the gesture handlers (#193)', () => {
    const { m, map } = mountMap({ follow: feature('v1') });
    useCameraUpdateOf5(map);
    useCameraStopOf5(map);
    const layer = mountLayer([vehicle('v1', FAR)]);
    settle(map);
    expect(map.center).toEqual(FAR);

    // MapLibre shows the point where it went before the fingers have moved
    // far enough to zoom: the camera leaves the map to them.
    const fingers = touch(map, 'touchstart', 2);
    rerenderLayer(layer, [vehicle('v1', [1.5, 0])]);
    settle(map);
    touch(map, 'touchmove', 2, [60, 100]);
    map.userMove({ zoom: 12, bearing: 10, center: [1.2, 0.2] }, { handler: 'touchZoomRotate', originalEvent: fingers });
    expect([map.zoom, map.bearing]).toEqual([12, 10]);
    expect(map.center).toEqual([1.5, 0]);

    touch(map, 'touchend', 0, [60, 100]);
    rerenderLayer(layer, [vehicle('v1', [2, 0])]);
    settle(map);
    expect(map.center).toEqual([2, 0]);
    expect(endings(m)).toEqual([]);
  });

  it('stays ended when the LiveView renders the same follow again, and starts again when it changes', () => {
    const { m, map } = mountMap({ follow: feature('v1') });
    mountLayer([vehicle('v1', FAR)]);
    settle(map);
    map.userMove({ center: [5, 5] }, { handler: 'dragPan' });

    m.update(mapConfig({ follow: feature('v1'), zoom: 11 }));
    expect(map.center).toEqual([5, 5]);

    m.update(mapConfig({ follow: null, zoom: 11 }));
    m.update(mapConfig({ follow: feature('v1'), zoom: 11 }));
    expect(map.center).toEqual(FAR);
    expect(endings(m)).toHaveLength(1);
  });
});

describe('the LiveView changing follow', () => {
  it('from a marker to a feature, to another feature, to a feature of another layer, and back to the marker, pushing nothing', () => {
    const { m, map } = mountMap({ follow: 'truck' });
    track(mountHook(MarkerHook, truck));
    const fleet = mountLayer([vehicle('v1', [-1, 0]), vehicle('v2', [0, 1])]);
    mountLayer([vehicle('b1', [0, -1])], { id: 'buses' });
    settle(map);
    settle(map, 'buses');
    expect(map.center).toEqual(FAR);

    m.update(mapConfig({ follow: feature('v1') }));
    expect(map.center).toEqual([-1, 0]);

    m.update(mapConfig({ follow: feature('v2') }));
    expect(map.center).toEqual([0, 1]);
    rerenderLayer(fleet, [vehicle('v1', [-2, 0]), vehicle('v2', [0, 1])]);
    settle(map);
    expect(map.center).toEqual([0, 1]);

    m.update(mapConfig({ follow: feature('b1', 'buses') }));
    expect(map.center).toEqual([0, -1]);

    m.update(mapConfig({ follow: 'truck' }));
    expect(map.center).toEqual(FAR);
    expect(endings(m)).toEqual([]);
  });

  it('to none: the camera stays where it is, without its camera update function, and nothing is pushed', () => {
    const { m, map } = mountMap({ follow: feature('v1') });
    const layer = mountLayer([vehicle('v1', FAR)]);
    settle(map);

    m.update(mapConfig({ follow: null }));
    rerenderLayer(layer, [vehicle('v1', [2, 0])]);
    settle(map);

    expect(map.center).toEqual(FAR);
    expect(cameraUpdate(map)).toBeNull();
    map.userMove({ center: [5, 5] }, { handler: 'dragPan' });
    expect(endings(m)).toEqual([]);
  });
});

describe('under reduced motion', () => {
  it('jumps onto a point on screen instead of gliding', () => {
    motion.set(true);
    const { map } = mountMap({ follow: feature('v1') });
    mountLayer([vehicle('v1', NEAR)]);
    settle(map);

    expect(map.center).toEqual(NEAR);
    expect(clock.pending()).toBe(0);
  });
});

describe('the camera update function', () => {
  it('is set as maplibre-gl 5 takes it, on its property', () => {
    const { m, map } = mountMap({ follow: feature('v1') });
    useCameraUpdateOf5(map);
    mountLayer([vehicle('v1', FAR)]);
    settle(map);

    map.userMove({ zoom: 12, center: [1.5, 0] }, { handler: 'scrollZoom' });
    expect(map.center).toEqual(FAR);

    m.update(mapConfig({ follow: null }));
    expect(map.transformCameraUpdate).toBeNull();
  });
});

describe('hover on a followed layer (#171)', () => {
  /** The pointer rests at the centre of the canvas, where the camera keeps the followed point. */
  const pointerRests = (map: FakeMap) =>
    map.emit('mousemove', { type: 'mousemove', point: { x: 400, y: 300 }, originalEvent: { timeStamp: 1e9 } });
  const v1 = (at: [number, number]) => vehicle(undefined, at, { vid: 'V-1' });
  const byVid = { source: { promoteId: 'vid' } };
  const hovering = { ...byVid, options: { hover: true } };

  /** The `feature_id` of each `maplibrex:feature_hovered` the window heard. */
  let heard: unknown[];
  const onHovered = (event: Event) => heard.push((event as CustomEvent).detail.feature_id);
  /** Where the tiles of the source hold V-1: MapLibre draws it there, wherever the camera is. */
  let tiles: [number, number];

  beforeEach(() => {
    heard = [];
    window.addEventListener('maplibrex:feature_hovered', onHovered);
  });

  afterEach(() => window.removeEventListener('maplibrex:feature_hovered', onHovered));

  /** Layer `layerId` draws V-1 under the pointer while the camera is on V-1 as the tiles hold it. */
  function drawnUnderPointer(map: FakeMap, layerId: string): void {
    map.drawFeatures(layerId, () =>
      tiles[0] === map.center[0] && tiles[1] === map.center[1] ? [{ type: 'Feature', properties: { vid: 'V-1' }, geometry: null }] : []
    );
  }

  /**
   * MapLibre takes the last write of the source as maplibre-gl 5 and 6 do
   * (see `mapLibreDrawsTheWrite`): `metadata`; `content`, on which the
   * tiles take the write, the one under the pointer first; a tile, still
   * loading the others; the last tile, the source settled, on which the
   * follow camera moves. `between` runs after each event but the last.
   */
  function drawsTheWrite(map: FakeMap, between: () => void = () => {}): void {
    const sourceId = `${FLEET}-source`;
    const event = (extra: Record<string, unknown>) => map.emit('sourcedata', { type: 'sourcedata', sourceId, dataType: 'source', ...extra });
    map.getSource(sourceId).workerBusy = false;
    event({ sourceDataType: 'metadata', isSourceLoaded: true });
    between();
    map.setTilesLoading(true);
    tiles = map.getSource(sourceId).data.features[0].geometry.coordinates;
    event({ sourceDataType: 'content', isSourceLoaded: false });
    between();
    event({ tile: {}, isSourceLoaded: false });
    between();
    map.setTilesLoading(false);
    event({ tile: {}, isSourceLoaded: true });
  }

  it('the pointer resting on the followed point keeps it lit as MapLibre draws each write: no null in between', async () => {
    const { map } = mountMap({ follow: feature('V-1') });
    const layer = mountLayer([v1(FAR)], hovering);
    tiles = FAR;
    drawnUnderPointer(map, FLEET);
    settle(map);
    pointerRests(map);
    expect(heard).toEqual(['V-1']);

    for (const x of [1.5, 2, 2.5]) {
      rerenderLayer(layer, [v1([x, 0])], hovering);
      drawsTheWrite(map);
      await Promise.resolve();
      expect(map.center).toEqual([x, 0]);
    }

    expect(heard).toEqual(['V-1']);
    expect(map.getFeatureState({ source: `${FLEET}-source`, id: 'V-1' })).toEqual({ hover: true });
  });

  it('a layer whose listeners come before the camera’s, hovering the followed point: no null either', async () => {
    const { map } = mountMap({ follow: feature('V-1') });
    // Mounted before the layer that owns the source: its listeners go on the map before the camera's.
    track(mountHook(CircleLayerHook, { id: 'rings', mapId: 'map', sourceId: `${FLEET}-source`, paint: {}, layout: {}, hover: true }));
    const layer = mountLayer([v1(FAR)], byVid);
    tiles = FAR;
    drawnUnderPointer(map, 'rings');
    settle(map);
    pointerRests(map);
    expect(heard).toEqual(['V-1']);

    for (const x of [1.5, 2, 2.5]) {
      rerenderLayer(layer, [v1([x, 0])], byVid);
      drawsTheWrite(map);
      await Promise.resolve();
    }

    expect(heard).toEqual(['V-1']);
  });

  it('not followed: the point leaving the still pointer ends the hover once MapLibre has drawn the write, not before', async () => {
    const { map } = mountMap({ center: FAR });
    const layer = mountLayer([v1(FAR)], hovering);
    tiles = FAR;
    drawnUnderPointer(map, FLEET);
    settle(map);
    pointerRests(map);

    rerenderLayer(layer, [v1([1.5, 0])], hovering);
    drawsTheWrite(map, () => expect(heard).toEqual(['V-1']));
    await Promise.resolve();

    expect(heard).toEqual(['V-1', null]);
    expect(map.getFeatureState({ source: `${FLEET}-source`, id: 'V-1' })).toEqual({});
  });
});
