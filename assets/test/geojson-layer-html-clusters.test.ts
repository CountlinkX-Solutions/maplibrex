/**
 * Clusters drawn as HTML (#194): `<.geojson_layer cluster>` with a
 * `:cluster` slot renders the slot once, as a template, in
 * `data-cluster-template`. For each cluster MapLibre shows, the layer puts
 * a copy of the template on the map as a marker at the cluster's position,
 * filled from the cluster's properties:
 *
 * - `data-cluster-text="<property>"`: the element's text, set as text;
 * - `data-cluster-show="<property>"`: the element shows only when the
 *   property is truthy (not zero), and is hidden otherwise, `hidden` and
 *   `display: none !important`;
 * - every property as a CSS custom property on the marker's root element,
 *   `--cluster-<property, underscores as dashes>`.
 *
 * The markers follow the clusters (core/html-clusters.ts): asked again at
 * most once a frame, after a `move`, a `moveend` or a `sourcedata` of the
 * layer's source, once the source has loaded; reused by cluster id, so that
 * a cluster that stays keeps its element. The layer no longer draws its
 * clusters: its filter leaves them out, the application's filter kept.
 *
 * The mock reports the clusters a test defines (`defineCluster`) from
 * `querySourceFeatures`, as MapLibre's tiles hold them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { withoutClusters } from '../js/maplibrex/core/html-clusters';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import { type FrameClock, useFrameClock } from './frame-clock';
import { type FakeMap, Marker, useClustersOf5, useMarkersOf5 } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const ID = 'fleet';
const SOURCE_ID = 'fleet-source';

const vehicle = (id: number, lng: number, state = 'ok') => ({
  type: 'Feature',
  id,
  properties: { state },
  geometry: { type: 'Point', coordinates: [lng, 40.4] }
});
const DATA = { type: 'FeatureCollection', features: [vehicle(1, -3.7), vehicle(2, -3.6, 'alarm'), vehicle(3, -3.5)] };

const TEMPLATE =
  '<div class="cluster" aria-label="{point_count} vehicles">' +
  '<span class="count" data-cluster-text="point_count_abbreviated"></span>' +
  '<span class="badge" data-cluster-show="alarm" data-cluster-text="alarm"></span>' +
  '</div>';

/** The config of the clustered layer `fleet`, with `extra` over it. */
const config = (extra: Record<string, unknown> = {}, source: Record<string, unknown> = {}) => ({
  id: ID,
  mapId: 'map',
  source: { type: 'geojson', generateId: false, cluster: true, clusterMaxZoom: 14, clusterRadius: 50, ...source },
  layer: { id: ID, type: 'circle', source: SOURCE_ID, paint: { 'circle-radius': 6 }, layout: {} },
  beforeId: null,
  ...extra
});

/** The layers a test mounted: removed after it, so that none waits for a frame of the next test. */
const mounted: MountedHook[] = [];

/** Mount the layer with `template` in `data-cluster-template` (none for null). */
function mountLayer(template: string | null = TEMPLATE, extra: Record<string, unknown> = {}, source: Record<string, unknown> = {}) {
  const attributes: Record<string, string> = { 'data-geojson': JSON.stringify(DATA) };
  if (template !== null) attributes['data-cluster-template'] = template;
  const m = mountHook(GeoJSONLayerHook, config(extra, source), '', { attributes });
  mounted.push(m);
  return m;
}

/** Re-render the layer: its config, and the template, or none for null. */
function rerender(m: MountedHook, template: string | null, extra: Record<string, unknown> = {}, source: Record<string, unknown> = {}) {
  m.update(config(extra, source), (el) => {
    if (template === null) el.removeAttribute('data-cluster-template');
    else el.setAttribute('data-cluster-template', template);
  });
}

let map: FakeMap;
let clock: FrameClock;
let time = 0;
let consoleError: ReturnType<typeof vi.spyOn>;

/** A frame of the page: what waits for one, the markers' update among it, runs. */
const frame = () => clock.frame((time += 16));

/** The cluster markers on `on`, by cluster id, as they show it. */
function markersOn(on: FakeMap = map): HTMLElement[] {
  return [...on.getCanvasContainer().querySelectorAll<HTMLElement>('.maplibrex-cluster')];
}

/** Define the cluster `id` of `count` points at `lng`, with its `properties`. */
function cluster(id: number, lng: number, count: number, properties: Record<string, unknown> = {}, on: FakeMap = map) {
  on.defineCluster(SOURCE_ID, id, {
    position: [lng, 40.4],
    expansionZoom: 9,
    leaves: Array.from({ length: count }, (_, n) => n % 3),
    properties
  });
}

/** MapLibre says the layer's source has loaded, its tiles in: the markers follow on the next frame. */
function sourceLoaded(on: FakeMap = map): void {
  on.emit('sourcedata', { type: 'sourcedata', dataType: 'source', sourceId: SOURCE_ID, isSourceLoaded: true, tile: {} });
  frame();
}

/** The marker of the cluster `id`, as the layer keeps it. */
const markerOf = (id: number) => Marker.instances.find((marker) => !marker.removed && marker.element.dataset.clusterId === String(id));

/** The events `m` pushed, as the server gets them: JSON. */
const pushed = (m: MountedHook) => JSON.parse(JSON.stringify((m.hook.pushEvent as ReturnType<typeof vi.fn>).mock.calls));

/** Let the promises settle: MapLibre's answers come from its worker. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  Marker.instances.length = 0;
  clock = useFrameClock(0);
  time = 0;
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  map = registerMap('map');
  // The clusters of the tests, about -3.7 to -3.0, in the view: a cluster gets a marker only near it.
  map.jumpTo({ center: [-3.4, 40.4] });
});

afterEach(() => {
  for (const m of mounted.splice(0)) if (m.el.isConnected) m.destroy();
  expect(consoleError).not.toHaveBeenCalled();
  resetEnvironment();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a clustered layer without the slot', () => {
  it('shows no marker, asks MapLibre nothing, and keeps its filter as given: as before', () => {
    mountLayer(null, { layer: { ...config().layer, filter: ['==', ['get', 'state'], 'alarm'] } });
    cluster(101, -3.6, 3);

    sourceLoaded();

    expect(markersOn()).toEqual([]);
    expect(map.querySourceFeatures).not.toHaveBeenCalled();
    expect(map.getLayer(ID).filter).toEqual(['==', ['get', 'state'], 'alarm']);
  });
});

describe('a clustered layer with the slot (#194)', () => {
  it('puts a copy of the template on the map for each cluster, at its position, filled from its properties', () => {
    mountLayer();
    cluster(101, -3.6, 3, { alarm: 1 });
    cluster(102, -3.2, 2, { alarm: 0 });

    sourceLoaded();

    const [first, second] = [markerOf(101)!, markerOf(102)!];
    expect(markersOn()).toHaveLength(2);
    expect(first.lngLat).toEqual([-3.6, 40.4]);
    expect(second.lngLat).toEqual([-3.2, 40.4]);
    expect(first.element.querySelector('.count')!.textContent).toBe('3');
    expect(first.element.querySelector('.badge')!.textContent).toBe('1');
    expect(first.element.querySelector('.cluster')!.getAttribute('aria-label')).toBe('3 vehicles');
    expect(second.element.querySelector('.count')!.textContent).toBe('2');
  });

  it('data-cluster-show hides the element while the property is zero or missing, from CSS and screen readers alike', () => {
    mountLayer();
    cluster(101, -3.6, 3, { alarm: 1 });
    cluster(102, -3.2, 2, { alarm: 0 });
    cluster(103, -3.0, 2);

    sourceLoaded();

    const badge = (id: number) => markerOf(id)!.element.querySelector<HTMLElement>('.badge')!;
    expect(badge(101).hidden).toBe(false);
    expect(badge(101).style.getPropertyValue('display')).toBe('');
    for (const id of [102, 103]) {
      expect(badge(id).hidden).toBe(true);
      expect(badge(id).style.getPropertyValue('display')).toBe('none');
      expect(badge(id).style.getPropertyPriority('display')).toBe('important');
    }
  });

  it('sets every property as a CSS custom property on the root element: numbers as they are, strings quoted', () => {
    mountLayer();
    cluster(101, -3.6, 1200, { alarm: 3, moving: 900, label: 'north "A"' });

    sourceLoaded();

    const style = markerOf(101)!.element.style;
    expect(style.getPropertyValue('--cluster-point-count')).toBe('1200');
    expect(style.getPropertyValue('--cluster-alarm')).toBe('3');
    expect(style.getPropertyValue('--cluster-moving')).toBe('900');
    expect(style.getPropertyValue('--cluster-cluster-id')).toBe('101');
    expect(style.getPropertyValue('--cluster-point-count-abbreviated')).toBe('"1.2k"');
    expect(style.getPropertyValue('--cluster-label')).toBe('"north \\"A\\""');
    expect(style.getPropertyValue('--cluster-cluster')).toBe('1');
  });

  it('sets text as text: a property that holds markup shows as characters, and runs nothing', () => {
    mountLayer();
    cluster(101, -3.6, 2, { alarm: '<img src=x onerror="window.__ran = true">' });

    sourceLoaded();

    const badge = markerOf(101)!.element.querySelector('.badge')!;
    expect(badge.textContent).toBe('<img src=x onerror="window.__ran = true">');
    expect(badge.querySelector('img')).toBeNull();
    expect((window as { __ran?: boolean }).__ran).toBeUndefined();
  });

  it('shows a cluster MapLibre gives once per tile that holds it once, and leaves the single points to the layer', () => {
    mountLayer();
    map.getSource(SOURCE_ID).tileCopies = 3;
    cluster(101, -3.6, 3);

    sourceLoaded();

    expect(markersOn()).toHaveLength(1);
  });

  it('reads the clusters of maplibre-gl 5 releases that cluster with supercluster the same way', () => {
    useClustersOf5(map);
    mountLayer();
    cluster(101, -3.6, 3, { alarm: 2 });

    sourceLoaded();

    expect(markerOf(101)!.element.querySelector('.badge')!.textContent).toBe('2');
  });
});

describe('the layer does not draw its clusters while the slot is there (#194)', () => {
  it('leaves them out with its filter, and keeps the filter given for the single points', () => {
    const m = mountLayer(TEMPLATE, { layer: { ...config().layer, filter: ['==', ['get', 'state'], 'alarm'] } });

    expect(map.getLayer(ID).filter).toEqual(['all', ['!', ['has', 'point_count']], ['==', ['get', 'state'], 'alarm']]);
    expect(map.getLayer(ID).paint).toEqual({ 'circle-radius': 6 });

    rerender(m, null, { layer: { ...config().layer, filter: ['==', ['get', 'state'], 'alarm'] } });
    expect(map.getLayer(ID).filter).toEqual(['==', ['get', 'state'], 'alarm']);
  });

  it('with no filter of its own, leaves the clusters out alone; set_filter is kept the same way', () => {
    const m = mountLayer();
    expect(map.getLayer(ID).filter).toEqual(['!', ['has', 'point_count']]);

    m.pushFromServer('layer:set_filter', { layer_id: ID, filter: ['>', ['get', 'speed'], 10] });
    expect(map.getLayer(ID).filter).toEqual(['all', ['!', ['has', 'point_count']], ['>', ['get', 'speed'], 10]]);
  });

  it.each([
    ['a legacy filter, with a legacy test', ['==', 'state', 'alarm'], ['all', ['!has', 'point_count'], ['==', 'state', 'alarm']]],
    ['a legacy has', ['!has', 'speed'], ['all', ['!has', 'point_count'], ['!has', 'speed']]],
    ['a legacy all', ['all', ['==', 'state', 'alarm'], ['has', 'speed']], ['all', ['!has', 'point_count'], ['all', ['==', 'state', 'alarm'], ['has', 'speed']]]],
    ['an expression', ['==', ['get', 'state'], 'alarm'], ['all', ['!', ['has', 'point_count']], ['==', ['get', 'state'], 'alarm']]],
    ['a boolean', true, ['all', ['!', ['has', 'point_count']], true]],
    ['none', undefined, ['!', ['has', 'point_count']]]
  ])('withoutClusters: %s keeps its kind, legacy or expression', (_what, filter, expected) => {
    expect(withoutClusters(filter)).toEqual(expected);
  });
});

describe('the markers follow the clusters (#194)', () => {
  it('keeps the element of a cluster that stays, refills one whose properties changed, removes one gone, adds one new', () => {
    mountLayer();
    cluster(101, -3.6, 3, { alarm: 0 });
    cluster(102, -3.2, 2);
    sourceLoaded();
    const kept = markerOf(101)!.element;
    const created = Marker.instances.length;

    map.getSource(SOURCE_ID).clusters.delete(102);
    cluster(101, -3.6, 3, { alarm: 1 });
    cluster(103, -3.0, 4);
    map.emit('move', { type: 'move' });
    frame();

    expect(markerOf(101)!.element).toBe(kept);
    expect(kept.querySelector('.badge')!.textContent).toBe('1');
    expect(kept.querySelector<HTMLElement>('.badge')!.hidden).toBe(false);
    expect(markerOf(102)).toBeUndefined();
    expect(markerOf(103)).toBeDefined();
    expect(Marker.instances.length).toBe(created + 1);
    expect(markersOn()).toHaveLength(2);
  });

  it('asks MapLibre at most once a frame, however many events came, and touches no element when nothing changed', () => {
    mountLayer();
    cluster(101, -3.6, 3);
    sourceLoaded();
    const element = markerOf(101)!.element;
    const content = element.firstElementChild;
    map.querySourceFeatures.mockClear();

    for (let n = 0; n < 5; n++) map.emit('move', { type: 'move' });
    map.emit('moveend', { type: 'moveend' });
    map.emit('sourcedata', { type: 'sourcedata', sourceId: SOURCE_ID, isSourceLoaded: true, tile: {} });
    frame();

    expect(map.querySourceFeatures).toHaveBeenCalledTimes(1);
    expect(element.firstElementChild).toBe(content);
    expect(markerOf(101)!.setLngLat).toHaveBeenCalledTimes(1);
  });

  it('waits while the source has not loaded, keeping the markers, and leaves the sourcedata of other sources alone', () => {
    mountLayer();
    cluster(101, -3.6, 3);
    sourceLoaded();
    map.querySourceFeatures.mockClear();

    map.emit('sourcedata', { type: 'sourcedata', sourceId: 'other', isSourceLoaded: true });
    frame();
    expect(map.querySourceFeatures).not.toHaveBeenCalled();

    map.setTilesLoading(true);
    map.emit('move', { type: 'move' });
    frame();
    expect(map.querySourceFeatures).not.toHaveBeenCalled();
    expect(markersOn()).toHaveLength(1);

    map.setTilesLoading(false);
    sourceLoaded();
    expect(map.querySourceFeatures).toHaveBeenCalledTimes(1);
  });

  it('follows new cluster options and new data: the clusters MapLibre makes then', () => {
    const m = mountLayer();
    cluster(101, -3.6, 3);
    sourceLoaded();

    rerender(m, TEMPLATE, {}, { clusterRadius: 80 });
    cluster(201, -3.5, 3);
    sourceLoaded();

    expect(markersOn()).toHaveLength(1);
    expect(markerOf(201)).toBeDefined();
  });

  it('a new template reaches the markers already shown', () => {
    const m = mountLayer();
    cluster(101, -3.6, 3, { alarm: 1 });
    sourceLoaded();

    rerender(m, '<b class="total" data-cluster-text="point_count"></b>');

    const element = markerOf(101)!.element;
    expect(element.querySelector('.cluster')).toBeNull();
    expect(element.querySelector('.total')!.textContent).toBe('3');
  });

  it('the slot removed takes the markers off, and the layer draws its clusters again; given again, they come back', () => {
    const m = mountLayer();
    cluster(101, -3.6, 3);
    sourceLoaded();

    rerender(m, null);
    expect(markersOn()).toEqual([]);
    expect(map.getLayer(ID).filter).toBeUndefined();

    rerender(m, TEMPLATE);
    frame();
    expect(markersOn()).toHaveLength(1);
  });

  it('cluster turned off takes the markers off', () => {
    const m = mountLayer();
    cluster(101, -3.6, 3);
    sourceLoaded();

    rerender(m, TEMPLATE, {}, { cluster: false, clusterMaxZoom: undefined, clusterRadius: undefined });

    expect(markersOn()).toEqual([]);
    expect(map.getLayer(ID).filter).toBeUndefined();
  });

  it('the layer removed takes the markers and its listeners with it', () => {
    const m = mountLayer();
    cluster(101, -3.6, 3);
    sourceLoaded();
    const listening = (type: string) => map.listenerCount(type);
    const before = { move: listening('move'), moveend: listening('moveend') };

    m.destroy();

    expect(markersOn()).toEqual([]);
    expect(listening('move')).toBeLessThan(before.move);
    expect(listening('moveend')).toBeLessThan(before.moveend);
  });

  it('keeps its markers through a style change, and follows the clusters of the source put back', () => {
    mountLayer();
    cluster(101, -3.6, 3);
    sourceLoaded();

    changeStyle(map as never, { version: 8, sources: {}, layers: [] } as never);
    expect(markersOn()).toHaveLength(1);
    cluster(301, -3.4, 3);
    sourceLoaded();

    expect(markerOf(301)).toBeDefined();
    expect(markerOf(101)).toBeUndefined();
  });

  it('shows the markers on a map rendered again under the same id', () => {
    mountLayer();
    cluster(101, -3.6, 3);
    sourceLoaded();

    MapManager.unregister('map', map as never);
    map.remove();
    const next = registerMap('map');
    next.jumpTo({ center: [-3.4, 40.4] });
    cluster(101, -3.6, 3, {}, next);
    sourceLoaded(next);

    expect(markersOn(next)).toHaveLength(1);
  });
});

describe('a click on an HTML cluster (#194)', () => {
  it('pushes layer:feature_clicked with the payload of a drawn cluster when events names it', () => {
    const m = mountLayer(TEMPLATE, { events: ['layer:feature_clicked'] });
    cluster(101, -3.6, 3, { alarm: 1 });
    sourceLoaded();

    markerOf(101)!.element.querySelector<HTMLElement>('.count')!.click();

    const [[event, payload]] = pushed(m);
    expect(event).toBe('layer:feature_clicked');
    expect(payload).toMatchObject({
      layer_id: ID,
      layerId: ID,
      cluster_id: 101,
      point_count: 3,
      lngLat: [-3.6, 40.4],
      feature: {
        type: 'Feature',
        id: 101,
        geometry: { type: 'Point', coordinates: [-3.6, 40.4] },
        properties: { alarm: 1, cluster: true, cluster_id: 101, point_count: 3, point_count_abbreviated: 3 }
      }
    });
    expect(payload.point).toHaveLength(2);
  });

  it('opens the cluster with cluster_expand_on_click, as a click on a drawn one does', async () => {
    mountLayer(TEMPLATE, { clusterExpandOnClick: true });
    cluster(101, -3.6, 3);
    sourceLoaded();

    markerOf(101)!.element.click();
    await settle();

    expect(map.easeTo).toHaveBeenCalledWith({ center: [-3.6, 40.4], zoom: 9 });
  });

  it('with cluster_expand_on_click, is a button the keyboard reaches and opens with Enter, named from its count', async () => {
    mountLayer('<div class="cluster"><span data-cluster-text="point_count"></span></div>', { clusterExpandOnClick: true });
    cluster(101, -3.6, 3);
    sourceLoaded();
    const element = markerOf(101)!.element;

    expect(element.tabIndex).toBe(0);
    expect(element.getAttribute('role')).toBe('button');
    expect(element.getAttribute('aria-label')).toBe('Cluster of 3 points');
    expect(element.style.cursor).toBe('pointer');

    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(map.easeTo).toHaveBeenCalledWith({ center: [-3.6, 40.4], zoom: 9 });
  });

  it("takes its name from the aria-label of the template's root element, with the cluster's properties in it", () => {
    mountLayer(TEMPLATE, { clusterExpandOnClick: true });
    cluster(101, -3.6, 40);
    sourceLoaded();

    expect(markerOf(101)!.element.getAttribute('aria-label')).toBe('40 vehicles');
  });

  it('on maplibre-gl 5, which names and makes a button of any marker it adds, is an image with its own name without cluster_expand_on_click', () => {
    useMarkersOf5(map);
    mountLayer();
    cluster(101, -3.6, 3);
    sourceLoaded();
    const element = markerOf(101)!.element;

    expect(element.getAttribute('role')).toBe('img');
    expect(element.getAttribute('aria-label')).toBe('3 vehicles');
    expect(element.hasAttribute('tabindex')).toBe(false);
  });

  it('on maplibre-gl 5, with cluster_expand_on_click, keeps its own name', () => {
    useMarkersOf5(map);
    mountLayer(TEMPLATE, { clusterExpandOnClick: true });
    cluster(101, -3.6, 3);
    sourceLoaded();

    expect(markerOf(101)!.element.getAttribute('aria-label')).toBe('3 vehicles');
  });

  it('without cluster_expand_on_click, is no button and is not in the tab order: an image, named as a button would be', () => {
    const m = mountLayer('<div class="cluster"><span data-cluster-text="point_count"></span></div>');
    cluster(101, -3.6, 3);
    sourceLoaded();
    const element = markerOf(101)!.element;

    // An image's content is presentational: its name is what a screen reader reads, not "3".
    expect(element.hasAttribute('tabindex')).toBe(false);
    expect(element.getAttribute('role')).toBe('img');
    expect(element.getAttribute('aria-label')).toBe('Cluster of 3 points');

    rerender(m, '<div class="cluster"><span data-cluster-text="point_count"></span></div>', { clusterExpandOnClick: true });
    expect(element.tabIndex).toBe(0);
    expect(element.getAttribute('role')).toBe('button');
    expect(element.getAttribute('aria-label')).toBe('Cluster of 3 points');
  });

  it('opened from the keyboard, gives the focus to the map, whose arrow keys then move it, not to the page', async () => {
    mountLayer(TEMPLATE, { clusterExpandOnClick: true });
    cluster(101, -3.6, 3);
    sourceLoaded();
    const element = markerOf(101)!.element;
    element.focus();
    expect(document.activeElement).toBe(element);

    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    // The cluster broke apart at the new zoom: MapLibre shows others.
    map.getSource(SOURCE_ID).clusters.delete(101);
    cluster(102, -3.65, 2);
    map.emit('moveend', { type: 'moveend' });
    frame();

    expect(markerOf(101)).toBeUndefined();
    expect(document.activeElement).toBe(map.getCanvas());
  });

  it('leaves the focus where it is when the marker that goes did not have it', () => {
    mountLayer(TEMPLATE, { clusterExpandOnClick: true });
    cluster(101, -3.6, 3);
    cluster(102, -3.2, 3);
    sourceLoaded();
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();

    map.getSource(SOURCE_ID).clusters.delete(101);
    map.emit('moveend', { type: 'moveend' });
    frame();

    expect(markerOf(101)).toBeUndefined();
    expect(document.activeElement).toBe(input);
  });
});

describe("the marker says whether the template's top level is one element, for its focus ring (#194)", () => {
  const SINGLE = 'maplibrex-cluster-single-root';

  it.each([
    ['one element', '<div class="cluster"><span data-cluster-text="point_count"></span></div>', true],
    ['one element in whitespace, as HEEx renders a slot', '\n  <div class="cluster"></div>\n', true],
    ['bare text', 'Cluster', false],
    ['text and an element', 'points: <b data-cluster-text="point_count_abbreviated"></b>', false],
    ['two elements', '<b data-cluster-text="point_count"></b><i data-cluster-text="alarm"></i>', false]
  ])('%s', (_what, template, single) => {
    mountLayer(template, { clusterExpandOnClick: true });
    cluster(101, -3.6, 3);
    sourceLoaded();

    expect(markerOf(101)!.element.classList.contains(SINGLE)).toBe(single);
  });

  it("takes its name from the root element's aria-label only when that element is the whole top level", () => {
    mountLayer('points: <b aria-label="{point_count} vehicles" data-cluster-text="point_count"></b>', { clusterExpandOnClick: true });
    cluster(101, -3.6, 3);
    sourceLoaded();

    expect(markerOf(101)!.element.getAttribute('aria-label')).toBe('Cluster of 3 points');
  });

  it('follows a patched template on the markers shown', () => {
    const m = mountLayer(TEMPLATE, { clusterExpandOnClick: true });
    cluster(101, -3.6, 3);
    sourceLoaded();
    const element = markerOf(101)!.element;
    expect(element.classList.contains(SINGLE)).toBe(true);

    rerender(m, 'points: <b data-cluster-text="point_count_abbreviated"></b>', { clusterExpandOnClick: true });
    expect(element.classList.contains(SINGLE)).toBe(false);

    rerender(m, TEMPLATE, { clusterExpandOnClick: true });
    expect(element.classList.contains(SINGLE)).toBe(true);
    expect(element.classList.contains('maplibrex-cluster')).toBe(true);
  });
});

describe('markers only near the view (#194)', () => {
  // At zoom 10 a degree of longitude is about 1,456 pixels; the canvas is 800 wide, its centre at -3.6.
  const DEGREE_AT_10 = (512 * 2 ** 10) / 360;
  /** The longitude `pixels` to the right of the canvas's right edge. */
  const pastRightEdge = (pixels: number) => -3.6 + (400 + pixels) / DEGREE_AT_10;

  beforeEach(() => {
    map.jumpTo({ center: [-3.6, 40.4], zoom: 10 });
  });

  it('shows the clusters in the view and up to 100 pixels around it, and none further', () => {
    mountLayer();
    cluster(101, -3.6, 3);
    cluster(102, pastRightEdge(80), 3);
    cluster(103, pastRightEdge(120), 3);

    sourceLoaded();

    expect(markerOf(101)).toBeDefined();
    expect(markerOf(102)).toBeDefined();
    expect(markerOf(103)).toBeUndefined();
  });

  it('as the map pans, a cluster coming within the margin gets its marker, and one leaving it loses it', () => {
    mountLayer();
    cluster(101, -3.6, 3);
    cluster(103, pastRightEdge(120), 3);
    sourceLoaded();

    map.jumpTo({ center: [-3.6 + 60 / DEGREE_AT_10, 40.4] });
    frame();
    expect(markerOf(103)).toBeDefined();

    map.jumpTo({ center: [-3.6 + 1000 / DEGREE_AT_10, 40.4] });
    frame();
    expect(markerOf(101)).toBeUndefined();
    expect(markerOf(103)).toBeDefined();
  });
});

describe('the cost (#194)', () => {
  it('200 clusters on screen: shown once, then followed with nothing to change', () => {
    mountLayer();
    for (let n = 0; n < 200; n++) cluster(1000 + n, -3.6 + n / 1000, 2 + (n % 50), { alarm: n % 3 });

    // Real time: the frame clock stands in for performance.now().
    const ms = (since: bigint) => Number(process.hrtime.bigint() - since) / 1e6;
    let started = process.hrtime.bigint();
    sourceLoaded();
    const shown = ms(started);
    expect(markersOn()).toHaveLength(200);

    const times: number[] = [];
    for (let run = 0; run < 20; run++) {
      started = process.hrtime.bigint();
      map.emit('move', { type: 'move' });
      frame();
      times.push(ms(started));
    }
    times.sort((a, b) => a - b);
    console.info(
      `[html clusters] 200 clusters: shown in ${shown.toFixed(1)} ms; followed with no change in ${times[10].toFixed(2)} ms (median of 20)`
    );
  });
});
