/**
 * A wider pointer target (#173): `hit_width` on `<.geojson_layer>`,
 * `<.circle_layer>`, `<.line_layer>`, `<.fill_layer>`, `<.symbol_layer>` and
 * `<.fill_extrusion_layer>` (`hitWidth` in `data-config`, a number of
 * pixels). The layer then answers the pointer within that many pixels of
 * what it draws: its click, its mouseenter and mouseleave, its cursor and
 * its hover all ask one function which feature is within reach
 * (`featuresUnderPointer`, core/layer-pointer.ts), with box queries around
 * the pointer. Without it, nothing changes: MapLibre's own layer listeners.
 *
 * The mock draws nothing: each test places features at points of the
 * canvas (`placed`), which a point query finds within a pixel and a box
 * query inside the box, as MapLibre tests a box against what is drawn.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { featuresUnderPointer } from '../js/maplibrex/core/layer-pointer';
import { changeStyle } from '../js/maplibrex/core/style-change';
import {
  CircleLayerHook,
  FillExtrusionLayerHook,
  FillLayerHook,
  GeoJSONLayerHook,
  LineLayerHook,
  MarkerHook,
  SymbolLayerHook
} from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const EMPTY = { type: 'FeatureCollection', features: [] };

interface Kind {
  hook: unknown;
  layerId: string;
  source: string;
  config(extra?: Record<string, unknown>): Record<string, unknown>;
  map(): FakeMap;
}

const named = (hook: unknown): Kind => ({
  hook,
  layerId: 'routes-layer',
  source: 'routes',
  config: (extra = {}) => ({ id: 'routes-layer', mapId: 'map', sourceId: 'routes', paint: {}, layout: {}, events: [], ...extra }),
  map: () => {
    const map = registerMap('map');
    map.addSource('routes', { type: 'geojson', data: EMPTY, promoteId: 'code' });
    return map;
  }
});

const geojson: Kind = {
  hook: GeoJSONLayerHook,
  layerId: 'routes',
  source: 'routes-source',
  config: (extra = {}) => ({
    id: 'routes',
    mapId: 'map',
    source: { type: 'geojson', generateId: false, promoteId: 'code', data: EMPTY },
    layer: { id: 'routes', type: 'line', source: 'routes-source', paint: {}, layout: {} },
    beforeId: null,
    events: [],
    ...extra
  }),
  map: () => registerMap('map')
};

const KINDS: [string, Kind][] = [
  ['geojson_layer', geojson],
  ['circle_layer', named(CircleLayerHook)],
  ['line_layer', named(LineLayerHook)],
  ['fill_layer', named(FillLayerHook)],
  ['symbol_layer', named(SymbolLayerHook)],
  ['fill_extrusion_layer', named(FillExtrusionLayerHook)]
];

const feature = (id: string) => ({ type: 'Feature', id, properties: { code: id }, geometry: { type: 'Point', coordinates: [0, 0] } });
const A = feature('A');
const B = feature('B');
const C = feature('C');

/**
 * What a layer draws: each feature at a point of the canvas, topmost
 * first. A point query finds those within `reach` pixels (a thin line),
 * a box query those inside the box.
 */
function placed(items: [unknown, number, number][], reach = 1): (at: any) => unknown[] {
  return (at) =>
    items
      .filter(([, x, y]) =>
        at.box
          ? x >= at.minX && x <= at.maxX && y >= at.minY && y <= at.maxY
          : Math.abs(x - at.x) <= reach && Math.abs(y - at.y) <= reach
      )
      .map(([placedFeature]) => placedFeature);
}

let clock = 0;
const pointerEvent = (type: string, x: number, y = 0, original: Record<string, unknown> = {}) => ({
  type,
  point: { x, y },
  lngLat: { lng: x / 10, lat: y / 10, toArray: () => [x / 10, y / 10] },
  originalEvent: { timeStamp: (clock += 5000), ...original }
});
const move = (map: FakeMap, x: number, y = 0) => map.emit('mousemove', pointerEvent('mousemove', x, y));
const click = (map: FakeMap, x: number, y = 0) => map.emit('click', pointerEvent('click', x, y));
const mouseout = (map: FakeMap, relatedTarget: EventTarget | null) =>
  map.emit('mouseout', { type: 'mouseout', originalEvent: new MouseEvent('mouseout', { relatedTarget }) });

/** The events `m` pushed, as the server gets them: JSON. */
const pushed = (m: MountedHook) => JSON.parse(JSON.stringify((m.hook.pushEvent as ReturnType<typeof vi.fn>).mock.calls));

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('the mock answers a query as MapLibre does', () => {
  it('a transparent fill or line answers; a layer not shown, or out of its zoom range, does not', () => {
    const map = named(FillLayerHook).map();
    map.addLayer({ id: 'zones', type: 'fill', source: 'routes', paint: { 'fill-opacity': 0, 'fill-color': 'rgba(0, 0, 0, 0)' } });
    map.addLayer({ id: 'edges', type: 'line', source: 'routes', paint: { 'line-opacity': 0 } });
    map.drawFeatures('zones', [A]);
    map.drawFeatures('edges', [B]);

    expect(map.queryRenderedFeatures([0, 0], { layers: ['zones', 'edges'] }).map((found) => found.id)).toEqual(['B', 'A']);

    map.setLayoutProperty('edges', 'visibility', 'none');
    map.setLayerZoomRange('zones', 20, 24);
    expect(map.queryRenderedFeatures([0, 0], { layers: ['zones', 'edges'] })).toEqual([]);
  });

  it('takes a first argument that is neither an array nor a Point for the options, and the whole canvas', () => {
    const map = named(FillLayerHook).map();
    map.addLayer({ id: 'zones', type: 'fill', source: 'routes' });
    map.drawFeatures('zones', placed([[A, 700, 500]]));

    expect(map.queryRenderedFeatures({ x: 0, y: 0 } as never, { layers: ['zones'] })).toHaveLength(1);
    expect(map.queryRenderedFeatures([0, 0], { layers: ['zones'] })).toEqual([]);
  });
});

describe('featuresUnderPointer', () => {
  function layer(items: [unknown, number, number][]): FakeMap {
    const map = named(FillLayerHook).map();
    map.addLayer({ id: 'routes-layer', type: 'line', source: 'routes' });
    map.drawFeatures('routes-layer', placed(items));
    return map;
  }
  const ids = (found: { id?: unknown }[]) => found.map(({ id }) => id);

  it('without a width, the features exactly under the pointer, topmost first', () => {
    const map = layer([[A, 0, 0], [B, 0, 1], [C, 5, 0]]);

    expect(ids(featuresUnderPointer(map as never, 'routes-layer', { x: 0, y: 0 } as never))).toEqual(['A', 'B']);
  });

  it('with a width, the feature exactly under the pointer first, though another is drawn above it nearby', () => {
    const map = layer([[A, 3, 0], [C, 0, 0]]);

    expect(ids(featuresUnderPointer(map as never, 'routes-layer', { x: 0, y: 0 } as never, 12))).toEqual(['C']);
  });

  it('none under it: the nearest within the width, by widening boxes, topmost among equals', () => {
    const map = layer([[A, 10, 0], [B, 0, 6], [C, -7, 0]]);

    expect(ids(featuresUnderPointer(map as never, 'routes-layer', { x: 0, y: 0 } as never, 12))).toEqual(['B', 'C']);
    expect(ids(featuresUnderPointer(map as never, 'routes-layer', { x: 20, y: 0 } as never, 12))).toEqual(['A']);
    expect(featuresUnderPointer(map as never, 'routes-layer', { x: 40, y: 0 } as never, 12)).toEqual([]);
  });

  it('asks once where nothing is within reach, and not at all for a layer that is not on the map', () => {
    const map = layer([[A, 100, 0]]);
    map.queryRenderedFeatures.mockClear();

    featuresUnderPointer(map as never, 'routes-layer', { x: 0, y: 0 } as never, 12);
    expect(map.queryRenderedFeatures).toHaveBeenCalledTimes(1);

    expect(featuresUnderPointer(map as never, 'gone', { x: 0, y: 0 } as never, 12)).toEqual([]);
    expect(map.queryRenderedFeatures).toHaveBeenCalledTimes(1);
  });
});

describe.each(KINDS)('%s with hit_width', (_name, kind) => {
  const ALL = { events: 'all' };

  function setUp(extra: Record<string, unknown>): { map: FakeMap; m: MountedHook } {
    const map = kind.map();
    const m = mountHook(kind.hook, kind.config(extra));
    // A thin line: A at x = 0, B at x = 30.
    map.drawFeatures(kind.layerId, placed([[A, 0, 0], [B, 30, 0]]));
    (m.hook.pushEvent as ReturnType<typeof vi.fn>).mockClear();
    return { map, m };
  }

  it('answers MapLibre’s layer events itself, with no layer listener of MapLibre’s', () => {
    const { map } = setUp({ ...ALL, hitWidth: 12 });

    expect(['click', 'mouseenter', 'mouseleave'].map((type) => map.listenerCount(type, kind.layerId))).toEqual([0, 0, 0]);
    expect(map.listenerCount('click')).toBe(1);
    expect(map.listenerCount('mousemove')).toBe(1);
  });

  it('pushes for a feature within reach what MapLibre’s listeners push for it: the same keys, the same values', () => {
    const plain = setUp(ALL);
    plain.map.emit('click', kind.layerId, { ...pointerEvent('click', 8), features: [A] });
    plain.map.emit('mouseenter', kind.layerId, { ...pointerEvent('mouseenter', 8), features: [A] });
    plain.map.emit('mouseleave', kind.layerId, pointerEvent('mouseleave', 60));
    const expected = pushed(plain.m);
    plain.m.destroy();
    resetEnvironment();

    const { map, m } = setUp({ ...ALL, hitWidth: 12 });
    click(map, 8);
    click(map, 60);
    move(map, 8);
    move(map, 60);

    expect(pushed(m)).toEqual(expected);
    expect(expected.map(([event]: [string]) => event)).toEqual([
      'layer:feature_clicked',
      'layer:feature_mouseenter',
      'layer:feature_mouseleave'
    ]);
  });

  it('enters once when a feature comes within reach, not again between two, and leaves once when none is', () => {
    const { map, m } = setUp({ ...ALL, hitWidth: 12 });

    move(map, -40);
    move(map, -10);
    move(map, 0);
    move(map, 10);
    move(map, 20);
    move(map, 28);
    move(map, 60);
    move(map, 70);

    expect(pushed(m).map(([event, payload]) => [event, payload.feature?.id ?? payload.features?.[0]?.id ?? null])).toEqual([
      ['layer:feature_mouseenter', 'A'],
      ['layer:feature_mouseleave', null]
    ]);
  });

  it('shows its cursor over the same area, and stays on over a marker; leaving the map ends it once', () => {
    const { map, m } = setUp({ cursor: 'crosshair', hitWidth: 12, events: ['layer:feature_mouseleave'] });
    mountHook(MarkerHook, { id: 'pin', mapId: 'map', lngLat: [0, 0], scale: 1, rotation: 0, draggable: false }, '<div data-marker-content><b>V</b></div>');

    move(map, 10);
    expect(map.getCanvas().style.cursor).toBe('crosshair');
    mouseout(map, map.getCanvasContainer().querySelector('b'));
    expect(map.getCanvas().style.cursor).toBe('crosshair');
    expect(pushed(m)).toEqual([]);

    mouseout(map, null);
    expect(map.getCanvas().style.cursor).toBe('');
    expect(pushed(m).map(([event]) => event)).toEqual(['layer:feature_mouseleave']);
  });

  it('a tap near the line clicks it: MapLibre fires the map’s click after a tap', () => {
    const { map, m } = setUp({ events: ['layer:feature_clicked'], hitWidth: 16 });

    click(map, 14, 5);

    expect(pushed(m).map(([event]) => event)).toEqual(['layer:feature_clicked']);
  });

  it('lights with hover the feature within reach', () => {
    const { map } = setUp({ hover: true, hitWidth: 12 });

    move(map, 9);

    expect(map.getFeatureState({ source: kind.source, id: 'A' })).toEqual({ hover: true });
  });

  it('follows the attribute: on, off, and on again, with no listener left behind', () => {
    const { map, m } = setUp(ALL);
    const plain = ['click', 'mouseenter', 'mouseleave'].map((type) => map.listenerCount(type, kind.layerId));

    m.update(kind.config({ ...ALL, hitWidth: 12 }));
    move(map, 10);
    expect(['click', 'mouseenter', 'mouseleave'].map((type) => map.listenerCount(type, kind.layerId))).toEqual([0, 0, 0]);

    m.update(kind.config(ALL));
    // The enter it told is settled at the next move: not exactly on the line, a leave.
    move(map, 10);
    expect(pushed(m).map(([event]: [string]) => event)).toEqual(['layer:feature_mouseenter', 'layer:feature_mouseleave']);
    expect(map.getCanvas().style.cursor).toBe('');
    expect(['click', 'mouseenter', 'mouseleave'].map((type) => map.listenerCount(type, kind.layerId))).toEqual(plain);
    expect(map.listenerCount('click')).toBe(0);
    expect(map.listenerCount('mousemove')).toBe(0);

    m.update(kind.config({ ...ALL, hitWidth: 8 }));
    m.destroy();
    expect(map.listenerCount('click')).toBe(0);
    expect(map.listenerCount('mousemove')).toBe(0);
  });

  describe('a new hit_width while the pointer is within reach: enters and leaves pair', () => {
    const events = (m: MountedHook) => pushed(m).map(([event]: [string]) => event.replace('layer:feature_', ''));
    /** MapLibre's own layer events, which the mock does not fire by itself. */
    const mapLibreEnter = (map: FakeMap, x: number) =>
      map.emit('mouseenter', kind.layerId, { ...pointerEvent('mouseenter', x), features: [A] });
    const mapLibreLeave = (map: FakeMap, x: number) => map.emit('mouseleave', kind.layerId, pointerEvent('mouseleave', x));

    it('12, 20, none, 12, 4, the pointer 6 px from a thin line: one leave for each enter', () => {
      const { map, m } = setUp({ ...ALL, hitWidth: 12 });

      move(map, 6);
      m.update(kind.config({ ...ALL, hitWidth: 20 }));
      move(map, 7);
      m.update(kind.config(ALL));
      move(map, 6);
      m.update(kind.config({ ...ALL, hitWidth: 12 }));
      move(map, 7);
      m.update(kind.config({ ...ALL, hitWidth: 4 }));
      move(map, 6);

      expect(events(m)).toEqual(['mouseenter', 'mouseleave', 'mouseenter', 'mouseleave']);
      expect(map.getCanvas().style.cursor).toBe('');
    });

    it('taken off with the pointer on the feature: no leave, and MapLibre’s next enter is not told again', () => {
      const { map, m } = setUp({ ...ALL, hitWidth: 12 });
      move(map, 1);

      m.update(kind.config(ALL));
      // MapLibre's layer listener fires its enter from the same move, after the library's own listener.
      const settling = pointerEvent('mousemove', 0);
      map.emit('mousemove', settling);
      map.emit('mouseenter', kind.layerId, { ...settling, type: 'mouseenter', features: [A] });
      mapLibreLeave(map, 40);
      // From another move, MapLibre's enter is told.
      mapLibreEnter(map, 0);

      expect(events(m)).toEqual(['mouseenter', 'mouseleave', 'mouseenter']);
    });

    it('taken off, then the pointer leaves the map: one leave', () => {
      const { map, m } = setUp({ ...ALL, hitWidth: 12 });
      move(map, 6);

      m.update(kind.config(ALL));
      mouseout(map, null);

      expect(events(m)).toEqual(['mouseenter', 'mouseleave']);
    });

    it('given while MapLibre told an enter: no second enter, and a leave once out of reach', () => {
      const { map, m } = setUp(ALL);
      mapLibreEnter(map, 0);

      m.update(kind.config({ ...ALL, hitWidth: 12 }));
      move(map, 8);
      move(map, 60);

      expect(events(m)).toEqual(['mouseenter', 'mouseleave']);
    });

    it('given with nothing told: an enter once within reach', () => {
      const { map, m } = setUp(ALL);

      m.update(kind.config({ ...ALL, hitWidth: 12 }));
      move(map, 8);

      expect(events(m)).toEqual(['mouseenter']);
    });
  });

  it('asks nothing while the map hook changes the style, but answers a click', () => {
    const { map, m } = setUp({ ...ALL, hitWidth: 12 });
    changeStyle(map as never, 'https://example.com/style.json');
    map.queryRenderedFeatures.mockClear();

    move(map, 5);
    expect(map.queryRenderedFeatures).not.toHaveBeenCalled();
    expect(pushed(m)).toEqual([]);

    click(map, 5);
    expect(pushed(m).map(([event]) => event)).toEqual(['layer:feature_clicked']);
  });
});

describe('without hit_width', () => {
  it.each(KINDS)('%s answers through MapLibre’s layer listeners, as before', (_name, kind) => {
    const map = kind.map();
    mountHook(kind.hook, kind.config({ events: 'all' }));

    expect(['click', 'mouseenter', 'mouseleave'].map((type) => map.listenerCount(type, kind.layerId))).toEqual([1, 1, 1]);
    expect(map.listenerCount('click')).toBe(0);
    expect(map.listenerCount('mousemove')).toBe(0);
  });
});

describe('a hollow polygon', () => {
  it('a fill_layer with fill-opacity 0 answers in the whole area, next to the line_layer that draws the outline', () => {
    const kind = named(FillLayerHook);
    const map = kind.map();
    mountHook(FillLayerHook, { ...kind.config({ hover: true }), id: 'zones-area', paint: { 'fill-opacity': 0 } });
    mountHook(LineLayerHook, { ...kind.config({ hover: true }), id: 'zones-outline' });
    // The zone covers x 0..100; its outline is drawn at x = 0 and x = 100.
    map.drawFeatures('zones-area', (at: any) => ((at.box ? at.maxX >= 0 && at.minX <= 100 : at.x >= 0 && at.x <= 100) ? [A] : []));
    map.drawFeatures('zones-outline', placed([[A, 0, 0], [A, 100, 0]]));

    move(map, 50);
    expect(map.getFeatureState({ source: 'routes', id: 'A' })).toEqual({ hover: true });
    move(map, 100);
    expect(map.getFeatureState({ source: 'routes', id: 'A' })).toEqual({ hover: true });
    move(map, 140);
    expect(map.getFeatureState({ source: 'routes', id: 'A' })).toEqual({});
  });
});
