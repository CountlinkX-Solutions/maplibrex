/**
 * `<.draw>` with the real Terra Draw and its MapLibre adapter (#121), on the
 * maplibre-gl stand-in: pointer events on the map's canvas draw, select and
 * delete shapes as a user would, and what reaches the LiveView is what
 * Terra Draw drew. Terra Draw takes the modes MaplibreX sets up
 * (draw/modes.ts) and, after a style change, the shapes it gives back
 * (draw/shapes.ts).
 *
 * The map is a plane here: a pixel is a thousandth of a degree, from [0, 0]
 * at the canvas's top left corner, with latitude growing upwards.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { DrawHook } from '../js/maplibrex/hooks/draw-hook';
import { loadTerraDraw } from '../js/maplibrex/utils/terra-draw-lazy-loader';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const ALL_MODES = ['polygon', 'rectangle', 'circle', 'line', 'point', 'select'];

/** A registered map that projects as the plane of the module comment. */
function mapForDrawing(): FakeMap {
  const map = registerMap();
  Object.assign(map, {
    project: ({ lng, lat }: { lng: number; lat: number }) => ({ x: lng * 1000, y: -lat * 1000 }),
    unproject: ({ x, y }: { x: number; y: number }) => ({ lng: x / 1000, lat: -y / 1000 })
  });
  return map;
}

/** A pointer event of the primary mouse button at (x, y) of the canvas. */
function pointer(map: FakeMap, type: string, x: number, y: number): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
  map.getCanvas().dispatchEvent(event);
}

function click(map: FakeMap, x: number, y: number): void {
  pointer(map, 'pointerdown', x, y);
  pointer(map, 'pointerup', x, y);
}

function key(map: FakeMap, name: string): void {
  map.getCanvas().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  map.getCanvas().dispatchEvent(new KeyboardEvent('keyup', { key: name, bubbles: true }));
}

/**
 * Let what waits for Terra Draw's import (loaded before the tests) settle,
 * then let the next frame run: the adapter renders on
 * `requestAnimationFrame`, and frame callbacks run in the order they were
 * asked for, so its render runs first.
 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

async function mountDraw(extra: Record<string, unknown> = {}, features?: unknown[]): Promise<MountedHook> {
  const attributes = features ? { 'data-features': JSON.stringify(features) } : undefined;
  const mounted = mountHook(DrawHook, { id: 'geo', mapId: 'map', mode: null, modes: ALL_MODES, ...extra }, '', { attributes });
  await settle();
  return mounted;
}

/** The features of the source `<id>-<kind>` Terra Draw draws with, by id, as the map has them. */
function drawn(map: FakeMap, kind: 'polygon' | 'linestring' | 'point'): Record<string, any> {
  const features: any[] = map.getSource(`geo-${kind}`)!.data.features;
  return Object.fromEntries(features.filter((feature) => !feature.properties.selectionPoint).map((feature) => [String(feature.id), feature]));
}

/** The pushes the component made, as [event, payload]. */
const pushes = (mounted: MountedHook): [string, any][] => mounted.hook.pushEvent.mock.calls;

let error: ReturnType<typeof vi.spyOn>;

// Imported once, before the tests: the first import takes as long as it takes.
beforeAll(async () => {
  await loadTerraDraw();
});

beforeEach(() => {
  resetEnvironment();
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('<.draw> with Terra Draw (#121)', () => {
  it('adds its sources and layers, under its id, and takes them off when it goes', async () => {
    const map = mapForDrawing();
    const mounted = await mountDraw();

    expect(map.getSource('geo-polygon')).toBeDefined();
    expect(map.getSource('geo-linestring')).toBeDefined();
    expect(map.getSource('geo-point')).toBeDefined();
    expect(map.getLayersOrder()).toEqual([
      'geo-polygon',
      'geo-polygon-outline',
      'geo-linestring',
      'geo-point',
      'geo-point-marker'
    ]);

    mounted.destroy();

    expect(map.getLayersOrder()).toEqual([]);
    expect(map.getSource('geo-polygon')).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('a click in the point mode pushes draw:created with the point', async () => {
    const map = mapForDrawing();
    const mounted = await mountDraw({ mode: 'point' });

    click(map, 100, 200);

    expect(pushes(mounted)).toEqual([
      [
        'draw:created',
        {
          draw_id: 'geo',
          feature: {
            type: 'Feature',
            id: expect.any(String),
            geometry: { type: 'Point', coordinates: [0.1, -0.2] },
            properties: { mode: 'point' }
          }
        }
      ]
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  it('a polygon drawn with clicks, closed on its first point, pushes draw:created with the polygon', async () => {
    const map = mapForDrawing();
    const mounted = await mountDraw({ mode: 'polygon' });

    click(map, 0, 0);
    click(map, 100, 0);
    click(map, 100, 100);
    click(map, 0, 0);

    // events={:all}: its first point pushed draw:started (#176, #202).
    expect(pushes(mounted).map(([event]) => event)).toEqual(['draw:started', 'draw:created']);
    const [, [, { feature }]] = pushes(mounted);
    expect(feature.properties).toEqual({ mode: 'polygon' });
    expect(feature.geometry.type).toBe('Polygon');
    expect(feature.geometry.coordinates[0]).toHaveLength(4);
  });

  it('a circle, drawn with a click, a move and a click, pushes its centre and radius', async () => {
    const map = mapForDrawing();
    const mounted = await mountDraw({ mode: 'circle' });

    click(map, 0, 0);
    pointer(map, 'pointermove', 50, 0);
    pointer(map, 'pointermove', 100, 0);
    click(map, 100, 0);

    const created = pushes(mounted).filter(([event]) => event === 'draw:created');
    expect(created).toHaveLength(1);
    const { properties } = created[0][1].feature;
    expect(Object.keys(properties).sort()).toEqual(['center', 'mode', 'radius']);
    expect(properties.mode).toBe('circle');
    expect(properties.center[0]).toBeCloseTo(0, 6);
    expect(properties.center[1]).toBeCloseTo(0, 6);
    // 0.1 degree of longitude at the equator, on Terra Draw's sphere.
    expect(properties.radius).toBeGreaterThan(11_000);
    expect(properties.radius).toBeLessThan(11_200);
  });

  it('in the select mode, a selected shape deleted with the Delete key pushes draw:deleted', async () => {
    const map = mapForDrawing();
    const mounted = await mountDraw({ mode: 'point' });
    click(map, 100, 200);
    const [[, { feature }]] = pushes(mounted);

    mounted.update({ id: 'geo', mapId: 'map', mode: 'select', modes: ALL_MODES, events: 'all' });
    click(map, 100, 200);
    key(map, 'Delete');

    expect(pushes(mounted).slice(1)).toEqual([['draw:deleted', { draw_id: 'geo', feature }]]);
  });

  it('dragging a point in the select mode pushes draw:updated once, when the drag ends', async () => {
    const map = mapForDrawing();
    const mounted = await mountDraw({ mode: 'point' });
    click(map, 100, 200);

    mounted.update({ id: 'geo', mapId: 'map', mode: 'select', modes: ALL_MODES, events: 'all' });
    click(map, 100, 200);
    pointer(map, 'pointerdown', 100, 200);
    for (const x of [110, 120, 130, 140, 150]) pointer(map, 'pointermove', x, 200);
    pointer(map, 'pointerup', 150, 200);

    const updated = pushes(mounted).filter(([event]) => event === 'draw:updated');
    expect(updated).toHaveLength(1);
    expect(updated[0][1].feature.geometry.coordinates).toEqual([0.15, -0.2]);
  });

  describe('a vertex added at the midpoint of an edge, in the select mode', () => {
    // A square from (100, 100) to (300, 300) on the canvas, and a line from (100, 400) to (300, 400).
    const square = {
      type: 'Feature',
      id: 7,
      geometry: { type: 'Polygon', coordinates: [[[0.1, -0.1], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]] },
      properties: {}
    };
    const route = {
      type: 'Feature',
      id: 'route',
      geometry: { type: 'LineString', coordinates: [[0.1, -0.4], [0.3, -0.4]] },
      properties: {}
    };

    /** The user presses at (x, y), drags the pointer up to (x, y - 50) and lets go. */
    function dragUp(map: FakeMap, x: number, y: number): void {
      pointer(map, 'pointerdown', x, y);
      for (const dy of [10, 20, 30, 40, 50]) pointer(map, 'pointermove', x, y - dy);
      pointer(map, 'pointerup', x, y - 50);
    }

    // Each shape: where a click selects it, the midpoint of its first edge, and its coordinates once that midpoint is dragged up 50 pixels.
    it.each([
      ['polygon', square, [200, 200], [200, 100], [[[0.1, -0.1], [0.2, -0.05], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]]],
      ['line', route, [150, 400], [200, 400], [[0.1, -0.4], [0.2, -0.35], [0.3, -0.4]]]
    ])('dragging the midpoint of an edge of a %s adds a vertex and moves it: draw:updated once, when the drag ends (#155)', async (_kind, feature, [x, y], [midX, midY], coordinates) => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'select', events: 'all' }, [feature]);
      click(map, x, y);

      dragUp(map, midX, midY);
      await settle();

      // Not a second time for the vertex added as the drag started (#156).
      expect(pushes(mounted)).toEqual([
        ['draw:updated', { draw_id: 'geo', feature: expect.objectContaining({ id: feature.id, geometry: { type: feature.geometry.type, coordinates } }) }]
      ]);
      expect(error).not.toHaveBeenCalled();
    });

    // Each shape: where a click selects it, the midpoint of its first edge, and its coordinates once that midpoint is clicked.
    it.each([
      ['polygon', square, [200, 200], [200, 100], [[[0.1, -0.1], [0.2, -0.1], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]]],
      ['line', route, [150, 400], [200, 400], [[0.1, -0.4], [0.2, -0.4], [0.3, -0.4]]]
    ])('a click on the midpoint of an edge of a %s adds a vertex there, and pushes draw:updated with it (#156)', async (_kind, feature, [x, y], [midX, midY], coordinates) => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'select', events: 'all' }, [feature]);
      click(map, x, y);

      click(map, midX, midY);
      await settle();

      expect(pushes(mounted)).toEqual([
        ['draw:updated', { draw_id: 'geo', feature: expect.objectContaining({ id: feature.id, geometry: { type: feature.geometry.type, coordinates } }) }]
      ]);
      expect(error).not.toHaveBeenCalled();
    });
  });

  describe('an edit under way in the select mode when the mode changes (#161)', () => {
    // A square from (100, 100) to (300, 300) on the canvas.
    const square = {
      type: 'Feature',
      id: 7,
      geometry: { type: 'Polygon', coordinates: [[[0.1, -0.1], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]] },
      properties: {}
    };

    const setMode = (mounted: MountedHook, mode: string) =>
      mounted.update({ id: 'geo', mapId: 'map', mode, modes: ALL_MODES, events: 'all' });

    // Each: where the drag starts, and the square's coordinates once the pointer is 30 pixels up from there.
    it.each([
      ['a corner', [100, 100], [[[0.1, -0.07], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.07]]]],
      ['the midpoint of an edge, which adds a vertex', [200, 100], [[[0.1, -0.1], [0.2, -0.07], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]]]
    ])('the drag of %s, given up by Terra Draw, pushes draw:updated once, with the shape it keeps', async (_what, [x, y], coordinates) => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'select', events: 'all' }, [square]);
      click(map, 200, 200);

      pointer(map, 'pointerdown', x, y);
      for (const dy of [10, 20, 30]) pointer(map, 'pointermove', x, y - dy);
      setMode(mounted, 'polygon');
      pointer(map, 'pointerup', x, y - 30);
      await settle();

      expect(pushes(mounted)).toEqual([
        ['draw:updated', { draw_id: 'geo', feature: expect.objectContaining({ id: 7, geometry: { type: 'Polygon', coordinates } }) }]
      ]);
      expect(drawn(map, 'polygon')['7'].geometry.coordinates).toEqual(coordinates);
      expect(error).not.toHaveBeenCalled();
    });

    it('pushes nothing when the shape is as it was: only selected, or a corner dragged back where it was', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'select', events: 'all' }, [square]);
      click(map, 200, 200);
      setMode(mounted, 'polygon');
      setMode(mounted, 'select');
      click(map, 200, 200);

      // Terra Draw skips every fifth move of a drag: four moves, the last one back to the start.
      pointer(map, 'pointerdown', 100, 100);
      for (const dy of [10, 20, 10, 0]) pointer(map, 'pointermove', 100, 100 - dy);
      setMode(mounted, 'polygon');
      pointer(map, 'pointerup', 100, 100);
      await settle();

      expect(pushes(mounted)).toEqual([]);
      expect(drawn(map, 'polygon')['7'].geometry).toEqual(square.geometry);
      expect(error).not.toHaveBeenCalled();
    });

    // Terra Draw's select mode, stopped by the mode change, keeps the drag: the release goes to the new mode (#163).
    describe('the next drag in the select mode starts afresh (#163)', () => {
      /** The square once its first corner is dragged 30 pixels up. */
      const cornerUp = [[[0.1, -0.07], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.07]]];
      /** The square moved 30 pixels up. */
      const squareUp = [[[0.1, -0.07], [0.3, -0.07], [0.3, -0.27], [0.1, -0.27], [0.1, -0.07]]];

      /** `rings`, to the micro-degree: Terra Draw moves a whole shape in Web Mercator. */
      const near = (rings: number[][][]) => rings.map((ring) => ring.map((position) => position.map((n) => expect.closeTo(n, 6))));

      /** The user presses at (x, y), drags the pointer to (x + dx, y) in five moves, and lets go. */
      function dragRight(map: FakeMap, x: number, y: number, dx: number): void {
        pointer(map, 'pointerdown', x, y);
        for (const step of [1, 2, 3, 4, 5]) pointer(map, 'pointermove', x + (dx * step) / 5, y);
        pointer(map, 'pointerup', x + dx, y);
      }

      it('after a corner: dragging the shape moves the shape, not that corner', async () => {
        const map = mapForDrawing();
        const mounted = await mountDraw({ mode: 'select', events: 'all' }, [square]);
        click(map, 200, 200);
        pointer(map, 'pointerdown', 100, 100);
        for (const dy of [10, 20, 30]) pointer(map, 'pointermove', 100, 100 - dy);
        setMode(mounted, 'polygon');
        pointer(map, 'pointerup', 100, 70);

        setMode(mounted, 'select');
        click(map, 200, 200);
        // The drag starts at the first move, 10 pixels on: the shape follows the pointer from there.
        dragRight(map, 200, 200, 50);
        await settle();

        const moved = near([[[0.14, -0.07], [0.34, -0.1], [0.34, -0.3], [0.14, -0.3], [0.14, -0.07]]]);
        expect(pushes(mounted)).toEqual([
          ['draw:updated', { draw_id: 'geo', feature: expect.objectContaining({ id: 7, geometry: { type: 'Polygon', coordinates: cornerUp } }) }],
          ['draw:updated', { draw_id: 'geo', feature: expect.objectContaining({ id: 7, geometry: { type: 'Polygon', coordinates: moved } }) }]
        ]);
        expect(drawn(map, 'polygon')['7'].geometry.coordinates).toEqual(moved);
        expect(error).not.toHaveBeenCalled();
      });

      it('after the shape: a drag away from it leaves it where it is', async () => {
        const map = mapForDrawing();
        const mounted = await mountDraw({ mode: 'select', events: 'all' }, [square]);
        click(map, 200, 200);
        pointer(map, 'pointerdown', 200, 200);
        for (const dy of [10, 20, 30, 40]) pointer(map, 'pointermove', 200, 200 - dy);
        setMode(mounted, 'polygon');
        pointer(map, 'pointerup', 200, 160);

        setMode(mounted, 'select');
        click(map, 200, 150);
        // Off the shape, which stays selected: the map pans, in a browser.
        dragRight(map, 500, 500, 50);
        await settle();

        expect(pushes(mounted)).toEqual([
          ['draw:updated', { draw_id: 'geo', feature: expect.objectContaining({ id: 7, geometry: { type: 'Polygon', coordinates: near(squareUp) } }) }]
        ]);
        expect(drawn(map, 'polygon')['7'].geometry.coordinates).toEqual(near(squareUp));
        expect(error).not.toHaveBeenCalled();
      });
    });
  });

  it('after a style change, Terra Draw takes the shapes back: a point drawn before can be selected and deleted', async () => {
    const map = mapForDrawing();
    const mounted = await mountDraw({ mode: 'point' });
    click(map, 100, 200);
    const [[, { feature }]] = pushes(mounted);

    changeStyle(map as never, 'https://tiles.example.com/dark.json');
    map.respondToStyleRequest({ version: 8, sources: {}, layers: [{ id: 'water', type: 'background' }] });
    await settle();
    expect(map.getLayersOrder()[0]).toBe('water');
    expect(map.getSource('geo-point')).toBeDefined();
    expect(map.getSource('geo-point')!.data.features).toEqual([
      expect.objectContaining({ id: feature.id, geometry: feature.geometry })
    ]);

    mounted.update({ id: 'geo', mapId: 'map', mode: 'select', modes: ALL_MODES, events: 'all' });
    click(map, 100, 200);
    key(map, 'Delete');

    expect(pushes(mounted).slice(1)).toEqual([['draw:deleted', { draw_id: 'geo', feature }]]);
    expect(error).not.toHaveBeenCalled();
  });

  // Terra Draw's adapter takes the map's dragging as it finds it, when created, for the map's own setting.
  describe('Terra Draw started again during a drag in the select mode, which holds the map still', () => {
    const square = {
      type: 'Feature',
      id: 7,
      geometry: { type: 'Polygon', coordinates: [[[0.1, -0.1], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]] },
      properties: {}
    };
    const config = (extra: Record<string, unknown> = {}) => ({ id: 'geo', mapId: 'map', mode: 'select', modes: ALL_MODES, events: 'all', ...extra });

    it.each([
      ['a style change', (_mounted: MountedHook, map: FakeMap) => {
        changeStyle(map as never, 'https://tiles.example.com/dark.json');
        map.respondToStyleRequest({ version: 8, sources: {}, layers: [{ id: 'water', type: 'background' }] });
      }],
      ['a change of modes', (mounted: MountedHook) => mounted.update(config({ modes: ['polygon', 'select'] }))],
      ['the select mode back before the release (#163)', (mounted: MountedHook) => {
        mounted.update(config({ mode: 'polygon' }));
        mounted.update(config());
      }]
    ])('after %s, gives the map its dragging back once the drag is over', async (_what, restart) => {
      const map = mapForDrawing();
      const mounted = await mountDraw(config(), [square]);
      click(map, 200, 200);
      pointer(map, 'pointerdown', 100, 100);
      for (const dy of [10, 20, 30]) pointer(map, 'pointermove', 100, 100 - dy);
      expect(map.dragPan.isEnabled()).toBe(false);

      restart(mounted, map);
      pointer(map, 'pointerup', 100, 70);
      await settle();

      expect(map.dragPan.isEnabled()).toBe(true);
      expect(map.dragRotate.isEnabled()).toBe(true);
      expect(error).not.toHaveBeenCalled();
    });
  });

  describe('features, the shapes the LiveView gives', () => {
    const point = { type: 'Feature', id: 42, geometry: { type: 'Point', coordinates: [0.1, -0.2] }, properties: {} };
    const depot = {
      type: 'Feature',
      id: 'depot',
      geometry: { type: 'Point', coordinates: [0.2, -0.1] },
      properties: { mode: 'circle', radius: 1000, name: 'Depot' }
    };

    it("shows them under the LiveView's ids, a circle given as its centre and radius among them", async () => {
      const map = mapForDrawing();
      await mountDraw({}, [point, depot]);

      expect(drawn(map, 'point')['42']).toMatchObject({ id: 42, geometry: point.geometry });
      const circle = drawn(map, 'polygon').depot;
      expect(circle.geometry.coordinates[0]).toHaveLength(65);
      expect(circle.properties).toMatchObject({ mode: 'circle', center: [0.2, -0.1], radius: 1000, name: 'Depot' });
      expect(error).not.toHaveBeenCalled();
    });

    it('pushes the edit of one with its id unchanged, an integer', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'select' }, [point]);

      click(map, 100, 200);
      pointer(map, 'pointerdown', 100, 200);
      for (const x of [110, 120, 130, 140, 150]) pointer(map, 'pointermove', x, 200);
      pointer(map, 'pointerup', 150, 200);

      const [[event, payload]] = pushes(mounted);
      expect(event).toBe('draw:updated');
      expect(payload.feature).toMatchObject({ id: 42, geometry: { type: 'Point', coordinates: [0.15, -0.2] } });
    });

    it("logs a feature Terra Draw cannot draw, with its id and Terra Draw's reason, and shows the others", async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const map = mapForDrawing();
      // Terra Draw draws no polygon of fewer than 4 positions.
      const sliver = {
        type: 'Feature',
        id: 'sliver',
        geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 1], [0, 0]]] },
        properties: { mode: 'polygon' }
      };

      await mountDraw({}, [sliver, point]);

      expect(warn).toHaveBeenCalledWith('[MaplibreX] <.draw id="geo"> cannot show 1 shape:', [
        expect.objectContaining({ id: 'sliver', valid: false, reason: expect.any(String) })
      ]);
      expect(Object.keys(drawn(map, 'point'))).toEqual(['42']);
    });

    describe('one being dragged when Terra Draw starts again (#164)', () => {
      // A square from (100, 100) to (300, 300) on the canvas, and the LiveView's own version of it, 100 pixels to the right.
      const square = {
        type: 'Feature',
        id: 7,
        geometry: { type: 'Polygon', coordinates: [[[0.1, -0.1], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]] },
        properties: {}
      };
      const stored = {
        ...square,
        geometry: { type: 'Polygon', coordinates: [[[0.2, -0.1], [0.4, -0.1], [0.4, -0.3], [0.2, -0.3], [0.2, -0.1]]] }
      };
      const config = (extra: Record<string, unknown> = {}) => ({ id: 'geo', mapId: 'map', mode: 'select', modes: ALL_MODES, events: 'all', ...extra });

      it.each([
        ['a style change', (_mounted: MountedHook, map: FakeMap) => {
          changeStyle(map as never, 'https://tiles.example.com/dark.json');
          map.respondToStyleRequest({ version: 8, sources: {}, layers: [{ id: 'water', type: 'background' }] });
        }],
        ['a change of modes', (mounted: MountedHook) => mounted.update(config({ modes: ['polygon', 'select'] }))]
      ])('after %s, shows it as features gave it during the drag, and pushes nothing', async (_what, restart) => {
        const map = mapForDrawing();
        const mounted = await mountDraw(config(), [square]);
        click(map, 200, 200);
        pointer(map, 'pointerdown', 100, 100);
        for (const dy of [10, 20, 30]) pointer(map, 'pointermove', 100, 100 - dy);

        mounted.update(config(), (el) => el.setAttribute('data-features', JSON.stringify([stored])));
        restart(mounted, map);
        pointer(map, 'pointerup', 100, 70);
        await settle();

        expect(drawn(map, 'polygon')['7'].geometry).toEqual(stored.geometry);
        expect(pushes(mounted)).toEqual([]);
        expect(error).not.toHaveBeenCalled();
      });
    });
  });

  describe('styles', () => {
    const square = {
      type: 'Feature',
      id: 7,
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [0.05, 0], [0.05, -0.05], [0, 0]]] },
      properties: {}
    };
    const depot = {
      type: 'Feature',
      id: 'depot',
      geometry: { type: 'Point', coordinates: [0.2, -0.1] },
      properties: { mode: 'circle', radius: 3000 }
    };
    const config = (extra: Record<string, unknown>) => ({ id: 'geo', mapId: 'map', mode: 'select', modes: ALL_MODES, events: 'all', ...extra });

    it('draws a polygon in the fill colour given, and in a new one as the attribute changes', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'select', styles: { fillColor: '#ff0000', fillOpacity: 0.5 } }, [square]);
      expect(drawn(map, 'polygon')['7'].properties).toMatchObject({ polygonFillColor: '#ff0000', polygonFillOpacity: 0.5 });

      mounted.update(config({ styles: { fillColor: '#00ff00' } }));
      await settle();

      expect(drawn(map, 'polygon')['7'].properties).toMatchObject({ polygonFillColor: '#00ff00', polygonFillOpacity: 0.3 });
    });

    it('shows four handles on a selected circle, and every handle of a selected polygon', async () => {
      const map = mapForDrawing();
      await mountDraw({ mode: 'select' }, [square, depot]);
      const handles = () =>
        (map.getSource('geo-point')!.data.features as any[]).filter((feature) => feature.properties.selectionPoint);
      const shown = () => handles().filter((feature) => feature.properties.pointWidth > 0);

      click(map, 200, 100);
      await settle();
      expect(handles()).toHaveLength(64);
      expect(shown()).toHaveLength(4);

      click(map, 40, 10);
      await settle();
      expect(handles()).toHaveLength(3);
      expect(shown()).toHaveLength(3);
    });
  });

  it('a drawn shape takes the integer id the LiveView replies with: one shape on the map, edited under that id (#131)', async () => {
    const map = mapForDrawing();
    const config = (mode: string) => ({ id: 'geo', mapId: 'map', mode, modes: ALL_MODES, events: 'all' });
    const pushed: [string, any][] = [];
    let mounted!: MountedHook;
    // As LiveView 1.1+ answers: the re-render first (the LiveView stored the shape as 42), then the reply.
    const pushEvent = (event: string, payload: any) => {
      pushed.push([event, payload]);
      if (event !== 'draw:created') return Promise.resolve(undefined);
      return Promise.resolve().then(() => {
        const stored = { ...payload.feature, id: 42 };
        mounted.update(config('point'), (el) => el.setAttribute('data-features', JSON.stringify([stored])));
        return { id: 42 };
      });
    };
    mounted = mountHook(DrawHook, config('point'), '', { pushEvent });
    await settle();

    click(map, 100, 200);
    await settle();

    expect(Object.keys(drawn(map, 'point'))).toEqual(['42']);
    expect(drawn(map, 'point')['42'].id).toBe(42);

    mounted.update(config('select'));
    click(map, 100, 200);
    pointer(map, 'pointerdown', 100, 200);
    for (const x of [110, 120, 130, 140, 150]) pointer(map, 'pointermove', x, 200);
    pointer(map, 'pointerup', 150, 200);
    await settle();

    expect(pushed.map(([event, { feature }]) => [event, feature.id])).toEqual([
      ['draw:created', expect.any(String)],
      ['draw:updated', 42]
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  /*
   * A shape under way (#176): Terra Draw adds it to its store, marked
   * `currentlyDrawing`, at its first point, and it ends with the `finish` of
   * a shape drawn, or taken out of the store unfinished. Each draw:started is
   * followed by exactly one draw:created or draw:cancelled.
   */
  describe('a shape under way: draw:started, then draw:created or draw:cancelled (#176)', () => {
    const EVENTS = ['draw:started', 'draw:cancelled', 'draw:created', 'draw:updated', 'draw:deleted'];
    const config = (extra: Record<string, unknown> = {}) => ({ id: 'geo', mapId: 'map', mode: null, modes: ALL_MODES, events: EVENTS, ...extra });

    /** The events pushed, with the payloads of draw:started and draw:cancelled, the others by name. */
    const told = (mounted: MountedHook) =>
      pushes(mounted).map(([event, payload]) => (event === 'draw:started' || event === 'draw:cancelled' ? [event, payload] : [event]));

    type Gesture = (map: FakeMap) => void;

    // Each drawing mode with a shape under way: its first point, and what finishes the shape from there.
    const MODES: [string, Gesture, Gesture][] = [
      ['polygon', (map) => click(map, 0, 0), (map) => [[100, 0], [100, 100], [0, 0]].forEach(([x, y]) => click(map, x, y))],
      ['line', (map) => click(map, 0, 0), (map) => {
        click(map, 100, 0);
        key(map, 'Enter');
      }],
      ['rectangle', (map) => click(map, 0, 0), (map) => {
        pointer(map, 'pointermove', 100, 100);
        click(map, 100, 100);
      }],
      ['circle', (map) => click(map, 0, 0), (map) => {
        pointer(map, 'pointermove', 50, 0);
        pointer(map, 'pointermove', 100, 0);
        click(map, 100, 0);
      }]
    ];

    // Each way a shape under way ends, other than finishing it.
    const ENDINGS: [string, (mounted: MountedHook, map: FakeMap, mode: string) => void][] = [
      ['Escape', (_mounted, map) => key(map, 'Escape')],
      ['a change of mode', (mounted) => mounted.update(config({ mode: 'select' }))],
      ['a style change', (_mounted, map) => {
        changeStyle(map as never, 'https://tiles.example.com/dark.json');
        map.respondToStyleRequest({ version: 8, sources: {}, layers: [{ id: 'water', type: 'background' }] });
      }],
      ['a change of modes', (mounted, _map, mode) => mounted.update(config({ mode, modes: [mode, 'select'] }))],
      ['its map removed', (_mounted, map) => map.remove()],
      ['the component removed', (mounted) => mounted.destroy()]
    ];

    describe.each(MODES)('in the %s mode', (mode, begin, finish) => {
      it('the first point pushes draw:started with the mode, and finishing the shape draw:created', async () => {
        const map = mapForDrawing();
        const mounted = await mountDraw(config({ mode }));

        begin(map);
        expect(told(mounted)).toEqual([['draw:started', { draw_id: 'geo', mode }]]);
        finish(map);
        await settle();

        expect(told(mounted)).toEqual([['draw:started', { draw_id: 'geo', mode }], ['draw:created']]);
        expect(pushes(mounted)[1][1].feature.properties.mode).toBe(mode);
        expect(error).not.toHaveBeenCalled();
      });

      it.each(ENDINGS)('a shape given up by %s pushes draw:cancelled with the mode, once', async (_how, end) => {
        const map = mapForDrawing();
        const mounted = await mountDraw(config({ mode }));
        begin(map);

        end(mounted, map, mode);
        await settle();

        expect(told(mounted)).toEqual([
          ['draw:started', { draw_id: 'geo', mode }],
          ['draw:cancelled', { draw_id: 'geo', mode }]
        ]);
        expect(error).not.toHaveBeenCalled();
      });
    });

    it('each shape started ends once: one given up, then one finished', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw(config({ mode: 'polygon' }));

      click(map, 0, 0);
      key(map, 'Escape');
      click(map, 0, 0);
      [[100, 0], [100, 100], [0, 0]].forEach(([x, y]) => click(map, x, y));
      mounted.update(config({ mode: 'select' }));
      await settle();

      expect(told(mounted)).toEqual([
        ['draw:started', { draw_id: 'geo', mode: 'polygon' }],
        ['draw:cancelled', { draw_id: 'geo', mode: 'polygon' }],
        ['draw:started', { draw_id: 'geo', mode: 'polygon' }],
        ['draw:created']
      ]);
    });

    it('a point, drawn with one click, pushes draw:created alone', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw(config({ mode: 'point' }));

      click(map, 100, 200);
      mounted.update(config({ mode: 'select' }));
      await settle();

      expect(told(mounted)).toEqual([['draw:created']]);
    });

    it('editing shapes in the select mode pushes neither: a drag, a vertex added, a deletion, a drag the mode changes during', async () => {
      const map = mapForDrawing();
      // A square from (100, 100) to (300, 300) on the canvas.
      const square = {
        type: 'Feature',
        id: 7,
        geometry: { type: 'Polygon', coordinates: [[[0.1, -0.1], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]] },
        properties: {}
      };
      const mounted = await mountDraw(config({ mode: 'select' }), [square]);

      click(map, 200, 200);
      pointer(map, 'pointerdown', 100, 100);
      for (const dy of [10, 20, 30]) pointer(map, 'pointermove', 100, 100 - dy);
      pointer(map, 'pointerup', 100, 70);
      click(map, 200, 100);
      pointer(map, 'pointerdown', 300, 200);
      for (const dx of [10, 20, 30]) pointer(map, 'pointermove', 300 + dx, 200);
      mounted.update(config({ mode: 'polygon' }));
      pointer(map, 'pointerup', 330, 200);
      mounted.update(config({ mode: 'select' }));
      click(map, 200, 200);
      key(map, 'Delete');
      await settle();

      expect(told(mounted).map(([event]) => event)).toEqual(['draw:updated', 'draw:updated', 'draw:updated', 'draw:deleted']);
    });

    it('a shape under way when the select mode comes back after a drag the mode changed during: draw:cancelled once (#163)', async () => {
      const map = mapForDrawing();
      const square = {
        type: 'Feature',
        id: 7,
        geometry: { type: 'Polygon', coordinates: [[[0.1, -0.1], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]] },
        properties: {}
      };
      const mounted = await mountDraw(config({ mode: 'select', events: ['draw:started', 'draw:cancelled'] }), [square]);
      click(map, 200, 200);
      pointer(map, 'pointerdown', 100, 100);
      for (const dy of [10, 20, 30]) pointer(map, 'pointermove', 100, 100 - dy);
      mounted.update(config({ mode: 'polygon', events: ['draw:started', 'draw:cancelled'] }));
      pointer(map, 'pointerup', 100, 70);

      click(map, 400, 400);
      mounted.update(config({ mode: 'select', events: ['draw:started', 'draw:cancelled'] }));
      await settle();

      expect(told(mounted)).toEqual([
        ['draw:started', { draw_id: 'geo', mode: 'polygon' }],
        ['draw:cancelled', { draw_id: 'geo', mode: 'polygon' }]
      ]);
    });

    /** A shape given up with Escape, one finished, and one under way when the mode changes. */
    const drawThree = (mounted: MountedHook, map: FakeMap, events: unknown) => {
      click(map, 0, 0);
      key(map, 'Escape');
      click(map, 0, 0);
      [[100, 0], [100, 100], [0, 0]].forEach(([x, y]) => click(map, x, y));
      click(map, 0, 0);
      mounted.update(config({ mode: 'select', events }));
    };

    it('with events={:all}, pushes both, as every event of the component (#202)', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw(config({ mode: 'polygon', events: 'all' }));

      drawThree(mounted, map, 'all');
      await settle();

      expect(told(mounted)).toEqual([
        ['draw:started', { draw_id: 'geo', mode: 'polygon' }],
        ['draw:cancelled', { draw_id: 'geo', mode: 'polygon' }],
        ['draw:started', { draw_id: 'geo', mode: 'polygon' }],
        ['draw:created'],
        ['draw:started', { draw_id: 'geo', mode: 'polygon' }],
        ['draw:cancelled', { draw_id: 'geo', mode: 'polygon' }]
      ]);
    });

    it.each([
      ['a list that names neither', ['draw:created', 'draw:updated', 'draw:deleted']],
      ['no events', []]
    ])('with %s, pushes neither, and nothing else changes', async (_what, events) => {
      const map = mapForDrawing();
      const mounted = await mountDraw(config({ mode: 'polygon', events }));

      drawThree(mounted, map, events);
      await settle();

      expect(told(mounted).map(([event]) => event)).toEqual(events.length === 0 ? [] : ['draw:created']);
    });
  });
});

