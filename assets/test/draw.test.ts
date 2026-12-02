/**
 * `<.draw>` lets the user draw and edit shapes on the map with Terra Draw
 * (#121), and pushes them to the LiveView as GeoJSON features.
 *
 * - Terra Draw starts on the component's map once it has loaded and the
 *   map's style takes sources and layers, whether the map comes before or
 *   after the component;
 * - it sets up the modes in `modes`, and draws in `mode`, or in none (Terra
 *   Draw's static mode) without one; a new `mode` is set on the drawing as
 *   it is, a new `modes` sets Terra Draw up again with the shapes drawn;
 * - a finished shape, an edit once it ends and a deletion are pushed as
 *   `draw:created`, `draw:updated` and `draw:deleted`, as `events` asks;
 * - the shapes and the mode come back after a style change and on a map
 *   rendered again under the same id;
 * - the cursor Terra Draw sets goes through the canvas's claims, which the
 *   layers share (core/canvas-cursor.ts).
 *
 * Terra Draw itself is a stand-in here, which the tests drive as a user
 * would; test/draw-terra-draw.test.ts runs the real one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  type Listener = (...args: any[]) => void;

  /** Terra Draw's MapLibre adapter: keeps its config. */
  class FakeAdapter {
    static instances: FakeAdapter[] = [];
    constructor(public config: { map: any; prefixId?: string }) {
      FakeAdapter.instances.push(this);
    }
    setCursor(_cursor: string): void {}
  }

  /** A Terra Draw mode class: its instances are named `kind`, or the `modeName` they are given. */
  function modeClass(kind: string) {
    return class FakeMode {
      readonly kind = kind;
      readonly mode: string;
      constructor(public options: Record<string, any> = {}) {
        this.mode = options.modeName ?? kind;
      }
    };
  }

  /**
   * Terra Draw: keeps its features in a store, which `stop()` clears, and,
   * like its MapLibre adapter, adds a source and a layer to the map when it
   * starts and removes them when it stops, which throws when the source is
   * gone.
   */
  class FakeTerraDraw {
    static instances: FakeTerraDraw[] = [];
    readonly adapter: FakeAdapter;
    readonly modes: any[];
    readonly store = new Map<string, any>();
    /** The features given to each `addFeatures` call. */
    readonly added: any[][] = [];
    enabled = false;
    mode = 'static';
    /** Whether the source was still on the map when Terra Draw stopped. */
    stoppedWithSource?: boolean;
    private readonly listeners: Record<string, Listener[]> = { finish: [], change: [] };

    constructor(options: { adapter: FakeAdapter; modes: any[] }) {
      this.adapter = options.adapter;
      this.modes = options.modes;
      FakeTerraDraw.instances.push(this);
    }

    get modeNames(): string[] {
      return this.modes.map((mode) => mode.mode);
    }

    get map(): any {
      return this.adapter.config.map;
    }

    private get source(): string {
      return `${this.adapter.config.prefixId}-polygon`;
    }

    on(event: string, listener: Listener): void {
      this.listeners[event].push(listener);
    }

    start(): void {
      this.enabled = true;
      this.map.addSource(this.source, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      this.map.addLayer({ id: this.source, type: 'fill', source: this.source });
    }

    stop(): void {
      this.enabled = false;
      this.store.clear();
      this.stoppedWithSource = Boolean(this.map.getSource(this.source));
      if (!this.stoppedWithSource) throw new TypeError("Cannot read properties of undefined (reading 'setData')");
      this.map.removeLayer(this.source);
      this.map.removeSource(this.source);
    }

    setMode(mode: string): void {
      if (!this.enabled) throw new Error('Terra Draw is not enabled');
      if (mode !== 'static' && !this.modeNames.includes(mode)) throw new Error('No mode with this name present');
      this.mode = mode;
    }

    getMode(): string {
      return this.mode;
    }

    addFeatures(features: any[]): { id: string; valid: boolean; reason?: string }[] {
      this.added.push(structuredClone(features));
      return features.map((feature) => {
        const valid = this.modeNames.includes(feature.properties.mode);
        if (valid) this.store.set(feature.id, structuredClone(feature));
        return valid
          ? { id: feature.id, valid }
          : { id: feature.id, valid, reason: `${feature.properties.mode} mode is not in the list of instantiated modes` };
      });
    }

    getSnapshotFeature(id: string): any {
      const feature = this.store.get(id);
      return feature === undefined ? undefined : structuredClone(feature);
    }

    /** The user finishes drawing `feature`. */
    finishDrawing(feature: any): void {
      this.store.set(feature.id, structuredClone(feature));
      this.emit('change', [feature.id], 'create');
      this.emit('finish', feature.id, { action: 'draw', mode: feature.properties.mode });
    }

    /** The user ends an edit (`action`) of the feature `id`, which leaves it with `geometry`. */
    finishEdit(id: string, geometry: unknown, action: string): void {
      this.store.get(id).geometry = structuredClone(geometry);
      this.emit('change', [id], 'update');
      this.emit('finish', id, { action, mode: 'select' });
    }

    /** The feature `id` is deleted: by the user, or through the API with `{ origin: 'api' }`. */
    deleteFeature(id: string, context?: object): void {
      this.store.delete(id);
      this.emit('change', [id], 'delete', context);
    }

    private emit(event: string, ...args: unknown[]): void {
      if (!this.enabled) return;
      for (const listener of this.listeners[event]) listener(...args);
    }
  }

  return {
    FakeAdapter,
    FakeTerraDraw,
    terraDraw: {
      TerraDraw: FakeTerraDraw,
      TerraDrawPolygonMode: modeClass('polygon'),
      TerraDrawRectangleMode: modeClass('rectangle'),
      TerraDrawCircleMode: modeClass('circle'),
      TerraDrawLineStringMode: modeClass('linestring'),
      TerraDrawPointMode: modeClass('point'),
      TerraDrawSelectMode: modeClass('select')
    },
    adapter: { TerraDrawMapLibreGLAdapter: FakeAdapter }
  };
});

vi.mock('terra-draw', () => fake.terraDraw);
vi.mock('terra-draw-maplibre-gl-adapter', () => fake.adapter);

import { claimCursor, releaseCursor } from '../js/maplibrex/core/canvas-cursor';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import { DrawHook } from '../js/maplibrex/hooks/draw-hook';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const { FakeAdapter, FakeTerraDraw } = fake;
type FakeTerraDraw = InstanceType<typeof FakeTerraDraw>;

const ALL_MODES = ['polygon', 'rectangle', 'circle', 'line', 'point', 'select'];

/** The `data-config` `<.draw id="geo" map_id="map">` renders, with `extra`. */
function drawConfig(extra: Record<string, unknown> = {}) {
  return { id: 'geo', mapId: 'map', mode: null, modes: ALL_MODES, ...extra };
}

/** Let Terra Draw's import, and what waits for it, settle. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mountDraw(extra: Record<string, unknown> = {}): Promise<MountedHook> {
  const mounted = mountHook(DrawHook, drawConfig(extra));
  await flush();
  return mounted;
}

/** The Terra Draw instance started last. */
const terraDraw = (): FakeTerraDraw => FakeTerraDraw.instances[FakeTerraDraw.instances.length - 1];

/** A polygon as Terra Draw keeps it once drawn, with properties of its own. */
function drawnPolygon(id = 'f3b1c2d4-0000-4000-8000-000000000001') {
  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-3.71, 40.41],
          [-3.69, 40.41],
          [-3.69, 40.39],
          [-3.71, 40.41]
        ]
      ]
    },
    properties: { mode: 'polygon', currentlyDrawing: false }
  };
}

/** What the LiveView gets for `drawnPolygon(id)`, or for that polygon with `geometry`. */
function polygonShape(id = 'f3b1c2d4-0000-4000-8000-000000000001', geometry = drawnPolygon().geometry) {
  return { type: 'Feature', id, geometry, properties: { mode: 'polygon' } };
}

/** The pushes the component made, as [event, payload]. */
const pushes = (mounted: MountedHook): [string, any][] => mounted.hook.pushEvent.mock.calls;

const DARK_URL = 'https://tiles.example.com/dark.json';
const DARK = { version: 8, sources: {}, layers: [{ id: 'water', type: 'background' }] };

let error: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetEnvironment();
  FakeTerraDraw.instances = [];
  FakeAdapter.instances = [];
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('<.draw> starts Terra Draw on its map (#121)', () => {
  it('once Terra Draw has loaded, with an adapter for its map, and its id before the ids of what Terra Draw adds', async () => {
    const map = registerMap();
    await mountDraw();

    expect(FakeTerraDraw.instances).toHaveLength(1);
    expect(terraDraw().enabled).toBe(true);
    expect(terraDraw().adapter.config).toMatchObject({ map, prefixId: 'geo' });
    expect(map.getSource('geo-polygon')).toBeDefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('rendered before its map: once the map is there', async () => {
    await mountDraw();
    expect(FakeTerraDraw.instances).toHaveLength(0);

    const map = registerMap();

    expect(FakeTerraDraw.instances).toHaveLength(1);
    expect(terraDraw().adapter.config.map).toBe(map);
  });

  it("once the map's style takes sources and layers", async () => {
    const map = registerMap('map', undefined, { loaded: false });
    await mountDraw();
    expect(FakeTerraDraw.instances).toHaveLength(0);

    map.finishStyleLoad();

    expect(FakeTerraDraw.instances).toHaveLength(1);
  });

  it('that cannot start (its id is taken on the map) logs it once, and does not try again at each style event', async () => {
    const map = registerMap();
    await mountDraw();
    mountHook(DrawHook, drawConfig());
    await flush();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toBe('[MaplibreX] <.draw id="geo"> cannot draw on map "map":');

    map.emit('styledata', { dataType: 'style' });
    map.emit('styledata', { dataType: 'style' });

    expect(error).toHaveBeenCalledTimes(1);
    expect(FakeTerraDraw.instances).toHaveLength(2);
    // The drawing whose id it is keeps what it added to the map.
    expect(FakeTerraDraw.instances[0].enabled).toBe(true);
    expect(map.getSource('geo-polygon')).toBeDefined();
  });

  it('never, when it is destroyed while Terra Draw loads', async () => {
    registerMap();
    const mounted = mountHook(DrawHook, drawConfig());
    mounted.destroy();
    await flush();

    expect(FakeTerraDraw.instances).toHaveLength(0);
  });
});

describe('<.draw> modes (#121)', () => {
  it('sets up the modes in modes, in their order, the line mode under the name "line"', async () => {
    registerMap();
    await mountDraw();

    expect(terraDraw().modeNames).toEqual(ALL_MODES);
    expect(terraDraw().modes.map((mode) => mode.kind)).toEqual([
      'polygon',
      'rectangle',
      'circle',
      'linestring',
      'point',
      'select'
    ]);
  });

  it('sets up only the modes in modes, and lets the select mode edit only their shapes', async () => {
    registerMap();
    await mountDraw({ modes: ['polygon', 'circle', 'select'] });

    expect(terraDraw().modeNames).toEqual(['polygon', 'circle', 'select']);
    const select = terraDraw().modes[2];
    expect(Object.keys(select.options.flags)).toEqual(['polygon', 'circle']);
  });

  it('lets the user move a shape, move its vertices and delete it in the select mode; a circle stays a circle, a rectangle a rectangle', async () => {
    registerMap();
    await mountDraw();

    const { flags } = terraDraw().modes[5].options;
    const vertices = { draggable: true, midpoints: true, deletable: true };
    expect(flags).toEqual({
      polygon: { feature: { draggable: true, coordinates: vertices } },
      rectangle: { feature: { draggable: true, coordinates: { resizable: 'opposite' } } },
      circle: { feature: { draggable: true, coordinates: { resizable: 'center-fixed' } } },
      line: { feature: { draggable: true, coordinates: vertices } },
      point: { feature: { draggable: true } }
    });
  });

  it('draws in the mode given, and in none (Terra Draw\'s static mode) without one', async () => {
    registerMap();
    await mountDraw({ mode: 'polygon' });
    expect(terraDraw().getMode()).toBe('polygon');

    resetEnvironment();
    registerMap();
    await mountDraw({ mode: null });
    expect(terraDraw().getMode()).toBe('static');
  });

  it('follows a new mode on the drawing as it is, without setting Terra Draw up again', async () => {
    registerMap();
    const mounted = await mountDraw({ mode: 'polygon' });
    terraDraw().finishDrawing(drawnPolygon());

    mounted.update(drawConfig({ mode: 'circle' }));
    expect(terraDraw().getMode()).toBe('circle');
    mounted.update(drawConfig({ mode: null }));
    expect(terraDraw().getMode()).toBe('static');
    mounted.update(drawConfig({ mode: 'select' }));

    expect(FakeTerraDraw.instances).toHaveLength(1);
    expect(terraDraw().getMode()).toBe('select');
    expect(terraDraw().store.size).toBe(1);
  });

  it('sets Terra Draw up again for new modes, with the shapes drawn so far and the mode', async () => {
    const map = registerMap();
    const mounted = await mountDraw({ mode: 'polygon' });
    const first = terraDraw();
    first.finishDrawing(drawnPolygon());

    mounted.update(drawConfig({ mode: 'polygon', modes: ['polygon', 'select'] }));

    expect(FakeTerraDraw.instances).toHaveLength(2);
    expect(first.enabled).toBe(false);
    expect(first.stoppedWithSource).toBe(true);
    expect(terraDraw().modeNames).toEqual(['polygon', 'select']);
    expect(terraDraw().added).toEqual([[polygonShape()]]);
    expect(terraDraw().getMode()).toBe('polygon');
    expect(terraDraw().adapter.config.map).toBe(map);
  });

  it('keeps a shape whose mode is no longer set up, with a warning, and shows it again once it is', async () => {
    registerMap();
    const mounted = await mountDraw();
    terraDraw().finishDrawing(drawnPolygon());

    mounted.update(drawConfig({ modes: ['circle'] }));
    expect(terraDraw().store.size).toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('<.draw id="geo"> does not show 1 shape'), [
      expect.objectContaining({ valid: false })
    ]);

    mounted.update(drawConfig({ modes: ['polygon', 'circle'] }));
    expect([...terraDraw().store.values()]).toEqual([polygonShape()]);
  });
});

describe('<.draw> events (#121)', () => {
  it('pushes draw:created with the finished shape as a GeoJSON feature, without Terra Draw\'s own properties', async () => {
    registerMap();
    const mounted = await mountDraw({ mode: 'polygon' });

    terraDraw().finishDrawing(drawnPolygon());

    expect(pushes(mounted)).toEqual([['draw:created', { draw_id: 'geo', feature: polygonShape() }]]);
  });

  it.each(['dragFeature', 'dragCoordinate', 'dragCoordinateResize', 'deleteCoordinate'])(
    'pushes draw:updated with the shape as it is once an edit ends (%s)',
    async (action) => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select' });
      terraDraw().finishDrawing(drawnPolygon());
      const moved = { type: 'Polygon', coordinates: [[[0, 1], [2, 1], [2, 0], [0, 1]]] };

      terraDraw().finishEdit(drawnPolygon().id, moved, action);

      expect(pushes(mounted).slice(1)).toEqual([
        ['draw:updated', { draw_id: 'geo', feature: polygonShape(undefined, moved) }]
      ]);
    }
  );

  it('pushes nothing for a vertex inserted at a midpoint: the shape is the same', async () => {
    registerMap();
    const mounted = await mountDraw({ mode: 'select' });
    terraDraw().finishDrawing(drawnPolygon());

    terraDraw().finishEdit(drawnPolygon().id, drawnPolygon().geometry, 'insertMidpoint');

    expect(pushes(mounted).map(([event]) => event)).toEqual(['draw:created']);
  });

  it('pushes draw:deleted with the shape as it was last pushed, for a shape the user deletes', async () => {
    registerMap();
    const mounted = await mountDraw({ mode: 'select' });
    terraDraw().finishDrawing(drawnPolygon());
    const moved = { type: 'Polygon', coordinates: [[[0, 1], [2, 1], [2, 0], [0, 1]]] };
    terraDraw().finishEdit(drawnPolygon().id, moved, 'dragFeature');

    terraDraw().deleteFeature(drawnPolygon().id);

    expect(pushes(mounted).slice(2)).toEqual([
      ['draw:deleted', { draw_id: 'geo', feature: polygonShape(undefined, moved) }]
    ]);
  });

  it("pushes nothing for a shape deleted through Terra Draw's API, nor for one never finished (a guide point, a shape given up)", async () => {
    registerMap();
    const mounted = await mountDraw({ mode: 'select' });
    terraDraw().finishDrawing(drawnPolygon());

    terraDraw().deleteFeature('a-guide-point');
    terraDraw().deleteFeature(drawnPolygon().id, { origin: 'api' });

    expect(pushes(mounted).map(([event]) => event)).toEqual(['draw:created']);
  });

  it('pushes only the events its events list names', async () => {
    registerMap();
    const mounted = await mountDraw({ mode: 'select', events: ['draw:deleted'] });
    terraDraw().finishDrawing(drawnPolygon());
    terraDraw().finishEdit(drawnPolygon().id, drawnPolygon().geometry, 'dragFeature');
    terraDraw().deleteFeature(drawnPolygon().id);

    expect(pushes(mounted)).toEqual([['draw:deleted', { draw_id: 'geo', feature: polygonShape() }]]);
  });

  it('pushes a circle with its centre and its radius in metres', async () => {
    registerMap();
    const mounted = await mountDraw({ mode: 'circle' });
    // A circle of 4 points, the smallest a ring can be: the centre is the mean of its points in Web Mercator.
    const ring = [
      [0.001, 0],
      [0, 0.001],
      [-0.001, 0],
      [0, -0.001],
      [0.001, 0]
    ];
    terraDraw().finishDrawing({
      type: 'Feature',
      id: 'c1',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { mode: 'circle', radiusKilometers: 0.111 }
    });

    const [[, payload]] = pushes(mounted);
    expect(payload.feature.properties).toEqual({ mode: 'circle', center: [0, 0], radius: expect.any(Number) });
    expect(payload.feature.properties.radius).toBeCloseTo(111.19, 1);
  });
});

describe('<.draw> through style changes and maps rendered again (#121)', () => {
  it('a style change the map hook makes: Terra Draw stops before it, and starts again on the new style with the shapes and the mode', async () => {
    const map = registerMap();
    const mounted = await mountDraw({ mode: 'polygon' });
    const first = terraDraw();
    first.finishDrawing(drawnPolygon());

    changeStyle(map as never, DARK_URL);
    expect(first.enabled).toBe(false);
    expect(first.stoppedWithSource).toBe(true);
    expect(FakeTerraDraw.instances).toHaveLength(1);

    map.respondToStyleRequest(DARK);
    await flush();

    expect(FakeTerraDraw.instances).toHaveLength(2);
    expect(terraDraw().enabled).toBe(true);
    expect(terraDraw().added).toEqual([[polygonShape()]]);
    expect(terraDraw().getMode()).toBe('polygon');
    expect(map.getSource('geo-polygon')).toBeDefined();
    // What comes back is what was there: nothing to push.
    expect(pushes(mounted).map(([event]) => event)).toEqual(['draw:created']);
    expect(error).not.toHaveBeenCalled();
  });

  it("after a style change, the drawing's layers go back on top of the other components' layers", async () => {
    const map = registerMap();
    const points = {
      id: 'points',
      mapId: 'map',
      source: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      layer: { id: 'points', type: 'circle', source: 'points-source' },
      events: []
    };
    mountHook(GeoJSONLayerHook, points);
    await mountDraw({ mode: 'polygon' });
    expect(map.getLayersOrder()).toEqual(['points', 'geo-polygon']);

    changeStyle(map as never, DARK_URL);
    map.respondToStyleRequest(DARK);
    await flush();

    expect(map.getLayersOrder()).toEqual(['water', 'points', 'geo-polygon']);
  });

  it('the drawing set up again during a style change follows the mode it has by the time the style settles', async () => {
    const map = registerMap();
    const mounted = await mountDraw({ mode: 'polygon' });

    changeStyle(map as never, DARK_URL);
    mounted.update(drawConfig({ mode: 'select' }));
    map.respondToStyleRequest(DARK);
    await flush();

    expect(FakeTerraDraw.instances).toHaveLength(2);
    expect(terraDraw().getMode()).toBe('select');
  });

  it('a style taken in without MaplibreX (by application code): Terra Draw starts again on it with the shapes', async () => {
    const map = registerMap();
    await mountDraw({ mode: 'polygon' });
    terraDraw().finishDrawing(drawnPolygon());

    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    map.finishStyleLoad();
    await flush();

    expect(FakeTerraDraw.instances).toHaveLength(2);
    expect(terraDraw().added).toEqual([[polygonShape()]]);
    expect(terraDraw().getMode()).toBe('polygon');
    expect(map.getSource('geo-polygon')).toBeDefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('a map rendered again under its id: Terra Draw starts on the new map with the shapes and the mode', async () => {
    const map = registerMap();
    await mountDraw({ mode: 'circle' });
    const first = terraDraw();
    first.finishDrawing(drawnPolygon());

    // The map hook unregisters its map, then removes it.
    MapManager.unregister('map', map as never);
    map.remove();
    expect(first.enabled).toBe(false);
    const next = registerMap();

    expect(FakeTerraDraw.instances).toHaveLength(2);
    expect(terraDraw().adapter.config.map).toBe(next);
    expect(terraDraw().added).toEqual([[polygonShape()]]);
    expect(terraDraw().getMode()).toBe('circle');
    expect(error).not.toHaveBeenCalled();
  });

  it('destroyed: Terra Draw stops and takes what it added off the map', async () => {
    const map = registerMap();
    const mounted = await mountDraw({ mode: 'polygon' });

    mounted.destroy();

    expect(terraDraw().enabled).toBe(false);
    expect(map.getSource('geo-polygon')).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });
});

describe('<.draw> and the cursor (#121)', () => {
  /** The cursor Terra Draw sets through its adapter. */
  const setCursor = (cursor: string) => terraDraw().adapter.setCursor(cursor);

  it("sets Terra Draw's cursor through the canvas's claims, which the layers share", async () => {
    const map: FakeMap = registerMap();
    await mountDraw({ mode: 'polygon' });
    const canvas = map.getCanvas();
    const layer = {};

    setCursor('crosshair');
    expect(canvas.style.cursor).toBe('crosshair');

    // A layer's features under the pointer show its cursor, and give the drawing's back.
    claimCursor(canvas, layer, 'pointer');
    expect(canvas.style.cursor).toBe('pointer');
    releaseCursor(layer);
    expect(canvas.style.cursor).toBe('crosshair');

    setCursor('unset');
    expect(canvas.style.cursor).toBe('');
  });

  it('gives the cursor back when it is destroyed', async () => {
    const map: FakeMap = registerMap();
    const mounted = await mountDraw({ mode: 'polygon' });
    setCursor('crosshair');

    mounted.destroy();

    expect(map.getCanvas().style.cursor).toBe('');
  });
});
