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
    setDraggability(_enabled: boolean): void {}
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
    /** The ids given to each `removeFeatures` call. */
    readonly removed: unknown[][] = [];
    /** The id strategy it was given: which ids it takes, and the ids of what the user draws. */
    readonly idStrategy?: { isValidId: (id: unknown) => boolean; getId: () => unknown };
    enabled = false;
    mode = 'static';
    /** Whether the source was still on the map when Terra Draw stopped. */
    stoppedWithSource?: boolean;
    private readonly listeners: Record<string, Listener[]> = { finish: [], change: [] };

    constructor(options: { adapter: FakeAdapter; modes: any[]; idStrategy?: FakeTerraDraw['idStrategy'] }) {
      this.adapter = options.adapter;
      this.modes = options.modes;
      this.idStrategy = options.idStrategy;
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
        if (this.idStrategy && !this.idStrategy.isValidId(feature.id)) {
          return { id: feature.id, valid: false, reason: 'Feature has an invalid id' };
        }
        const valid = this.modeNames.includes(feature.properties.mode);
        if (valid) this.store.set(feature.id, structuredClone(feature));
        return valid
          ? { id: feature.id, valid }
          : { id: feature.id, valid, reason: `${feature.properties.mode} mode is not in the list of instantiated modes` };
      });
    }

    /** The options given to each `updateModeOptions` call, as [mode, options]. */
    readonly modeOptions: [string, any][] = [];

    updateModeOptions(mode: string, options: unknown): void {
      if (!this.enabled) throw new Error('Terra Draw is not enabled');
      if (!this.modeNames.includes(mode)) throw new Error('No mode with this name present');
      this.modeOptions.push([mode, options]);
    }

    hasFeature(id: unknown): boolean {
      return this.store.has(id as string);
    }

    /** Terra Draw's `removeFeatures`: a deletion through the API, whose change says so. */
    removeFeatures(ids: unknown[]): void {
      this.removed.push([...ids]);
      for (const id of ids) {
        if (!this.store.has(id as string)) throw new Error(`No feature with id ${id}, can not delete`);
        this.store.delete(id as string);
      }
      this.emit('change', ids, 'delete', { origin: 'api' });
    }

    /** The user drags the feature `id` in the select mode, to `geometry`, and has not let go yet. */
    drag(id: unknown, geometry: unknown): void {
      this.store.get(id as string).geometry = structuredClone(geometry);
      this.emit('change', [id], 'update', { target: 'geometry' });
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
    finishEdit(id: unknown, geometry: unknown, action: string): void {
      this.store.get(id as string).geometry = structuredClone(geometry);
      this.emit('change', [id], 'update', { target: 'geometry' });
      this.emit('finish', id, { action, mode: 'select' });
    }

    /**
     * The user adds a vertex at the midpoint of an edge of the feature `id`,
     * which leaves it with `geometry`: with a click, at the end of which the
     * adapter gives the map's dragging back; or, `dragging`, as a drag of the
     * midpoint starts, after which Terra Draw holds the map still for the
     * drag of the new vertex, until `endDrag`.
     */
    insertMidpoint(id: unknown, geometry: unknown, { dragging = false } = {}): void {
      this.finishEdit(id, geometry, 'insertMidpoint');
      this.adapter.setDraggability(!dragging);
    }

    /** The user lets go of the vertex of the feature `id` being dragged, which leaves it with `geometry`. */
    endDrag(id: unknown, geometry: unknown): void {
      this.finishEdit(id, geometry, 'dragCoordinate');
      this.adapter.setDraggability(true);
    }

    /** The feature `id` is deleted: by the user, or through the API with `{ origin: 'api' }`. */
    deleteFeature(id: unknown, context?: object): void {
      this.store.delete(id as string);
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

async function mountDraw(
  extra: Record<string, unknown> = {},
  { features, pushEvent }: { features?: unknown[]; pushEvent?: (...args: unknown[]) => unknown } = {}
): Promise<MountedHook> {
  const attributes = features ? { 'data-features': JSON.stringify(features) } : undefined;
  const mounted = mountHook(DrawHook, drawConfig(extra), '', { attributes, pushEvent: pushEvent as never });
  await flush();
  return mounted;
}

/** A LiveView patch that gives the component `features`, and `extra` in its config. */
function giveFeatures(mounted: MountedHook, features: unknown[], extra: Record<string, unknown> = {}): void {
  mounted.update(drawConfig(extra), (el) => el.setAttribute('data-features', JSON.stringify(features)));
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
  it('sets up every drawing mode, so that every shape shows, the line mode under the name "line", and the select mode', async () => {
    registerMap();
    await mountDraw();

    expect(terraDraw().modeNames).toEqual(['polygon', 'rectangle', 'circle', 'line', 'point', 'select']);
    expect(terraDraw().modes.map((mode) => mode.kind)).toEqual([
      'polygon',
      'rectangle',
      'circle',
      'linestring',
      'point',
      'select'
    ]);
  });

  it('lets the select mode edit only the shapes of the modes in modes, and sets it up only when modes has it', async () => {
    registerMap();
    await mountDraw({ modes: ['polygon', 'circle', 'select'] });

    const select = terraDraw().modes.find((mode) => mode.kind === 'select');
    expect(Object.keys(select.options.flags)).toEqual(['polygon', 'circle']);

    resetEnvironment();
    registerMap();
    await mountDraw({ modes: ['polygon', 'circle'] });
    expect(terraDraw().modeNames).toEqual(['polygon', 'rectangle', 'circle', 'line', 'point']);
  });

  it('lets the user move a shape, move its vertices and delete it in the select mode; a circle stays a circle, a rectangle a rectangle', async () => {
    registerMap();
    await mountDraw();

    const { flags } = terraDraw().modes[5].options;
    // A midpoint adds a vertex when clicked, and when dragged too (#155).
    const vertices = { draggable: true, midpoints: { draggable: true }, deletable: true };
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
    expect(terraDraw().modeNames).toEqual(['polygon', 'rectangle', 'circle', 'line', 'point', 'select']);
    expect(Object.keys(terraDraw().modes.find((mode) => mode.kind === 'select').options.flags)).toEqual(['polygon']);
    expect(terraDraw().added).toEqual([[polygonShape()]]);
    expect(terraDraw().getMode()).toBe('polygon');
    expect(terraDraw().adapter.config.map).toBe(map);
  });

  it('keeps showing a shape whose mode is no longer in modes; the select mode no longer edits it', async () => {
    registerMap();
    const mounted = await mountDraw();
    terraDraw().finishDrawing(drawnPolygon());

    mounted.update(drawConfig({ modes: ['circle', 'select'] }));

    expect([...terraDraw().store.values()]).toEqual([polygonShape()]);
    const select = terraDraw().modes.find((mode) => mode.kind === 'select');
    expect(Object.keys(select.options.flags)).toEqual(['circle']);
    expect(warn).not.toHaveBeenCalled();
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

  describe('a vertex added at the midpoint of an edge (#156)', () => {
    /** `drawnPolygon()` with a vertex added at the midpoint of its first edge. */
    const added = { type: 'Polygon', coordinates: [[[-3.71, 40.41], [-3.7, 40.41], [-3.69, 40.41], [-3.69, 40.39], [-3.71, 40.41]]] };
    /** That polygon, its new vertex dragged away. */
    const dragged = { type: 'Polygon', coordinates: [[[-3.71, 40.41], [-3.7, 40.43], [-3.69, 40.41], [-3.69, 40.39], [-3.71, 40.41]]] };

    it('with a click pushes draw:updated with the shape as it is then', async () => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select' });
      terraDraw().finishDrawing(drawnPolygon());

      terraDraw().insertMidpoint(drawnPolygon().id, added);

      expect(pushes(mounted).slice(1)).toEqual([['draw:updated', { draw_id: 'geo', feature: polygonShape(undefined, added) }]]);
    });

    it('by a drag pushes draw:updated once, when the drag ends, with the vertex where it was let go', async () => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select' });
      terraDraw().finishDrawing(drawnPolygon());

      terraDraw().insertMidpoint(drawnPolygon().id, added, { dragging: true });
      terraDraw().drag(drawnPolygon().id, dragged);
      expect(pushes(mounted)).toHaveLength(1);
      terraDraw().endDrag(drawnPolygon().id, dragged);

      expect(pushes(mounted).slice(1)).toEqual([['draw:updated', { draw_id: 'geo', feature: polygonShape(undefined, dragged) }]]);
    });

    it('is held: Terra Draw set up again has it', async () => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select' });
      terraDraw().finishDrawing(drawnPolygon());
      terraDraw().insertMidpoint(drawnPolygon().id, added);

      mounted.update(drawConfig({ mode: 'select', modes: ['polygon', 'select'] }));

      expect(terraDraw().added).toEqual([[polygonShape(undefined, added)]]);
    });
  });

  describe('an edit under way when the mode changes (#161)', () => {
    // Terra Draw gives the drag up, with no finish, and keeps the shape as the drag left it.
    /** `drawnPolygon()` with its first corner dragged up. */
    const moved = { type: 'Polygon', coordinates: [[[-3.71, 40.43], [-3.69, 40.41], [-3.69, 40.39], [-3.71, 40.43]]] };
    /** `drawnPolygon()` with a vertex added at the midpoint of its first edge, and that vertex dragged up. */
    const added = { type: 'Polygon', coordinates: [[[-3.71, 40.41], [-3.7, 40.41], [-3.69, 40.41], [-3.69, 40.39], [-3.71, 40.41]]] };
    const dragged = { type: 'Polygon', coordinates: [[[-3.71, 40.41], [-3.7, 40.43], [-3.69, 40.41], [-3.69, 40.39], [-3.71, 40.41]]] };

    /** The user lets go of the mouse button: the adapter gives the map's dragging back. */
    const release = () => terraDraw().adapter.setDraggability(true);

    it('pushes draw:updated once, with the shape as the drag of a corner left it', async () => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select' });
      terraDraw().finishDrawing(drawnPolygon());

      terraDraw().drag(drawnPolygon().id, moved);
      mounted.update(drawConfig({ mode: 'polygon' }));
      release();

      expect(pushes(mounted).slice(1)).toEqual([['draw:updated', { draw_id: 'geo', feature: polygonShape(undefined, moved) }]]);
    });

    it.each([
      ['as the drag of the midpoint started', added, () => {}],
      ['and dragged', dragged, () => terraDraw().drag(drawnPolygon().id, dragged)]
    ])('pushes draw:updated once for a vertex added at the midpoint of an edge %s', async (_when, geometry, drag) => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select' });
      terraDraw().finishDrawing(drawnPolygon());

      terraDraw().insertMidpoint(drawnPolygon().id, added, { dragging: true });
      drag();
      mounted.update(drawConfig({ mode: 'polygon' }));
      release();

      expect(pushes(mounted).slice(1)).toEqual([['draw:updated', { draw_id: 'geo', feature: polygonShape(undefined, geometry) }]]);
    });

    it('pushes nothing for a shape the drag left as it was, nor for a shape only selected', async () => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select' });
      terraDraw().finishDrawing(drawnPolygon());
      mounted.update(drawConfig({ mode: 'polygon' }));
      mounted.update(drawConfig({ mode: 'select' }));

      terraDraw().drag(drawnPolygon().id, moved);
      terraDraw().drag(drawnPolygon().id, drawnPolygon().geometry);
      mounted.update(drawConfig({ mode: 'polygon' }));
      release();

      expect(pushes(mounted).map(([event]) => event)).toEqual(['draw:created']);
    });
  });

  // Terra Draw's select mode keeps a drag it is stopped during: the next drag would carry it on (#163).
  describe('the select mode back after a drag the mode changed during (#163)', () => {
    /** `drawnPolygon()` with its first corner dragged up. */
    const moved = { type: 'Polygon', coordinates: [[[-3.71, 40.43], [-3.69, 40.41], [-3.69, 40.39], [-3.71, 40.43]]] };

    /** The user starts to drag in the select mode, which holds the map still, or lets go: the map's dragging comes back. */
    const hold = () => terraDraw().adapter.setDraggability(false);
    const release = () => terraDraw().adapter.setDraggability(true);

    it('starts Terra Draw again, with the shape as the drag left it, in the select mode, and pushes nothing more', async () => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select' });
      const first = terraDraw();
      first.finishDrawing(drawnPolygon());

      hold();
      first.drag(drawnPolygon().id, moved);
      mounted.update(drawConfig({ mode: 'polygon' }));
      release();
      expect(FakeTerraDraw.instances).toHaveLength(1);
      mounted.update(drawConfig({ mode: 'select' }));

      expect(FakeTerraDraw.instances).toHaveLength(2);
      expect(first.enabled).toBe(false);
      expect(terraDraw().added).toEqual([[polygonShape(undefined, moved)]]);
      expect(terraDraw().getMode()).toBe('select');
      expect(pushes(mounted).map(([event]) => event)).toEqual(['draw:created', 'draw:updated']);
      expect(error).not.toHaveBeenCalled();
    });

    it('leaves Terra Draw as it is after a drag that ended in the select mode', async () => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select' });
      terraDraw().finishDrawing(drawnPolygon());

      hold();
      terraDraw().endDrag(drawnPolygon().id, moved);
      mounted.update(drawConfig({ mode: 'polygon' }));
      mounted.update(drawConfig({ mode: 'select' }));

      expect(FakeTerraDraw.instances).toHaveLength(1);
      expect(terraDraw().getMode()).toBe('select');
    });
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

describe('<.draw> features, the shapes the LiveView gives (#121)', () => {
  const square = (x: number) => ({
    type: 'Polygon',
    coordinates: [
      [
        [x, 0],
        [x + 1, 0],
        [x + 1, 1],
        [x, 0]
      ]
    ]
  });
  const fence = (id: unknown, x = 0, properties: Record<string, unknown> = {}) => ({
    type: 'Feature',
    id,
    geometry: square(x),
    properties: { mode: 'polygon', ...properties }
  });
  const depot = {
    type: 'Feature',
    id: 'depot',
    geometry: { type: 'Point', coordinates: [-3.7038, 40.4168] },
    properties: { mode: 'circle', radius: 500 }
  };

  /** What Terra Draw holds, by id. */
  const held = () => Object.fromEntries([...terraDraw().store].map(([id, feature]) => [String(id), feature]));

  /** A pushEvent that records each push and answers it only when `answer()` is called, as LiveView 1.1+ does. */
  function liveView() {
    const pushes: [string, any][] = [];
    const pending: (() => void)[] = [];
    return {
      pushes,
      pushEvent: (event: unknown, payload: unknown) => {
        pushes.push([event as string, payload]);
        return new Promise<void>((resolve) => pending.push(resolve));
      },
      /** The server answers every push so far; LiveView patches its re-render (`patch`) first. */
      async answer(patch?: () => void) {
        patch?.();
        pending.splice(0).forEach((resolve) => resolve());
        await flush();
      },
      /** The server answers the oldest push not answered yet, the same way. */
      async answerNext(patch?: () => void) {
        patch?.();
        pending.shift()?.();
        await flush();
      }
    };
  }

  it("shows the features it is given, under the LiveView's ids, a circle given as its centre and radius among them", async () => {
    registerMap();
    const mounted = await mountDraw({}, { features: [fence(42), depot] });

    expect(terraDraw().added).toHaveLength(1);
    const [polygon, circle] = terraDraw().added[0];
    expect(polygon).toEqual(fence(42));
    expect(circle.id).toBe('depot');
    expect(circle.geometry.type).toBe('Polygon');
    expect(circle.properties).toEqual({ mode: 'circle', center: [-3.7038, 40.4168], radius: 500 });
    expect(mounted.hook.pushEvent).not.toHaveBeenCalled();
  });

  it("gives Terra Draw an id strategy that takes the LiveView's ids, and UUIDs for what the user draws", async () => {
    registerMap();
    await mountDraw();

    const { idStrategy } = terraDraw();
    expect(idStrategy!.isValidId(42)).toBe(true);
    expect(idStrategy!.isValidId('fence-7')).toBe(true);
    expect(idStrategy!.isValidId('')).toBe(false);
    expect(idStrategy!.getId()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('follows a change to features: adds a new id, updates a changed one, removes one no longer there, and pushes nothing', async () => {
    registerMap();
    const mounted = await mountDraw({}, { features: [fence(42), fence(43, 5), depot] });

    giveFeatures(mounted, [fence(42, 2), fence(43, 5), fence('new', 9)]);

    expect(held()).toEqual({ '42': fence(42, 2), '43': fence(43, 5), new: fence('new', 9) });
    expect(mounted.hook.pushEvent).not.toHaveBeenCalled();
  });

  it('reads features again only when the LiveView sends them again', async () => {
    registerMap();
    const mounted = await mountDraw({ mode: 'polygon' }, { features: [fence(42)] });
    const calls = terraDraw().added.length;

    mounted.update(drawConfig({ mode: 'select' }));

    expect(terraDraw().added).toHaveLength(calls);
    expect(terraDraw().removed).toEqual([]);
  });

  it('leaves a shape the user drew alone, until the LiveView names its id: then the LiveView owns it', async () => {
    registerMap();
    const mounted = await mountDraw({ mode: 'polygon' }, { features: [fence(42)] });
    terraDraw().finishDrawing(drawnPolygon('drawn'));

    giveFeatures(mounted, [fence(42, 3)]);
    expect(Object.keys(held()).sort()).toEqual(['42', 'drawn']);

    // The LiveView keeps what draw:created delivered: nothing to change.
    giveFeatures(mounted, [fence(42, 3), polygonShape('drawn')]);
    expect(terraDraw().removed).toEqual([[42]]);
    expect(terraDraw().added.flat().map((feature) => feature.id)).not.toContain('drawn');
    expect(held().drawn).toEqual(drawnPolygon('drawn'));

    giveFeatures(mounted, [fence(42, 3)]);
    expect(Object.keys(held())).toEqual(['42']);
  });

  it('keeps an edit in progress: a feature the user is dragging is left alone, and settled once the LiveView has answered the edit', async () => {
    registerMap();
    const server = liveView();
    const mounted = await mountDraw({ mode: 'select' }, { features: [fence(42)], pushEvent: server.pushEvent });

    terraDraw().drag(42, square(1));
    giveFeatures(mounted, [fence(42, 7)], { mode: 'select' });
    expect(held()['42'].geometry).toEqual(square(1));

    terraDraw().finishEdit(42, square(2), 'dragFeature');
    expect(server.pushes).toEqual([['draw:updated', { draw_id: 'geo', feature: fence(42, 2) }]]);

    // The LiveView takes the edit: its re-render gives it back, and the shape stays.
    await server.answer(() => giveFeatures(mounted, [fence(42, 2)]));
    expect(held()['42']).toEqual(fence(42, 2));
    expect(terraDraw().removed).toEqual([]);
  });

  describe('being dragged when the mode changes (#161)', () => {
    it('is pushed then, and follows features once the LiveView has answered: back to its version when it did not take the edit', async () => {
      registerMap();
      const server = liveView();
      const mounted = await mountDraw({ mode: 'select' }, { features: [fence(42)], pushEvent: server.pushEvent });

      terraDraw().drag(42, square(1));
      mounted.update(drawConfig({ mode: 'polygon' }));
      expect(server.pushes).toEqual([['draw:updated', { draw_id: 'geo', feature: fence(42, 1) }]]);
      expect(held()['42'].geometry).toEqual(square(1));

      await server.answer();
      expect(held()['42']).toEqual(fence(42));
    });

    it('goes back at once without draw:updated in events', async () => {
      registerMap();
      const mounted = await mountDraw({ mode: 'select', events: ['draw:deleted'] }, { features: [fence(42)] });

      terraDraw().drag(42, square(1));
      mounted.update(drawConfig({ mode: 'polygon', events: ['draw:deleted'] }));

      expect(held()['42']).toEqual(fence(42));
      expect(mounted.hook.pushEvent).not.toHaveBeenCalled();
    });

    it('left as it was, is not pushed, and follows features again at once: a change to them during the drag shows', async () => {
      registerMap();
      const server = liveView();
      const mounted = await mountDraw({ mode: 'select' }, { features: [fence(42)], pushEvent: server.pushEvent });

      terraDraw().drag(42, square(1));
      giveFeatures(mounted, [fence(42, 7)], { mode: 'select' });
      terraDraw().drag(42, square(0));
      mounted.update(drawConfig({ mode: 'polygon' }));

      expect(server.pushes).toEqual([]);
      expect(held()['42']).toEqual(fence(42, 7));
    });
  });

  // Terra Draw started again gives the drag up: the shape shows as features hold it then.
  describe('being dragged when Terra Draw starts again (#164)', () => {
    it.each([
      ['a style change', (_mounted: MountedHook, map: FakeMap) => {
        changeStyle(map as never, DARK_URL);
        map.respondToStyleRequest(DARK);
      }],
      ['a change of modes', (mounted: MountedHook) => mounted.update(drawConfig({ mode: 'select', modes: ['polygon', 'select'] }))]
    ])('after %s, shows the shape features gave during the drag, and pushes nothing', async (_what, restart) => {
      const map = registerMap();
      const mounted = await mountDraw({ mode: 'select' }, { features: [fence(42), fence(43, 5)] });

      terraDraw().drag(42, square(1));
      giveFeatures(mounted, [fence(42, 7), fence(43, 5)], { mode: 'select' });
      restart(mounted, map);
      await flush();

      expect(FakeTerraDraw.instances).toHaveLength(2);
      expect(held()).toEqual({ '42': fence(42, 7), '43': fence(43, 5) });
      expect(mounted.hook.pushEvent).not.toHaveBeenCalled();
    });

    it('shows a shape the user drew as last pushed, and leaves out one features took out during the drag', async () => {
      const map = registerMap();
      const mounted = await mountDraw({ mode: 'polygon' }, { features: [fence(42)] });
      terraDraw().finishDrawing(drawnPolygon('drawn'));
      mounted.update(drawConfig({ mode: 'select' }));

      terraDraw().drag(42, square(1));
      terraDraw().drag('drawn', square(3));
      giveFeatures(mounted, [], { mode: 'select' });
      changeStyle(map as never, DARK_URL);
      map.respondToStyleRequest(DARK);
      await flush();

      expect(held()).toEqual({ drawn: polygonShape('drawn') });
      expect(pushes(mounted).map(([event]) => event)).toEqual(['draw:created']);
    });
  });

  describe('edited again before the LiveView has answered (#157)', () => {
    it('stays as the user left it, never taken off and put back, which would deselect it', async () => {
      registerMap();
      const server = liveView();
      const mounted = await mountDraw({ mode: 'select' }, { features: [fence(42)], pushEvent: server.pushEvent });

      terraDraw().finishEdit(42, square(1), 'dragCoordinate');
      terraDraw().finishEdit(42, square(2), 'dragCoordinate');

      // The LiveView takes each edit: each answer comes with its re-render.
      await server.answerNext(() => giveFeatures(mounted, [fence(42, 1)]));
      expect(held()['42'].geometry).toEqual(square(2));
      await server.answerNext(() => giveFeatures(mounted, [fence(42, 2)]));

      expect(held()['42']).toEqual(fence(42, 2));
      expect(terraDraw().removed).toEqual([]);
    });

    it('is settled once, after the last answer: back to the LiveView\'s version when it did not take the last edit', async () => {
      registerMap();
      const server = liveView();
      const mounted = await mountDraw({ mode: 'select' }, { features: [fence(42)], pushEvent: server.pushEvent });

      terraDraw().finishEdit(42, square(1), 'dragCoordinate');
      terraDraw().finishEdit(42, square(2), 'dragCoordinate');

      await server.answerNext(() => giveFeatures(mounted, [fence(42, 1)]));
      expect(terraDraw().removed).toEqual([]);
      // The LiveView does not take the second edit: features keep the first.
      await server.answerNext();

      expect(held()['42']).toEqual(fence(42, 1));
      expect(terraDraw().removed).toEqual([[42]]);
    });

    it('a feature the user deleted does not come back with the answer to an edit made before', async () => {
      registerMap();
      const server = liveView();
      const mounted = await mountDraw({ mode: 'select' }, { features: [fence(42)], pushEvent: server.pushEvent });

      terraDraw().finishEdit(42, square(1), 'dragFeature');
      terraDraw().deleteFeature(42);

      // The LiveView takes the edit, then the deletion.
      await server.answerNext(() => giveFeatures(mounted, [fence(42, 1)]));
      expect(held()).toEqual({});
      await server.answerNext(() => giveFeatures(mounted, []));

      expect(held()).toEqual({});
      expect(terraDraw().added).toHaveLength(1);
    });
  });

  it('puts an edited feature back as the LiveView has it when the LiveView does not take the edit', async () => {
    registerMap();
    const server = liveView();
    await mountDraw({ mode: 'select' }, { features: [fence(42)], pushEvent: server.pushEvent });

    terraDraw().finishEdit(42, square(2), 'dragCoordinate');
    expect(held()['42'].geometry).toEqual(square(2));

    await server.answer();

    expect(held()['42']).toEqual(fence(42));
  });

  it('puts an edited feature back at once when the component does not push draw:updated: features is the truth', async () => {
    registerMap();
    await mountDraw({ mode: 'select', events: ['draw:created'] }, { features: [fence(42)] });

    terraDraw().finishEdit(42, square(2), 'dragFeature');

    expect(held()['42']).toEqual(fence(42));
  });

  it('brings a feature the user deleted back, unless the LiveView takes it out of features', async () => {
    registerMap();
    const server = liveView();
    const mounted = await mountDraw({ mode: 'select' }, { features: [fence(42), fence(43, 5)], pushEvent: server.pushEvent });

    terraDraw().deleteFeature(42);
    terraDraw().deleteFeature(43);
    expect(server.pushes.map(([event, { feature }]) => [event, feature.id])).toEqual([
      ['draw:deleted', 42],
      ['draw:deleted', 43]
    ]);

    // The LiveView deletes 43 and keeps 42.
    await server.answer(() => giveFeatures(mounted, [fence(42)]));

    expect(held()).toEqual({ '42': fence(42) });
  });

  it('shows a feature whose mode is not in modes, which the select mode does not edit', async () => {
    registerMap();
    await mountDraw({ mode: 'select', modes: ['polygon', 'select'] }, { features: [depot] });

    expect(Object.keys(held())).toEqual(['depot']);
    const select = terraDraw().modes.find((mode) => mode.kind === 'select');
    expect(Object.keys(select.options.flags)).toEqual(['polygon']);
  });

  it('shows the features, with nothing to edit, in no mode', async () => {
    registerMap();
    await mountDraw({ mode: null }, { features: [fence(42), depot] });

    expect(Object.keys(held()).sort()).toEqual(['42', 'depot']);
    expect(terraDraw().getMode()).toBe('static');
  });

  it('brings the features back after a style change, and on a map rendered again', async () => {
    const map = registerMap();
    const mounted = await mountDraw({}, { features: [fence(42)] });
    giveFeatures(mounted, [fence(42), depot]);

    changeStyle(map as never, DARK_URL);
    map.respondToStyleRequest(DARK);
    await flush();
    expect(Object.keys(held()).sort()).toEqual(['42', 'depot']);

    MapManager.unregister('map', map as never);
    map.remove();
    registerMap();
    expect(Object.keys(held()).sort()).toEqual(['42', 'depot']);
  });

  it('shows features given before Terra Draw has loaded, or before the map is there', async () => {
    const mounted = mountHook(DrawHook, drawConfig(), '', { attributes: { 'data-features': JSON.stringify([fence(42)]) } });
    giveFeatures(mounted, [fence(42), fence(43, 5)]);
    await flush();
    registerMap();

    expect(Object.keys(held()).sort()).toEqual(['42', '43']);
  });
});

describe('<.draw> styles (#121)', () => {
  const styles = {
    fillColor: '#ff0000',
    fillOpacity: 0.5,
    outlineColor: '#880000',
    outlineWidth: 3,
    pointColor: '#0000ff',
    pointRadius: 8,
    selectedColor: '#ffaa00',
    handleColor: '#222222'
  };

  /** The styles the mode of kind `kind` was set up with. */
  const stylesOf = (kind: string) => terraDraw().modes.find((mode) => mode.kind === kind).options.styles;

  it("gives each mode the styles its shapes take from the component's", async () => {
    registerMap();
    await mountDraw({ styles });

    for (const kind of ['polygon', 'rectangle', 'circle']) {
      expect(stylesOf(kind)).toMatchObject({ fillColor: '#ff0000', fillOpacity: 0.5, outlineColor: '#880000', outlineWidth: 3 });
    }
    expect(stylesOf('linestring')).toMatchObject({ lineStringColor: '#880000', lineStringWidth: 3, closingPointColor: '#222222' });
    expect(stylesOf('point')).toMatchObject({ pointColor: '#0000ff', pointWidth: 8 });
    expect(stylesOf('select')).toMatchObject({
      selectedPolygonColor: '#ffaa00',
      selectedPolygonOutlineColor: '#ffaa00',
      selectedPolygonFillOpacity: 0.5,
      selectedPolygonOutlineWidth: 3,
      selectedLineStringColor: '#ffaa00',
      selectedLineStringWidth: 3,
      selectedPointColor: '#ffaa00',
      selectedPointWidth: 8,
      selectionPointColor: '#222222',
      midPointColor: '#222222'
    });
  });

  it("leaves Terra Draw's own look for what the component does not style", async () => {
    registerMap();
    await mountDraw();

    expect(stylesOf('polygon')).toEqual({ fillColor: undefined, fillOpacity: undefined, outlineColor: undefined, outlineWidth: undefined, closingPointColor: undefined });
    expect(stylesOf('point')).toEqual({ pointColor: undefined, pointWidth: undefined });
  });

  it('follows new styles on the drawing as it is: no new Terra Draw, no shape lost, and a style no longer given back to its default', async () => {
    registerMap();
    const mounted = await mountDraw({ styles });
    terraDraw().finishDrawing(drawnPolygon());

    mounted.update(drawConfig({ styles: { fillColor: '#00ff00' } }));

    expect(FakeTerraDraw.instances).toHaveLength(1);
    expect(terraDraw().store.size).toBe(1);
    const options = Object.fromEntries(terraDraw().modeOptions);
    expect(Object.keys(options).sort()).toEqual(['circle', 'line', 'point', 'polygon', 'rectangle', 'select']);
    expect(options.polygon.styles).toEqual({
      fillColor: '#00ff00',
      fillOpacity: undefined,
      outlineColor: undefined,
      outlineWidth: undefined,
      closingPointColor: undefined
    });
    expect(options.select.styles.selectedPolygonColor).toBeUndefined();
  });

  it('sets nothing when the styles have not changed', async () => {
    registerMap();
    const mounted = await mountDraw({ styles, mode: 'polygon' });

    mounted.update(drawConfig({ styles, mode: 'select' }));

    expect(terraDraw().modeOptions).toEqual([]);
  });

  it('shows four of the handles of a selected circle, at its compass points, and every handle of another shape', async () => {
    registerMap();
    await mountDraw({ mode: 'select' }, { features: [
      { type: 'Feature', id: 'c', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { mode: 'circle', radius: 100 } },
      { type: 'Feature', id: 7, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, properties: {} }
    ] });
    const { selectionPointWidth, selectionPointOutlineWidth } = stylesOf('select');
    const handle = (parent: unknown, index: number) => ({ properties: { selectionPoint: true, selectionPointFeatureId: parent, index } });

    expect([0, 16, 32, 48].map((index) => selectionPointWidth(handle('c', index)))).toEqual([undefined, undefined, undefined, undefined]);
    expect([1, 15, 33, 63].map((index) => selectionPointWidth(handle('c', index)))).toEqual([0, 0, 0, 0]);
    expect(selectionPointOutlineWidth(handle('c', 5))).toBe(0);
    expect([0, 1, 2].map((index) => selectionPointWidth(handle(7, index)))).toEqual([undefined, undefined, undefined]);
  });
});

describe('<.draw> a drawn shape takes the id the LiveView replies to draw:created with (#131)', () => {
  const U = 'f3b1c2d4-0000-4000-8000-0000000000aa';
  /** What the LiveView stores and gives back: the shape draw:created delivered, under its own id. */
  const stored = (id: unknown) => ({ ...polygonShape(U), id });
  const square = { type: 'Polygon', coordinates: [[[5, 5], [6, 5], [6, 6], [5, 5]]] };

  /** What Terra Draw holds, by id. */
  const held = () => Object.fromEntries([...terraDraw().store].map(([id, feature]) => [String(id), feature]));
  const addedIds = () => terraDraw().added.flat().map((feature) => feature.id);

  /** A pushEvent that records each push and answers the oldest, as LiveView 1.1+ does: its re-render (`patch`) first, then the reply. */
  function liveView() {
    const pushes: [string, any][] = [];
    const pending: ((reply?: unknown) => void)[] = [];
    return {
      pushes,
      pushEvent: (event: unknown, payload: unknown) => {
        pushes.push([event as string, payload]);
        return new Promise((resolve) => pending.push(resolve));
      },
      async answer(reply?: unknown, patch?: () => void) {
        patch?.();
        pending.shift()!(reply);
        await flush();
      }
    };
  }

  async function drawOne(features: unknown[] = []) {
    registerMap();
    const server = liveView();
    const mounted = await mountDraw({ mode: 'polygon' }, { features, pushEvent: server.pushEvent });
    terraDraw().finishDrawing(drawnPolygon(U));
    expect(server.pushes.map(([event]) => event)).toEqual(['draw:created']);
    return { mounted, server };
  }

  it('renames the drawn shape to the integer id of the reply, which the features of the same re-render name: one shape, never two', async () => {
    const { mounted, server } = await drawOne();

    await server.answer({ id: 42 }, () => giveFeatures(mounted, [stored(42)]));

    expect(Object.keys(held())).toEqual(['42']);
    expect(held()['42'].geometry).toEqual(drawnPolygon(U).geometry);
    expect(addedIds().filter((id) => id === 42)).toHaveLength(1);
    expect(terraDraw().removed).toEqual([[U]]);
    expect(server.pushes).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('takes a string id too, and a reply whose re-render names it later', async () => {
    const { mounted, server } = await drawOne();

    await server.answer({ id: 'fence-7' });
    expect(Object.keys(held())).toEqual(['fence-7']);

    giveFeatures(mounted, [stored('fence-7')]);
    expect(Object.keys(held())).toEqual(['fence-7']);
    expect(addedIds().filter((id) => id === 'fence-7')).toHaveLength(1);
  });

  it('pushes the later edits and the deletion of the shape under its new id', async () => {
    const { mounted, server } = await drawOne();
    await server.answer({ id: 42 }, () => giveFeatures(mounted, [stored(42)]));

    terraDraw().finishEdit(42, square, 'dragFeature');
    terraDraw().deleteFeature(42);

    expect(server.pushes.slice(1).map(([event, { feature }]) => [event, feature.id])).toEqual([
      ['draw:updated', 42],
      ['draw:deleted', 42]
    ]);
  });

  it('keeps the generated id without a reply, as before: the features naming another id show it too', async () => {
    const { mounted, server } = await drawOne();

    await server.answer(undefined, () => giveFeatures(mounted, [stored(42)]));

    expect(Object.keys(held()).sort()).toEqual(['42', U]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps the generated id when the reply names no id, and says nothing', async () => {
    const { server } = await drawOne();

    await server.answer({ saved: true });

    expect(Object.keys(held())).toEqual([U]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('refuses an id another shape has, in one log line, and the drawn shape keeps its own', async () => {
    const { server } = await drawOne([{ ...stored(42), geometry: square }]);

    await server.answer({ id: 42 });

    expect(Object.keys(held()).sort()).toEqual(['42', U]);
    expect(held()['42'].geometry).toEqual(square);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(`cannot give the shape "${U}" the id 42`);
    expect(warn.mock.calls[0][0]).toContain('another shape has it');
  });

  it.each([[1.5], [''], [null], [{ key: 1 }]])(
    'refuses an id that is neither an integer nor a non-empty string (%j), in one log line',
    async (id) => {
      const { server } = await drawOne();

      await server.answer({ id });

      expect(Object.keys(held())).toEqual([U]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('an id is an integer or a non-empty string');
    }
  );

  it('holds back only shapes new to it, and only until the reply: other changes apply at once', async () => {
    const seven = { ...stored(7), geometry: square };
    const { mounted, server } = await drawOne([seven]);

    const movedSeven = { ...seven, geometry: { type: 'Polygon', coordinates: [[[8, 8], [9, 8], [9, 9], [8, 8]]] } };
    giveFeatures(mounted, [movedSeven, stored(8)]);
    expect(held()['7'].geometry).toEqual(movedSeven.geometry);
    expect(held()['8']).toBeUndefined();

    await server.answer(undefined);
    expect(held()['8']).toEqual(stored(8));
  });

  it('does not bring back a shape the user deleted before the reply', async () => {
    const { server } = await drawOne();
    terraDraw().deleteFeature(U);

    await server.answer({ id: 42 });

    expect(held()).toEqual({});
  });
});
