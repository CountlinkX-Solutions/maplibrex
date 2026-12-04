/**
 * The toolbar of `<.draw toolbar>` (#175), with the real Terra Draw and its
 * MapLibre adapter, on the maplibre-gl stand-in.
 *
 * - It is a control on the map, in the corner `toolbar` names, built as
 *   MapLibre builds its own: a `maplibregl-ctrl-group` of `<button>`s, one
 *   for each mode of `modes`, in their order, and one that cancels the shape
 *   under way, each with an icon, an accessible name and a tooltip; the
 *   active mode's button is pressed, and the cancel button is disabled while
 *   no shape is under way.
 * - Without `mode`, the toolbar sets the mode in the browser, and says so
 *   with `draw:mode_changed`; with `mode`, the mode is the LiveView's: a
 *   button asks for its mode with `draw:mode_changed`, and the toolbar shows
 *   the mode the LiveView gives. A second press of the active mode's button
 *   asks for none. Either way, `events={:all}` pushes `draw:mode_changed`,
 *   as it does every event of the component (#202).
 * - A press while a shape is being dragged in the select mode does nothing:
 *   the drag ends first (#163).
 * - It follows `modes`, `toolbar` and its labels, and stays right through a
 *   style change and on a map rendered again; it goes with the component.
 *
 * The map is a plane: a pixel is a thousandth of a degree, as in
 * draw-terra-draw.test.ts.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { DrawHook } from '../js/maplibrex/hooks/draw-hook';
import { loadTerraDraw } from '../js/maplibrex/utils/terra-draw-lazy-loader';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const LABELS: Record<string, string> = {
  polygon: 'Draw a polygon',
  rectangle: 'Draw a rectangle',
  circle: 'Draw a circle',
  line: 'Draw a line',
  point: 'Draw a point',
  select: 'Select, move and delete shapes',
  cancel: 'Cancel the shape being drawn'
};

const MODES = ['polygon', 'circle', 'select'];
const EVENTS = ['draw:mode_changed', 'draw:started', 'draw:cancelled', 'draw:created', 'draw:updated'];

/** The config `<.draw toolbar="top-left">` renders, with `extra`; the toolbar sets the mode unless `extra.mode` is given. */
function config(extra: Record<string, unknown> = {}, toolbar: Record<string, unknown> = {}) {
  const modes = (extra.modes as string[]) ?? MODES;
  const labels = Object.fromEntries([...modes, 'cancel'].map((name) => [name, LABELS[name]]));
  return {
    id: 'geo',
    mapId: 'map',
    mode: null,
    modes,
    events: EVENTS,
    toolbar: { position: 'top-left', labels, setsMode: !('mode' in extra), ...toolbar },
    ...extra
  };
}

/** A registered map that projects as a plane. */
function mapForDrawing(): FakeMap {
  const map = registerMap();
  Object.assign(map, {
    project: ({ lng, lat }: { lng: number; lat: number }) => ({ x: lng * 1000, y: -lat * 1000 }),
    unproject: ({ x, y }: { x: number; y: number }) => ({ lng: x / 1000, lat: -y / 1000 })
  });
  return map;
}

function pointer(map: FakeMap, type: string, x: number, y: number): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
  map.getCanvas().dispatchEvent(event);
}

function click(map: FakeMap, x: number, y: number): void {
  pointer(map, 'pointerdown', x, y);
  pointer(map, 'pointerup', x, y);
}

/** A polygon drawn with clicks, closed on its first point. */
function drawPolygon(map: FakeMap): void {
  for (const [x, y] of [[0, 0], [100, 0], [100, 100], [0, 0]]) click(map, x, y);
}

/** Let what waits settle, then the next frame, which the adapter renders on. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => requestAnimationFrame(resolve));
}

async function mountDraw(extra: Record<string, unknown> = {}, toolbar: Record<string, unknown> = {}): Promise<MountedHook> {
  const mounted = mountHook(DrawHook, config(extra, toolbar));
  await settle();
  return mounted;
}

/** The toolbar on `map`, in the corner `position`, if any. */
const toolbarOf = (map: FakeMap, position = 'top-left') =>
  map.getContainer().querySelector<HTMLElement>(`.maplibregl-ctrl-${position} > .maplibrex-draw-toolbar`);

/** Each button of the toolbar on `map`: its label, whether it is pressed, and whether it is disabled. */
function buttons(map: FakeMap, position = 'top-left'): [string, string | null, boolean][] {
  return [...(toolbarOf(map, position)?.querySelectorAll('button') ?? [])].map((button) => [
    button.getAttribute('aria-label') ?? '',
    button.getAttribute('aria-pressed'),
    button.disabled
  ]);
}

/** Press the toolbar's button labelled `label`, as a click (or Enter or Space on it) does. */
function press(map: FakeMap, label: string): void {
  const button = [...(toolbarOf(map)?.querySelectorAll('button') ?? [])].find((b) => b.getAttribute('aria-label') === label);
  if (!button) throw new Error(`no button "${label}"`);
  button.click();
}

/** The events pushed, by name, with draw:mode_changed's mode. */
const told = (mounted: MountedHook) =>
  (mounted.hook.pushEvent.mock.calls as [string, any][]).map(([event, payload]) =>
    event === 'draw:mode_changed' ? `${event} ${payload.mode}` : event
  );

let error: ReturnType<typeof vi.spyOn>;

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

describe('<.draw toolbar> (#175)', () => {
  it('without toolbar, puts none on the map', async () => {
    const map = mapForDrawing();
    mountHook(DrawHook, { id: 'geo', mapId: 'map', mode: null, modes: MODES, events: EVENTS });
    await settle();

    expect(map.getContainer().querySelector('.maplibrex-draw-toolbar')).toBeNull();
  });

  it("is a control in its corner, built as MapLibre's: a button for each mode, in order, then cancel", async () => {
    const map = mapForDrawing();
    await mountDraw();

    const toolbar = toolbarOf(map)!;
    expect(toolbar.className).toBe('maplibregl-ctrl maplibregl-ctrl-group maplibrex-draw-toolbar');
    expect(buttons(map)).toEqual([
      ['Draw a polygon', 'false', false],
      ['Draw a circle', 'false', false],
      ['Select, move and delete shapes', 'false', false],
      ['Cancel the shape being drawn', null, true]
    ]);
    for (const button of toolbar.querySelectorAll('button')) {
      expect(button.type).toBe('button');
      expect(button.title).toBe(button.getAttribute('aria-label'));
      expect(button.tabIndex).toBe(0);
      const icon = button.querySelector('svg')!;
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(icon.getAttribute('focusable')).toBe('false');
    }
    expect(toolbar.querySelector('button')!.className).toBe('maplibrex-draw-polygon');
    expect(error).not.toHaveBeenCalled();
  });

  it('has an icon of its own for each mode and for cancel', async () => {
    const map = mapForDrawing();
    const all = ['polygon', 'rectangle', 'circle', 'line', 'point', 'select'];
    await mountDraw({ modes: all });

    const icons = [...toolbarOf(map)!.querySelectorAll('button svg')].map((svg) => svg.innerHTML);
    expect(icons).toHaveLength(7);
    expect(new Set(icons).size).toBe(7);
  });

  describe('without mode: the toolbar sets the mode, in the browser', () => {
    it('starts with no mode, as <.draw> without mode does', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw();

      drawPolygon(map);

      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['false', 'false', 'false', null]);
      expect(told(mounted)).toEqual([]);
    });

    it('a button sets its mode at once, shows it pressed, and pushes draw:mode_changed', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw();

      press(map, 'Draw a polygon');
      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['true', 'false', 'false', null]);
      expect(toolbarOf(map)!.querySelector('button')!.classList.contains('maplibregl-ctrl-active')).toBe(true);
      drawPolygon(map);

      expect(told(mounted)).toEqual(['draw:mode_changed polygon', 'draw:started', 'draw:created']);
      expect(mounted.hook.pushEvent.mock.calls[0][1]).toEqual({ draw_id: 'geo', mode: 'polygon' });
    });

    it('another button changes the mode, and a second press of the active one sets none', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw();

      press(map, 'Draw a polygon');
      press(map, 'Draw a circle');
      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['false', 'true', 'false', null]);
      press(map, 'Draw a circle');
      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['false', 'false', 'false', null]);
      drawPolygon(map);

      expect(told(mounted)).toEqual(['draw:mode_changed polygon', 'draw:mode_changed circle', 'draw:mode_changed null']);
    });

    it('with events={:all}, sets the mode and pushes draw:mode_changed, as every event (#202)', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ events: 'all' });

      press(map, 'Draw a polygon');
      drawPolygon(map);

      expect(told(mounted)).toEqual(['draw:mode_changed polygon', 'draw:started', 'draw:created']);
    });

    it('keeps its mode through a style change and on a map rendered again', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw();
      press(map, 'Draw a polygon');

      changeStyle(map as never, 'https://tiles.example.com/dark.json');
      map.respondToStyleRequest({ version: 8, sources: {}, layers: [{ id: 'water', type: 'background' }] });
      await settle();
      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['true', 'false', 'false', null]);
      drawPolygon(map);

      MapManager.unregister('map', map as never);
      map.remove();
      const next = mapForDrawing();
      await settle();
      expect(buttons(next).map(([, pressed]) => pressed)).toEqual(['true', 'false', 'false', null]);
      drawPolygon(next);

      expect(told(mounted).filter((event) => event === 'draw:created')).toHaveLength(2);
      expect(error).not.toHaveBeenCalled();
    });

    it('a new modes without the mode set sets none, and says so', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw();
      press(map, 'Draw a circle');

      mounted.update(config({ modes: ['polygon', 'select'] }));

      expect(buttons(map)).toEqual([
        ['Draw a polygon', 'false', false],
        ['Select, move and delete shapes', 'false', false],
        ['Cancel the shape being drawn', null, true]
      ]);
      expect(told(mounted)).toEqual(['draw:mode_changed circle', 'draw:mode_changed null']);
    });
  });

  describe('with mode: the mode is the LiveView\'s', () => {
    it('a button asks for its mode with draw:mode_changed, and changes nothing by itself', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'polygon' });

      press(map, 'Draw a circle');

      expect(told(mounted)).toEqual(['draw:mode_changed circle']);
      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['true', 'false', 'false', null]);
      drawPolygon(map);
      expect(told(mounted)).toEqual(['draw:mode_changed circle', 'draw:started', 'draw:created']);
    });

    it('with events={:all}, a button asks for its mode with draw:mode_changed (#202)', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'polygon', events: 'all' });

      press(map, 'Draw a circle');

      expect(told(mounted)).toEqual(['draw:mode_changed circle']);
      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['true', 'false', 'false', null]);
    });

    it('shows the mode the LiveView gives, and a press of its button asks for none', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'polygon' });

      mounted.update(config({ mode: 'circle' }));
      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['false', 'true', 'false', null]);
      press(map, 'Draw a circle');

      expect(told(mounted)).toEqual(['draw:mode_changed null']);
      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['false', 'true', 'false', null]);
    });
  });

  it('a mode given later makes the mode the LiveView\'s: the toolbar shows it, and forgets its own', async () => {
    const map = mapForDrawing();
    const mounted = await mountDraw();
    press(map, 'Draw a polygon');

    mounted.update(config({ mode: 'circle' }));
    expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['false', 'true', 'false', null]);
    mounted.update(config());

    expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['false', 'false', 'false', null]);
    drawPolygon(map);
    expect(told(mounted)).toEqual(['draw:mode_changed polygon']);
  });

  describe('the cancel button', () => {
    /** The toolbar's button labelled `label`. */
    const button = (map: FakeMap, label: string) =>
      [...toolbarOf(map)!.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label)!;

    it('pressed from the keyboard, gives the focus to the active mode\'s button as it is disabled', async () => {
      const map = mapForDrawing();
      await mountDraw();
      press(map, 'Draw a circle');
      click(map, 0, 0);

      const cancel = button(map, 'Cancel the shape being drawn');
      cancel.focus();
      cancel.click();

      expect(cancel.disabled).toBe(true);
      expect(document.activeElement).toBe(button(map, 'Draw a circle'));
    });

    it('disabled with the focus and no mode active, gives the focus to the first mode button', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'polygon' });
      click(map, 0, 0);
      const cancel = button(map, 'Cancel the shape being drawn');
      cancel.focus();

      mounted.update(config({ mode: null }));

      expect(cancel.disabled).toBe(true);
      expect(document.activeElement).toBe(button(map, 'Draw a polygon'));
    });

    it('disabled without the focus, leaves the focus where it is: a shape finished with the mouse', async () => {
      const map = mapForDrawing();
      const field = document.createElement('input');
      document.body.appendChild(field);
      await mountDraw();
      press(map, 'Draw a polygon');
      field.focus();

      drawPolygon(map);

      expect(button(map, 'Cancel the shape being drawn').disabled).toBe(true);
      expect(document.activeElement).toBe(field);
    });

    it('is enabled while a shape is under way, and gives it up as Escape does: draw:cancelled', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw();
      press(map, 'Draw a polygon');

      click(map, 0, 0);
      click(map, 100, 0);
      expect(buttons(map)[3]).toEqual(['Cancel the shape being drawn', null, false]);
      press(map, 'Cancel the shape being drawn');
      await settle();

      expect(buttons(map)[3]).toEqual(['Cancel the shape being drawn', null, true]);
      expect(map.getSource('geo-polygon')!.data.features).toEqual([]);
      expect(told(mounted)).toEqual(['draw:mode_changed polygon', 'draw:started', 'draw:cancelled']);
      // Still in the polygon mode.
      expect(buttons(map)[0][1]).toBe('true');
      drawPolygon(map);
      expect(told(mounted).slice(3)).toEqual(['draw:started', 'draw:created']);
    });

    it('is disabled again once the shape is finished', async () => {
      const map = mapForDrawing();
      await mountDraw();
      press(map, 'Draw a polygon');

      drawPolygon(map);

      expect(buttons(map)[3][2]).toBe(true);
    });
  });

  it('a press while a shape is being dragged in the select mode does nothing: the drag ends first (#163)', async () => {
    const map = mapForDrawing();
    const square = {
      type: 'Feature',
      id: 7,
      geometry: { type: 'Polygon', coordinates: [[[0.1, -0.1], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]] },
      properties: {}
    };
    const mounted = mountHook(DrawHook, config(), '', { attributes: { 'data-features': JSON.stringify([square]) } });
    await settle();
    press(map, 'Select, move and delete shapes');
    click(map, 200, 200);

    pointer(map, 'pointerdown', 100, 100);
    for (const dy of [10, 20, 30]) pointer(map, 'pointermove', 100, 100 - dy);
    press(map, 'Draw a polygon');
    expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['false', 'false', 'true', null]);
    pointer(map, 'pointerup', 100, 70);
    press(map, 'Draw a polygon');

    expect(told(mounted)).toEqual(['draw:mode_changed select', 'draw:updated', 'draw:mode_changed polygon']);
    expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['true', 'false', 'false', null]);
  });

  it('with mode, a press during such a drag asks for nothing either', async () => {
    const map = mapForDrawing();
    const square = {
      type: 'Feature',
      id: 7,
      geometry: { type: 'Polygon', coordinates: [[[0.1, -0.1], [0.3, -0.1], [0.3, -0.3], [0.1, -0.3], [0.1, -0.1]]] },
      properties: {}
    };
    const mounted = mountHook(DrawHook, config({ mode: 'select' }), '', {
      attributes: { 'data-features': JSON.stringify([square]) }
    });
    await settle();
    click(map, 200, 200);

    pointer(map, 'pointerdown', 100, 100);
    for (const dy of [10, 20, 30]) pointer(map, 'pointermove', 100, 100 - dy);
    press(map, 'Draw a polygon');
    pointer(map, 'pointerup', 100, 70);

    expect(told(mounted)).toEqual(['draw:updated']);
  });

  describe('follows the component', () => {
    it('a new modes: its buttons, in the new order', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw({ mode: 'polygon' });

      mounted.update(config({ mode: 'polygon', modes: ['select', 'line', 'polygon'] }));

      expect(buttons(map)).toEqual([
        ['Select, move and delete shapes', 'false', false],
        ['Draw a line', 'false', false],
        ['Draw a polygon', 'true', false],
        ['Cancel the shape being drawn', null, true]
      ]);
    });

    it('new labels, as a translation gives', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw();
      press(map, 'Draw a polygon');

      const labels = { polygon: 'Dibujar un polígono', circle: 'Dibujar un círculo', select: 'Seleccionar', cancel: 'Cancelar' };
      mounted.update({ ...config(), toolbar: { position: 'top-left', labels, setsMode: true } });

      expect(buttons(map)).toEqual([
        ['Dibujar un polígono', 'true', false],
        ['Dibujar un círculo', 'false', false],
        ['Seleccionar', 'false', false],
        ['Cancelar', null, true]
      ]);
      expect(toolbarOf(map)!.querySelector('button')!.title).toBe('Dibujar un polígono');
    });

    it('a new corner moves it, with its state; none removes it, and it comes back', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw();
      press(map, 'Draw a polygon');
      const toolbar = toolbarOf(map);

      mounted.update(config({}, { position: 'bottom-right' }));
      expect(toolbarOf(map)).toBeNull();
      expect(toolbarOf(map, 'bottom-right')).toBe(toolbar);
      expect(buttons(map, 'bottom-right')[0][1]).toBe('true');

      const { toolbar: _none, ...without } = config();
      mounted.update(without);
      expect(map.getContainer().querySelector('.maplibrex-draw-toolbar')).toBeNull();

      mounted.update(config());
      expect(buttons(map).map(([, pressed]) => pressed)).toEqual(['false', 'false', 'false', null]);
    });

    it('goes with the component', async () => {
      const map = mapForDrawing();
      const mounted = await mountDraw();

      mounted.destroy();

      expect(map.getContainer().querySelector('.maplibrex-draw-toolbar')).toBeNull();
    });
  });
});
