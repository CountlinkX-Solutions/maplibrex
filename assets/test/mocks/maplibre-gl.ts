/**
 * Hand-written stand-in for `maplibre-gl`, aliased in by vitest.config.ts.
 *
 * It models only what the hooks touch: listener bookkeeping per event type
 * (and per layer id), source/layer registries, control placement inside the
 * map container, the camera (its methods are spies that move it and fire
 * MapLibre's move events) with its zoom and pitch limits and max bounds, the
 * interaction handlers, the attribution control and spies for the style
 * commands. Tests drive it with `emit()`, `userMove()` and the lifecycle
 * controls on `FakeMap`.
 *
 * Where layer and source lifecycle bugs live, `FakeMap` follows maplibre-gl
 * 6.5.0 (`src/ui/map.ts`, `src/style/style.ts`), including its error messages:
 *
 * - "Style document loaded" is separate from "fully loaded". Until the style
 *   document has loaded, style changes throw "Style is not done loading.".
 *   Once it has, they are accepted even while `isStyleLoaded()` and
 *   `loaded()` are false because tiles are loading (`setTilesLoading`).
 * - `load` fires once per map, when the style and its tiles have loaded.
 * - Refusals either throw or fire an `error` event (logged to the console when
 *   nothing listens), exactly where MapLibre does.
 * - A diffing `setStyle` applies maplibre-gl-style-spec's operations one at a
 *   time, in their order, so listeners can run while it is half done.
 * - A diffing `setStyle` with a style URL fetches it first: the current style
 *   stays until the test delivers the response (`respondToStyleRequest`).
 *   As in MapLibre, a later `setStyle` aborts the request, but once one has
 *   been aborted MapLibre loses track of the next one, so requests made in
 *   separate tasks can all be answered, in any order (`abortStyleRequest`).
 * - `transformStyle` gets the current and the new style on the diff and
 *   rebuild paths, and the map takes what it returns.
 * - A custom layer becomes a style layer of its own, whose `onAdd` and
 *   `onRemove` get the map's WebGL context (`gl`, see mocks/webgl.ts). The
 *   style diff never sees it; a style rebuilt from scratch and `remove()`
 *   drop it without calling its `onRemove`. `renderFrame()` draws it:
 *   `prerender`, then `render`, with the arguments MapLibre 5 and 6 pass.
 * - `renderFrame()` throws MapLibre's render-loop `TypeError` while terrain
 *   is on and a style rebuilt from scratch is still loading (#51, #78).
 * - Images (#123): `addImage` and its siblings keep the style's `images`; a
 *   style rebuilt from scratch and `remove()` drop them, a style diffed in
 *   keeps them. `loadImage` waits for the test (`respondToImageRequest`),
 *   and `requestImages()` is what a tile's symbols get, a missing image
 *   warned about as maplibre-gl 6 warns.
 * - On a globe the camera works as MapLibre's (#74): a centre given without
 *   a zoom changes the zoom by the latitude, and a new zoom limit leaves a
 *   "globe" map's zoom past it until the next camera change.
 * - Every camera change goes through the map's camera update function, as
 *   in maplibre-gl 6 (`setTransformCameraUpdate`, `Camera.applyUpdatedTransform`),
 *   which can override the centre, zoom, bearing and pitch (#139);
 *   `useCameraUpdateOf5` gives a map maplibre-gl 5's way of setting it, the
 *   `transformCameraUpdate` property. A gesture of `userMove` makes the
 *   handler it names active while it lasts, and a drag fires MapLibre's
 *   `dragstart`, `drag` and `dragend`. `project` puts a position on the
 *   800 by 600 pixel canvas, in Web Mercator at the map's zoom.
 * - A GeoJSON source answers its cluster methods with a promise, from the
 *   clusters a test defines (`defineCluster`), as maplibre-gl 6.5.0 does
 *   with @maplibre/geojson-vt, which 5.24.1 clusters with too, or, with
 *   `useClustersOf5`, as older 5 releases do with supercluster (5.15.0),
 *   refusals and `null` included (#178).
 *
 * `styleLog` lists the style calls made on the map, with a mark where a style
 * that `setStyle` asked for is in place, so a test can tell which calls were
 * made while a style change was still in progress.
 *
 * Simplifications: events MapLibre fires on a later frame or after a network
 * round trip (`sourcedata` after `addSource`, `styledata` after `setStyle`)
 * fire synchronously; ordinary style changes (`addLayer`, ...) do not fire the
 * `styledata` MapLibre would fire on the next frame, so emit it by hand to test
 * reactions to it.
 */
import { vi } from 'vitest';
import { FakeWebGL } from './webgl';

type Handler = (event?: any) => void;

interface Listener {
  type: string;
  layerId?: string;
  handler: Handler;
  once: boolean;
}

/** Shared by Map, Marker and Popup: a minimal event emitter. */
class Emitter {
  protected listeners: Listener[] = [];

  protected addListener(type: string, a: string | Handler, b: Handler | undefined, once: boolean): void {
    if (typeof a === 'function') {
      this.listeners.push({ type, handler: a, once });
    } else {
      this.listeners.push({ type, layerId: a, handler: b as Handler, once });
    }
  }

  protected removeListener(type: string, a: string | Handler, b?: Handler): void {
    const layerId = typeof a === 'function' ? undefined : a;
    const handler = typeof a === 'function' ? a : b;
    this.listeners = this.listeners.filter(
      (l) => !(l.type === type && l.layerId === layerId && l.handler === handler)
    );
  }

  /** Fire every matching listener, the way MapLibre does. */
  emit(type: string, layerIdOrEvent?: string | object, event?: object): void {
    const layerId = typeof layerIdOrEvent === 'string' ? layerIdOrEvent : undefined;
    const payload = typeof layerIdOrEvent === 'string' ? event : layerIdOrEvent;
    for (const l of [...this.listeners]) {
      if (l.type === type && l.layerId === layerId) {
        if (l.once) this.listeners = this.listeners.filter((x) => x !== l);
        l.handler(payload);
      }
    }
  }

  /** How many listeners are attached for a type (and layer id, when given). */
  listenerCount(type: string, layerId?: string): number {
    return this.listeners.filter((l) => l.type === type && l.layerId === layerId).length;
  }

  /**
   * Every attached listener, in the order it was attached, as its event type
   * or `type:layerId` for a layer-scoped one: shows what a component leaves
   * behind without naming each event it might have used.
   */
  listenerKeys(): string[] {
    return this.listeners.map((l) => (l.layerId === undefined ? l.type : `${l.type}:${l.layerId}`));
  }
}

type ControlPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

interface Control {
  onAdd(map: FakeMap): HTMLElement;
  onRemove(map: FakeMap): void;
  getDefaultPosition?(): ControlPosition;
}

/** A map's zoom and pitch limits. */
interface Limits {
  minZoom: number;
  maxZoom: number;
  minPitch: number;
  maxPitch: number;
}

/** maplibre-gl 5 and 6's default limits (`ui/map.ts`), which a null or undefined limit goes back to. */
const DEFAULT_LIMITS: Readonly<Limits> = { minZoom: -2, maxZoom: 22, minPitch: 0, maxPitch: 60 };

/** The highest `maxPitch` MapLibre accepts. */
const MAX_PITCH_THRESHOLD = 180;

/**
 * The interaction handlers MapLibre builds for every map and enables only
 * when the map is `interactive` (`HandlerManager._addDefaultHandlers`).
 */
export const INTERACTION_HANDLERS = [
  'boxZoom',
  'doubleClickZoom',
  'touchPitch',
  'dragRotate',
  'dragPan',
  'touchZoomRotate',
  'scrollZoom',
  'keyboard'
] as const;

/**
 * A MapLibre interaction handler (`map.scrollZoom`, ...), switched by its
 * `enable` and `disable` spies. It is active while a gesture of `userMove`
 * that names it is under way.
 */
export class FakeHandler {
  constructor(private enabled: boolean) {}
  active = false;
  /**
   * Test-only, for `scrollZoom`: a wheel zoom whose last frame has been
   * drawn, which MapLibre still counts as active and zooming for 200 ms,
   * with no frame to come (`ScrollZoomHandler`: `_active` false, its
   * finish timeout pending; maplibre-gl 5.24, 6.5 and 6.20). Its
   * `zoomend` and `moveend` come after that.
   */
  settling = false;
  /** A handler's own `_active`: for `scrollZoom`, whether it has a frame to draw. */
  get _active(): boolean {
    return this.active;
  }
  isEnabled = (): boolean => this.enabled;
  isActive = (): boolean => this.active || this.settling;
  /** `ScrollZoomHandler.isZooming`. */
  isZooming = (): boolean => this.active || this.settling;
  enable = vi.fn(() => {
    this.enabled = true;
  });
  disable = vi.fn(() => {
    this.enabled = false;
  });
}

/**
 * MapLibre's tap rules (`ui/handler/tap_recognizer.ts`, maplibre-gl 5.15.0,
 * 6.5.0 and 6.20.0): a tap is a touch lifted within `MAX_TOUCH_TIME`
 * milliseconds of its first finger, none of its fingers having moved more
 * than `MAX_DIST` pixels; the touch after it counts with it when it comes
 * within `MAX_TAP_INTERVAL` milliseconds and `MAX_DIST` pixels.
 */
const MAX_TAP_INTERVAL = 500;
const MAX_TOUCH_TIME = 500;
const MAX_DIST = 30;

/** Where the first finger of a touch event on the map is, in client pixels. */
function firstFinger(touches: ArrayLike<Touch>): [number, number] {
  const touch = touches[0] as Partial<Touch> | undefined;
  return [touch?.clientX ?? 0, touch?.clientY ?? 0];
}

const distance = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * `map.touchZoomRotate`: MapLibre's touch zoom and rotation, active while
 * one of the three handlers behind it is (`TwoFingersTouchZoomRotateHandler`,
 * maplibre-gl 5.15.0, 6.5.0 and 6.20.0):
 *
 * - The two-finger handlers (`TwoFingersTouchHandler`) zoom and rotate the
 *   map with the first two fingers put on it. They hold those fingers from
 *   the `touchstart` that puts the second one on the canvas container
 *   until one of them is lifted, a `touchcancel`, or their reset. Holding
 *   none, they ignore every `touchmove`: a pinch moves the map no more
 *   until two fingers are put down again.
 * - The tap-then-drag handler (`TapDragZoomHandler`) zooms the map with a
 *   finger dragged right after a one-finger tap (see `MAX_TAP_INTERVAL`).
 *   It holds the tap from its lift, and the finger put down after it until
 *   that finger is lifted. Its reset forgets the tap: the next finger is a
 *   touch like any other, which MapLibre pans the map with.
 *
 * A `touchZoomRotate` step of `userMove` moves the map only while it holds
 * two fingers or the finger after a tap.
 */
export class FakeTouchZoomRotateHandler extends FakeHandler {
  /** Whether the two-finger handlers hold the two fingers their gesture moves the map with. */
  holdsFingers = false;
  /** The one-finger touch under way that may be a tap (`SingleTapRecognizer`): when and where it began, and whether it was given up. */
  tapping?: { start: number; point: [number, number]; aborted: boolean };
  /** The tap the tap-then-drag handler holds: when it was lifted, and where it was. */
  tap?: { end: number; point: [number, number] };
  /** Whether the tap-then-drag handler holds the finger put down after the tap, whose drag zooms the map. */
  holdsSwipe = false;

  /** `TapDragZoomHandler.reset`: it forgets the tap, and the finger after it. */
  resetTapDrag(): void {
    this.tapping = undefined;
    this.tap = undefined;
    this.holdsSwipe = false;
  }

  /** What `HandlerManager.stop` does to them: every one of them is reset. */
  reset(): void {
    this.holdsFingers = false;
    this.resetTapDrag();
  }
}

export interface FakeMapOptions {
  /**
   * `false` gives the state right after `new Map({ style })`: the style
   * document is still loading and `load` has not fired; `finishStyleLoad()`
   * completes it. Defaults to `true`: the style has loaded and `load` has
   * already fired.
   */
  loaded?: boolean;
}

/** A style document, as `setStyle` takes it and `getStyle` returns it. */
export interface StyleSpec {
  version?: number;
  sources?: Record<string, any>;
  layers?: any[];
  terrain?: any;
  [key: string]: unknown;
}

const EMPTY_STYLE: StyleSpec = { version: 8, sources: {}, layers: [] };

/** What `setStyle` takes besides the style: MapLibre's `StyleSwapOptions`. */
export interface SetStyleOptions {
  diff?: boolean;
  /** MapLibre's `TransformStyleFunction`: what the map takes in instead of the style it got. */
  transformStyle?: (previous: StyleSpec | undefined, next: StyleSpec) => StyleSpec;
}

/** One `setStyle` call, by which `ready` is marked in `styleLog` (see there). */
interface StyleCall {
  options: SetStyleOptions;
}

/** A style URL a diffing `setStyle` is fetching. */
interface StyleRequest {
  url: string;
  call: StyleCall;
}

/** MapLibre's `ProjectionSpecification`: a projection name, or an expression, as `type`. */
export interface ProjectionSpec {
  type?: unknown;
}

/** The projections maplibre-gl 5.24.0 and 6.5.0 know by name (`createProjectionFromName`). */
const PROJECTION_NAMES = ['mercator', 'globe', 'vertical-perspective'];

/**
 * The name of the projection MapLibre draws for `type`: an expression is a
 * globe, and an unknown name falls back to mercator, with a warning.
 */
function projectionName(type: unknown): string {
  if (Array.isArray(type)) return 'globe';
  if (typeof type === 'string' && PROJECTION_NAMES.includes(type)) return type;
  console.warn(`Unknown projection name: ${type}. Falling back to mercator projection.`);
  return 'mercator';
}

/** A deep copy of a JSON value, as MapLibre keeps and serializes style objects. */
function clone<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

/** Deep equality of JSON values, whatever the key order, as the style diff compares them. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (!deepEqual(left[key], right[key])) return false;
  }
  return true;
}

/** The style fields a diff leaves alone: MapLibre's `setState` skips the camera. */
const CAMERA_FIELDS = new Set(['center', 'zoom', 'bearing', 'pitch', 'roll']);

/** maplibre-gl-style-spec's `canUpdateGeoJSON`: the two source specifications differ in `data` only. */
function onlyDataDiffers(before: Record<string, unknown>, after: Record<string, unknown>): boolean {
  const { data: _before, ...restBefore } = before;
  const { data: _after, ...restAfter } = after;
  return deepEqual(restBefore, restAfter);
}

/** `group` (a layer's paint or layout) with `name` set, or removed for null/undefined. */
function withProperty(group: Record<string, unknown> | undefined, name: string, value: unknown) {
  const next = { ...group };
  if (value == null) {
    delete next[name];
  } else {
    next[name] = clone(value);
  }
  return next;
}

/**
 * A source object as `getSource` returns it: the specification's fields, `id`,
 * `serialize()` (the source's current specification) and, as spies, the
 * update methods MapLibre 6.5.0 gives that source type. Updates show in the
 * fields and in `serialize()`.
 */
/** A feature, as `setFeatureState` and `getFeatureState` take it: MapLibre's `FeatureIdentifier`. */
export interface FeatureIdentifier {
  source: string;
  sourceLayer?: string;
  id?: string | number;
}

/** Where MapLibre's `SourceFeatureState` keeps a feature's state: by source layer, then by id as a string. */
function featureKey(feature: FeatureIdentifier): string {
  return `${feature.sourceLayer ?? ''}/${String(feature.id)}`;
}

/** MapLibre's `GeoJSONSourceDiff`. */
interface GeoJSONDiff {
  removeAll?: boolean;
  remove?: unknown[];
  add?: any[];
  update?: {
    id: unknown;
    newGeometry?: unknown;
    removeAllProperties?: boolean;
    removeProperties?: string[];
    addOrUpdateProperties?: { key: string; value: unknown }[];
  }[];
}

/**
 * `data` with `diff` applied, as maplibre-gl 6.5.0 applies a diff to the
 * data it keeps (`toUpdateable` and `applySourceDiff`,
 * `src/source/geojson_source_diff.ts`, the same file in 5.24.1): features by
 * id (the feature's `id`, or the property `promoteId` names); removals,
 * then additions (an id that is there is replaced), then updates (a new
 * geometry, then the properties removed, then those added or changed) of
 * the ids that are there. Data whose every feature has no id of its own
 * throws MapLibre's error, which MapLibre fires as an `error` event once
 * its worker has applied the diff.
 */
function applyGeoJSONDiff(sourceId: string, data: any, diff: GeoJSONDiff, promoteId?: string): unknown {
  const idOf = (feature: any) => (promoteId ? feature.properties?.[promoteId] : feature.id);
  const refuse = () => {
    throw new Error(`GeoJSONSource "${sourceId}": GeoJSON data is not compatible with updateData`);
  };
  const features = new Map<unknown, any>();
  if (data != null && data.type != null) {
    const list = data.type === 'Feature' ? [data] : data.type === 'FeatureCollection' ? data.features : refuse();
    for (const feature of list) {
      const id = idOf(feature);
      if (id == null || features.has(id)) refuse();
      features.set(id, feature);
    }
  }

  if (diff.removeAll) {
    features.clear();
  } else {
    for (const id of diff.remove ?? []) features.delete(id);
  }
  for (const feature of diff.add ?? []) {
    const id = idOf(feature);
    if (id != null) features.set(id, feature);
  }
  for (const update of diff.update ?? []) {
    const existing = features.get(update.id);
    const changeProperties =
      update.removeAllProperties || (update.removeProperties?.length ?? 0) > 0 || (update.addOrUpdateProperties?.length ?? 0) > 0;
    if (!existing || (!update.newGeometry && !changeProperties)) continue;
    const feature = { ...existing };
    features.set(update.id, feature);
    if (update.newGeometry) feature.geometry = update.newGeometry;
    if (changeProperties) {
      feature.properties = update.removeAllProperties ? {} : { ...feature.properties };
      for (const key of update.removeProperties ?? []) delete feature.properties[key];
      for (const { key, value } of update.addOrUpdateProperties ?? []) feature.properties[key] = value;
    }
  }
  return { type: 'FeatureCollection', features: [...features.values()] };
}

/**
 * A cluster of a clustered GeoJSON source, as a test defines it
 * (`FakeMap.defineCluster`): the mock clusters nothing itself (#178).
 */
export interface FakeCluster {
  /** Where the cluster is drawn: the coordinates of its Point. */
  position: [number, number];
  /** The zoom at which it breaks apart, as `getClusterExpansionZoom` gives it. */
  expansionZoom: number;
  /** Its points, as indexes of the features of the source's data, in the order `getClusterLeaves` gives them. */
  leaves: number[];
  /** Its children on the next zoom: indexes of the data's features, or other clusters defined on the source. */
  children?: (number | { cluster: number })[];
  /** The results of the source's `clusterProperties` for it, beside the four MapLibre always gives (#194). */
  properties?: Record<string, unknown>;
}

/** What a GeoJSON source's cluster methods need of its map. */
interface ClusterHost {
  /** Whose index answers: 6 for @maplibre/geojson-vt (maplibre-gl 6, and 5.24.1), 5 for supercluster (older 5 releases); see `useClustersOf5`. */
  clusterMajor: 5 | 6;
  /** The source of the worker for the id `id`: the one on the map with that id, if any. */
  workerSource(id: string): Record<string, any> | undefined;
}

/** `point_count_abbreviated`, as MapLibre gives it (supercluster 8.0.1, @maplibre/geojson-vt 6.1.1). */
const abbreviated = (count: number): number | string =>
  count >= 10000 ? `${Math.round(count / 1000)}k` : count >= 1000 ? `${Math.round(count / 100) / 10}k` : count;

/** The feature MapLibre gives for the cluster `clusterId` of `source`: `getClusterJSON` of supercluster, `getClusterGeoJSON` of geojson-vt. */
function clusterFeatureOf(source: Record<string, any>, clusterId: number): any {
  const cluster: FakeCluster | undefined = source.clusters?.get(clusterId);
  if (!cluster) throw new Error(`The source "${source.id}" has no cluster ${clusterId}: defineCluster first`);
  const count = cluster.leaves.length;
  return {
    type: 'Feature',
    id: clusterId,
    // As MapLibre's `getClusterProperties`: the `clusterProperties` results, then the four it always gives over them.
    properties: {
      ...cluster.properties,
      cluster: true,
      cluster_id: clusterId,
      point_count: count,
      point_count_abbreviated: abbreviated(count)
    },
    geometry: { type: 'Point', coordinates: [...cluster.position] }
  };
}

/** The features of a GeoJSON source's data; none for a URL. */
function dataFeatures(data: any): any[] {
  if (data?.type === 'FeatureCollection' && Array.isArray(data.features)) return data.features;
  return data?.type === 'Feature' ? [data] : [];
}

/**
 * The point `index` of the data of `source` as its cluster index gives it
 * back: from supercluster (`major` 5: older maplibre-gl 5 releases such as
 * 5.15.0), the feature as the data has it (supercluster keeps the features
 * it is given); from @maplibre/geojson-vt (`major` 6: maplibre-gl 6, and
 * 5.24.1), remade as 6.1.1 remakes it
 * (`featureToGeoJSON`, `src/deconvert.ts`) from what it keeps, a Point
 * through its projection and back without the altitude, the properties, and
 * the id it took for the feature (`getFeatureId`, `src/convert.ts`): the
 * `promoteId` property, the place in the data with `generateId`, or the
 * feature's own.
 */
function leafOf(source: Record<string, any>, index: number, major: 5 | 6): any {
  const feature = dataFeatures(source.data)[index];
  if (major === 5) return clone(feature);
  const [lng, lat] = feature.geometry.coordinates;
  const sin = Math.sin((lat * Math.PI) / 180);
  const y = 0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI;
  const x = lng / 360 + 0.5;
  const leaf: Record<string, unknown> = {
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: [(x - 0.5) * 360, (360 * Math.atan(Math.exp(((180 - y * 360) * Math.PI) / 180))) / Math.PI - 90]
    },
    properties: clone(feature.properties)
  };
  const id = source.promoteId ? feature.properties?.[source.promoteId] : source.generateId ? index : feature.id;
  if (id != null) leaf.id = id;
  return leaf;
}

/**
 * The cluster methods of the GeoJSON source `id`, answered as MapLibre's
 * worker answers them, with a promise (maplibre-gl 6.5.0 and 5.15.0
 * `src/source/geojson_source.ts`; 5.24.1 answers as 6, clustering with
 * @maplibre/geojson-vt as 6 does): from the worker's source of that id,
 * the one on the map with it, which a source object removed asks too (a new
 * one added under its id answers it), and which, when there is none, has no
 * index to ask (a `TypeError`). The answer is worked out when asked; a
 * change made before the promise settles does not change it.
 *
 * - On a source that does not cluster: `null` from geojson-vt (`major`
 *   6), whose index answers that way; a `TypeError` from supercluster
 *   (`major` 5), as the index has no cluster methods.
 * - For an id with no cluster defined (new data and new cluster options
 *   cluster the points again): from geojson-vt the expansion zoom is the
 *   id's zoom part, `(clusterId - points) % 32`, never an error, and the
 *   leaves and children are refused with `No cluster with the specified
 *   id: <id>`; from supercluster each is refused with `No cluster with the
 *   specified id.`.
 * - `limit` and `offset` are taken as `limit || 10` and `offset || 0`.
 */
function clusterMethods(id: string, host: ClusterHost | undefined): Record<string, (...args: any[]) => Promise<unknown>> {
  type Answer = (worker: Record<string, any>, major: 5 | 6, clusterId: number, limit?: number, offset?: number) => unknown;
  const ask = (method: string, answer: Answer) =>
    vi.fn(
      (clusterId: number, limit?: number, offset?: number) =>
        new Promise((resolve, reject) => {
          try {
            const major = host?.clusterMajor ?? 6;
            const worker = host?.workerSource(id);
            if (!worker) throw new TypeError(`Cannot read properties of undefined (reading '${method}')`);
            if (worker.cluster !== true) {
              if (major === 6) return resolve(null);
              throw new TypeError(`this._geoJSONIndex.${method} is not a function`);
            }
            resolve(answer(worker, major, clusterId, limit, offset));
          } catch (error) {
            reject(error);
          }
        })
    );
  const clusterOf = (worker: Record<string, any>, clusterId: number, major: 5 | 6): FakeCluster => {
    const cluster: FakeCluster | undefined = worker.clusters.get(clusterId);
    if (cluster) return cluster;
    throw new Error(major === 6 ? `No cluster with the specified id: ${clusterId}` : 'No cluster with the specified id.');
  };
  const points = (worker: Record<string, any>) =>
    dataFeatures(worker.data).filter((feature) => feature?.geometry?.type === 'Point').length;

  return {
    getClusterExpansionZoom: ask('getClusterExpansionZoom', (worker, major, clusterId) => {
      if (major === 6 && !worker.clusters.has(clusterId)) return (clusterId - points(worker)) % 32;
      return clusterOf(worker, clusterId, major).expansionZoom;
    }),
    getClusterLeaves: ask('getClusterLeaves', (worker, major, clusterId, limit, offset) => {
      const from = offset || 0;
      return clusterOf(worker, clusterId, major)
        .leaves.slice(from, from + (limit || 10))
        .map((index) => leafOf(worker, index, major));
    }),
    getClusterChildren: ask('getClusterChildren', (worker, major, clusterId) =>
      (clusterOf(worker, clusterId, major).children ?? []).map((child) =>
        typeof child === 'number' ? leafOf(worker, child, major) : clusterFeatureOf(worker, child.cluster)
      )
    )
  };
}

function createSource(id: string, specification: Record<string, any>, host?: ClusterHost): Record<string, any> {
  const spec = { ...specification };
  const source: Record<string, any> = { ...spec, id, serialize: () => clone(spec) };
  const update = (changes: Record<string, unknown>) => {
    Object.assign(spec, clone(changes));
    Object.assign(source, clone(changes));
  };

  switch (spec.type) {
    case 'geojson':
      // While its worker works on data it was given, MapLibre's source is not
      // `loaded()`. The mock's worker is never busy unless a test says so.
      source.workerBusy = false;
      source.loaded = vi.fn(() => !source.workerBusy);
      // The clusters a test defines (`FakeMap.defineCluster`); new data and new cluster options cluster again.
      source.clusters = new Map<number, FakeCluster>();
      // What the map draws of the source, as its tiles last loaded it: each write at once, unless the
      // test holds the writes in the worker (`FakeMap.holdWorker`) until it answers them (`answerWorker`).
      // The data objects are never changed in place, each write gives a new one: no copy (no JSON.parse,
      // which tests count).
      source.drawn = spec.data;
      // The writes the worker holds, oldest first, while the test holds them; and whether each was sent
      // during a `metadata` event of the source.
      source.held = undefined as { data: unknown; inMetadata: boolean }[] | undefined;
      source.inMetadata = false;
      // How many writes were sent during a `metadata` event of the source (`answerWorker`).
      source.writtenInMetadata = 0;
      const written = () => {
        if (source.inMetadata) source.writtenInMetadata++;
        if (!source.held) {
          source.drawn = spec.data;
          return;
        }
        source.held.push({ data: spec.data, inMetadata: source.inMetadata });
        source.workerBusy = true;
      };
      // These return a promise in MapLibre 6.5.0.
      source.setData = vi.fn((data: unknown) => {
        update({ data });
        source.clusters.clear();
        written();
        return Promise.resolve();
      });
      source.updateData = vi.fn((diff: GeoJSONDiff) => {
        update({ data: applyGeoJSONDiff(id, spec.data, diff, spec.promoteId) });
        source.clusters.clear();
        written();
        return Promise.resolve();
      });
      source.setClusterOptions = vi.fn((options: Record<string, unknown>) => {
        update(options);
        source.clusters.clear();
        written();
        return Promise.resolve();
      });
      Object.assign(source, clusterMethods(id, host));
      break;
    case 'vector':
    case 'raster':
    case 'raster-dem':
      source.setTiles = vi.fn((tiles: string[]) => {
        update({ tiles });
        return source;
      });
      source.setUrl = vi.fn((url: string) => {
        update({ url });
        return source;
      });
      break;
    case 'image':
      source.updateImage = vi.fn((options: { url?: string; coordinates?: unknown }) => {
        // Without a url (or an already decoded image) MapLibre changes nothing.
        if (options.url) {
          update({ url: options.url, ...(options.coordinates ? { coordinates: options.coordinates } : {}) });
        }
        return source;
      });
      source.setCoordinates = vi.fn((coordinates: unknown) => {
        update({ coordinates });
        return source;
      });
      break;
    case 'video': {
      const video = document.createElement('video');
      source.setCoordinates = vi.fn((coordinates: unknown) => {
        update({ coordinates });
        return source;
      });
      source.play = vi.fn();
      source.pause = vi.fn();
      source.seek = vi.fn();
      source.getVideo = vi.fn(() => video);
      break;
    }
  }
  return source;
}

/** An image of the style, as `getImage` returns it: MapLibre's `StyleImage`. */
export interface FakeStyleImage {
  /** Its pixels: MapLibre's `RGBAImage`, a copy of what was given. */
  data: { width: number; height: number; data: Uint8Array };
  pixelRatio: number;
  sdf: boolean;
  /** Bumped by each `updateImage`. */
  version: number;
  /** The object `addImage` was given, unless an `HTMLImageElement` or `ImageBitmap`: a `StyleImageInterface` when it has `render`. */
  userImage?: any;
}

/** Whether `image` is one MapLibre reads its pixels from (`browser.getImageData`): an `HTMLImageElement` or an `ImageBitmap`. */
function isDecodedImage(image: unknown): boolean {
  return (
    image instanceof HTMLImageElement ||
    (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap)
  );
}

/** A copy of the pixels of `image`: transparent ones for a decoded image, which jsdom cannot read. */
function pixelsOf(image: any): FakeStyleImage['data'] {
  const { width, height } = image;
  const data = !isDecodedImage(image) && image.data ? new Uint8Array(image.data) : new Uint8Array(width * height * 4);
  return { width, height, data };
}

export class FakeMap extends Emitter implements ClusterHost {
  sources = new Map<string, any>();
  layers = new Map<string, any>();
  zoom = 5;
  center: [number, number] = [0, 0];
  bearing = 0;
  pitch = 0;
  /** As in MapLibre: the canvas, in a canvas container that is the map container's first child. */
  canvas = document.createElement('canvas');
  /** MapLibre's `painter.context.gl`: the WebGL context custom layers are given (see mocks/webgl.ts). */
  gl = new FakeWebGL();
  /** MapLibre's `repaint`: when true, the map renders every frame. */
  repaint = false;
  private canvasContainer = document.createElement('div');
  /** The corner elements MapLibre creates inside the map container for controls. */
  controlPositions = {} as Record<ControlPosition, HTMLElement>;
  /** MapLibre's `_controlContainer`, which holds the corners. */
  private controlContainer = document.createElement('div');
  /** MapLibre's `_controls`: the controls on the map, in the order they were added. */
  private controls: Control[] = [];

  // MapLibre's handlers, all built and, on an interactive map, enabled.
  boxZoom = new FakeHandler(true);
  doubleClickZoom = new FakeHandler(true);
  touchPitch = new FakeHandler(true);
  dragRotate = new FakeHandler(true);
  dragPan = new FakeHandler(true);
  touchZoomRotate = new FakeTouchZoomRotateHandler(true);
  scrollZoom = new FakeHandler(true);
  keyboard = new FakeHandler(true);
  /** Enabled only when the map is created with the `cooperativeGestures` option. */
  cooperativeGestures = new FakeHandler(false);

  /**
   * Test-only: whether every camera method resets the gesture handlers, as
   * on maplibre-gl 5 (see `useCameraStopOf5`). By default they leave them
   * alone, as on maplibre-gl 6.20.
   */
  cameraStopsHandlers = false;

  /**
   * maplibre-gl 6's camera, which holds the camera update function every
   * camera change goes through; `setTransformCameraUpdate` sets it. A map
   * given `useCameraUpdateOf5` has neither, and the property instead.
   */
  _camera?: { transformCameraUpdate: CameraUpdate | null } = { transformCameraUpdate: null };
  setTransformCameraUpdate? = vi.fn((update: CameraUpdate | null) => {
    if (this._camera) this._camera.transformCameraUpdate = update;
  });
  /** maplibre-gl 5's camera update function, on a map given `useCameraUpdateOf5`. */
  transformCameraUpdate?: CameraUpdate | null;

  /** The zoom and pitch limits, which every camera change keeps to. */
  protected limits: Limits = { ...DEFAULT_LIMITS };
  /** `[southwest, northeast]`, or null: the bounds the centre is kept in. */
  protected maxBounds: [LngLatLike, LngLatLike] | null = null;

  /** MapLibre's `Style._loaded`: the style document has loaded. */
  private styleDocumentLoaded: boolean;
  /** MapLibre's `Map._loaded`: `load` has fired, which happens once per map. */
  private loadFired: boolean;
  private tilesLoading = false;
  /** The style a full rebuild (`setStyle(style, { diff: false })`) is loading. */
  protected pendingStyle?: StyleSpec;
  /** The `setStyle` call that started that rebuild, and the style it replaces, serialized for its `transformStyle`. */
  private pendingCall?: { call: StyleCall; previous?: StyleSpec };
  /** The style URLs diffing `setStyle` calls are fetching, in the order asked, until answered or aborted. */
  private styleRequests: StyleRequest[] = [];
  /** MapLibre's `_diffStyleRequest`: the request the next `setStyle` aborts; see `abortStyleRequest`. */
  private diffStyleRequest?: StyleRequest;
  /** The last `setStyle` call, until the style it asked for is in place; see `styleLog`. */
  private lastAsked?: StyleCall;

  /**
   * Test-only: the style calls made on the map, in order: each `setStyle`,
   * `ready` once the style it asked for is in place (diffed in, fetched and
   * diffed in, or rebuilt and loaded), and every layer, source, terrain and
   * sky call, with its id (`addSource dem`, `setPaintProperty shade`,
   * `setTerrain dem`, `setTerrain null`, `setSky`, `setSky null`, ...),
   * refused or not. In MapLibre, a call between a `setStyle` and its `ready`
   * lands on the outgoing style or throws; with terrain on, MapLibre then
   * throws from its render loop (#51).
   * The style's own operations are not listed, nor calls on source objects
   * (`setTiles`, `setData`, ...), which are spies of their own.
   */
  styleLog: string[] = [];
  /** Top-level style fields other than sources, layers and terrain, the projection and the sky among them. */
  private stylesheet: Record<string, unknown> = { version: 8 };
  private layerOrder: string[] = [];
  private terrain: any = null;
  /** The name of the projection MapLibre draws (`Style.projection.name`). */
  private drawn = 'mercator';

  constructor(
    public container: HTMLElement = document.createElement('div'),
    options: FakeMapOptions = {}
  ) {
    super();
    this.styleDocumentLoaded = options.loaded ?? true;
    this.loadFired = this.styleDocumentLoaded;
    this.canvasContainer.className = 'maplibregl-canvas-container maplibregl-interactive';
    this.canvas.className = 'maplibregl-canvas';
    this.canvas.setAttribute('tabindex', '0');
    // jsdom lays nothing out: the canvas has the size `project` works in.
    Object.defineProperty(this.canvas, 'clientWidth', { value: CANVAS_SIZE.width });
    Object.defineProperty(this.canvas, 'clientHeight', { value: CANVAS_SIZE.height });
    this.canvasContainer.appendChild(this.canvas);
    container.appendChild(this.canvasContainer);
    // MapLibre's handlers hear the touches on the canvas container (`HandlerManager`).
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) this.canvasContainer.addEventListener(type, this.onTouch);
    const controlContainer = this.controlContainer;
    controlContainer.className = 'maplibregl-control-container';
    (['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).forEach((position) => {
      const corner = document.createElement('div');
      corner.className = `maplibregl-ctrl-${position}`;
      controlContainer.appendChild(corner);
      this.controlPositions[position] = corner;
    });
    container.appendChild(controlContainer);
  }

  /**
   * What the touch zoom and rotation make of a touch event on the canvas
   * container, counting the fingers on it as MapLibre's `mapTouches` do
   * (see `FakeTouchZoomRotateHandler`), at `performance.now()`, which
   * stands for the event's `timeStamp`.
   */
  private readonly onTouch = (event: Event): void => {
    const touches = Array.from((event as TouchEvent).touches ?? []).filter((touch) =>
      this.canvasContainer.contains(touch.target as Node)
    );
    const handler = this.touchZoomRotate;
    const now = performance.now();
    if (event.type === 'touchcancel') {
      handler.reset();
      return;
    }
    if (event.type === 'touchstart' && touches.length >= 2) handler.holdsFingers = true;
    if (event.type === 'touchend' && touches.length < 2) handler.holdsFingers = false;
    this.tapThenDrag(event.type, touches, now);
  };

  /** `TapDragZoomHandler`, with its `TapRecognizer` for one finger and one tap. */
  private tapThenDrag(type: string, touches: Touch[], now: number): void {
    const handler = this.touchZoomRotate;
    const tapping = handler.tapping;
    if (type === 'touchstart') {
      if (handler.holdsSwipe) return;
      if (!handler.tap) {
        if (tapping || touches.length > 1) {
          if (tapping) tapping.aborted = true;
        } else if (touches.length === 1) {
          handler.tapping = { start: now, point: firstFinger(touches), aborted: false };
        }
        return;
      }
      const soonEnough = now - handler.tap.end < MAX_TAP_INTERVAL;
      const closeEnough = distance(handler.tap.point, firstFinger(touches)) < MAX_DIST;
      if (!soonEnough || !closeEnough) handler.resetTapDrag();
      else if (touches.length > 0) handler.holdsSwipe = true;
    } else if (type === 'touchmove') {
      if (!handler.tap && tapping && touches.length > 0 && distance(tapping.point, firstFinger(touches)) > MAX_DIST) {
        tapping.aborted = true;
      }
    } else if (type === 'touchend') {
      if (!handler.tap) {
        if (!tapping || now - tapping.start > MAX_TOUCH_TIME) {
          if (tapping) tapping.aborted = true;
        }
        if (touches.length === 0) {
          handler.tapping = undefined;
          if (tapping && !tapping.aborted) handler.tap = { end: now, point: tapping.point };
        }
      } else if (handler.holdsSwipe && touches.length === 0) {
        handler.resetTapDrag();
      }
    }
  }

  /**
   * MapLibre's `HandlerManager.stop`, which every camera method calls on
   * maplibre-gl 5 (see `useCameraStopOf5`): it resets every handler. Only
   * the touch zoom and rotation's reset is modelled: they forget their
   * fingers and their tap.
   */
  private stopHandlers(): void {
    if (this.cameraStopsHandlers) this.touchZoomRotate.reset();
  }

  on(type: string, a: string | Handler, b?: Handler): this {
    this.addListener(type, a, b, false);
    return this;
  }
  once(type: string, a: string | Handler, b?: Handler): this {
    this.addListener(type, a, b, true);
    return this;
  }
  off(type: string, a: string | Handler, b?: Handler): this {
    this.removeListener(type, a, b);
    return this;
  }

  // ---------------------------------------------------------------------
  // Lifecycle controls (test-only)
  // ---------------------------------------------------------------------

  /**
   * The style document being loaded arrives, as in MapLibre's `Style._load`:
   * its content (`style`, or the one passed to a full-rebuild `setStyle`)
   * replaces the map's, then `styledata` and `style.load` fire. `load`
   * follows, the first time only, unless tiles are still loading.
   */
  finishStyleLoad(style?: StyleSpec): void {
    if (this.styleDocumentLoaded) {
      throw new Error('FakeMap: no style is loading; create the map with { loaded: false } or call setStyle(style, { diff: false })');
    }
    const pending = this.pendingCall;
    this.pendingCall = undefined;
    const given = style ?? this.pendingStyle ?? EMPTY_STYLE;
    // `Style._load` loads what `transformStyle` returns, given the style the rebuild replaces.
    const transform = pending?.call.options.transformStyle;
    const next = transform ? transform(pending.previous, given) : given;
    this.pendingStyle = undefined;
    this.styleDocumentLoaded = true;
    const added = this.replaceStyleContent(next);
    this.markStyleReady(pending?.call);
    // `Style._load` draws the style's projection, or mercator, whatever was
    // drawn before, then applies the style's terrain, or none, through `setTerrain`.
    this.drawProjection((this.stylesheet.projection as ProjectionSpec | undefined)?.type, true);
    this.emit('terrain', { type: 'terrain', terrain: this.terrain });
    this.emit('styledata', { type: 'styledata', dataType: 'style' });
    this.emit('style.load', { type: 'style.load' });
    this.emitSourceDataFor(added);
    this.fireLoadIfDue();
  }

  /**
   * The style URL a diffing `setStyle` asked for arrives, as in MapLibre's
   * `_diffStyle` once its fetch resolves: the map diffs to `style` (a style
   * with no sources or layers when omitted), or rebuilds the style from
   * scratch when the diff fails, as `setStyle` does with a style object.
   * `url` names the request answered, among those still being fetched (see
   * `abortStyleRequest`); the last one asked for when it is omitted.
   */
  respondToStyleRequest(style: StyleSpec = EMPTY_STYLE, url?: string): void {
    const request = this.takeStyleRequest(url);
    this.diffStyle(style, request.call);
  }

  /**
   * The style URL a diffing `setStyle` asked for cannot be fetched: as in
   * MapLibre's `_diffStyle`, an `error` event fires and the current style
   * stays. `url` as for `respondToStyleRequest`.
   */
  failStyleRequest(message = 'Failed to fetch', url?: string): void {
    this.takeStyleRequest(url);
    this.fireError(message);
  }

  /**
   * The style document being loaded cannot be fetched, as in MapLibre's
   * `Style.loadURL` when its request fails: an `error` event fires, with no
   * `sourceId` or `tile`, and the style stays not loaded, so `load` and
   * `idle` never come.
   */
  failStyleLoad(message = 'Failed to fetch'): void {
    if (this.styleDocumentLoaded) {
      throw new Error('FakeMap: no style is loading; create the map with { loaded: false } or call setStyle(style, { diff: false })');
    }
    this.fireError(message);
  }

  /**
   * The request for `url` (the last one asked for when omitted), no longer
   * being fetched. As in `_diffStyle` once a response or a failure is in,
   * MapLibre's `_diffStyleRequest` is set to null, whatever request it holds.
   */
  private takeStyleRequest(url?: string): StyleRequest {
    const matching = this.styleRequests.filter((request) => url === undefined || request.url === url);
    const request = matching[matching.length - 1];
    if (!request) {
      throw new Error('FakeMap: no style URL is being fetched; call setStyle(url) on a loaded style first');
    }
    this.styleRequests = this.styleRequests.filter((other) => other !== request);
    this.diffStyleRequest = undefined;
    return request;
  }

  /**
   * MapLibre's `this._diffStyleRequest?.abort()` in `_diffStyle` and
   * `_updateStyle`: the request MapLibre holds is aborted, and never
   * answered. Its own handler then sets `_diffStyleRequest` to null, a
   * microtask later, whatever request MapLibre holds by then (maplibre-gl
   * 5.24.0 `ui/map.ts` 2159-2185, 6.5.0 2742-2768): the transformRequest
   * check (`if (abortController.signal.aborted) { this._diffStyleRequest =
   * null; ... }`) or the catch of the fetch's AbortError. So a request a
   * `setStyle` in a later task started is aborted by no later `setStyle`,
   * and its response is applied whenever it comes, also after a later one.
   * `setStyle` calls in one task each abort the one before.
   */
  private abortStyleRequest(): void {
    const aborted = this.diffStyleRequest;
    if (!aborted) return;
    this.styleRequests = this.styleRequests.filter((request) => request !== aborted);
    queueMicrotask(() => {
      this.diffStyleRequest = undefined;
    });
  }

  /**
   * Hold the writes of the GeoJSON source `sourceId` (`setData`,
   * `updateData`, `setClusterOptions`) in its worker, the source busy, until
   * `answerWorker` answers them, one at a time and in order, as MapLibre's
   * worker does.
   */
  holdWorker(sourceId: string): void {
    const source = this.sources.get(sourceId);
    if (source?.type !== 'geojson') throw new Error(`FakeMap: no GeoJSON source "${sourceId}"`);
    source.held = [];
  }

  /**
   * MapLibre's worker answers the oldest write held for the GeoJSON source
   * `sourceId` (`holdWorker`), and the source takes the result as
   * maplibre-gl 6.20.0 does (`GeoJSONSource._onWorkerUpdateResult`, its
   * `UpdateQueue` idle by then; 5.x and 6.5.0 report it idle there too): it
   * fires `metadata`, then `content`, on which the tile manager marks its
   * tiles to reload, then a tile's event once they have. The tiles draw that
   * write (`drawn`), unless it was sent during the `metadata` event of the
   * write before it: it then reached the worker before the tiles of that
   * write were marked, and the map kept drawing the earlier write, as
   * maplibre-gl 6.20.0 did in a browser for back-to-back writes (#174).
   */
  answerWorker(sourceId: string): void {
    const source = this.sources.get(sourceId);
    const write = source?.held?.shift();
    if (!write) throw new Error(`FakeMap: no write of "${sourceId}" waits for its worker`);
    source.workerBusy = source.held.length > 0;
    const event = (extra: Record<string, unknown>) =>
      this.emit('sourcedata', { type: 'sourcedata', dataType: 'source', sourceId, ...extra });
    source.inMetadata = true;
    try {
      event({ sourceDataType: 'metadata', isSourceLoaded: true });
    } finally {
      source.inMetadata = false;
    }
    if (!write.inMetadata) source.drawn = write.data;
    event({ sourceDataType: 'content', isSourceLoaded: false });
    event({ tile: {}, isSourceLoaded: !source.workerBusy && !this.tilesLoading });
  }

  /**
   * While tiles load, `isStyleLoaded()` and `loaded()` are false, as in
   * MapLibre, yet sources and layers can still be added. When they finish on
   * a map whose `load` has not fired yet, `load` fires.
   */
  setTilesLoading(loading: boolean): void {
    this.tilesLoading = loading;
    this.fireLoadIfDue();
  }

  private fireLoadIfDue(): void {
    if (!this.loadFired && this.styleDocumentLoaded && !this.tilesLoading) {
      this.loadFired = true;
      this.emit('load', { type: 'load' });
    }
  }

  /** Note a style call in `styleLog`. */
  private logStyleCall(call: string): void {
    this.styleLog.push(call);
  }

  /** The style `call` asked for is in place: mark it in `styleLog` if it is the last `setStyle` call. */
  private markStyleReady(call?: StyleCall): void {
    if (!call || call !== this.lastAsked) return;
    this.lastAsked = undefined;
    this.styleLog.push('ready');
  }

  /** MapLibre's `Style._checkLoaded()`, which guards every style change. */
  private checkLoaded(): void {
    if (!this.styleDocumentLoaded) {
      throw new Error('Style is not done loading.');
    }
  }

  /** Fire an `error` event as MapLibre does: logged to the console when nothing listens. */
  private fireError(message: string): void {
    const error = new Error(message);
    if (this.listenerCount('error') > 0) {
      this.emit('error', { type: 'error', error });
    } else {
      console.error(error);
    }
  }

  /**
   * MapLibre's `Style.addSource`. `notify: false` leaves out the `sourcedata`
   * the mock otherwise fires right away, for a caller that fires it later.
   */
  private insertSource(id: string, spec: any, notify = true): void {
    this.checkLoaded();
    if (this.sources.has(id)) {
      throw new Error(`Source "${id}" already exists.`);
    }
    if (!spec?.type) {
      throw new Error(
        `The type property must be defined, but only the following properties were given: ${Object.keys(spec ?? {}).join(', ')}.`
      );
    }
    this.sources.set(id, createSource(id, spec, this));
    if (notify) this.emitSourceData(id, this.sources.get(id));
  }

  /** MapLibre's `Style.removeSource`, refused while a layer uses the source. */
  private dropSource(id: string): void {
    this.checkLoaded();
    if (!this.sources.has(id)) {
      throw new Error(`There is no source with this ID=${id}`);
    }
    const user = [...this.layers.values()].find((layer) => layer.source === id);
    if (user) {
      this.fireError(`Source "${id}" cannot be removed while layer "${user.id}" is using it.`);
      return;
    }
    const source = this.sources.get(id);
    this.sources.delete(id);
    this.emitSourceData(id, source);
  }

  /**
   * MapLibre's `Style.addLayer`: refusals fire an `error` event and add
   * nothing. A custom layer (`type: 'custom'`) becomes a style layer of its
   * own, as MapLibre's `CustomStyleLayer`: `{ id, type, implementation }`,
   * a new object on every add, which takes no zoom range from the
   * implementation; its `onAdd(map, gl)` is called once it is in the layer
   * order.
   */
  private insertLayer(layer: any, beforeId?: string): void {
    this.checkLoaded();
    const id = layer.id;
    if (this.layers.has(id)) {
      this.fireError(`Layer "${id}" already exists on this map.`);
      return;
    }
    let spec = layer;
    if (layer.type === 'custom') {
      // MapLibre's `validateCustomStyleLayer`.
      if (typeof layer.render !== 'function') {
        this.fireError(`layers.${id}: missing required method "render"`);
        return;
      }
      spec = { id, type: 'custom', implementation: layer };
    } else {
      if (layer.source && typeof layer.source === 'object') {
        this.insertSource(id, layer.source);
        spec = { ...layer, source: id };
      }
      // MapLibre's style validation of the layer.
      if (spec.type !== 'background' && !spec.source) {
        this.fireError(`layers.${id}: missing required property "source"`);
        return;
      }
      if (spec.type !== 'background' && !this.sources.has(spec.source)) {
        this.fireError(`layers.${id}: source "${spec.source}" not found`);
        return;
      }
      // Like MapLibre's style layer, later changes to the caller's object do not reach it.
      spec = clone(spec);
    }
    const index = beforeId ? this.layerOrder.indexOf(beforeId) : this.layerOrder.length;
    if (beforeId && index === -1) {
      this.fireError(`Cannot add layer "${id}" before non-existing layer "${beforeId}".`);
      return;
    }
    this.layerOrder.splice(index, 0, id);
    this.layers.set(id, spec);
    if (spec.type === 'custom') spec.implementation.onAdd?.(this, this.gl);
  }

  /** MapLibre's `Style.removeLayer`; a custom layer's `onRemove(map, gl)` is called once it is out. */
  private dropLayer(id: string): void {
    this.checkLoaded();
    const layer = this.layers.get(id);
    if (!layer) {
      this.fireError(`Cannot remove non-existing layer "${id}".`);
      return;
    }
    this.layers.delete(id);
    this.layerOrder = this.layerOrder.filter((layerId) => layerId !== id);
    if (layer.type === 'custom') layer.implementation.onRemove?.(this, this.gl);
  }

  /**
   * The source `metadata` event, relayed by the map as `sourcedata`. MapLibre
   * fires it once a new source's metadata has loaded (the mock: right away),
   * and also, synchronously, when a source is removed.
   */
  private emitSourceData(id: string, source: any): void {
    this.emit('sourcedata', {
      type: 'sourcedata',
      dataType: 'source',
      sourceDataType: 'metadata',
      sourceId: id,
      isSourceLoaded: !this.tilesLoading,
      source: source.serialize()
    });
  }

  /** The layer a style setter targets, or `undefined` after firing `missingMessage`. */
  private styledLayer(id: string, missingMessage: string): any {
    this.checkLoaded();
    const layer = this.layers.get(id);
    if (!layer) this.fireError(missingMessage);
    return layer;
  }

  /**
   * MapLibre's `Map._updateStyle`: a new, still loading style replaces the
   * current one. Custom layers go with it, without a call to their
   * `onRemove`: `Style._remove` calls none (5.24.0 and 6.5.0). The style
   * URL request MapLibre holds is aborted. With a `transformStyle`, the
   * current style is serialized for it first.
   */
  private rebuildStyle(next: StyleSpec, call?: StyleCall): void {
    this.abortStyleRequest();
    this.diffStyleRequest = undefined;
    const previous = call?.options.transformStyle && this.styleDocumentLoaded ? this.serializeStyle() : undefined;
    this.pendingCall = call ? { call, previous } : undefined;
    this.styleDocumentLoaded = false;
    this.pendingStyle = next;
    this.sources.clear();
    this.layers.clear();
    this.layerOrder = [];
    // The new style has an image manager of its own, empty.
    this.images.clear();
    // The terrain stays until the new style loads, as MapLibre's map keeps it.
    this.emit('styledataloading', { type: 'styledataloading', dataType: 'style' });
  }

  /**
   * MapLibre's `Map._updateDiff` and `Style.setState`: the end state is
   * `next`, reached in place by the operations of maplibre-gl-style-spec's
   * `diff`, applied one at a time in its order:
   *
   * 1. the top-level fields (sprite, glyphs, light, ...), the camera aside;
   * 2. every layer whose source is removed or changed, in the layer order;
   * 3. the sources `next` lacks, in the current style's order, then `next`'s
   *    new and changed sources in its order: a changed one is removed and
   *    added again, a GeoJSON one whose data alone changed gets that data;
   * 4. the layers `next` lacks; then `next`'s layers from the top down, each
   *    one that is not already in place inserted under the one above it (so
   *    the topmost is appended to the layer order); then in-place changes to
   *    the layers left where they were.
   *
   * As in MapLibre, removing a source fires `sourcedata` synchronously, so
   * listeners run while the diff is half done, and an operation that throws
   * abandons the diff for a full rebuild. Custom layers, which the diff never
   * sees, stay where they are in the layer order.
   *
   * A diff that would change the terrain always throws: maplibre-gl 5.24.0 and
   * 6.5.0 run its `setTerrain` operation as `map.setTerrain.apply(style)`,
   * which fails on `this.style._checkLoaded()` (seen in a browser), so any
   * style change while terrain is on rebuilds the style from scratch.
   *
   * A projection that differs from the current one, a projection the map
   * set included, is put in place at once, before the rest: `Style.setState`
   * runs the diff's `setProjection` while it collects the operations (5.24.0
   * and 6.5.0), not as one of them. So a diff whose only change is the
   * projection applies it and fires nothing: `setState` finds no operations
   * and returns false.
   *
   * The `setStyle` call's `transformStyle`, if any, gets the serialized
   * current style and `next`, and the diff goes to what it returns
   * (`Style.setState`, 5.24.0 `style/style.ts` 867, 6.5.0 843): returning the
   * current style changes nothing and fires nothing.
   *
   * Simplification: removing a sprite fires no `styledata` (MapLibre's
   * `_unloadSprite` does).
   */
  private diffStyle(next: StyleSpec, call?: StyleCall): void {
    const before = this.serializeStyle();
    const transform = call?.options.transformStyle;
    const target = clone(transform ? transform(clone(before), next) : next);
    const { sources: nextSources = {}, layers: nextLayers = [], terrain, ...rest } = target;
    const { sources: beforeSources = {}, layers: beforeLayers = [], terrain: beforeTerrain, ...beforeRest } = before;
    const operations: (() => void)[] = [];
    const added: string[] = [];

    if (!deepEqual(beforeRest.projection, rest.projection)) {
      this.applyProjection(rest.projection as ProjectionSpec | undefined);
    }

    if (!deepEqual(beforeTerrain, terrain)) {
      this.abandonDiff(next, new TypeError("Cannot read properties of undefined (reading '_checkLoaded')"), call);
      return;
    }

    // 1. Top-level fields, the projection aside.
    for (const key of new Set([...Object.keys(beforeRest), ...Object.keys(rest)])) {
      if (!CAMERA_FIELDS.has(key) && key !== 'projection' && !deepEqual(beforeRest[key], rest[key])) {
        operations.push(() => {});
      }
    }

    // 3. Sources, collected first: their removals decide which layers go in 2.
    const removedSources = new Set<string>();
    const sourceOperations: (() => void)[] = [];
    for (const id of Object.keys(beforeSources)) {
      if (!(id in nextSources)) {
        removedSources.add(id);
        sourceOperations.push(() => this.dropSource(id));
      }
    }
    for (const [id, spec] of Object.entries(nextSources)) {
      const current = beforeSources[id];
      if (current === undefined) {
        sourceOperations.push(() => this.addStyleSource(id, spec, added));
      } else if (!deepEqual(current, spec)) {
        if (current.type === 'geojson' && spec.type === 'geojson' && onlyDataDiffers(current, spec)) {
          sourceOperations.push(() => this.sources.get(id)?.setData(spec.data));
        } else {
          removedSources.add(id);
          sourceOperations.push(() => this.dropSource(id), () => this.addStyleSource(id, spec, added));
        }
      }
    }

    // 2. The layers of removed and changed sources.
    const keptLayers: any[] = [];
    for (const layer of beforeLayers) {
      if (layer.source !== undefined && removedSources.has(layer.source)) {
        operations.push(() => this.dropLayer(layer.id));
      } else {
        keptLayers.push(layer);
      }
    }
    operations.push(...sourceOperations);

    // 4. Layers.
    this.diffLayers(keptLayers, nextLayers, operations);

    if (operations.length === 0) {
      this.markStyleReady(call);
      return;
    }
    try {
      operations.forEach((operation) => operation());
    } catch (error) {
      this.abandonDiff(next, error, call);
      return;
    }

    this.stylesheet = { version: 8, ...rest };
    this.markStyleReady(call);
    this.emit('styledata', { type: 'styledata', dataType: 'style' });
    this.emitSourceDataFor(added);
  }

  /**
   * MapLibre's `_updateDiff` catching a failed diff: a warning, then a full
   * rebuild of the style it was given, with the same options.
   */
  private abandonDiff(next: StyleSpec, error: unknown, call?: StyleCall): void {
    console.warn(`Unable to perform style diff: ${(error as Error).message}.  Rebuilding the style from scratch.`);
    this.rebuildStyle(next, call);
  }

  /** A source the diff adds; its `sourcedata` comes after the diff, as MapLibre's arrives asynchronously. */
  private addStyleSource(id: string, spec: any, added: string[]): void {
    this.insertSource(id, spec, false);
    added.push(id);
  }

  /** maplibre-gl-style-spec's `diffLayers`, pushing each operation onto `operations`. */
  private diffLayers(before: any[], after: any[], operations: (() => void)[]): void {
    const beforeById = new Map(before.map((layer) => [layer.id, layer]));
    const afterById = new Map(after.map((layer) => [layer.id, layer]));
    // The layer order as it will be after each operation, `before`'s layers only.
    const tracker = before.map((layer) => layer.id);
    // Layers added in their final shape, which need no in-place changes.
    const clean = new Set<string>();

    for (const layer of before) {
      if (!afterById.has(layer.id)) {
        operations.push(() => this.dropLayer(layer.id));
        tracker.splice(tracker.indexOf(layer.id), 1);
      }
    }

    for (let i = 0; i < after.length; i++) {
      const id = after[after.length - 1 - i].id;
      if (tracker[tracker.length - 1 - i] === id) continue;
      if (beforeById.has(id)) {
        operations.push(() => this.dropLayer(id));
        tracker.splice(tracker.indexOf(id), 1);
      }
      const insertBefore = tracker[tracker.length - i];
      operations.push(() => this.insertLayer(afterById.get(id), insertBefore));
      tracker.splice(tracker.length - i, 0, id);
      clean.add(id);
    }

    for (const layer of after) {
      const previous = beforeById.get(layer.id);
      if (clean.has(layer.id) || deepEqual(previous, layer)) continue;
      if (previous.source !== layer.source || previous['source-layer'] !== layer['source-layer'] || previous.type !== layer.type) {
        const insertBefore = tracker[tracker.indexOf(layer.id) + 1];
        operations.push(() => this.dropLayer(layer.id), () => this.insertLayer(layer, insertBefore));
      } else {
        // setPaintProperty, setLayoutProperty, setFilter, ...: the layer stays
        // where it is, and so does its object, which MapLibre changes in place.
        operations.push(() => {
          const current = this.layers.get(layer.id);
          for (const key of Object.keys(current)) delete current[key];
          Object.assign(current, clone(layer));
        });
      }
    }
  }

  /** `sourcedata` for each of these sources still on the map. */
  private emitSourceDataFor(ids: string[]): void {
    ids.forEach((id) => {
      const source = this.sources.get(id);
      if (source) this.emitSourceData(id, source);
    });
  }

  /**
   * Load a style document's sources, layers and terrain into an empty style,
   * as MapLibre's `Style._load` does, without events, and return the ids of
   * its sources.
   */
  private replaceStyleContent(style: StyleSpec): string[] {
    const { sources = {}, layers = [], terrain, ...rest } = style;
    this.stylesheet = { version: 8, ...rest };

    this.sources.clear();
    Object.entries(sources).forEach(([id, spec]) => this.sources.set(id, createSource(id, spec, this)));

    this.layers.clear();
    this.layerOrder = [];
    layers.forEach((layer) => {
      this.layers.set(layer.id, clone(layer));
      this.layerOrder.push(layer.id);
    });

    this.terrain = clone(terrain) ?? null;
    return Object.keys(sources);
  }

  /** MapLibre's `Style.serialize()`: custom layers are left out. */
  private serializeStyle(): StyleSpec {
    const sources = Object.fromEntries([...this.sources].map(([id, source]) => [id, source.serialize()]));
    const layers = this.layerOrder
      .map((id) => this.layers.get(id))
      .filter((layer) => layer.type !== 'custom')
      .map((layer) => clone(layer));
    return { ...this.stylesheet, sources, layers, ...(this.terrain ? { terrain: clone(this.terrain) } : {}) };
  }

  // ---------------------------------------------------------------------
  // Map API
  // ---------------------------------------------------------------------

  /** MapLibre's `Style.loaded()`: the style document and all its tiles have loaded. */
  isStyleLoaded = (): boolean => this.styleDocumentLoaded && !this.tilesLoading;
  loaded = (): boolean => this.styleDocumentLoaded && !this.tilesLoading;
  /**
   * MapLibre's `isSourceLoaded`: the tiles of the source have loaded (here,
   * none load while `setTilesLoading` says so). For a source not on the map
   * it fires an `error` and returns undefined, as maplibre-gl 5.24.1 and
   * 6.20.0 do. Whether a GeoJSON source's worker is busy is the source's own
   * `loaded()`.
   */
  isSourceLoaded = vi.fn((id: string): boolean | undefined => {
    if (!this.sources.has(id)) {
      this.fireError(`There is no tile manager with ID '${id}'`);
      return undefined;
    }
    return !this.tilesLoading;
  });
  /**
   * MapLibre's `querySourceFeatures(sourceId)`: the features of the source
   * in the tiles that cover the view. For a GeoJSON source, the features of
   * its data, then, when it clusters, each cluster a test defined
   * (`defineCluster`), as a query reports it (`clusterFeature`), once for
   * each of `tileCopies` tiles that hold it (MapLibre gives a feature once
   * per tile, and a point near a tile's edge is in its neighbour's buffer
   * too). None for a source not on the map, as in MapLibre (#194). The
   * `filter` of the parameters is not applied.
   */
  querySourceFeatures = vi.fn((sourceId: string, _parameters?: unknown): any[] => {
    const source = this.sources.get(sourceId);
    if (source?.type !== 'geojson') return [];
    const features = dataFeatures(source.data).map((feature) => clone(feature));
    if (!source.cluster) return features;
    const copies = source.tileCopies ?? 1;
    for (const clusterId of source.clusters.keys()) {
      for (let copy = 0; copy < copies; copy++) features.push(clusterFeatureOf(source, clusterId));
    }
    return features;
  });
  getCanvas = () => this.canvas;
  getCanvasContainer = () => this.canvasContainer;
  getZoom = () => this.zoom;
  getCenter = () => ({ lng: this.center[0], lat: this.center[1] });
  getBearing = () => this.bearing;
  getPitch = () => this.pitch;

  /** Like MapLibre, `undefined` until the style document has loaded. */
  getStyle = (): StyleSpec | undefined => (this.styleDocumentLoaded ? this.serializeStyle() : undefined);

  /** The ids of the style's images; like MapLibre, it goes through `Style._checkLoaded()`. */
  listImages = (): string[] => {
    this.checkLoaded();
    return [...this.images.keys()];
  };

  // ---------------------------------------------------------------------
  // Images (#123), as maplibre-gl 6.5.0 (`ui/map.ts`, `style/style.ts`,
  // `render/image_manager.ts`) and 5.x handle them
  // ---------------------------------------------------------------------

  /**
   * The style's images, by id: MapLibre's `ImageManager.images`. `addImage`
   * stores a new record (a copy of the pixels, `pixelRatio`, `sdf`, and the
   * object given as `userImage` unless it is an `HTMLImageElement` or an
   * `ImageBitmap`), `updateImage` replaces the pixels of the same record.
   * Unlike MapLibre's style methods, none of them waits for the style to
   * load: MapLibre does not either. A style rebuilt from scratch, and
   * `remove()`, drop them without calling any `onRemove` (`Style._remove`
   * calls none); a style diffed in keeps them.
   */
  images = new Map<string, FakeStyleImage>();
  /**
   * Test-only: the ids of the images added or removed, in order. MapLibre
   * marks them changed (`Style._afterImageUpdated`) and reloads the tiles
   * that asked for them (`_updateTilesForChangedImages`), so a symbol that
   * names an image shows it once it is added. `_afterImageUpdated` also
   * fires `data`, which the map fires as `styledata`, synchronously: before
   * `addImage` or `removeImage` returns (5.x and 6.x).
   */
  imageChanges: string[] = [];
  /** Test-only: the `loadImage` requests not answered yet; see `respondToImageRequest`. */
  imageRequests: { url: string; resolve: (response: unknown) => void; reject: (error: unknown) => void }[] = [];

  addImage = vi.fn((id: string, image: any, options: { pixelRatio?: number; sdf?: boolean } = {}) => {
    this.logStyleCall(`addImage ${id}`);
    const { pixelRatio = 1, sdf = false } = options;
    const element = isDecodedImage(image);
    if (!element && (image?.width === undefined || image?.height === undefined)) {
      this.fireError(
        'Invalid arguments to map.addImage(). The second argument must be an `HTMLImageElement`, `ImageData`, `ImageBitmap`, ' +
          'or object with `width`, `height`, and `data` properties with the same format as `ImageData`'
      );
      return this;
    }
    if (this.images.has(id)) {
      this.fireError(`An image named "${id}" already exists.`);
      return this;
    }
    const record: FakeStyleImage = { data: pixelsOf(image), pixelRatio, sdf, version: 0, userImage: element ? undefined : image };
    this.images.set(id, record);
    this.imageChanges.push(id);
    this.emit('styledata', { type: 'styledata', dataType: 'style' });
    record.userImage?.onAdd?.(this, id);
    return this;
  });

  getImage = vi.fn((id: string): FakeStyleImage | undefined => this.images.get(id));

  hasImage = vi.fn((id: string): boolean => {
    if (!id) {
      this.fireError('Missing required image id');
      return false;
    }
    return this.images.has(id);
  });

  updateImage = vi.fn((id: string, image: any) => {
    const existing = this.images.get(id);
    if (!existing) {
      this.fireError('The map has no image with that id. If you are adding a new image use `map.addImage(...)` instead.');
      return this;
    }
    const data = pixelsOf(image);
    if (data.width !== existing.data.width || data.height !== existing.data.height) {
      this.fireError('The width and height of the updated image must be that same as the previous version of the image');
      return this;
    }
    existing.data = data;
    existing.version += 1;
    return this;
  });

  removeImage = vi.fn((id: string) => {
    this.logStyleCall(`removeImage ${id}`);
    const image = this.images.get(id);
    if (!image) {
      this.fireError(`An image named "${id}" does not exist.`);
      return;
    }
    this.images.delete(id);
    image.userImage?.onRemove?.();
    this.imageChanges.push(id);
    this.emit('styledata', { type: 'styledata', dataType: 'style' });
  });

  /** MapLibre's `loadImage`: a request the test answers (`respondToImageRequest`) or fails (`failImageRequest`). */
  loadImage = vi.fn(
    (url: string) => new Promise((resolve, reject) => this.imageRequests.push({ url, resolve, reject }))
  );

  /** Test-only: answer the oldest `loadImage` request for `url` with `image`, as `{ data: image }`. */
  respondToImageRequest(url: string, image: unknown): void {
    this.takeImageRequest(url).resolve({ data: image, cacheControl: undefined, expires: undefined });
  }

  /** Test-only: fail the oldest `loadImage` request for `url` with `error`. */
  failImageRequest(url: string, error: unknown = new Error(`Could not load image at ${url}`)): void {
    this.takeImageRequest(url).reject(error);
  }

  private takeImageRequest(url: string): (typeof this.imageRequests)[number] {
    const request = this.imageRequests.find((candidate) => candidate.url === url);
    if (!request) throw new Error(`FakeMap: no loadImage request for ${url}`);
    this.imageRequests.splice(this.imageRequests.indexOf(request), 1);
    return request;
  }

  /**
   * Test-only: what a tile's symbols get when they ask for the images
   * `ids` (`ImageManager._getImagesForIds`, maplibre-gl 6.5.0): the images
   * the style has. For each missing one MapLibre fires `styleimagemissing`
   * and then warns, whatever the listeners did (6.x no longer looks again
   * after the event, as 5.x does).
   */
  requestImages(ids: string[]): Record<string, FakeStyleImage> {
    const found: Record<string, FakeStyleImage> = {};
    for (const id of ids) {
      const image = this.images.get(id);
      if (image) found[id] = image;
    }
    for (const id of ids.filter((candidate) => !(candidate in found))) {
      this.emit('styleimagemissing', { type: 'styleimagemissing', id });
      console.warn(
        `Image "${id}" could not be loaded. Please make sure you have added the image before it is needed with map.addImage(), ` +
          'resolved it with map.setMissingStyleImageResolver(), or included it in a "sprite" property in your style.'
      );
    }
    return found;
  }

  addSource = vi.fn((id: string, spec: any) => {
    this.logStyleCall(`addSource ${id}`);
    this.insertSource(id, spec);
    return this;
  });
  getSource = vi.fn((id: string) => this.sources.get(id));
  removeSource = vi.fn((id: string) => {
    this.logStyleCall(`removeSource ${id}`);
    this.dropSource(id);
    return this;
  });

  /**
   * Feature state, kept with the source object as MapLibre keeps it: in the
   * `TileManager` the style creates for a source when it is added (6.5.0
   * `tile/tile_manager.ts`; a `SourceCache` in 5.x). New data (`setData`)
   * keeps it; it goes with the source, and a source added again, by anyone,
   * starts with none. Refusals are those of `Style.setFeatureState` and
   * `Style.getFeatureState`, in their order.
   */
  setFeatureState = vi.fn((feature: FeatureIdentifier, state: Record<string, unknown>) => {
    this.checkLoaded();
    const source = this.sources.get(feature.source);
    if (!source) return this.fireError(`The source '${feature.source}' does not exist in the map's style.`);
    if (source.type === 'geojson' && feature.sourceLayer) {
      return this.fireError('GeoJSON sources cannot have a sourceLayer parameter.');
    }
    if (source.type === 'vector' && !feature.sourceLayer) {
      return this.fireError('The sourceLayer parameter must be provided for vector source types.');
    }
    if (feature.id === undefined) return this.fireError('The feature id parameter must be provided.');
    const states = this.featureStates.get(source) ?? new Map<string, Record<string, unknown>>();
    this.featureStates.set(source, states);
    const key = featureKey(feature);
    states.set(key, { ...states.get(key), ...state });
  });

  getFeatureState = vi.fn((feature: FeatureIdentifier): Record<string, unknown> | undefined => {
    this.checkLoaded();
    const source = this.sources.get(feature.source);
    if (!source) {
      this.fireError(`The source '${feature.source}' does not exist in the map's style.`);
      return undefined;
    }
    if (source.type === 'vector' && !feature.sourceLayer) {
      this.fireError('The sourceLayer parameter must be provided for vector source types.');
      return undefined;
    }
    // MapLibre reports a missing id and answers all the same.
    if (feature.id === undefined) this.fireError('The feature id parameter must be provided.');
    return { ...this.featureStates.get(source)?.get(featureKey(feature)) };
  });

  /**
   * MapLibre's `removeFeatureState`: with a `key`, that key of the feature;
   * with an id alone, all of the feature's state; with neither, the state
   * of every feature of the source (of its source layer, for a vector
   * source). A GeoJSON source ignores `sourceLayer`. Refusals are those of
   * `Style.removeFeatureState`, in their order.
   */
  removeFeatureState = vi.fn((target: FeatureIdentifier, key?: string) => {
    this.checkLoaded();
    const source = this.sources.get(target.source);
    if (!source) return this.fireError(`The source '${target.source}' does not exist in the map's style.`);
    const sourceLayer = source.type === 'vector' ? target.sourceLayer : undefined;
    if (source.type === 'vector' && !sourceLayer) {
      return this.fireError('The sourceLayer parameter must be provided for vector source types.');
    }
    if (key && typeof target.id !== 'string' && typeof target.id !== 'number') {
      return this.fireError('A feature id is required to remove its specific state property.');
    }
    const states = this.featureStates.get(source) ?? new Map<string, Record<string, unknown>>();
    this.featureStates.set(source, states);
    // MapLibre keeps an emptied feature's state object (`coalesceChanges` sets it to `{}`).
    if (target.id === undefined) {
      const layer = `${sourceLayer ?? ''}/`;
      for (const stored of [...states.keys()]) if (stored.startsWith(layer)) states.set(stored, {});
      return;
    }
    const stored = featureKey({ ...target, sourceLayer });
    if (!key) {
      states.set(stored, {});
      return;
    }
    const state = states.get(stored);
    if (!state) {
      // maplibre-gl 5 deletes the key from the feature's state object on the next frame, and
      // throws there, on every frame after: `SourceFeatureState.coalesceChanges`.
      featureStateViolations.push(
        `removeFeatureState of key "${key}" of feature "${String(target.id)}" on source "${target.source}", ` +
          'which has no state on that source: maplibre-gl 5 throws on every frame after it'
      );
      throw new TypeError('Cannot convert undefined or null to object');
    }
    delete state[key];
  });

  /** The feature state of each source object on the map; see `setFeatureState`. */
  private featureStates = new WeakMap<object, Map<string, Record<string, unknown>>>();
  addLayer = vi.fn((layer: any, beforeId?: string) => {
    this.logStyleCall(`addLayer ${layer?.id}`);
    this.insertLayer(layer, beforeId);
    return this;
  });
  getLayer = vi.fn((id: string) => this.layers.get(id));
  getLayersOrder = (): string[] => [...this.layerOrder];

  /**
   * MapLibre's `queryRenderedFeatures(point, { layers })`: the features of
   * the layers `layers` names (every layer, without it) drawn under
   * `point`, topmost first. The mock draws nothing: a test says what each
   * layer has under a point with `drawFeatures`, and the layers report it
   * in their order from the top. As in MapLibre (`Style.queryRenderedFeatures`,
   * 6.5.0 and 5.15.0 `src/style/style.ts`), a layer that is not in the style
   * fires an error event, and nothing is found.
   *
   * A feature of a GeoJSON source has the id MapLibre reports there
   * (`reportedId`): a test draws the feature as its data has it.
   *
   * The geometry reaches `drawFeatures` as MapLibre reads it (`queryGeometry`):
   * `{ x, y }` for a point, `[x, y]`; a box `{ box: true, minX, minY, maxX,
   * maxY }` for two points, `[[x1, y1], [x2, y2]]`; and the whole canvas
   * for anything else, which MapLibre takes for the options (6.5.0
   * `src/ui/map.ts` 2557: a first argument that is neither a `Point` nor an
   * array). A layer MapLibre builds no bucket for answers nothing: one with
   * `visibility: "none"`, or outside its zoom range (`StyleLayer.isHidden`,
   * `src/source/worker_tile.ts` 109); its opacity, or its colour's, is not
   * looked at.
   */
  queryRenderedFeatures = vi.fn((geometry?: unknown, given?: { layers?: string[] }): any[] => {
    const options = given ?? (Array.isArray(geometry) ? {} : ((geometry as { layers?: string[] } | undefined) ?? {}));
    const layers = options.layers ?? [...this.layerOrder];
    const missing = layers.find((id) => !this.layers.has(id));
    if (missing !== undefined) {
      this.fireError(`The layer '${missing}' does not exist in the map's style and cannot be queried for features.`);
      return [];
    }
    const at = this.queryGeometry(geometry);
    const fromTop = [...this.layerOrder].reverse().filter((id) => layers.includes(id) && !this.hidden(id));
    return fromTop.flatMap((id) => (this.featuresDrawn.get(id)?.(at) ?? []).map((feature) => this.reportedId(id, feature)));
  });

  /** The geometry of a query as `drawFeatures` gets it; see `queryRenderedFeatures`. */
  private queryGeometry(geometry: unknown): any {
    if (Array.isArray(geometry) && typeof geometry[0] === 'number') return { x: geometry[0], y: geometry[1] };
    if (Array.isArray(geometry) && Array.isArray(geometry[0]) && Array.isArray(geometry[1])) {
      const [[x1, y1], [x2, y2]] = geometry as [number, number][];
      return { box: true, minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) };
    }
    return { box: true, minX: 0, minY: 0, maxX: CANVAS_SIZE.width, maxY: CANVAS_SIZE.height };
  }

  /** Whether MapLibre builds no bucket for layer `id` at the map's zoom: not shown, or out of its zoom range. */
  private hidden(id: string): boolean {
    const layer = this.layers.get(id);
    if (layer?.layout?.visibility === 'none') return true;
    if (typeof layer?.minzoom === 'number' && this.zoom < layer.minzoom) return true;
    return typeof layer?.maxzoom === 'number' && this.zoom >= layer.maxzoom;
  }

  /**
   * `feature`, of layer `layerId`, with the id a query of maplibre-gl 5 and
   * 6 reports for it on a GeoJSON source without `generateId`: the property
   * `promoteId` names (`FeatureIndex.getId`, `src/data/feature_index.ts`, a
   * boolean as a number), or for a cluster, which has none, its
   * `cluster_id` (the same lines of 6.5.0 and 5.15.0); without it the feature's "id" as the tile holds
   * it, a string through `parseInt` (@maplibre/vt-pbf `FeatureWrapper`), so
   * that one that is not a number is `NaN`, which the tile writes as 0 (pbf
   * `writeVarint`, `+val || 0`), and a number that is `NaN` no id at all.
   */
  private reportedId(layerId: string, feature: any): any {
    const sourceId = this.layers.get(layerId)?.source;
    const source = typeof sourceId === 'string' ? this.sources.get(sourceId) : undefined;
    if (source?.type !== 'geojson' || source.generateId === true) return feature;
    if (typeof source.promoteId === 'string') {
      const id = feature.properties?.[source.promoteId];
      // A cluster has no such property: its id is its cluster_id (#178).
      if (id === undefined && feature.properties?.cluster) return { ...feature, id: Number(feature.properties.cluster_id) };
      return { ...feature, id: typeof id === 'boolean' ? Number(id) : id };
    }
    if (typeof feature.id === 'string') {
      const id = Number.parseInt(feature.id, 10);
      return { ...feature, id: Number.isNaN(id) ? 0 : id };
    }
    return typeof feature.id === 'number' && Number.isNaN(feature.id) ? { ...feature, id: undefined } : feature;
  }

  /** What each layer draws under a point, for `queryRenderedFeatures`; see `drawFeatures`. */
  private featuresDrawn = new Map<string, (point: any) => any[]>();

  /**
   * Make layer `layerId` draw `features` under any point, or under each
   * point what `features` gives for it, topmost first, for
   * `queryRenderedFeatures`; again for the layer added again.
   */
  drawFeatures(layerId: string, features: any[] | ((point: any) => any[])): void {
    this.featuresDrawn.set(layerId, typeof features === 'function' ? features : () => features);
  }

  /** Whose answers the cluster methods of the map's GeoJSON sources give: geojson-vt's (maplibre-gl 6, and 5.24.1), or supercluster's, as older 5 releases, with `useClustersOf5` (#178). */
  clusterMajor: 5 | 6 = 6;

  /** Whether `Marker.addTo` names and gives a role to any marker's element, as maplibre-gl 5.15.0 does (`useMarkersOf5`, #194). */
  markersOf5 = false;

  /** The source of MapLibre's worker for the id `id`: the one on the map under that id, which its cluster methods ask. */
  workerSource(id: string): Record<string, any> | undefined {
    return this.sources.get(id);
  }

  /**
   * Test-only: give the clustered GeoJSON source `sourceId` the cluster
   * `clusterId`, which its cluster methods answer for until its data or
   * cluster options change (#178). The mock clusters nothing itself.
   */
  defineCluster(sourceId: string, clusterId: number, cluster: FakeCluster): void {
    const source = this.sources.get(sourceId);
    if (source?.type !== 'geojson') throw new Error(`No GeoJSON source "${sourceId}" to define a cluster on`);
    source.clusters.set(clusterId, cluster);
  }

  /**
   * Test-only: the cluster `clusterId` of the source `sourceId` as a query
   * reports it, for `drawFeatures`: a Point feature whose id is its
   * `cluster_id`, with `cluster`, `cluster_id`, `point_count` and
   * `point_count_abbreviated` (#178).
   */
  clusterFeature(sourceId: string, clusterId: number): any {
    return clusterFeatureOf(this.sources.get(sourceId) ?? { id: sourceId }, clusterId);
  }
  /** Asks for a frame; the mock draws none: `renderFrame()` draws one. */
  triggerRepaint = vi.fn();
  /**
   * MapLibre's `Map.redraw()`: one frame drawn at once, as `renderFrame()`
   * draws it, so it throws where that does. A removed map has no style left
   * to draw (`Map.remove()` deletes it): nothing happens.
   */
  redraw = vi.fn(() => {
    if (!this.removed) this.renderFrame();
    return this;
  });

  /**
   * Test-only: draw one frame of the custom layers, as MapLibre's painter
   * does: the offscreen pass first, each one's `prerender(gl, options)` if it
   * has one, then each one's `render(gl, options)`, in the layer order, with
   * the map's WebGL context and, for `render`, the depth test on, as
   * MapLibre sets it for a custom layer; skipping a layer hidden at the
   * map's zoom (`StyleLayer.isHidden`: below its `minzoom`, or at or above
   * its `maxzoom`). `options` are those MapLibre 5 and 6 pass (`drawCustom`):
   * `shaderData` for the projection drawn (see `customLayerOptions`) and
   * `defaultProjectionData`, whose `mainMatrix` the mock fills from the
   * camera, so that a camera change changes it.
   *
   * While terrain is on and a style rebuilt from scratch has not loaded
   * yet, it throws first, as MapLibre's render loop does (#51, #78):
   * `Map._render` paints whether or not the style has loaded,
   * `Painter.render` starts with `maybeDrawDepth`, which with terrain on
   * draws the terrain's depth through `useProgram`, and `useProgram` reads
   * `this.style.projection.shaderPreludeCode`, a projection a new Style only
   * gets in `Style._load` (maplibre-gl 5.24.0: `ui/map.ts` `_render`,
   * `render/painter.ts` 510, 624-644 and 729-735, `style/style.ts` 495;
   * 6.5.0: `render/painter.ts` 558, 666 and 831-833). With the terrain off,
   * a loading style draws nothing and throws nothing.
   *
   * Before the custom layers, the images symbol layers name get their
   * render callbacks (`renderImages`); after them, `render` fires, as
   * MapLibre fires it once a frame is drawn.
   */
  renderFrame(): void {
    if (this.terrain && !this.styleDocumentLoaded) {
      throw new TypeError("Cannot read properties of undefined (reading 'shaderPreludeCode')");
    }
    this.renderImages();
    const options = this.customLayerOptions();
    const drawn = this.layerOrder
      .map((id) => this.layers.get(id))
      .filter((layer) => layer?.type === 'custom')
      .filter((layer) => !((layer.minzoom && this.zoom < layer.minzoom) || (layer.maxzoom && this.zoom >= layer.maxzoom)));
    for (const layer of drawn) layer.implementation.prerender?.(this.gl, options);
    for (const layer of drawn) {
      // MapLibre's depth mode for a custom layer (`getDepthModeForSublayer`, read-only): layers above it,
      // drawn first in the opaque pass, hide what it draws under them.
      this.gl.enable(this.gl.DEPTH_TEST);
      layer.implementation.render(this.gl, options);
    }
    this.emit('render', { type: 'render' });
  }

  /**
   * The render callbacks of a frame (#123): each image a symbol layer on
   * the map names in its `icon-image` (any string in it, expressions
   * included), when added with a `render` method (a `StyleImageInterface`),
   * gets one call, and the pixels it then has replace the image's when it
   * returns true, as MapLibre's tiles do before they draw
   * (`ImageManager.dispatchRenderCallbacks`, `renderStyleImage`). An image
   * no layer names gets no call: MapLibre calls it only for a frame that
   * uses it.
   */
  private renderImages(): void {
    const named = new Set<string>();
    const collect = (value: unknown): void => {
      if (typeof value === 'string') named.add(value);
      else if (Array.isArray(value)) value.forEach(collect);
    };
    for (const id of this.layerOrder) {
      const layer = this.layers.get(id);
      if (layer?.type === 'symbol') collect(layer.layout?.['icon-image']);
    }
    for (const id of named) {
      const image = this.images.get(id);
      if (image?.userImage?.render?.()) {
        image.data = { ...image.data, data: new Uint8Array(image.userImage.data.buffer.slice(0)) };
        image.version += 1;
      }
    }
  }

  /**
   * The options a custom layer's `prerender` and `render` get, as MapLibre 5
   * and 6 build them (`drawCustom`): `shaderData` names the projection's
   * shader variant, `mercator` or `globe`, and gives its prelude, which
   * declares `projectTile` and the projection uniforms MapLibre's own
   * prelude has (the globe one declares more of them); the mock's prelude
   * is a stand-in, never compiled. `defaultProjectionData` carries those
   * uniforms' values. Test-only: `mainMatrix` starts with the camera (zoom,
   * centre, bearing, pitch), so a camera change changes it.
   */
  customLayerOptions(): Record<string, unknown> {
    const globe = this.drawn !== 'mercator';
    const mainMatrix = new Float32Array(16);
    mainMatrix.set([this.zoom, this.center[0], this.center[1], this.bearing, this.pitch]);
    const prelude =
      'const float PI = 3.141592653589793;\nuniform mat4 u_projection_matrix;\n' +
      (globe
        ? 'uniform highp vec4 u_projection_tile_mercator_coords;\nuniform highp vec4 u_projection_clipping_plane;\n' +
          'uniform highp float u_projection_transition;\nuniform mat4 u_projection_fallback_matrix;\n' +
          'vec4 projectTile(vec2 p) { return u_projection_matrix * vec4(p, 0.0, 1.0); }\n'
        : 'vec4 projectTile(vec2 p) { return u_projection_matrix * vec4(p, 0.0, 1.0); }\n');
    return {
      farZ: 100,
      nearZ: 1,
      fov: 0.6435,
      modelViewProjectionMatrix: mainMatrix,
      projectionMatrix: mainMatrix,
      shaderData: { variantName: globe ? 'globe' : 'mercator', vertexShaderPrelude: prelude, define: globe ? '#define GLOBE' : '' },
      defaultProjectionData: {
        mainMatrix,
        fallbackMatrix: mainMatrix,
        tileMercatorCoords: [0, 0, 1, 1],
        clippingPlane: globe ? [0, 0, 1, 0] : [0, 0, 0, 0],
        projectionTransition: globe ? 1 : 0
      }
    };
  }

  /** MapLibre's device pixel ratio; a test may change it. */
  pixelRatio = 1;
  getPixelRatio = (): number => this.pixelRatio;

  /**
   * MapLibre's `getBounds()` for a viewport of 1024 by 512 CSS pixels, the
   * size of the mock's drawing buffer, around the centre at the zoom, on
   * Mercator: longitudes are not wrapped (a view across the antimeridian
   * may end past 180), latitudes stop at Mercator's ±85.051129.
   */
  getBounds = () => {
    const worldSize = 512 * 2 ** this.zoom;
    const x = (this.center[0] + 180) / 360;
    const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + (this.center[1] * Math.PI) / 360)) / (2 * Math.PI);
    const latitude = (my: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * Math.min(1, Math.max(0, my))))) * 180) / Math.PI;
    const [west, east] = [(x - 512 / worldSize) * 360 - 180, (x + 512 / worldSize) * 360 - 180];
    const [north, south] = [latitude(y - 256 / worldSize), latitude(y + 256 / worldSize)];
    return {
      getWest: () => west,
      getSouth: () => south,
      getEast: () => east,
      getNorth: () => north,
      toArray: () => [
        [west, south],
        [east, north]
      ]
    };
  };
  moveLayer = vi.fn((id: string, beforeId?: string) => {
    this.logStyleCall(`moveLayer ${id}`);
    this.checkLoaded();
    if (!this.layers.has(id)) {
      this.fireError(`The layer '${id}' does not exist in the map's style and cannot be moved.`);
      return this;
    }
    if (id === beforeId) return this;
    this.layerOrder = this.layerOrder.filter((layerId) => layerId !== id);
    const index = beforeId ? this.layerOrder.indexOf(beforeId) : this.layerOrder.length;
    if (beforeId && index === -1) {
      // MapLibre 6.5.0 has already taken the layer out of its order here and
      // does not put it back: the layer still exists but is no longer drawn.
      this.fireError(`Cannot move layer "${id}" before non-existing layer "${beforeId}".`);
      return this;
    }
    this.layerOrder.splice(index, 0, id);
    return this;
  });
  /** As in MapLibre, a null or undefined bound leaves that bound unchanged. */
  setLayerZoomRange = vi.fn((id: string, minzoom?: number | null, maxzoom?: number | null) => {
    this.logStyleCall(`setLayerZoomRange ${id}`);
    const layer = this.styledLayer(id, `Cannot set the zoom range of non-existing layer "${id}".`);
    if (!layer) return this;
    if (minzoom != null) layer.minzoom = minzoom;
    if (maxzoom != null) layer.maxzoom = maxzoom;
    return this;
  });
  removeLayer = vi.fn((id: string) => {
    this.logStyleCall(`removeLayer ${id}`);
    this.dropLayer(id);
    return this;
  });
  /** A null or undefined value resets the property to its default. */
  setPaintProperty = vi.fn((id: string, name: string, value: unknown) => {
    this.logStyleCall(`setPaintProperty ${id}`);
    const layer = this.styledLayer(id, `Cannot style non-existing layer "${id}".`);
    if (layer) layer.paint = withProperty(layer.paint, name, value);
    return this;
  });
  setLayoutProperty = vi.fn((id: string, name: string, value: unknown) => {
    this.logStyleCall(`setLayoutProperty ${id}`);
    const layer = this.styledLayer(id, `Cannot style non-existing layer "${id}".`);
    if (layer) layer.layout = withProperty(layer.layout, name, value);
    return this;
  });
  /**
   * MapLibre's `getLayoutProperty`: the value the layer's layout has, or
   * `undefined` (`visibility` too, when none was given); an error event for
   * a layer that is not on the map.
   */
  getLayoutProperty = vi.fn((id: string, name: string): unknown => {
    const layer = this.layers.get(id);
    if (!layer) {
      this.fireError(`Cannot get style of non-existing layer "${id}".`);
      return undefined;
    }
    return layer.layout?.[name];
  });
  setFilter = vi.fn((id: string, filter?: unknown) => {
    this.logStyleCall(`setFilter ${id}`);
    const layer = this.styledLayer(id, `Cannot filter non-existing layer "${id}".`);
    if (!layer) return this;
    if (filter == null) {
      delete layer.filter;
    } else {
      layer.filter = clone(filter);
    }
    return this;
  });

  setTerrain = vi.fn((options: any) => {
    this.logStyleCall(`setTerrain ${options ? options.source : null}`);
    // MapLibre's `this.style._checkLoaded()`, on a map whose style `remove()` deleted.
    if (this.removed) throw new TypeError(REMOVED_STYLE);
    this.checkLoaded();
    if (options && !this.sources.has(options.source)) {
      throw new Error(`cannot load terrain, because there exists no source with ID: ${options.source}`);
    }
    this.terrain = options ?? null;
    this.emit('terrain', { type: 'terrain', terrain: options });
    return this;
  });
  getTerrain = () => this.terrain;

  /**
   * MapLibre's `Style.setProjection`: the projection goes into the style's
   * stylesheet, the very object given (`undefined` takes it out), and is
   * drawn; `projectiontransition` fires when the name drawn changes, as
   * `Style.setProjection` returns early for the one it draws. Refused while
   * the style document loads. The next style load or diff replaces it with
   * the next style's projection (see `finishStyleLoad` and `diffStyle`).
   */
  setProjection = vi.fn((projection?: ProjectionSpec) => {
    const type = projection?.type;
    this.logStyleCall(`setProjection ${type === undefined ? null : typeof type === 'string' ? type : JSON.stringify(type)}`);
    this.checkLoaded();
    this.applyProjection(projection);
    return this;
  });

  /** The projection of the style's stylesheet; `undefined` while a style document loads, as MapLibre's new Style has none yet. */
  getProjection = vi.fn((): ProjectionSpec | undefined =>
    this.styleDocumentLoaded ? (this.stylesheet.projection as ProjectionSpec | undefined) : undefined
  );

  /**
   * MapLibre's `Style.setSky` (5.24.1 and 6.5.0): the sky goes into the
   * style's stylesheet, the very object given (`undefined` takes it out),
   * unless each property it gives already has that value: then the sky stays
   * as it is, its object included. Refused while the style document loads.
   * The next style load or diff replaces it with the next style's sky (see
   * `finishStyleLoad` and `diffStyle`). It fires no event: MapLibre's
   * `styledata` for it comes on the next frame.
   */
  setSky = vi.fn((sky?: Record<string, unknown>) => {
    this.logStyleCall(sky ? 'setSky' : 'setSky null');
    this.checkLoaded();
    const current = this.stylesheet.sky as Record<string, unknown> | undefined;
    if (sky && current && Object.keys(sky).every((key) => deepEqual(sky[key], current[key]))) return this;
    if (sky) {
      this.stylesheet.sky = sky;
    } else {
      delete this.stylesheet.sky;
    }
    return this;
  });

  /** The sky of the style's stylesheet; `undefined` while a style document loads, as MapLibre's new Style has none yet. */
  getSky = (): Record<string, unknown> | undefined =>
    this.styleDocumentLoaded ? (this.stylesheet.sky as Record<string, unknown> | undefined) : undefined;

  /** Test-only: the name of the projection MapLibre draws, `mercator` for a style that declares none. */
  get drawnProjection(): string {
    return this.drawn;
  }

  /** `Style.setProjection` without the load check. */
  private applyProjection(projection: ProjectionSpec | undefined): void {
    if (projection == null) {
      delete this.stylesheet.projection;
    } else {
      this.stylesheet.projection = projection;
    }
    this.drawProjection(projection?.type);
  }

  /**
   * Draw the projection of `type`, mercator when undefined, firing
   * `projectiontransition` as `Map.migrateProjection` does: only when the
   * name drawn is not `type`, unless `always` (`Style._load` migrates on
   * every load).
   */
  private drawProjection(type: unknown, always = false): void {
    const resolved = type ?? 'mercator';
    if (!always && this.drawn === resolved) return;
    this.drawn = projectionName(resolved);
    this.emit('projectiontransition', { type: 'projectiontransition', newProjection: this.drawn });
  }

  /**
   * By default MapLibre diffs the new style against the current one, and the
   * result matches the new style: sources and layers added at runtime are
   * dropped unless the new style has them too. The diff runs one operation at
   * a time (see `diffStyle`), firing `sourcedata` for each source it removes.
   * `styledata` fires when something changed (MapLibre fires it on the next
   * frame; 6.5.0 and 5.24.0 also fire `style.load` on this path, 5.0.0 does
   * not, so the mock leaves it out).
   *
   * `{ diff: false }`, a style document that has not loaded yet, or a diff
   * that fails (one that would change the terrain always does) takes the
   * full-rebuild path instead: sources and layers are gone and style changes
   * throw until `finishStyleLoad()` loads the new style.
   *
   * A style URL is fetched before it is diffed, as in MapLibre: the current
   * style stays, and takes changes, until `respondToStyleRequest()` delivers
   * the style (or `failStyleRequest()` fails the fetch). A new `setStyle`
   * aborts the request MapLibre holds, and MapLibre can lose track of one
   * (see `abortStyleRequest`), so several can be in flight. On the
   * full-rebuild path, the URL stands for whatever `finishStyleLoad()` is
   * given: a style with no sources or layers by default.
   *
   * `transformStyle` (MapLibre's `StyleSwapOptions`) gets the current style
   * and the new one, and the map takes what it returns, on the diff (see
   * `diffStyle`) and the rebuild (see `finishStyleLoad`) paths. With it, a
   * rebuild asked for while a style document loads waits for that one to
   * load (`Map._updateStyle`: "transformStyle relies on having previous
   * style serialized"), 5.24.0 `ui/map.ts` 2114-2118, 6.5.0 2697-2701.
   */
  setStyle = vi.fn((style: StyleSpec | string | null, options: SetStyleOptions = {}) => {
    this.logStyleCall('setStyle');
    const call: StyleCall = { options };
    this.lastAsked = call;
    // `_diffStyle` and `_updateStyle` both abort the request MapLibre holds first.
    this.abortStyleRequest();
    this.diffStyleRequest = undefined;
    const next = style && typeof style === 'object' ? style : EMPTY_STYLE;
    if (options.diff === false || !this.styleDocumentLoaded) {
      if (!this.styleDocumentLoaded && options.transformStyle) {
        this.once('style.load', () => this.rebuildStyle(next, call));
      } else {
        this.rebuildStyle(next, call);
      }
    } else if (typeof style === 'string') {
      const request = { url: style, call };
      this.styleRequests.push(request);
      this.diffStyleRequest = request;
    } else {
      this.diffStyle(next, call);
    }
    return this;
  });

  getContainer = () => this.container;

  /**
   * MapLibre's `Map.remove()`: every control on the map gets its `onRemove`
   * and the map forgets them (`hasControl` answers false, and a later
   * `removeControl` calls `onRemove` a second time, which MapLibre's own
   * controls throw on), the control corners leave the map container, the
   * style goes (`setStyle(null)`, which fires no source or style events and
   * drops a style URL still being fetched) and `remove` fires last. Unlike
   * MapLibre, whose style methods then throw for want of a style, the mock
   * keeps answering with an empty style; tests that need the throw stub it.
   * Except for the terrain, as in MapLibre: the map keeps it
   * (`getTerrain()` still answers with it) and `setTerrain` throws
   * `REMOVED_STYLE`, also while `remove` fires. The canvas container stays.
   * Custom layers go without a call to their `onRemove`, as with a rebuilt
   * style, and the WebGL context is lost (MapLibre calls `loseContext()`)
   * before `remove` fires.
   */
  remove = vi.fn(() => {
    for (const control of this.controls) control.onRemove(this);
    this.controls = [];
    this.controlContainer.remove();
    this.styleRequests = [];
    this.diffStyleRequest = undefined;
    this.sources.clear();
    this.layers.clear();
    this.layerOrder = [];
    this.images.clear();
    this.gl.loseContext();
    this.removed = true;
    this.emit('remove', { type: 'remove' });
  });
  /** `remove()` was called. */
  removed = false;

  // As in MapLibre (`Map.addControl`, `removeControl`, `hasControl`): the
  // element returned by `onAdd` goes into the corner for `position` (the
  // control's `getDefaultPosition()`, or top-right, when none is given),
  // appended at the top and prepended at the bottom, so that the first
  // control added stays nearest the corner. The map keeps a list of its
  // controls; removal calls `onRemove`, which takes the element away.
  addControl = vi.fn((control: Control, position?: ControlPosition) => {
    this.placeControl(control, position);
    return this;
  });
  protected placeControl(control: Control, position?: ControlPosition): void {
    const at = position ?? control.getDefaultPosition?.() ?? 'top-right';
    const element = control.onAdd(this);
    this.controls.push(control);
    const corner = this.controlPositions[at];
    if (at.startsWith('bottom')) {
      corner.insertBefore(element, corner.firstChild);
    } else {
      corner.appendChild(element);
    }
  }
  removeControl = vi.fn((control: Control) => {
    const index = this.controls.indexOf(control);
    if (index > -1) this.controls.splice(index, 1);
    control.onRemove(this);
    return this;
  });
  hasControl = (control: Control): boolean => this.controls.includes(control);

  // ---------------------------------------------------------------------
  // Camera
  // ---------------------------------------------------------------------

  // Each camera method is a spy that moves the camera. The ones MapLibre
  // carries out at once (`jumpTo` and the `set*` methods, which call it) fire
  // their events synchronously, as MapLibre does. The ones it animates over
  // several frames, firing `moveend` when the animation ends, end at once in
  // the mock, with the same events; `fitBounds` only centres the bounds, as
  // the mock has no viewport size to fit them to. With `animateFlights`,
  // `flyTo` animates (see `flyTo`). As in MapLibre, every camera method and
  // every gesture first stops a flight under way.
  jumpTo = vi.fn((options: CameraTarget, eventData?: object) => this.moveCamera(options, eventData));
  setCenter = vi.fn((center: LngLatLike, eventData?: object) => this.moveCamera({ center }, eventData));
  setZoom = vi.fn((zoom: number, eventData?: object) => this.moveCamera({ zoom }, eventData));
  setBearing = vi.fn((bearing: number, eventData?: object) => this.moveCamera({ bearing }, eventData));
  setPitch = vi.fn((pitch: number, eventData?: object) => this.moveCamera({ pitch }, eventData));

  /**
   * Test-only: `true` makes `flyTo` animate, as MapLibre does, instead of
   * ending at once. The flight takes its `duration`, or a nominal
   * `NOMINAL_FLIGHT` when it has none (MapLibre works one out from `speed`
   * and `curve`), and moves on a timer, so fake timers drive it. As
   * MapLibre's flyTo, it fires `movestart`, `zoomstart` and the `rotatestart`
   * and `pitchstart` of what it changes, then `move` and those changes on
   * every frame, then their `*end` events and `moveend` when it ends. It
   * goes in a straight line, not along MapLibre's zoom-out arc, and lands
   * exactly on its target. A `duration` of 0 ends at once.
   */
  animateFlights = false;
  private flight?: { timer: ReturnType<typeof setTimeout>; changes: Set<'zoom' | 'rotate' | 'pitch'>; eventData: object };

  flyTo = vi.fn((options: CameraTarget & { duration?: number }, eventData: object = {}) => {
    if (!this.animateFlights || options.duration === 0) return this.moveCamera(options, eventData);
    this.endFlight();
    this.stopHandlers();

    const start = { center: this.center, zoom: this.zoom, bearing: this.bearing, pitch: this.pitch };
    const center = options.center === undefined ? start.center : ([toLngLat(options.center).lng, toLngLat(options.center).lat] as [number, number]);
    const target = {
      center,
      zoom: options.zoom ?? (options.center === undefined ? start.zoom : this.zoomForCentre(start.center[1], center[1])),
      bearing: options.bearing ?? start.bearing,
      pitch: options.pitch ?? start.pitch
    };
    const duration = options.duration ?? NOMINAL_FLIGHT;
    const changes = new Set<'zoom' | 'rotate' | 'pitch'>(['zoom']);
    if (target.bearing !== start.bearing) changes.add('rotate');
    if (target.pitch !== start.pitch) changes.add('pitch');
    const fire = (type: string) => this.emit(type, { type, ...eventData });

    fire('movestart');
    changes.forEach((kind) => fire(`${kind}start`));
    let elapsed = 0;
    const frame = () => {
      elapsed = Math.min(elapsed + FRAME, duration);
      const k = elapsed / duration;
      const along = (from: number, to: number) => (k === 1 ? to : from + (to - from) * k);
      this.applyCamera({
        center: [along(start.center[0], target.center[0]), along(start.center[1], target.center[1])],
        zoom: along(start.zoom, target.zoom),
        bearing: along(start.bearing, target.bearing),
        pitch: along(start.pitch, target.pitch)
      });
      fire('move');
      changes.forEach(fire);
      if (k === 1) {
        this.endFlight();
      } else if (this.flight) {
        // The last frame lands on the duration exactly.
        this.flight.timer = setTimeout(frame, Math.min(FRAME, duration - elapsed));
      }
    };
    this.flight = { timer: setTimeout(frame, Math.min(FRAME, duration)), changes, eventData };
    return this;
  });

  /**
   * MapLibre's `stop()`: a flight under way ends where it is, firing its
   * `*end` events and `moveend`; on maplibre-gl 5 it resets the gesture
   * handlers too (see `useCameraStopOf5`).
   */
  stop = vi.fn(() => {
    this.endFlight();
    this.stopHandlers();
    return this;
  });

  /** Whether a flight or a gesture is under way. */
  isMoving = (): boolean => this.flight !== undefined || this.gesture !== undefined;

  private endFlight(): void {
    const flight = this.flight;
    if (!flight) return;
    this.flight = undefined;
    clearTimeout(flight.timer);
    const fire = (type: string) => this.emit(type, { type, ...flight.eventData });
    flight.changes.forEach((kind) => fire(`${kind}end`));
    fire('moveend');
  }

  easeTo = vi.fn((options: CameraTarget, eventData?: object) => this.moveCamera(options, eventData));
  // MapLibre works the zoom out from the bounds, so it is never a centre alone.
  fitBounds = vi.fn((bounds: [LngLatLike, LngLatLike], _options?: object, eventData?: object) =>
    this.moveCamera({ center: centreOf(bounds), zoom: this.zoom }, eventData)
  );
  zoomIn = vi.fn((_options?: object, eventData?: object) => this.moveCamera({ zoom: this.zoom + 1 }, eventData));
  zoomOut = vi.fn((_options?: object, eventData?: object) => this.moveCamera({ zoom: this.zoom - 1 }, eventData));
  rotateTo = vi.fn((bearing: number, _options?: object, eventData?: object) =>
    this.moveCamera({ bearing }, eventData)
  );
  resetNorth = vi.fn((_options?: object, eventData?: object) => this.moveCamera({ bearing: 0 }, eventData));
  resize = vi.fn();

  // ---------------------------------------------------------------------
  // Limits
  // ---------------------------------------------------------------------

  // As in maplibre-gl 5 and 6: null or undefined resets a limit to its
  // default, and a limit that would cross the other one throws, with
  // MapLibre's messages.
  getMinZoom = () => this.limits.minZoom;
  getMaxZoom = () => this.limits.maxZoom;
  getMinPitch = () => this.limits.minPitch;
  getMaxPitch = () => this.limits.maxPitch;
  setMinZoom = vi.fn((minZoom?: number | null) => {
    const value = minZoom ?? DEFAULT_LIMITS.minZoom;
    if (!(value >= DEFAULT_LIMITS.minZoom && value <= this.limits.maxZoom)) {
      throw new Error(`minZoom must be between ${DEFAULT_LIMITS.minZoom} and the current maxZoom, inclusive`);
    }
    return this.setLimit('minZoom', value);
  });
  setMaxZoom = vi.fn((maxZoom?: number | null) => {
    const value = maxZoom ?? DEFAULT_LIMITS.maxZoom;
    if (!(value >= this.limits.minZoom)) throw new Error('maxZoom must be greater than the current minZoom');
    return this.setLimit('maxZoom', value);
  });
  setMinPitch = vi.fn((minPitch?: number | null) => {
    const value = minPitch ?? DEFAULT_LIMITS.minPitch;
    if (value < DEFAULT_LIMITS.minPitch) {
      throw new Error(`minPitch must be greater than or equal to ${DEFAULT_LIMITS.minPitch}`);
    }
    if (!(value <= this.limits.maxPitch)) {
      throw new Error(`minPitch must be between ${DEFAULT_LIMITS.minPitch} and the current maxPitch, inclusive`);
    }
    return this.setLimit('minPitch', value);
  });
  setMaxPitch = vi.fn((maxPitch?: number | null) => {
    const value = maxPitch ?? DEFAULT_LIMITS.maxPitch;
    if (value > MAX_PITCH_THRESHOLD) {
      throw new Error(`maxPitch must be less than or equal to ${MAX_PITCH_THRESHOLD}`);
    }
    if (!(value >= this.limits.minPitch)) throw new Error('maxPitch must be greater than the current minPitch');
    return this.setLimit('maxPitch', value);
  });

  /**
   * The rest of MapLibre's limit setters: the camera moves into the new
   * range, and when that changes the zoom (or pitch), `zoomstart`, `zoom`,
   * `zoomend` (or the pitch ones) fire, then `movestart`, `move` and `moveend`.
   *
   * Except for the zoom of a "globe" map (#74): MapLibre's GlobeTransform
   * constrains its zoom with its inner transforms
   * (`GlobeTransform.defaultConstrain` -> `currentTransform.defaultConstrain`),
   * which get the new limit only on their next `_calcMatrices`, after
   * `TransformHelper.setMinZoom` / `setMaxZoom` have constrained the zoom
   * with the old one; `setZoom` then finds the zoom unchanged and returns.
   * So the zoom stays where it is, with no event, until the next camera
   * change constrains it (maplibre-gl 5.24.0 and 6.5.0: `geo/transform_helper.ts`
   * `setMinZoom`/`setMaxZoom`/`setZoom`, `geo/projection/globe_transform.ts`
   * `defaultConstrain` and `_calcMatrices`, `ui/map.ts` `setMaxZoom`).
   */
  private setLimit(name: keyof Limits, value: number): this {
    this.limits[name] = value;
    const kind = name === 'minZoom' || name === 'maxZoom' ? 'zoom' : 'pitch';
    if (kind === 'zoom' && this.drawn === 'globe') return this;
    const constrained = kind === 'zoom' ? this.constrainZoom(this.zoom) : this.constrainPitch(this.pitch);
    if (constrained !== this[kind]) {
      this[kind] = constrained;
      [`${kind}start`, kind, `${kind}end`, 'movestart', 'move', 'moveend'].forEach((type) => this.emit(type, { type }));
    }
    return this;
  }

  /**
   * The centre is kept inside them from now on. Like MapLibre, setting them
   * fires no event, even when it moves the centre. Simplification: MapLibre
   * keeps the whole viewport inside the bounds; the mock, which has no
   * viewport, keeps the centre.
   */
  getMaxBounds = () => this.maxBounds;
  setMaxBounds = vi.fn((bounds?: [LngLatLike, LngLatLike] | null) => {
    this.maxBounds = bounds ?? null;
    this.center = this.constrainCenter(this.center);
    return this;
  });

  protected constrainZoom(zoom: number): number {
    return Math.min(Math.max(zoom, this.limits.minZoom), this.limits.maxZoom);
  }
  protected constrainPitch(pitch: number): number {
    return Math.min(Math.max(pitch, this.limits.minPitch), this.limits.maxPitch);
  }
  protected constrainCenter([lng, lat]: [number, number]): [number, number] {
    if (!this.maxBounds) return [lng, lat];
    const [sw, ne] = this.maxBounds.map(toLngLat);
    return [Math.min(Math.max(lng, sw.lng), ne.lng), Math.min(Math.max(lat, sw.lat), ne.lat)];
  }

  /** What a gesture under way (`userMove` with `{ ended: false }`) has changed so far. */
  private gesture?: Set<'zoom' | 'rotate' | 'pitch'>;

  /**
   * MapLibre's `jumpTo`: the camera changes at once, then `movestart` and
   * `move` fire, then `zoomstart`/`zoom`/`zoomend` if the zoom changed,
   * `rotatestart`/`rotate`/`rotateend` if the bearing did,
   * `pitchstart`/`pitch`/`pitchend` if the pitch did, and `moveend` last.
   * Like MapLibre it fires `movestart`, `move` and `moveend` even when
   * nothing changed. Every event carries `eventData`. On maplibre-gl 5 it
   * resets the gesture handlers first (see `useCameraStopOf5`).
   */
  private moveCamera(target: CameraTarget, eventData: object = {}): this {
    this.endFlight();
    this.stopHandlers();
    const changed = this.applyCamera(target);
    const fire = (type: string) => this.emit(type, { type, ...eventData });
    fire('movestart');
    fire('move');
    changed.forEach((kind) => [`${kind}start`, kind, `${kind}end`].forEach(fire));
    fire('moveend');
    return this;
  }

  /**
   * Whether MapLibre's camera works as on a globe (#74): with the
   * "vertical-perspective" projection, and with the "globe" one below zoom
   * 12, where its transition to mercator ends (`createProjectionFromName`
   * interpolates "vertical-perspective" at 11 to "mercator" at 12;
   * `GlobeCameraHelper.currentHelper` takes the vertical perspective one
   * while `transitionState > 0`). Simplification: a projection expression
   * counts as "globe".
   */
  private get globeCamera(): boolean {
    return this.drawn === 'vertical-perspective' || (this.drawn === 'globe' && this.zoom < 12);
  }

  /**
   * The zoom a centre alone moves the camera to from latitude `fromLat` to
   * `toLat`: the same, unless the camera works as on a globe, where
   * MapLibre's VerticalPerspectiveCameraHelper (`handleJumpToCenterZoom`,
   * `handleEaseTo`, `handleFlyTo`, `handleMapControlsPan`) adds
   * `getZoomAdjustment(fromLat, toLat)`, log2(cos(toLat) / cos(fromLat)), to
   * keep the planet's apparent size (maplibre-gl 5.24.0 and 6.5.0,
   * `geo/projection/vertical_perspective_camera_helper.ts`, `globe_utils.ts`).
   */
  private zoomForCentre(fromLat: number, toLat: number): number {
    if (!this.globeCamera) return this.zoom;
    const scale = (lat: number) => Math.cos((lat * Math.PI) / 180);
    return this.zoom + Math.log2(scale(toLat) / scale(fromLat));
  }

  /**
   * Set the camera fields `target` gives, kept within the limits and max
   * bounds as MapLibre's transform keeps them; returns the kinds of change
   * (`zoom`, `rotate`, `pitch`) it made. A centre given alone keeps the zoom
   * (see `zoomForCentre` for a globe), constrained: MapLibre constrains the
   * zoom on every centre change, so one a "globe" map left past a new limit
   * (see `setLimit`) comes into the range then.
   */
  protected applyCamera(target: CameraTarget): ('zoom' | 'rotate' | 'pitch')[] {
    const fromLat = this.center[1];
    let center = this.center;
    if (target.center !== undefined) {
      const { lng, lat } = toLngLat(target.center);
      center = this.constrainCenter([lng, lat]);
    }
    const asked = target.zoom ?? (target.center === undefined ? undefined : this.zoomForCentre(fromLat, center[1]));
    let zoom = asked === undefined ? this.zoom : this.constrainZoom(asked);
    let bearing = target.bearing ?? this.bearing;
    let pitch = target.pitch === undefined ? this.pitch : this.constrainPitch(target.pitch);

    // What MapLibre asks for goes through the camera update function, which
    // returns what to change in it (`Camera.applyUpdatedTransform`).
    const update = this._camera ? this._camera.transformCameraUpdate : this.transformCameraUpdate;
    if (update) {
      const approved = update({ center: new LngLat(center[0], center[1]), zoom, bearing, pitch, roll: 0, elevation: 0 });
      if (approved.center) center = this.constrainCenter([approved.center.lng, approved.center.lat]);
      if (approved.zoom !== undefined) zoom = this.constrainZoom(approved.zoom);
      if (approved.bearing !== undefined) bearing = approved.bearing;
      if (approved.pitch !== undefined) pitch = this.constrainPitch(approved.pitch);
    }

    const changed: ('zoom' | 'rotate' | 'pitch')[] = [];
    this.center = center;
    if (zoom !== this.zoom) {
      this.zoom = zoom;
      changed.push('zoom');
    }
    if (bearing !== this.bearing) {
      this.bearing = bearing;
      changed.push('rotate');
    }
    if (pitch !== this.pitch) {
      this.pitch = pitch;
      changed.push('pitch');
    }
    return changed;
  }

  /**
   * MapLibre's `project`: where `lngLat` is on the canvas, in pixels from
   * its top left corner. Simplification: Web Mercator at the map's zoom,
   * around its centre, with no bearing or pitch.
   */
  project = vi.fn((lngLat: LngLatLike) => {
    const { lng, lat } = toLngLat(lngLat);
    const worldSize = 512 * 2 ** this.zoom;
    return {
      x: CANVAS_SIZE.width / 2 + (mercatorX(lng) - mercatorX(this.center[0])) * worldSize,
      y: CANVAS_SIZE.height / 2 + (mercatorY(lat) - mercatorY(this.center[1])) * worldSize
    };
  });

  /**
   * Test-only: the user moves the map to `camera` (a drag, a scroll, a
   * rotation), firing what MapLibre's gesture handlers fire, with an
   * `originalEvent`: `movestart` and the `zoomstart`/`rotatestart`/
   * `pitchstart` of a change when it begins, then `move` and the `zoom`/
   * `rotate`/`pitch` of this step. When the gesture ends (by default, at
   * once) the `*end` events of everything it changed fire, then `moveend`.
   * With `{ ended: false }` the gesture goes on: a later call continues it.
   * No camera method is called.
   *
   * `handler` names the handler that makes the gesture, such as `dragPan`
   * or `scrollZoom`: it is active from the first step until the gesture
   * ends, and the camera update function sees it active (#139). A
   * `dragPan` gesture is a drag, and fires `dragstart`, `drag` and
   * `dragend` with the others, as MapLibre's do. `originalEvent` is the
   * input event the events carry, a `mousemove` unless given.
   *
   * A `touchZoomRotate` gesture is a pinch, a two-finger rotation or a
   * tap-then-drag zoom: a step of it moves the map only while that handler
   * holds two fingers on the map or the finger put down after a tap (see
   * `FakeTouchZoomRotateHandler`). Without them the step changes and fires
   * nothing, as MapLibre ignores the `touchmove`.
   */
  userMove(
    camera: CameraTarget,
    { ended = true, handler, originalEvent = new MouseEvent('mousemove') }: UserMoveOptions = {}
  ): void {
    const making = handler ? this[handler] : this.gestureHandler;
    const touch = this.touchZoomRotate;
    if (making === touch && !touch.holdsFingers && !touch.holdsSwipe) return;
    const fire = (type: string) => this.emit(type, { type, originalEvent });
    // MapLibre's handlers stop any camera animation when a gesture moves the map.
    this.endFlight();
    const starting = !this.gesture;
    const gesture = (this.gesture ??= new Set());
    if (handler) {
      this.gestureHandler = this[handler];
      this.gestureHandler.active = true;
    }
    const drag = this.gestureHandler === this.dragPan;
    const changed = this.applyCamera(camera);

    if (starting) fire('movestart');
    if (starting && drag) fire('dragstart');
    changed.filter((kind) => !gesture.has(kind)).forEach((kind) => fire(`${kind}start`));
    changed.forEach((kind) => gesture.add(kind));
    fire('move');
    if (drag) fire('drag');
    changed.forEach(fire);

    if (ended) {
      this.gesture = undefined;
      if (this.gestureHandler) this.gestureHandler.active = false;
      this.gestureHandler = undefined;
      if (drag) fire('dragend');
      gesture.forEach((kind) => fire(`${kind}end`));
      fire('moveend');
    }
  }

  /** The handler making the gesture under way, when `userMove` named one. */
  private gestureHandler?: FakeHandler;
}

type LngLatLike = [number, number] | { lng: number; lat: number };

/** MapLibre's `LngLat`, as far as the library uses it. */
export class LngLat {
  constructor(
    public lng: number,
    public lat: number
  ) {}
  toArray(): [number, number] {
    return [this.lng, this.lat];
  }
}

/** What the camera update function gets: the camera MapLibre asks for (`CameraUpdateTransformFunction`). */
interface RequestedCamera {
  center: LngLat;
  zoom: number;
  bearing: number;
  pitch: number;
  roll: number;
  elevation: number;
}

/** maplibre-gl's `CameraUpdateTransformFunction`: what it returns overrides the camera asked for. */
export type CameraUpdate = (next: RequestedCamera) => Partial<RequestedCamera>;

/** The handlers a `userMove` gesture can name. */
type GestureHandler = (typeof INTERACTION_HANDLERS)[number];

interface UserMoveOptions {
  /** `false`: the gesture goes on, and a later call continues it. */
  ended?: boolean;
  /** The handler that makes the gesture, active while it lasts. */
  handler?: GestureHandler;
  /** The input event the gesture's events carry. */
  originalEvent?: object;
}

/**
 * Give `map` maplibre-gl 5's way of setting its camera update function: the
 * `transformCameraUpdate` property, read on every camera change, and no
 * `setTransformCameraUpdate` nor `_camera`, which maplibre-gl 6 has (#139).
 */
export function useCameraUpdateOf5(map: FakeMap): void {
  delete map.setTransformCameraUpdate;
  delete map._camera;
  map.transformCameraUpdate = null;
}

/**
 * Give `map` maplibre-gl 5's camera methods, which reset the gesture
 * handlers: `jumpTo`, and every other, starts with `stop()`, which calls
 * `HandlerManager.stop(false)`, which resets every handler (`Camera.jumpTo`,
 * `Camera._stop`, maplibre-gl 5.15.0 and 6.5.0). A pinch whose two fingers
 * the two-finger touch handler forgets moves the map no more, and a finger
 * put down after a tap the tap-then-drag handler forgets does not zoom
 * (#193).
 * maplibre-gl 6.20's camera methods leave the handlers alone, as the mock's
 * do by default.
 */
export function useCameraStopOf5(map: FakeMap): void {
  map.cameraStopsHandlers = true;
}

/**
 * Give `map` the answers to the cluster methods of its GeoJSON sources of
 * older maplibre-gl 5 releases, which cluster with supercluster (5.15.0,
 * with 8.0.1), in place of those of @maplibre/geojson-vt, which maplibre-gl
 * 6 and 5.24.1 cluster with (#178; see `clusterMethods`).
 */
export function useClustersOf5(map: FakeMap): void {
  map.clusterMajor = 5;
}

/**
 * Give `map` the markers of maplibre-gl 5.15.0, whose `Marker.addTo` gives
 * any marker's element, one of the application's too, `aria-label="Map
 * marker"` and `role="button"` when it has none; 6.5.0 and 6.20.0 give them
 * to the default pin alone (#194).
 */
export function useMarkersOf5(map: FakeMap): void {
  map.markersOf5 = true;
}

/** The size of a map's canvas, in pixels, as `project` and the canvas's `clientWidth` and `clientHeight` give it. */
export const CANVAS_SIZE = { width: 800, height: 600 };

/** Web Mercator x of `lng`, a turn of the world being 1. */
const mercatorX = (lng: number) => (180 + lng) / 360;

/** Web Mercator y of `lat`, with the scale of x: 0 at the top of the map. */
const mercatorY = (lat: number) =>
  (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;

/** The interval between the frames of an animated flight, in milliseconds. */
const FRAME = 16;

/** How long an animated flight without a `duration` takes, in milliseconds. */
const NOMINAL_FLIGHT = 1000;

/** What `jumpTo`, `flyTo` and `easeTo` take. */
interface CameraTarget {
  center?: LngLatLike;
  zoom?: number;
  bearing?: number;
  pitch?: number;
}

function toLngLat(value: LngLatLike): { lng: number; lat: number } {
  return Array.isArray(value) ? { lng: value[0], lat: value[1] } : { lng: value.lng, lat: value.lat };
}

/** The centre of `[southwest, northeast]` bounds. */
function centreOf(bounds: [LngLatLike, LngLatLike]): [number, number] {
  const [sw, ne] = bounds.map(toLngLat);
  return [(sw.lng + ne.lng) / 2, (sw.lat + ne.lat) / 2];
}

/**
 * What `new maplibregl.Map(options)` builds when MapHook creates a map: a
 * FakeMap in `options.container` showing `options.style` (a style URL stands
 * for an empty style), already loaded, with the camera `options` gives
 * (`center`, `zoom`, `bearing`, `pitch`; FakeMap's own for any it leaves
 * out). `options` keeps what it was given. Exported as `Map`, the name
 * MapHook uses.
 *
 * As in maplibre-gl 5 and 6 (`ui/map.ts`), the constructor:
 * - takes the zoom and pitch limits and `maxBounds` first. Its options are
 *   merged over MapLibre's defaults, so a limit given as `undefined` is
 *   undefined, which MapLibre's transform turns into 0 for `minZoom` (not the
 *   default -2) and into the default for the others;
 * - builds every interaction handler and enables them only when the map is
 *   `interactive` (and `cooperativeGestures` only when asked), and gives
 *   the canvas container the `maplibregl-interactive` class and the canvas a
 *   tab stop only then;
 * - jumps to the camera, so a `center` of `null` throws (`LngLat.convert(null)`)
 *   where `undefined` leaves the centre alone, and then fits `bounds` when
 *   given: the bounds win over `center` and `zoom`. Like `fitBounds`, the fit
 *   only centres the bounds;
 * - adds an `AttributionControl` unless `attributionControl` is `false`.
 * None of this goes through the spies (`fitBounds`, `addControl`, `enable`, ...).
 *
 * The style has loaded when the constructor returns, unless `deferStyleLoad`.
 */
class MapLibreMap extends FakeMap {
  /**
   * Test-only: `true` leaves the style of every map created from now on
   * loading, as in MapLibre, which loads even a style object on a later
   * frame; `finishStyleLoad()` loads it. `resetMocks()` sets it back to false.
   */
  static deferStyleLoad = false;

  /**
   * Test-only: an error the constructor of every map created from now on
   * throws once it has built its DOM in the container, as maplibre-gl 5
   * throws "Failed to initialize WebGL" when the browser gives it no WebGL
   * context (`Map._setupPainter`, 5.24.0). `resetMocks()` clears it.
   */
  static failToCreate?: Error;

  constructor(public options: Record<string, any> = {}) {
    super(options.container, { loaded: false });
    if (MapLibreMap.failToCreate) throw MapLibreMap.failToCreate;
    const { center, zoom, bearing, pitch, bounds, maxBounds, attributionControl } = options;

    const given = { ...DEFAULT_LIMITS, ...options };
    this.limits = {
      minZoom: given.minZoom || 0,
      maxZoom: given.maxZoom || DEFAULT_LIMITS.maxZoom,
      minPitch: given.minPitch ?? DEFAULT_LIMITS.minPitch,
      maxPitch: given.maxPitch ?? DEFAULT_LIMITS.maxPitch
    };
    if (maxBounds) this.maxBounds = maxBounds;

    const interactive = options.interactive !== false;
    const enabled = (name: (typeof INTERACTION_HANDLERS)[number]) => interactive && options[name] !== false;
    for (const name of INTERACTION_HANDLERS) {
      if (name !== 'touchZoomRotate') this[name] = new FakeHandler(enabled(name));
    }
    this.touchZoomRotate = new FakeTouchZoomRotateHandler(enabled('touchZoomRotate'));
    this.cooperativeGestures = new FakeHandler(!!options.cooperativeGestures);
    this.getCanvasContainer().classList.toggle('maplibregl-interactive', interactive);
    this.canvas.setAttribute('tabindex', interactive ? '0' : '-1');

    if (center === null) {
      throw new Error(
        '`LngLatLike` argument must be specified as a LngLat instance, an object {lng: <lng>, lat: <lat>}, an object {lon: <lng>, lat: <lat>}, or an array of [<lng>, <lat>]'
      );
    }
    this.applyCamera({ center, zoom: zoom ?? undefined, bearing: bearing ?? undefined, pitch: pitch ?? undefined });
    if (bounds) this.applyCamera({ center: centreOf(bounds) });

    if (attributionControl !== false) {
      this.placeControl(new AttributionControl(typeof attributionControl === 'object' ? attributionControl : undefined));
    }
    const style = options.style && typeof options.style === 'object' ? options.style : undefined;
    if (MapLibreMap.deferStyleLoad) {
      this.pendingStyle = style;
    } else {
      this.finishStyleLoad(style);
    }
  }
}

export { MapLibreMap as Map };

/** The anchors MapLibre has an offset and a translation for; `ui/popup.ts` throws positioning a popup at any other. */
const POPUP_ANCHORS = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** What a popup focuses as it opens: MapLibre's `focusQuerySelector` (`ui/popup.ts`, 5.24.0 and 6.5.0). */
const POPUP_FOCUSABLE = [
  'a[href]',
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable]:not([contenteditable='false'])",
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])'
].join(', ');

/**
 * MapLibre's Popup, as maplibre-gl 5.24.0 and 6.5.0 (`ui/popup.ts`) behave:
 *
 * - `options` is a copy of the options given; `setMaxWidth` and `setOffset`
 *   change it, as MapLibre's do. The other options are read only when the
 *   popup is created (`closeButton`) or added to a map (`closeOnClick`,
 *   `closeOnMove`, `className`), so the mock does nothing with them.
 * - `isOpen()` is whether the popup is on a map. `addTo` puts it there (an
 *   open popup is removed first) and fires `open`; `remove` takes it off and
 *   fires `close`, only when it was on one.
 * - MapLibre positions the popup (`_update`) whenever it is on a map with a
 *   position and content: on `addTo`, `setLngLat`, new content, `setMaxWidth`
 *   and `setOffset`. With an `anchor` option that is set but not one of its
 *   anchors, such as `"auto"`, that throws (`offset[anchor]` is undefined),
 *   as in a browser (#37); `addTo` then leaves the popup on the map without
 *   firing `open`. Without an anchor MapLibre picks one that fits.
 * - Its DOM (#66): new content (`setDOMContent`, which `setHTML` and
 *   `setText` call) empties the popup's content element
 *   (`.maplibregl-popup-content`, created by the first content), appends the
 *   node and then a close button unless `closeButton` is false. The first
 *   positioning on a map builds the container (`.maplibregl-popup`) in the
 *   map container, with the content element in it; so a popup on a map
 *   without a position has none, and shows nothing. `remove` takes the
 *   content element out of the container (the node stays in it) and drops
 *   the container. `addTo` closes the popup when its map fires `remove`.
 * - Focus (`_focusFirstElement`): after `addTo` and after new content on a
 *   map, a popup placed on its map moves the focus to the first focusable
 *   element in its container (MapLibre's `focusQuerySelector`: links,
 *   `[tabindex]` but -1, contenteditable, and enabled buttons, inputs,
 *   selects and textareas), unless `focusAfterOpen` is `false`; it is on
 *   by default.
 */
export class Popup extends Emitter {
  static instances: Popup[] = [];
  text?: string;
  html?: string;
  open = false;
  lngLat?: [number, number];
  /** The map the popup is on, while it is open. */
  map?: unknown;
  options: Record<string, any>;
  /** MapLibre's `_content`: the content element, from the first content on. */
  content?: HTMLElement;
  /** MapLibre's `_container`, while the popup is placed on its map. */
  private container?: HTMLElement;

  constructor(options: Record<string, any> = {}) {
    super();
    this.options = { ...options };
    Popup.instances.push(this);
  }
  on(type: string, handler: Handler): this {
    this.addListener(type, handler, undefined, false);
    return this;
  }
  off(type: string, handler: Handler): this {
    this.removeListener(type, handler);
    return this;
  }
  setLngLat = vi.fn((lngLat: [number, number]) => {
    this.lngLat = lngLat;
    this.position();
    return this;
  });
  getLngLat = () =>
    this.lngLat && { lng: this.lngLat[0], lat: this.lngLat[1], toArray: () => [...(this.lngLat as [number, number])] };
  isOpen = () => this.open;
  getElement = () => this.container;
  addTo = vi.fn((map?: unknown) => {
    if (this.open) this.remove();
    this.open = true;
    this.map = map;
    (map as FakeMap | undefined)?.on?.('remove', this.remove);
    this.position();
    this.focusFirstElement();
    this.emit('open', { type: 'open', target: this });
    return this;
  });
  remove = vi.fn(() => {
    this.content?.remove();
    this.container?.remove();
    this.container = undefined;
    if (this.open) {
      (this.map as FakeMap | undefined)?.off?.('remove', this.remove);
      this.open = false;
      this.map = undefined;
      this.emit('close', { type: 'close', target: this });
    }
    return this;
  });
  // As in MapLibre, new content replaces the popup's content, whichever kind it was.
  setDOMContent = vi.fn((node: Node) => {
    if (this.content) {
      this.content.replaceChildren();
    } else {
      this.content = document.createElement('div');
      this.content.className = 'maplibregl-popup-content';
      this.container?.appendChild(this.content);
    }
    this.content.appendChild(node);
    if (this.options.closeButton !== false) {
      const button = document.createElement('button');
      button.className = 'maplibregl-popup-close-button';
      button.type = 'button';
      button.innerHTML = '&#215;';
      button.addEventListener('click', () => this.remove());
      this.content.appendChild(button);
    }
    this.position();
    this.focusFirstElement();
    return this;
  });
  setText = vi.fn((text: string) => {
    this.setDOMContent(document.createTextNode(text));
    this.text = text;
    this.html = undefined;
    return this;
  });
  setHTML = vi.fn((html: string) => {
    const template = document.createElement('template');
    template.innerHTML = html;
    this.setDOMContent(template.content);
    this.html = html;
    this.text = undefined;
    return this;
  });
  setMaxWidth = vi.fn((maxWidth: string) => {
    this.options.maxWidth = maxWidth;
    this.position();
    return this;
  });
  setOffset = vi.fn((offset?: unknown) => {
    this.options.offset = offset;
    this.position();
    return this;
  });

  /** MapLibre's `_focusFirstElement`. */
  private focusFirstElement(): void {
    if (this.options.focusAfterOpen === false || !this.container) return;
    this.container.querySelector<HTMLElement>(POPUP_FOCUSABLE)?.focus();
  }

  /** MapLibre's `_update`, which places the popup on the map, building its container the first time. */
  private position(): void {
    if (!this.open || !this.map || !this.lngLat || !this.content) return;
    if (!this.container) {
      this.container = document.createElement('div');
      this.container.className = 'maplibregl-popup';
      (this.map as FakeMap).getContainer().appendChild(this.container);
      const tip = document.createElement('div');
      tip.className = 'maplibregl-popup-tip';
      this.container.appendChild(tip);
      this.container.appendChild(this.content);
    }
    const anchor = this.options.anchor;
    if (anchor && !POPUP_ANCHORS.includes(anchor)) {
      throw new TypeError("Cannot read properties of undefined (reading 'x')");
    }
  }
}

const MARKER_HEIGHT = 41 - 5.8 / 2;
const MARKER_RADIUS = 13.5;
const LINEAR_OFFSET = Math.abs(MARKER_RADIUS) / Math.SQRT2;

/**
 * The offset maplibre-gl 5 and 6's `Marker.setPopup` gives a popup of the
 * default marker that has no `offset` option (`ui/marker.ts`): the popup's
 * tip sits on the top of the pin, whichever anchor MapLibre picks.
 */
export const MARKER_POPUP_OFFSET = {
  top: [0, 0],
  'top-left': [0, 0],
  'top-right': [0, 0],
  bottom: [0, -MARKER_HEIGHT],
  'bottom-left': [LINEAR_OFFSET, (MARKER_HEIGHT - MARKER_RADIUS + LINEAR_OFFSET) * -1],
  'bottom-right': [-LINEAR_OFFSET, (MARKER_HEIGHT - MARKER_RADIUS + LINEAR_OFFSET) * -1],
  left: [MARKER_RADIUS, (MARKER_HEIGHT - MARKER_RADIUS) * -1],
  right: [-MARKER_RADIUS, (MARKER_HEIGHT - MARKER_RADIUS) * -1]
};

/**
 * MapLibre's `Marker`. Its element (#122) is the one given as `element`, or
 * a `div` of its own (MapLibre draws the default pin in it); `addTo` takes
 * the marker off the map it was on and appends the element to the new map's
 * canvas container, and `remove` takes the element out of the document.
 */
export class Marker extends Emitter {
  static instances: Marker[] = [];
  lngLat: [number, number] = [0, 0];
  popup?: Popup;
  draggable: boolean;
  removed = false;
  element: HTMLElement;
  map?: FakeMap;
  private dragState: 'inactive' | 'pending' | 'active' = 'inactive';

  /** Degrees, as MapLibre keeps it: `rotation || 0`, fractions included. */
  rotation: number;

  constructor(public options: Record<string, any> = {}) {
    super();
    this.draggable = !!options.draggable;
    this.rotation = options.rotation || 0;
    this.element = options.element ?? document.createElement('div');
    Marker.instances.push(this);
  }

  /** As in MapLibre, the marker's popup moves with it (`Marker.setLngLat`, maplibre-gl 5 and 6). */
  setLngLat = vi.fn((lngLat: [number, number]) => {
    this.lngLat = lngLat;
    this.popup?.setLngLat(lngLat);
    return this;
  });
  getLngLat = () => ({ lng: this.lngLat[0], lat: this.lngLat[1], toArray: () => [...this.lngLat] });
  addTo = vi.fn((map: FakeMap) => {
    if (this.map) this.remove();
    this.map = map;
    this.removed = false;
    if (map.markersOf5) {
      if (!this.element.hasAttribute('aria-label')) this.element.setAttribute('aria-label', 'Map marker');
      if (!this.element.hasAttribute('role')) this.element.setAttribute('role', 'button');
    }
    map.getCanvasContainer().appendChild(this.element);
    return this;
  });

  /**
   * Presses the pointer on the marker. As in MapLibre, a draggable marker then
   * follows the map's `mousemove` events (the first one fires `dragstart`) and
   * fires `dragend` from a one-time map `mouseup` listener, which `remove()`
   * unsubscribes. Drive the drag with `map.emit('mousemove', { lngLat })` and
   * `map.emit('mouseup')`.
   */
  pointerDown(): void {
    if (!this.map || !this.draggable) return;
    this.dragState = 'pending';
    this.map.on('mousemove', this.onMove);
    this.map.once('mouseup', this.onUp);
  }

  private onMove = (e: { lngLat: [number, number] }) => {
    this.lngLat = e.lngLat;
    if (this.dragState === 'pending') {
      this.dragState = 'active';
      this.emit('dragstart');
    }
    this.emit('drag');
  };

  private onUp = () => {
    this.map?.off('mousemove', this.onMove);
    if (this.dragState === 'active') this.emit('dragend');
    this.dragState = 'inactive';
  };
  /**
   * MapLibre's `Marker.setPopup`: the popup it had is removed, and `null` or
   * `undefined` leaves the marker without one. A popup whose options have no
   * `offset` key gets the default marker's popup offset, which puts it above
   * the pin (`MARKER_POPUP_OFFSET`; a marker with its own `element` gives its
   * own offset instead). A popup created with `offset: undefined` has the key,
   * so it keeps no offset and covers the pin (#35).
   */
  setPopup = vi.fn((popup?: Popup | null) => {
    if (this.popup) {
      this.popup.remove();
      this.popup = undefined;
    }
    if (popup) {
      if (!('offset' in popup.options)) {
        popup.options.offset = this.options.element ? (this.options.offset ?? [0, 0]) : MARKER_POPUP_OFFSET;
      }
      this.popup = popup;
    }
    return this;
  });
  getPopup = () => this.popup;
  /** As in MapLibre: an open popup is closed, a closed one opened at the marker. */
  togglePopup = vi.fn(() => {
    if (this.popup) {
      if (this.popup.isOpen()) {
        this.popup.remove();
      } else {
        this.popup.setLngLat(this.lngLat);
        this.popup.addTo(this.map);
      }
    }
    return this;
  });
  setRotation = vi.fn((rotation?: number) => {
    this.rotation = rotation || 0;
    return this;
  });
  getRotation = () => this.rotation;
  setDraggable = vi.fn((draggable: boolean) => {
    this.draggable = draggable;
    return this;
  });
  setOffset = vi.fn(() => this);
  setPitchAlignment = vi.fn(() => this);
  setRotationAlignment = vi.fn(() => this);
  getElement = () => this.element;
  // Like MapLibre, removing a marker drops its map listeners (cutting short a
  // drag in progress, without `dragend`), takes its element out and closes
  // its popup.
  remove = vi.fn(() => {
    this.map?.off('mousemove', this.onMove);
    this.map?.off('mouseup', this.onUp);
    this.map = undefined;
    this.removed = true;
    this.element.remove();
    this.popup?.remove();
    return this;
  });

  on(type: string, handler: Handler): this {
    this.addListener(type, handler, undefined, false);
    return this;
  }
  once(type: string, handler: Handler): this {
    this.addListener(type, handler, undefined, true);
    return this;
  }
  off(type: string, handler: Handler): this {
    this.removeListener(type, handler);
    return this;
  }
}

/**
 * What MapLibre's own controls throw from an `onRemove` once they are off the
 * map: they detach their map listeners with `this._map.off(...)`, and the
 * first `onRemove` dropped `_map`. `Map.remove()` calls every control's
 * `onRemove`, so a component that removes its control from a map removed
 * before it gets this.
 */
export const REMOVED_TWICE = "Cannot read properties of undefined (reading 'off')";

/**
 * What MapLibre's `setTerrain` throws on a removed map: `Map.remove()`
 * deletes the style, and `setTerrain` starts with `this.style._checkLoaded()`
 * (maplibre-gl 5.24 and 6.5).
 */
export const REMOVED_STYLE = "Cannot read properties of undefined (reading '_checkLoaded')";

/**
 * A MapLibre built-in control, as maplibre-gl 5 and 6 (`ui/control/*.ts`)
 * behave where the hooks depend on it: `onAdd(map)` returns the control's
 * element, and `onRemove()` takes it out of the page and drops the map; a
 * second `onRemove` throws `REMOVED_TWICE`, except where MapLibre's does
 * not. The controls that fire events of their own (GeolocateControl,
 * FullscreenControl) fire them on the control, not on the map: fire them with
 * `emit()`. Each class lists its instances, for tests to find them.
 */
class BuiltInControl extends Emitter implements Control {
  element = document.createElement('div');
  /** The map the control is on, from `onAdd` to `onRemove`. */
  map?: FakeMap;

  constructor(
    className: string,
    private readonly throwsWhenRemovedTwice = true
  ) {
    super();
    this.element.className = `maplibregl-ctrl ${className}`;
  }
  on(type: string, handler: Handler): this {
    this.addListener(type, handler, undefined, false);
    return this;
  }
  off(type: string, handler: Handler): this {
    this.removeListener(type, handler);
    return this;
  }
  onAdd(map: FakeMap): HTMLElement {
    this.map = map;
    return this.element;
  }
  onRemove(): void {
    if (!this.map && this.throwsWhenRemovedTwice) throw new TypeError(REMOVED_TWICE);
    this.element.remove();
    this.map = undefined;
  }
}

/**
 * MapLibre's NavigationControl: `options` are the defaults with the given
 * ones on top, read only by the constructor, which builds the zoom buttons
 * (`showZoom`) and the compass (`showCompass`).
 */
export class NavigationControl extends BuiltInControl {
  static instances: NavigationControl[] = [];
  options: Record<string, any>;

  constructor(options: Record<string, any> = {}) {
    super('maplibregl-ctrl-group');
    this.options = { showCompass: true, showZoom: true, visualizePitch: false, visualizeRoll: true, ...options };
    const button = (className: string) => {
      const element = document.createElement('button');
      element.className = className;
      this.element.appendChild(element);
    };
    if (this.options.showZoom) {
      button('maplibregl-ctrl-zoom-in');
      button('maplibregl-ctrl-zoom-out');
    }
    if (this.options.showCompass) button('maplibregl-ctrl-compass');
    NavigationControl.instances.push(this);
  }
}

/**
 * MapLibre's ScaleControl: `options` are the defaults (`maxWidth` 100,
 * `unit` metric) with the given ones on top. The scale is drawn on `onAdd`
 * and on every map `move`, from `options` (the mock writes the unit and the
 * width it would use, `data-unit` and `style.width`); `setUnit` sets the
 * unit and draws the scale again.
 */
export class ScaleControl extends BuiltInControl {
  static instances: ScaleControl[] = [];
  options: Record<string, any>;

  constructor(options: Record<string, any> = {}) {
    super('maplibregl-ctrl-scale');
    this.options = { maxWidth: 100, unit: 'metric', ...options };
    ScaleControl.instances.push(this);
  }
  getDefaultPosition(): ControlPosition {
    return 'bottom-left';
  }
  onAdd(map: FakeMap): HTMLElement {
    super.onAdd(map);
    map.on('move', this.draw);
    this.draw();
    return this.element;
  }
  onRemove(): void {
    this.map?.off('move', this.draw);
    super.onRemove();
  }
  setUnit = vi.fn((unit: string) => {
    this.options.unit = unit;
    this.draw();
  });
  private draw = (): void => {
    this.element.dataset.unit = this.options.unit;
    this.element.style.width = `${this.options.maxWidth}px`;
  };
}

/**
 * MapLibre's attribution control: an element in the bottom-right corner by
 * default. `options` keeps what it was given (MapLibre's own defaults apply
 * to `undefined`). It listens to `styledata` while on a map.
 */
export class AttributionControl extends BuiltInControl {
  static instances: AttributionControl[] = [];

  constructor(public options?: Record<string, any>) {
    super('maplibregl-ctrl-attrib');
    AttributionControl.instances.push(this);
  }
  getDefaultPosition(): ControlPosition {
    return 'bottom-right';
  }
  onAdd(map: FakeMap): HTMLElement {
    super.onAdd(map);
    map.on('styledata', this.update);
    return this.element;
  }
  onRemove(): void {
    this.map?.off('styledata', this.update);
    super.onRemove();
  }
  private update = (): void => {};
}

/** The tracking states of MapLibre's GeolocateControl (`_watchState`). */
type WatchState = 'OFF' | 'WAITING_ACTIVE' | 'ACTIVE_LOCK' | 'ACTIVE_ERROR' | 'BACKGROUND' | 'BACKGROUND_ERROR';

/**
 * An object as a browser's Geolocation API hands one over, a
 * `GeolocationPosition` (and its `coords`) or a `GeolocationPositionError`:
 * its values are getters on its prototype, so it has no own properties.
 * `for...in` finds them, `Object.entries` does not (#91).
 */
function browserObject<T extends object>(values: T): T {
  const prototype = {};
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(prototype, key, { get: () => value, enumerable: true, configurable: true });
  }
  return Object.create(prototype) as T;
}

/**
 * MapLibre's GeolocateControl, as maplibre-gl 5 and 6 behave:
 *
 * - `options` are MapLibre's defaults with the given ones copied on top,
 *   `undefined` values included (MapLibre's `extend`): `showUserLocation:
 *   undefined` hides the location dot.
 * - `onAdd` builds the button, disabled; the control is set up a moment
 *   later (MapLibre waits for `checkGeolocationSupport()`), when the button
 *   is enabled, unless `GeolocateControl.supported` is false. `trigger()`
 *   before that returns false and does nothing.
 * - With `trackUserLocation`, `trigger()` moves through MapLibre's tracking
 *   states, firing `trackuserlocationstart` / `trackuserlocationend` /
 *   `userlocationfocus` as MapLibre does, and a `movestart` the control did
 *   not cause (no `geolocateSource`) while it follows the user moves it to
 *   the background (`trackuserlocationend`, then `userlocationlostfocus`).
 * - `locate(coords)` is a position from the browser, and `fail(code,
 *   message)` an error, each an object with its values on its prototype,
 *   as a browser's are, handed to MapLibre's private `_onSuccess` /
 *   `_onError`, the callbacks `trigger()` gives the browser. A position
 *   outside the map's `maxBounds` fires `outofmaxbounds`; any other moves
 *   the tracking state, places the markers below, then fires `geolocate`.
 *   An error fires `error`. Each event carries the position or the error
 *   as `eventData` copies it: maplibre-gl 5 finds `coords` and `timestamp`,
 *   `code` and `message`, 6 none of them (#91). Without `privateCallbacks`
 *   (a later MapLibre) there are no `_onSuccess` and `_onError`, and the
 *   control handles positions and errors all the same. Tests may also
 *   `emit` events directly.
 * - With `showUserLocation`, the set-up creates two markers, the location
 *   dot and the accuracy circle, the circle whatever `showAccuracyCircle`
 *   says, and every position puts both on the map. `onRemove` takes the dot
 *   away, but the circle only with `showAccuracyCircle`: one created with
 *   `showAccuracyCircle: false` stays on the map (maplibre-gl 5.24 and 6.5,
 *   `_finishSetupUI`, `_updateMarker`, `onRemove`).
 */
export class GeolocateControl extends BuiltInControl {
  static instances: GeolocateControl[] = [];
  /** Whether the browser lets the page locate the user; `resetMocks()` sets it back to true. */
  static supported = true;
  /**
   * How MapLibre copies a position or an error onto the control's event:
   * maplibre-gl 5 with `for...in` (`extend`), 6 with `Object.entries`
   * (`setEventData`); `resetMocks()` sets it back to 5's.
   */
  static eventData: 'for...in' | 'Object.entries' = 'for...in';
  /** Whether the control has MapLibre's private `_onSuccess` and `_onError`; `resetMocks()` sets it back to true. */
  static privateCallbacks = true;
  options: Record<string, any>;
  /** MapLibre's private callback for a position, which `trigger()` hands the browser. */
  _onSuccess?: (position: GeolocationPosition) => void = (position) => this.succeed(position);
  /** MapLibre's private callback for an error, which `trigger()` hands the browser. */
  _onError?: (error: GeolocationPositionError) => void = (error) => this.failed(error);
  /** MapLibre's internal tracking state; undefined until set up, and for a control that does not track. */
  _watchState?: WatchState;
  /** MapLibre's location dot; created by the set-up, with `showUserLocation` only. */
  _userLocationDotMarker?: Marker;
  /** MapLibre's accuracy circle; created with the dot, whatever `showAccuracyCircle`. */
  _accuracyCircleMarker?: Marker;
  /** The button `onAdd` builds. */
  button = document.createElement('button');
  /** MapLibre's `_setup`. */
  setUp = false;

  constructor(options: Record<string, any> = {}) {
    super('maplibregl-ctrl-group');
    this.options = Object.assign(
      {
        positionOptions: { enableHighAccuracy: false, maximumAge: 0, timeout: 6000 },
        fitBoundsOptions: { maxZoom: 15 },
        trackUserLocation: false,
        showAccuracyCircle: true,
        showUserLocation: true
      },
      options
    );
    this.button.className = 'maplibregl-ctrl-geolocate';
    this.button.type = 'button';
    if (!GeolocateControl.privateCallbacks) {
      delete this._onSuccess;
      delete this._onError;
    }
    GeolocateControl.instances.push(this);
  }
  onAdd(map: FakeMap): HTMLElement {
    super.onAdd(map);
    this.button.disabled = true;
    this.element.appendChild(this.button);
    void Promise.resolve().then(() => this.finishSetUp());
    return this.element;
  }
  onRemove(): void {
    if (this.options.showUserLocation) this._userLocationDotMarker?.remove();
    if (this.options.showAccuracyCircle) this._accuracyCircleMarker?.remove();
    this.map?.off('movestart', this.onMoveStart);
    super.onRemove();
  }
  trigger = vi.fn((): boolean => {
    if (!this.setUp) return false;
    if (!this.options.trackUserLocation) return true;
    switch (this._watchState) {
      case 'OFF':
        this._watchState = 'WAITING_ACTIVE';
        this.emit('trackuserlocationstart', { type: 'trackuserlocationstart' });
        break;
      case 'BACKGROUND':
        this._watchState = 'ACTIVE_LOCK';
        this.emit('trackuserlocationstart', { type: 'trackuserlocationstart' });
        this.emit('userlocationfocus', { type: 'userlocationfocus' });
        break;
      default:
        this._watchState = 'OFF';
        this.emit('trackuserlocationend', { type: 'trackuserlocationend' });
    }
    return true;
  });
  /** A position from the browser, handed to `_onSuccess`. */
  locate(coords: Record<string, unknown>, timestamp = 1700000000000): void {
    const position = browserObject({ coords: browserObject(coords), timestamp }) as unknown as GeolocationPosition;
    if (this._onSuccess) this._onSuccess(position);
    else this.succeed(position);
  }
  /** An error from the browser, handed to `_onError`. */
  fail(code: number, message: string): void {
    const error = browserObject({ code, message }) as unknown as GeolocationPositionError;
    if (this._onError) this._onError(error);
    else this.failed(error);
  }
  /** What MapLibre's `_onSuccess` does. */
  private succeed(position: GeolocationPosition): void {
    if (!this.map) return;
    if (this.outOfMaxBounds(position)) {
      // MapLibre also shows its error state and takes the markers away.
      this.fire('outofmaxbounds', position);
      return;
    }
    if (this.options.trackUserLocation) {
      if (this._watchState === 'BACKGROUND' || this._watchState === 'BACKGROUND_ERROR') {
        this._watchState = 'BACKGROUND';
      } else {
        this._watchState = 'ACTIVE_LOCK';
      }
    }
    if (this.options.showUserLocation && this._watchState !== 'OFF') {
      const lngLat: [number, number] = [position.coords.longitude, position.coords.latitude];
      this._accuracyCircleMarker?.setLngLat(lngLat).addTo(this.map);
      this._userLocationDotMarker?.setLngLat(lngLat).addTo(this.map);
    }
    this.fire('geolocate', position);
  }
  /** What MapLibre's `_onError` does, beyond the tracking state. */
  private failed(error: GeolocationPositionError): void {
    if (!this.map) return;
    this.fire('error', error);
  }
  /** MapLibre's `_isOutOfMapMaxBounds`. */
  private outOfMaxBounds({ coords }: GeolocationPosition): boolean {
    const bounds = this.map?.getMaxBounds();
    if (!bounds) return false;
    const [sw, ne] = bounds.map(toLngLat);
    return coords.longitude < sw.lng || coords.longitude > ne.lng || coords.latitude < sw.lat || coords.latitude > ne.lat;
  }
  /** Fire `type` with `data` copied onto the event as `eventData` says. */
  private fire(type: string, data: object): void {
    const event: Record<string, unknown> = {};
    if (GeolocateControl.eventData === 'for...in') {
      for (const key in data) event[key] = (data as Record<string, unknown>)[key];
    } else {
      for (const [key, value] of Object.entries(data)) event[key] = value;
    }
    event.type = type;
    this.emit(type, event);
  }
  private finishSetUp(): void {
    if (!this.map) return;
    // Supported or not, as MapLibre does.
    if (this.options.showUserLocation) {
      this._userLocationDotMarker = new Marker({ element: document.createElement('div') });
      this._accuracyCircleMarker = new Marker({ element: document.createElement('div'), pitchAlignment: 'map' });
    }
    if (!GeolocateControl.supported) return;
    this.button.disabled = false;
    if (this.options.trackUserLocation) {
      this._watchState = 'OFF';
      this.map.on('movestart', this.onMoveStart);
    }
    this.setUp = true;
  }
  private onMoveStart = (event?: { geolocateSource?: boolean }): void => {
    if (event?.geolocateSource || this._watchState !== 'ACTIVE_LOCK') return;
    this._watchState = 'BACKGROUND';
    this.emit('trackuserlocationend', { type: 'trackuserlocationend' });
    this.emit('userlocationlostfocus', { type: 'userlocationlostfocus' });
  };
}

/** MapLibre's FullscreenControl, whose `onRemove` does not throw when called twice. */
export class FullscreenControl extends BuiltInControl {
  static instances: FullscreenControl[] = [];

  constructor(public options: Record<string, any> = {}) {
    super('maplibregl-ctrl-group', false);
    const button = document.createElement('button');
    button.className = 'maplibregl-ctrl-fullscreen';
    this.element.appendChild(button);
    FullscreenControl.instances.push(this);
  }
}

/** Forget instances created by earlier tests. */
/** Each `removeFeatureState` that maplibre-gl 5 would throw for on every frame after it; `resetMocks` reports them. */
const featureStateViolations: string[] = [];

/**
 * Reset the mocks between tests. Throws, after the reset, for any
 * `removeFeatureState` since the last reset that maplibre-gl 5 would throw
 * for on every frame: code that catches the throw at the call still fails
 * the test.
 */
export function resetMocks(): void {
  const violations = featureStateViolations.splice(0);
  Marker.instances = [];
  Popup.instances = [];
  NavigationControl.instances = [];
  ScaleControl.instances = [];
  AttributionControl.instances = [];
  GeolocateControl.instances = [];
  GeolocateControl.supported = true;
  GeolocateControl.eventData = 'for...in';
  GeolocateControl.privateCallbacks = true;
  FullscreenControl.instances = [];
  MapLibreMap.deferStyleLoad = false;
  MapLibreMap.failToCreate = undefined;
  if (violations.length > 0) throw new Error(violations.join('\n'));
}
