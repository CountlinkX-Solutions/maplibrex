/**
 * Hover without a round trip (#171): the `hover` attribute of
 * `<.geojson_layer>`, `<.circle_layer>`, `<.line_layer>`, `<.fill_layer>`,
 * `<.symbol_layer>` and `<.fill_extrusion_layer>` (`hover: true` in
 * `data-config`) gives the feature under the pointer the feature state
 * `hover: true`, and takes it off when the pointer leaves that feature,
 * pushing nothing; the layer's element tells the page with a bubbling
 * `maplibrex:feature_hovered` event. From outside the map, `hover/2` and
 * `unhover/1` (`maplibrex:layer_hover`, `maplibrex:layer_unhover`, and the
 * pushes `layer:hover`, `layer:unhover`) hover one feature of the layer.
 *
 * Both go through the record of feature state the layer's source shares
 * (core/feature-state-table.ts), each as a holder of its own of the key
 * `hover`, and survive nothing: a style change, a new source, the layer
 * removed, end them, and they are not set again.
 *
 * The mock draws nothing: what each layer has under a point is what the
 * test gives `drawFeatures`, which `queryRenderedFeatures` reports.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { listenForUnmountedLayerUpdates } from '../js/maplibrex/core/layer-pushes';
import { changeStyle } from '../js/maplibrex/core/style-change';
import {
  CircleLayerHook,
  FillExtrusionLayerHook,
  FillLayerHook,
  GeoJSONLayerHook,
  HeatmapLayerHook,
  LineLayerHook,
  MarkerHook,
  SymbolLayerHook
} from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment, withEvents } from './helpers';

const EMPTY = { type: 'FeatureCollection', features: [] };

/** One kind of layer component that takes `hover`: its hook, its `data-config`, and the source it sets state on. */
interface Kind {
  hook: unknown;
  layerId: string;
  source: string;
  /** The `data-config` the component renders, with `extra`. */
  config(extra?: Record<string, unknown>): Record<string, unknown>;
  /** A registered map, with the layer's source on it when the layer names one. */
  map(): FakeMap;
}

/** A layer over the source `regions` it names, whose features' ids are promoted from `code`. */
const named = (hook: unknown): Kind => ({
  hook,
  layerId: 'regions-layer',
  source: 'regions',
  config: (extra = {}) => ({ id: 'regions-layer', mapId: 'map', sourceId: 'regions', paint: {}, layout: {}, events: [], ...extra }),
  map: () => {
    const map = registerMap('map');
    map.addSource('regions', { type: 'geojson', data: EMPTY, promoteId: 'code' });
    return map;
  }
});

/** `<.geojson_layer id="zones">`, on its own source `zones-source`, its features' ids promoted from `code`. */
const geojson = (source: Record<string, unknown> = {}): Kind => ({
  hook: GeoJSONLayerHook,
  layerId: 'zones',
  source: 'zones-source',
  config: (extra = {}) => ({
    id: 'zones',
    mapId: 'map',
    source: { type: 'geojson', generateId: false, promoteId: 'code', data: EMPTY, ...source },
    layer: { id: 'zones', type: 'fill', source: 'zones-source', paint: {}, layout: {} },
    beforeId: null,
    events: [],
    ...extra
  }),
  map: () => registerMap('map')
});

const KINDS: [string, Kind][] = [
  ['geojson_layer', geojson()],
  ['circle_layer', named(CircleLayerHook)],
  ['line_layer', named(LineLayerHook)],
  ['fill_layer', named(FillLayerHook)],
  ['symbol_layer', named(SymbolLayerHook)],
  ['fill_extrusion_layer', named(FillExtrusionLayerHook)]
];

/** A feature as `queryRenderedFeatures` gives it: `id` is MapLibre's, the promoted `code` here. */
const feature = (id: unknown) => ({ type: 'Feature', id, properties: { code: id }, geometry: { type: 'Point', coordinates: [0, 0] } });
const A = feature('A');
const B = feature('B');

/** What the layer draws under each x: A at 1, B at 2, B over A at 3, nothing elsewhere. */
const DRAWN: Record<number, unknown[]> = { 1: [A], 2: [B], 3: [B, A] };
const drawn = (point: { x: number }) => DRAWN[point.x] ?? [];

/** Each mouse event comes long after the last, so no touch is near unless a test says so. */
let clock = 0;
const later = () => (clock += 5000);

/** The pointer moves to `x` on the map's canvas; `original` overrides the DOM event's fields. */
const move = (map: FakeMap, x: number, original: Record<string, unknown> = {}) =>
  map.emit('mousemove', { type: 'mousemove', point: { x, y: 0 }, originalEvent: { timeStamp: later(), ...original } });
/** The pointer leaves the map's canvas. */
const out = (map: FakeMap) => map.emit('mouseout', { type: 'mouseout', originalEvent: { timeStamp: later() } });
/** A touch on the map's canvas, at `timeStamp`. */
const touch = (map: FakeMap, type: string, timeStamp = later()) => map.emit(type, { type, originalEvent: { timeStamp } });

const dispatch = (el: HTMLElement, event: string, detail: Record<string, unknown>) =>
  el.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));

/** The `maplibrex:feature_hovered` events the window heard: each one's detail, and the element it came from. */
let hovered: { detail: unknown; target: EventTarget | null; bubbles: boolean }[];
const onHovered = (event: Event) =>
  hovered.push({ detail: (event as CustomEvent).detail, target: event.target, bubbles: event.bubbles });
const details = () => hovered.map(({ detail }) => detail);

let consoleError: ReturnType<typeof vi.spyOn>;
let consoleWarn: ReturnType<typeof vi.spyOn>;
const logged = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((call) => call.join(' '));

beforeEach(() => {
  hovered = [];
  window.addEventListener('maplibrex:feature_hovered', onHovered);
  consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  window.removeEventListener('maplibrex:feature_hovered', onHovered);
  vi.restoreAllMocks();
  resetEnvironment();
});

describe.each(KINDS)('%s', (_name, kind) => {
  const at = (id: string) => ({ source: kind.source, id });

  /** The map, and the layer on it with `extra` in its `data-config`, drawing A and B. */
  function setUp(extra: Record<string, unknown> = { hover: true }): { map: FakeMap; m: MountedHook } {
    const map = kind.map();
    const m = mountHook(kind.hook, kind.config(extra));
    map.drawFeatures(kind.layerId, drawn);
    return { map, m };
  }

  it('lights the feature under the pointer with the feature state hover, from feature to feature, pushing nothing', () => {
    const { map, m } = setUp({ hover: true, events: 'all' });
    const pushEvent = m.hook.pushEvent as ReturnType<typeof vi.fn>;
    pushEvent.mockClear();

    move(map, 1);
    expect(map.getFeatureState(at('A'))).toEqual({ hover: true });

    move(map, 2);
    expect(map.getFeatureState(at('A'))).toEqual({});
    expect(map.getFeatureState(at('B'))).toEqual({ hover: true });

    move(map, 0);
    expect(map.getFeatureState(at('B'))).toEqual({});
    expect(pushEvent).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('writes the state only when the feature under the pointer changes', () => {
    const { map } = setUp();

    move(map, 1);
    move(map, 1);
    move(map, 1);
    move(map, 0);
    move(map, 0);

    expect(map.setFeatureState.mock.calls).toEqual([[at('A'), { hover: true }]]);
    expect(map.removeFeatureState.mock.calls).toEqual([[at('A'), 'hover']]);
  });

  it('takes the topmost feature MapLibre reports where features overlap', () => {
    const { map } = setUp();

    move(map, 3);

    expect(map.getFeatureState(at('B'))).toEqual({ hover: true });
    expect(map.getFeatureState(at('A'))).toEqual({});
  });

  it('tells the page which feature is under the pointer with a bubbling event from the layer element', () => {
    const { map, m } = setUp();

    move(map, 1);
    move(map, 1);
    move(map, 3);
    move(map, 0);

    expect(details()).toEqual([
      { layer_id: kind.layerId, feature_id: 'A' },
      { layer_id: kind.layerId, feature_id: 'B' },
      { layer_id: kind.layerId, feature_id: null }
    ]);
    expect(hovered.every(({ target, bubbles }) => target === m.el && bubbles)).toBe(true);
  });

  it('ends the hover when the pointer leaves the map canvas', () => {
    const { map } = setUp();
    move(map, 1);

    out(map);

    expect(map.getFeatureState(at('A'))).toEqual({});
    expect(details()).toEqual([
      { layer_id: kind.layerId, feature_id: 'A' },
      { layer_id: kind.layerId, feature_id: null }
    ]);
  });

  it('does nothing without the attribute, and follows it', () => {
    const { map, m } = setUp({});
    expect(map.listenerCount('mousemove')).toBe(0);
    move(map, 1);
    expect(map.getFeatureState(at('A'))).toEqual({});

    m.update(kind.config({ hover: true }));
    move(map, 1);
    expect(map.getFeatureState(at('A'))).toEqual({ hover: true });

    m.update(kind.config({ hover: false }));
    expect(map.getFeatureState(at('A'))).toEqual({});
    expect(map.listenerCount('mousemove')).toBe(0);
    expect(details()).toEqual([
      { layer_id: kind.layerId, feature_id: 'A' },
      { layer_id: kind.layerId, feature_id: null }
    ]);
  });

  it('ends the hover when the layer is removed, and leaves nothing on the map', () => {
    const { map, m } = setUp();
    move(map, 1);
    const before = map.listenerKeys();

    m.destroy();

    // A <.geojson_layer> takes its own source with it.
    expect(map.getSource(kind.source) ? map.getFeatureState(at('A')) : {}).toEqual({});
    expect(details()).toEqual([
      { layer_id: kind.layerId, feature_id: 'A' },
      { layer_id: kind.layerId, feature_id: null }
    ]);
    expect(map.listenerKeys().filter((key) => ['mousemove', 'mouseout', 'touchstart', 'touchend'].includes(key))).toEqual([]);
    expect(before).toContain('mousemove');
  });

  it('touch: nothing happens, also on the mouse events a browser makes up from a touch', () => {
    const { map } = setUp();
    move(map, 2);

    const start = later();
    touch(map, 'touchstart', start);
    // The hover a mouse left ends with the touch.
    expect(map.getFeatureState(at('B'))).toEqual({});
    touch(map, 'touchend', start + 80);
    move(map, 1, { timeStamp: start + 120 });
    move(map, 1, { timeStamp: start + 9000, sourceCapabilities: { firesTouchEvents: true } });
    expect(map.getFeatureState(at('A'))).toEqual({});

    // A mouse again, later.
    move(map, 1, { timeStamp: start + 9000 });
    expect(map.getFeatureState(at('A'))).toEqual({ hover: true });
    expect(details()).toEqual([
      { layer_id: kind.layerId, feature_id: 'B' },
      { layer_id: kind.layerId, feature_id: null },
      { layer_id: kind.layerId, feature_id: 'A' }
    ]);
  });

  it('a feature without an id cannot be hovered: the layer warns once', () => {
    const { map } = setUp();
    // MapLibre gives a GeoJSON string "id" that is not a number as NaN (@maplibre/vt-pbf FeatureWrapper).
    DRAWN[5] = [feature(undefined)];
    DRAWN[6] = [feature(Number.NaN)];

    move(map, 1);
    move(map, 5);
    move(map, 6);
    move(map, 5);

    expect(map.getFeatureState(at('A'))).toEqual({});
    expect(map.setFeatureState.mock.calls).toEqual([[at('A'), { hover: true }]]);
    expect(details().at(-1)).toEqual({ layer_id: kind.layerId, feature_id: null });
    expect(logged(consoleWarn)).toHaveLength(1);
    expect(logged(consoleWarn)[0]).toMatch(/^\[MaplibreX\] <\.\w+ id="[\w-]+">: hover: the feature under the pointer has no id/);
    delete DRAWN[5];
    delete DRAWN[6];
  });

  it('hovers one feature from outside the map with the DOM commands and the pushes, with or without the attribute', () => {
    const { map, m } = setUp({});
    const done = vi.fn();

    dispatch(m.el, 'maplibrex:layer_hover', { layer_id: kind.layerId, feature_id: 'A', dispatcher: m.el, done });
    expect(map.getFeatureState(at('A'))).toEqual({ hover: true });
    expect(done).toHaveBeenCalledTimes(1);

    // One at a time: a new one replaces it.
    m.pushFromServer('layer:hover', { layer_id: kind.layerId, feature_id: 'B' });
    expect(map.getFeatureState(at('A'))).toEqual({});
    expect(map.getFeatureState(at('B'))).toEqual({ hover: true });

    dispatch(m.el, 'maplibrex:layer_unhover', { layer_id: kind.layerId, dispatcher: m.el, done });
    expect(map.getFeatureState(at('B'))).toEqual({});
    expect(done).toHaveBeenCalledTimes(2);

    m.pushFromServer('layer:hover', { layer_id: kind.layerId, feature_id: 'A' });
    m.pushFromServer('layer:unhover', { layer_id: kind.layerId });
    expect(map.getFeatureState(at('A'))).toEqual({});
    // The page hears only of the pointer.
    expect(hovered).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('the hover of the pointer and the one from outside are apart: one ending leaves the other', () => {
    const { map, m } = setUp();

    m.pushFromServer('layer:hover', { layer_id: kind.layerId, feature_id: 'A' });
    move(map, 1);
    move(map, 0);
    expect(map.getFeatureState(at('A'))).toEqual({ hover: true });

    move(map, 1);
    m.pushFromServer('layer:unhover', { layer_id: kind.layerId });
    expect(map.getFeatureState(at('A'))).toEqual({ hover: true });

    move(map, 0);
    expect(map.getFeatureState(at('A'))).toEqual({});
  });

  it('leaves a layer of another id alone, and refuses a payload it does not take', () => {
    const { map, m } = setUp();

    m.pushFromServer('layer:hover', { layer_id: 'other', feature_id: 'A' });
    m.pushFromServer('layer:hover', { layer_id: kind.layerId, feature_id: 'A', key: 'hover' });
    m.pushFromServer('layer:hover', { layer_id: kind.layerId });
    dispatch(m.el, 'maplibrex:layer_hover', { feature_id: true, dispatcher: m.el });
    m.pushFromServer('layer:unhover', { layer_id: kind.layerId, feature_id: 'A' });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(logged(consoleError)).toEqual([
      `[MaplibreX] layer:hover for layer "${kind.layerId}" refused: its payload has keys it does not take: key; it takes layer_id, feature_id.`,
      `[MaplibreX] layer:hover for layer "${kind.layerId}" refused: feature_id must be a feature id, a string or a number, got undefined.`,
      `[MaplibreX] layer:hover for layer "${kind.layerId}" refused: feature_id must be a feature id, a string or a number, got true.`,
      `[MaplibreX] layer:unhover for layer "${kind.layerId}" refused: its payload has keys it does not take: feature_id; it takes layer_id.`
    ]);
  });

  it('keeps the existing events and cursor as they were', () => {
    const map = kind.map();
    const listeners = (m: MountedHook) => {
      const counts = ['click', 'mouseenter', 'mouseleave'].map((type) => map.listenerCount(type, kind.layerId));
      m.destroy();
      return counts;
    };
    const plain = listeners(mountHook(kind.hook, kind.config({ events: 'all', cursor: 'crosshair' })));
    const m = mountHook(kind.hook, kind.config({ events: 'all', cursor: 'crosshair', hover: true }));
    const pushEvent = m.hook.pushEvent as ReturnType<typeof vi.fn>;
    pushEvent.mockClear();

    map.emit('mouseenter', kind.layerId, { features: [A], lngLat: { lng: 0, lat: 0, toArray: () => [0, 0] }, point: { x: 1, y: 0 } });
    expect(map.getCanvas().style.cursor).toBe('crosshair');
    map.emit('mouseleave', kind.layerId, {});
    expect(map.getCanvas().style.cursor).toBe('');

    expect(pushEvent.mock.calls.map(([event]) => event)).toEqual(['layer:feature_mouseenter', 'layer:feature_mouseleave']);
    expect(listeners(m)).toEqual(plain);
  });
});

describe('the layers that take no hover', () => {
  it('heatmap_layer has no feature events: no pointer listener, no command, even given hover', () => {
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    const map = named(HeatmapLayerHook).map();
    const m = mountHook(HeatmapLayerHook, named(HeatmapLayerHook).config({ hover: true }));

    expect(map.listenerCount('mousemove')).toBe(0);
    expect(add.mock.calls.map(([type]) => type)).not.toContain('maplibrex:layer_hover');
    expect(m.serverHandlers.has('layer:hover')).toBe(false);
  });
});

describe('the record of feature state the source shares', () => {
  it('never touches a key of the application, nor one the layer sets itself', () => {
    const kind = named(FillLayerHook);
    const map = kind.map();
    const m = mountHook(FillLayerHook, kind.config({ hover: true }), '', {
      attributes: { 'data-feature-state': JSON.stringify({ A: { selected: true } }) }
    });
    map.drawFeatures(kind.layerId, drawn);
    map.setFeatureState({ source: 'regions', id: 'B' }, { hover: true });
    map.setFeatureState({ source: 'regions', id: 'A' }, { flagged: true });

    move(map, 1);
    expect(map.getFeatureState({ source: 'regions', id: 'A' })).toEqual({ selected: true, flagged: true, hover: true });
    move(map, 0);
    m.pushFromServer('layer:hover', { layer_id: kind.layerId, feature_id: 'A' });
    m.pushFromServer('layer:unhover', { layer_id: kind.layerId });

    expect(map.getFeatureState({ source: 'regions', id: 'A' })).toEqual({ selected: true, flagged: true });
    expect(map.getFeatureState({ source: 'regions', id: 'B' })).toEqual({ hover: true });
  });

  it('a hover given before the source is on the map is set once it is', () => {
    const kind = named(FillLayerHook);
    registerMap('map');
    const m = mountHook(FillLayerHook, kind.config());

    m.pushFromServer('layer:hover', { layer_id: kind.layerId, feature_id: 'A' });
    const map = MapManager.get('map') as unknown as FakeMap;
    map.addSource('regions', { type: 'geojson', data: EMPTY, promoteId: 'code' });

    expect(map.getFeatureState({ source: 'regions', id: 'A' })).toEqual({ hover: true });
  });
});

describe('how a hover ends', () => {
  const zones = geojson();
  const zone = (id: string) => ({ source: 'zones-source', id });
  const BASEMAP = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] };
  const idle = (map: FakeMap) => map.emit('idle', { type: 'idle' });

  function hoveredZones(): { map: FakeMap; m: MountedHook } {
    const map = zones.map();
    const m = mountHook(GeoJSONLayerHook, zones.config({ hover: true }));
    map.drawFeatures('zones', drawn);
    move(map, 1);
    m.pushFromServer('layer:hover', { layer_id: 'zones', feature_id: 'B' });
    return { map, m };
  }

  /** A fill layer with `hover` over `regions`, a source of the map's style; the pointer on A, B hovered from outside. */
  function hoveredRegions(): { map: FakeMap; at: (id: string) => unknown; regions: Record<string, unknown> } {
    const kind = named(FillLayerHook);
    const map = registerMap('map', undefined, { loaded: false });
    const regions = { type: 'geojson', data: EMPTY, promoteId: 'code' };
    map.finishStyleLoad({ version: 8, sources: { regions }, layers: [] } as never);
    const m = mountHook(FillLayerHook, kind.config({ hover: true }));
    map.drawFeatures(kind.layerId, drawn);
    move(map, 1);
    m.pushFromServer('layer:hover', { layer_id: kind.layerId, feature_id: 'B' });
    map.setFeatureState.mockClear();
    map.removeFeatureState.mockClear();
    return { map, at: (id) => map.getFeatureState({ source: 'regions', id }), regions };
  }

  it('a style change by URL that keeps the source: while it loads, the drawing and the page stay as they were', () => {
    const { map, at, regions } = hoveredRegions();
    const source = map.getSource('regions');

    changeStyle(map as never, 'https://example.com/style.json');
    move(map, 2);
    move(map, 0);
    move(map, 2);
    idle(map);
    expect(at('A')).toEqual({ hover: true });
    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();
    expect(details()).toEqual([{ layer_id: 'regions-layer', feature_id: 'A' }]);

    // In place: the hover from outside ends, the pointer's waits for the map to draw the new style.
    map.respondToStyleRequest({ version: 8, sources: { regions }, layers: [] } as never);
    expect(map.getSource('regions')).toBe(source);
    expect(at('A')).toEqual({ hover: true });
    expect(at('B')).toEqual({});
    expect(details()).toHaveLength(1);

    // Drawn: it settles once, from where the pointer is.
    idle(map);
    expect(at('A')).toEqual({});
    expect(at('B')).toEqual({ hover: true });
    expect(details()).toEqual([
      { layer_id: 'regions-layer', feature_id: 'A' },
      { layer_id: 'regions-layer', feature_id: 'B' }
    ]);
    idle(map);
    expect(details()).toHaveLength(2);
  });

  it('a mouse move once the new style is in place settles at once', () => {
    const { map, at, regions } = hoveredRegions();
    changeStyle(map as never, 'https://example.com/style.json');
    map.respondToStyleRequest({ version: 8, sources: { regions }, layers: [] } as never);

    move(map, 2);

    expect(at('A')).toEqual({});
    expect(at('B')).toEqual({ hover: true });
    expect(details().at(-1)).toEqual({ layer_id: 'regions-layer', feature_id: 'B' });
  });

  it('a style change that adds the source again: the pointer still on the feature keeps it lit on the new source, with no event', () => {
    const { map } = hoveredZones();
    const source = map.getSource('zones-source');

    changeStyle(map as never, BASEMAP as never);
    expect(map.getSource('zones-source')).not.toBe(source);
    expect(map.getFeatureState(zone('A'))).toEqual({ hover: true });
    // The hover from outside ends.
    expect(map.getFeatureState(zone('B'))).toEqual({});

    idle(map);
    expect(map.getFeatureState(zone('A'))).toEqual({ hover: true });
    expect(details()).toEqual([{ layer_id: 'zones', feature_id: 'A' }]);
  });

  it('the pointer leaving the map during a style change ends the hover once the map has drawn the new style', () => {
    const { map } = hoveredZones();

    changeStyle(map as never, 'https://example.com/style.json');
    out(map);
    expect(details()).toHaveLength(1);
    map.respondToStyleRequest(BASEMAP as never);
    idle(map);

    expect(map.getFeatureState(zone('A'))).toEqual({});
    expect(details()).toEqual([
      { layer_id: 'zones', feature_id: 'A' },
      { layer_id: 'zones', feature_id: null }
    ]);
  });

  it('a new source ends both, and they are not set on it', () => {
    const { map, m } = hoveredZones();

    m.update(zones.config({ hover: true, source: { type: 'geojson', generateId: false, promoteId: 'zone', data: EMPTY } }));

    expect(map.getFeatureState(zone('A'))).toEqual({});
    expect(map.getFeatureState(zone('B'))).toEqual({});
    expect(details().at(-1)).toEqual({ layer_id: 'zones', feature_id: null });
  });

  it('the hovered feature leaving the data ends the pointer hover once the source has the new data', async () => {
    const { map } = hoveredZones();

    DRAWN[1] = [];
    map.emit('sourcedata', { type: 'sourcedata', dataType: 'source', sourceId: 'zones-source', isSourceLoaded: true });
    // Asked once the event's other listeners have had it.
    await Promise.resolve();
    DRAWN[1] = [A];

    expect(map.getFeatureState(zone('A'))).toEqual({});
    expect(details().at(-1)).toEqual({ layer_id: 'zones', feature_id: null });
  });

  it('the map removed ends the pointer hover', () => {
    const { map } = hoveredZones();

    MapManager.unregister('map', map as never);
    map.remove();

    expect(details().at(-1)).toEqual({ layer_id: 'zones', feature_id: null });
  });

  it('a new source_id ends both, and moves nothing to the source it names', () => {
    const kind = named(FillLayerHook);
    const map = kind.map();
    map.addSource('other', { type: 'geojson', data: EMPTY, promoteId: 'code' });
    const m = mountHook(FillLayerHook, kind.config({ hover: true }));
    map.drawFeatures(kind.layerId, drawn);
    move(map, 1);
    m.pushFromServer('layer:hover', { layer_id: kind.layerId, feature_id: 'B' });

    m.update(kind.config({ hover: true, sourceId: 'other' }));

    expect(map.getFeatureState({ source: 'regions', id: 'A' })).toEqual({});
    expect(map.getFeatureState({ source: 'regions', id: 'B' })).toEqual({});
    expect(map.getFeatureState({ source: 'other', id: 'A' })).toEqual({});
    expect(map.getFeatureState({ source: 'other', id: 'B' })).toEqual({});
    expect(details().at(-1)).toEqual({ layer_id: kind.layerId, feature_id: null });
  });
});

describe('ids', () => {
  it('the pointer hovers a <.geojson_layer generate_id>, whose hover/2 is refused', () => {
    const numbered = geojson({ generateId: true, promoteId: undefined });
    const map = numbered.map();
    const m = mountHook(GeoJSONLayerHook, numbered.config({ hover: true }));
    map.drawFeatures('zones', [feature(0)]);

    move(map, 1);
    m.pushFromServer('layer:hover', { layer_id: 'zones', feature_id: 1 });

    expect(map.getFeatureState({ source: 'zones-source', id: 0 })).toEqual({ hover: true });
    expect(map.getFeatureState({ source: 'zones-source', id: 1 })).toEqual({});
    expect(logged(consoleError)).toEqual([
      '[MaplibreX] layer:hover for layer "zones" refused: the layer has generate_id, which numbers the features in the ' +
        'order of the data, so that an id does not stay with its feature; give the features ids of their own (an "id", or promote_id).'
    ]);
    expect(details()).toEqual([{ layer_id: 'zones', feature_id: 0 }]);
  });

  it('a string id from outside follows the promote_id rule of feature state', () => {
    const plain = geojson({ promoteId: undefined });
    plain.map();
    const m = mountHook(GeoJSONLayerHook, plain.config());

    m.pushFromServer('layer:hover', { layer_id: 'zones', feature_id: 'V-21' });
    m.pushFromServer('layer:hover', { layer_id: 'zones', feature_id: 'V-22' });

    expect(logged(consoleWarn)).toEqual([
      '[MaplibreX] <.geojson_layer id="zones">: feature state for "V-21": MapLibre draws the state of a feature by its ' +
        '"id" only when that is a number; give the layer promote_id to address its features by a string id.'
    ]);
  });
});

describe('string ids that MapLibre reports as 0', () => {
  const point = (id: unknown, x: number) => ({ type: 'Feature', id, properties: {}, geometry: { type: 'Point', coordinates: [x, 0] } });
  const plain = geojson({ promoteId: undefined });

  /** `<.geojson_layer id="zones" hover>` without promote_id, its data `ids`, and a line layer with hover over its source. */
  function mountPlain(ids: unknown[]): { map: FakeMap; m: MountedHook } {
    const map = plain.map();
    const data = { type: 'FeatureCollection', features: ids.map((id, x) => point(id, x)) };
    const m = mountHook(GeoJSONLayerHook, plain.config({ hover: true }), '', {
      attributes: { 'data-geojson': JSON.stringify(data) }
    });
    mountHook(LineLayerHook, { id: 'zones-ring', mapId: 'map', sourceId: 'zones-source', paint: {}, layout: {}, events: [], hover: true });
    return { map, m };
  }

  it('lights none of them, on the layer and on a layer over its source, each warning once', () => {
    const { map, m } = mountPlain(['Z-1', 'Z-2']);
    map.drawFeatures('zones', (at: { x: number }) => (at.x === 1 ? [point('Z-1', 1)] : at.x === 2 ? [point('Z-2', 2)] : []));
    map.drawFeatures('zones-ring', (at: { x: number }) => (at.x === 2 ? [point('Z-2', 2)] : []));
    // As MapLibre reports them: all as 0.
    expect(map.queryRenderedFeatures([1, 0], { layers: ['zones'] })[0].id).toBe(0);

    move(map, 1);
    move(map, 2);
    move(map, 1);
    move(map, 0);

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.getFeatureState({ source: 'zones-source', id: 0 })).toEqual({});
    expect(hovered).toEqual([]);
    expect(logged(consoleWarn)).toEqual([
      '[MaplibreX] <.geojson_layer id="zones">: hover: the features of its source have "id"s such as "Z-1", strings ' +
        'that are not numbers, which MapLibre reports as 0 under the pointer, so none of them is lit; give the ' +
        'features ids: an "id" that is a number, or a string of one, promote_id for ids such as "V-21", or generate_id.',
      '[MaplibreX] <.line_layer id="zones-ring">: hover: the features of its source have "id"s such as "Z-1", strings ' +
        'that are not numbers, which MapLibre reports as 0 under the pointer, so none of them is lit; give the ' +
        'features ids: an "id" that is a number, or a string of one, or a property the promoteId of its source ' +
        'names (promote_id on the component that adds it).'
    ]);

    // The feature state warning of #170 is its own, for an id given state.
    m.pushFromServer('layer:set_feature_state', { layer_id: 'zones', states: { 'Z-1': { selected: true } } });
    expect(logged(consoleWarn)).toHaveLength(3);
    expect(logged(consoleWarn)[2]).toMatch(/feature state for "Z-1": MapLibre draws the state of a feature by its "id" only/);
  });

  it('ids that are numbers, or strings of one, are lit; data that brings such a string ends a hover', async () => {
    const { map, m } = mountPlain([21, '7']);
    let under = [point(21, 0)];
    map.drawFeatures('zones', () => under);

    move(map, 1);
    under = [point('7', 1)];
    move(map, 1);
    expect(map.getFeatureState({ source: 'zones-source', id: 7 })).toEqual({ hover: true });

    m.update(plain.config({ hover: true }), (el) =>
      el.setAttribute('data-geojson', JSON.stringify({ type: 'FeatureCollection', features: [point('Z-1', 1)] }))
    );
    under = [point('Z-1', 1)];
    map.emit('sourcedata', { type: 'sourcedata', dataType: 'source', sourceId: 'zones-source', isSourceLoaded: true });
    await Promise.resolve();

    expect(map.getFeatureState({ source: 'zones-source', id: 7 })).toEqual({});
    expect(details()).toEqual([
      { layer_id: 'zones', feature_id: 21 },
      { layer_id: 'zones', feature_id: 7 },
      { layer_id: 'zones', feature_id: null }
    ]);
  });
});

describe('a marker over a feature', () => {
  const mouseout = (map: FakeMap, relatedTarget: EventTarget | null) =>
    map.emit('mouseout', { type: 'mouseout', originalEvent: new MouseEvent('mouseout', { relatedTarget }) });

  it('keeps the feature under it lit, with no writes; leaving to a control or off the map ends it once', () => {
    const kind = named(FillLayerHook);
    const map = kind.map();
    mountHook(FillLayerHook, kind.config({ hover: true }));
    map.drawFeatures(kind.layerId, drawn);
    const marker = { id: 'pin', mapId: 'map', lngLat: [0, 0], scale: 1, rotation: 0, draggable: false };
    mountHook(MarkerHook, marker, '<div data-marker-content><span class="pin"><b>V-21</b></span></div>');
    const inMarker = map.getCanvasContainer().querySelector('b');
    const outer = map.getCanvasContainer().querySelector('.pin');
    expect(inMarker).not.toBeNull();
    move(map, 1);
    map.setFeatureState.mockClear();

    // Onto the marker, from one of its elements to another, and back onto the canvas.
    mouseout(map, outer);
    move(map, 1);
    mouseout(map, inMarker);
    mouseout(map, map.getCanvas());
    move(map, 1);
    expect(map.getFeatureState({ source: 'regions', id: 'A' })).toEqual({ hover: true });
    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();

    mouseout(map, map.getContainer().querySelector('.maplibregl-ctrl-top-right'));
    mouseout(map, null);
    expect(map.getFeatureState({ source: 'regions', id: 'A' })).toEqual({});
    expect(map.removeFeatureState).toHaveBeenCalledTimes(1);
    expect(details()).toEqual([
      { layer_id: 'regions-layer', feature_id: 'A' },
      { layer_id: 'regions-layer', feature_id: null }
    ]);
  });
});

describe('the camera moving under a still pointer', () => {
  const kind = named(FillLayerHook);
  const button = (map: FakeMap, type: string, x: number) =>
    map.emit(type, { type, point: { x, y: 0 }, originalEvent: { timeStamp: later() } });

  function setUp(): { map: FakeMap; draw: (features: unknown[]) => void } {
    const map = kind.map();
    mountHook(FillLayerHook, kind.config({ hover: true }));
    let under: unknown[] = [];
    map.drawFeatures(kind.layerId, () => under);
    return { map, draw: (features) => (under = features) };
  }

  it('lights, once the move ends, the feature then under the pointer', () => {
    const { map, draw } = setUp();
    move(map, 1);

    draw([A]);
    map.emit('moveend', { type: 'moveend' });
    draw([B]);
    map.emit('moveend', { type: 'moveend' });
    draw([]);
    map.emit('moveend', { type: 'moveend' });

    expect(details()).toEqual([
      { layer_id: 'regions-layer', feature_id: 'A' },
      { layer_id: 'regions-layer', feature_id: 'B' },
      { layer_id: 'regions-layer', feature_id: null }
    ]);
  });

  it('a drag-pan keeps the feature under the pointer lit: no data the source reports while the map moves asks again', () => {
    const { map } = setUp();
    // The map moves with the pointer: A stays under it, at x = 1 before the drag and x = 3 after.
    let pannedBy = 0;
    map.drawFeatures(kind.layerId, (at: { x: number }) => (at.x === 1 + pannedBy ? [A] : at.x === 1 ? [B] : []));
    button(map, 'mousedown', 1);

    map.userMove({ center: [1, 0] }, { ended: false, handler: 'dragPan' });
    pannedBy = 2;
    expect(map.isMoving()).toBe(true);
    map.emit('sourcedata', { type: 'sourcedata', dataType: 'source', sourceId: 'regions', isSourceLoaded: true });
    expect(map.getFeatureState({ source: 'regions', id: 'B' })).toEqual({});

    button(map, 'mouseup', 3);
    map.userMove({ center: [1, 0] }, { handler: 'dragPan' });
    expect(map.getFeatureState({ source: 'regions', id: 'A' })).toEqual({ hover: true });
    expect(details()).toEqual([{ layer_id: 'regions-layer', feature_id: 'A' }]);
  });

  it('takes where a drag ends for where the pointer is, and nothing once the pointer is off the map', () => {
    const { map, draw } = setUp();
    draw([A]);
    button(map, 'mousedown', 1);
    // MapLibre fires no map mousemove during the drag: the button comes up elsewhere.
    draw([B]);
    button(map, 'mouseup', 2);
    expect(map.getFeatureState({ source: 'regions', id: 'B' })).toEqual({ hover: true });

    out(map);
    draw([A]);
    map.emit('moveend', { type: 'moveend' });
    expect(details().at(-1)).toEqual({ layer_id: 'regions-layer', feature_id: null });
  });
});

describe('from the page', () => {
  it('runs from the ops the helpers render, through LiveView', () => {
    const kind = named(FillLayerHook);
    const view = renderLiveView(
      `<div id="map" phx-hook="MapHook"></div>` +
        `<div id="${kind.layerId}" phx-hook="FillLayerHook" data-config='${JSON.stringify(withEvents(kind.config()))}'></div>` +
        `<button id="run">Run</button>`
    );
    const map = MapManager.get('map') as unknown as FakeMap;
    map.addSource('regions', { type: 'geojson', data: EMPTY, promoteId: 'code' });
    const run = (event: string, detail: Record<string, unknown>) =>
      view.execJS(
        document.getElementById('run')!,
        JSON.stringify([['dispatch', { event, to: `#${kind.layerId}`, detail: { layer_id: kind.layerId, ...detail } }]])
      );

    run('maplibrex:layer_hover', { feature_id: 'A' });
    expect(map.getFeatureState({ source: 'regions', id: 'A' })).toEqual({ hover: true });
    run('maplibrex:layer_unhover', {});
    expect(map.getFeatureState({ source: 'regions', id: 'A' })).toEqual({});
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('hears the end of the hover from a layer LiveView removed from the page', () => {
    const kind = geojson();
    const layer = `<div id="zones" phx-hook="GeoJSONLayerHook" data-config='${JSON.stringify(kind.config({ hover: true }))}'></div>`;
    const view = renderLiveView(`<div id="map" phx-hook="MapHook"></div>${layer}`);
    const map = MapManager.get('map') as unknown as FakeMap;
    map.drawFeatures('zones', drawn);
    move(map, 1);

    view.render(`<div id="map" phx-hook="MapHook"></div>`);

    expect(details()).toEqual([
      { layer_id: 'zones', feature_id: 'A' },
      { layer_id: 'zones', feature_id: null }
    ]);
    // The layer took its own source with it.
    expect(map.getSource('zones-source')).toBeUndefined();
  });

  it('a push for a layer that no mounted layer taking hover has is refused', () => {
    listenForUnmountedLayerUpdates();
    named(HeatmapLayerHook).map();
    mountHook(HeatmapLayerHook, named(HeatmapLayerHook).config());

    window.dispatchEvent(new CustomEvent('phx:layer:hover', { detail: { layer_id: 'regions-layer', feature_id: 'A' } }));
    window.dispatchEvent(new CustomEvent('phx:layer:unhover', { detail: {} }));

    expect(logged(consoleError)).toEqual([
      '[MaplibreX] layer:hover for layer "regions-layer" refused: no layer with that id that takes hover is mounted on the page.',
      '[MaplibreX] layer:unhover refused: its payload has no layer_id, the id of the layer to update.'
    ]);
  });
});
