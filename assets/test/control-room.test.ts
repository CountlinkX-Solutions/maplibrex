/**
 * The controls of a map share its height (#177, #206, browser checks).
 *
 * Nothing in a corner is pushed out of the map. The controls of the two
 * corners of one side (top-left and bottom-left, top-right and
 * bottom-right) share the map's height: the controls of fixed size
 * (MapLibre's own, buttons, the layer switcher's button, the legend's title)
 * keep theirs, and the parts that scroll, a legend's list and the switcher's
 * open panel, take what is left, less MapLibre's 10px margin, each down to
 * its minimum (two rows of a list, three of a panel). Two of them on one
 * side split what is left evenly, and one that needs less than its share
 * gives the rest to the other. The room is measured after a patch, when
 * the switcher opens, when the map resizes and, on the next frame, when a
 * corner changes size; a focused entry is scrolled into view.
 *
 * jsdom lays nothing out: each test says where the map, its corners and the
 * scrolling parts are, and how tall their content is, as a browser would
 * measure them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import type { FakeMap } from './mocks/maplibre-gl';
import { useFrameClock } from './frame-clock';
import { type LiveViewHarness, renderLiveView, resetEnvironment } from './helpers';

const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore" class="maplibrex-map"></div>';

/** What `<.legend id="legend" map_id="map" position={position} title="Fleet" collapsible>` renders, with `count` items with layers. */
function legend(position: string, count = 12): string {
  const items = Array.from({ length: count }, (_, i) =>
    `<li class="maplibrex-legend-item"><button type="button" id="entry-${i}" class="maplibrex-legend-entry" aria-pressed="true" ` +
    `data-legend-layers="${attr([`layer-${i}`])}" data-legend-visible="true"><span class="maplibrex-legend-label">A long label ${i}</span></button></li>`
  ).join('');
  return (
    `<div id="legend" phx-hook="LegendHook" data-config="${attr({ id: 'legend', mapId: 'map', position, events: [] })}" style="display: none;">` +
    `<div id="legend-content" class="maplibrex-legend">` +
    `<h2 id="legend-title" class="maplibrex-legend-title"><button type="button" class="maplibrex-legend-toggle" aria-expanded="true" aria-controls="legend-items" data-legend-toggle><span>Fleet</span></button></h2>` +
    `<ul id="legend-items" class="maplibrex-legend-items" role="list" aria-labelledby="legend-title">${items}</ul>` +
    `</div></div>`
  );
}

/** What `<.layer_switcher id="layers" map_id="map" position={position}>` renders, with `count` overlays. */
function switcher(position: string, count = 12): string {
  const overlays = Array.from({ length: count }, (_, i) =>
    `<label id="option-${i}" class="maplibrex-layer-switcher-option"><input type="checkbox" id="overlay-${i}" data-layer-switcher-overlay="o${i}" ` +
    `data-layer-switcher-layers="${attr([`layer-${i}`])}" data-layer-switcher-visible="true" checked><span>Overlay ${i}</span></label>`
  ).join('');
  return (
    `<div id="layers" phx-hook="LayerSwitcherHook" data-config="${attr({ id: 'layers', mapId: 'map', position, remember: false, bases: [], events: [] })}" style="display: none;">` +
    `<div id="layers-content" class="maplibrex-layer-switcher" data-layer-switcher-open="false">` +
    `<button type="button" id="layers-button" class="maplibrex-layer-switcher-button" aria-expanded="false" aria-controls="layers-panel" aria-label="Layers" title="Layers" data-layer-switcher-button></button>` +
    `<div id="layers-panel" class="maplibrex-layer-switcher-panel" hidden>${overlays}</div>` +
    `</div></div>`
  );
}

const map = () => MapManager.get('map') as unknown as FakeMap;
const byId = (id: string) => document.getElementById(id)!;
const corner = (position: string) => (map().controlPositions as Record<string, HTMLElement>)[position];
const list = () => byId('legend-items');
const panel = () => byId('layers-panel');

/** Where `element` is on the screen, as the browser would measure it: from `top` to `bottom`, each read when asked. */
function at(element: Element, top: number | (() => number), bottom: number | (() => number)): void {
  const read = (value: number | (() => number)) => (typeof value === 'function' ? value() : value);
  vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => {
    const [t, b] = [read(top), read(bottom)];
    return { top: t, bottom: b, height: b - t, left: 0, right: 200, width: 200, x: 0, y: t, toJSON: () => ({}) } as DOMRect;
  });
}

/** How tall the content of `element` is, scrolled or not. */
function content(element: Element, height: number | (() => number)): void {
  Object.defineProperty(element, 'scrollHeight', {
    configurable: true,
    get: () => (typeof height === 'function' ? height() : height)
  });
}

/** The map's element: 600 px tall, at the top of the page, with its four corners empty unless a test places them. */
function mapAt(top = 0, bottom = 600): void {
  at(byId('map'), top, bottom);
  at(corner('top-left'), top, top);
  at(corner('top-right'), top, top);
  at(corner('bottom-left'), bottom, bottom);
  at(corner('bottom-right'), bottom, bottom);
}

/** The legend's list: from `top`, as tall as its content, `natural`, unless bounded. */
function listAt(top: number, natural: number): void {
  content(list(), natural);
  at(list(), top, () => top + Math.min(natural, parseFloat(list().style.maxHeight) || Infinity));
}

/** The switcher's panel: from `top`, as tall as its content, `natural`, unless bounded; nothing while closed. */
function panelAt(top: number, natural: number): void {
  content(panel(), () => (panel().hidden ? 0 : natural));
  at(panel(), top, () => (panel().hidden ? top : top + Math.min(natural, parseFloat(panel().style.maxHeight) || Infinity)));
}

const patch = (lv: LiveViewHarness, html: string) => lv.render(html);
/** How tall the legend's list and the switcher's panel are shown now, as stubbed. */
const shownList = () => list().getBoundingClientRect().height;
const shownPanel = () => panel().getBoundingClientRect().height;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetEnvironment();
});

describe('the controls of a map share its height (#177, #206)', () => {
  it("keeps the switcher's button in the map under a long legend in one corner: the legend's list takes what is left", () => {
    const page = MAP + legend('top-right') + switcher('top-right');
    const lv = renderLiveView(page);
    mapAt();
    // The legend from 10, its title 40 and its list of 560, then the switcher's button: the corner ends at 700.
    listAt(50, 560);
    at(corner('top-right'), 0, () => 140 + shownList());

    patch(lv, page);

    // 600 - 700 - 10 = 110 too much, taken from the list: 560 - 110.
    expect(list().style.maxHeight).toBe('450px');
  });

  it('splits what is left evenly between two scrolling parts of one corner, the one that needs less giving the rest', () => {
    const page = MAP + legend('top-left') + switcher('top-left');
    renderLiveView(page);
    mapAt();
    listAt(50, 400);
    panelAt(489, 150);
    // The legend (10 + 40 + 400), the switcher's button (10 + 29), then its panel of 150: 639.
    at(corner('top-left'), 0, () => 89 + shownList() + shownPanel());
    byId('layers-button').click();

    // 600 - 639 - 10 = 49 too much; 550 - 49 = 501 to share: 250 each, of which the panel needs 150.
    expect(panel().style.maxHeight).toBe('150px');
    expect(list().style.maxHeight).toBe('351px');
  });

  it('gives two scrolling parts that both need more than their share half each', () => {
    const page = MAP + legend('top-left') + switcher('top-left');
    renderLiveView(page);
    mapAt();
    listAt(50, 400);
    panelAt(489, 300);
    at(corner('top-left'), 0, () => 89 + shownList() + shownPanel());
    byId('layers-button').click();

    // 600 - 789 - 10 = 199 too much; 700 - 199 = 501: 250 each.
    expect(panel().style.maxHeight).toBe('250px');
    expect(list().style.maxHeight).toBe('250px');
  });

  it('stops a legend in a bottom corner where the controls of the top corner of its side end', () => {
    const page = MAP + legend('bottom-left');
    const lv = renderLiveView(page);
    mapAt();
    // MapLibre's navigation control and a button, top-left: down to 120.
    at(corner('top-left'), 0, 120);
    // The legend from the bottom: its list of 560 and its title, up to -50.
    listAt(-10, 560);
    at(corner('bottom-left'), () => 600 - 90 - shownList(), 600);

    patch(lv, page);

    // 600 - 120 - 650 - 10 = 180 too much.
    expect(list().style.maxHeight).toBe('380px');
  });

  it('leaves the other side of the map out of the share', () => {
    const page = MAP + legend('top-left');
    const lv = renderLiveView(page);
    mapAt();
    at(corner('top-right'), 0, 590);
    at(corner('bottom-right'), 10, 600);
    listAt(50, 400);
    at(corner('top-left'), 0, () => 50 + shownList());

    patch(lv, page);

    // 600 - 450 - 10 = 140 to spare on the left: the list may grow to 540.
    expect(list().style.maxHeight).toBe('540px');
  });

  it('measures the legend again when the switcher next to it opens and closes', () => {
    const page = MAP + legend('top-right') + switcher('top-right');
    const lv = renderLiveView(page);
    mapAt();
    listAt(50, 400);
    panelAt(489, 200);
    at(corner('top-right'), 0, () => 89 + shownList() + shownPanel());
    patch(lv, page);
    expect(list().style.maxHeight).toBe('501px');

    byId('layers-button').click();
    // 600 - 689 - 10 = 99 too much; 600 - 99 = 501: 250 each, of which the panel needs 200.
    expect(panel().style.maxHeight).toBe('200px');
    expect(list().style.maxHeight).toBe('301px');

    byId('layers-button').click();
    expect(list().style.maxHeight).toBe('501px');
  });

  it('keeps a scrolling part at its minimum when the fixed controls leave less', () => {
    const page = MAP + legend('top-left');
    const lv = renderLiveView(page);
    mapAt();
    at(corner('top-left'), 0, 1000);
    listAt(500, 400);

    patch(lv, page);

    expect(list().style.maxHeight).toBe('48px');
  });

  it('measures again when the map resizes', () => {
    renderLiveView(MAP + legend('top-left'));
    mapAt(0, 400);
    listAt(50, 560);
    at(corner('top-left'), 0, () => 50 + shownList());

    map().emit('resize', { type: 'resize' });

    // The corner holds the title (50) and the list: 400 - 50 - 10 = 340 for the list.
    expect(list().style.maxHeight).toBe('340px');
  });

  it('measures again, on the next frame, when a corner of its side changes size', () => {
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {}
        observe() {
          observers.push(this.callback);
        }
        disconnect() {}
      }
    );
    const clock = useFrameClock();
    renderLiveView(MAP + legend('top-left'));
    clock.frame(16);
    mapAt();
    listAt(50, 560);
    at(corner('top-left'), 0, 610);
    at(corner('bottom-left'), 450, 600);

    // A control came into the bottom-left corner.
    expect(observers.length).toBeGreaterThan(0);
    observers.forEach((callback) => callback());
    expect(list().style.maxHeight).toBe('');
    clock.frame(32);

    // 600 - 610 - 150 - 10 = 170 too much.
    expect(list().style.maxHeight).toBe('390px');
  });

  it('leaves the parts alone while the map is not laid out, and a collapsed legend out of the share', () => {
    const page = MAP + legend('top-left') + switcher('top-left');
    const lv = renderLiveView(page);
    at(byId('map'), 0, 0);
    patch(lv, page);
    expect(list().style.maxHeight).toBe('');

    mapAt();
    listAt(50, 400);
    panelAt(80, 300);
    document.querySelector<HTMLButtonElement>('[data-legend-toggle]')!.click();
    at(corner('top-left'), 0, () => 119 + shownPanel());
    byId('layers-button').click();

    // The legend's list is hidden: the panel takes all that is left, 600 - 419 - 10 + 300.
    expect(list().hidden).toBe(true);
    expect(panel().style.maxHeight).toBe('471px');
  });
});

describe('a focused entry is scrolled into view', () => {
  it("in the legend's list", () => {
    const page = MAP + legend('top-left');
    const lv = renderLiveView(page);
    mapAt();
    at(corner('top-left'), 0, 300);
    listAt(140, 150);
    patch(lv, page);
    at(byId('entry-11'), 310, 330);

    byId('entry-11').focus();

    // The list shows 140 to 290.
    expect(list().scrollTop).toBe(40);
  });

  it("in the switcher's panel, down and back up", () => {
    renderLiveView(MAP + switcher('top-left'));
    mapAt();
    at(corner('top-left'), 0, 590);
    panelAt(400, 190);
    byId('layers-button').click();
    at(byId('option-11'), 600, 620);

    byId('overlay-11').focus();
    expect(panel().scrollTop).toBe(30);

    at(byId('option-0'), 380, 400);
    byId('overlay-0').focus();
    expect(panel().scrollTop).toBe(10);
  });
});

describe('a press outside the open panel does what it was aimed at (#206)', () => {
  /**
   * A press as a browser makes it: `pointerdown` on `target`; if the layout
   * changed under the pointer before the press ended (the panel closed, a
   * part given another height), the press ends on `under`, which is then
   * under the pointer, and the click goes there; otherwise to `target`.
   */
  function press(target: HTMLElement, under: HTMLElement): void {
    const layout = () => JSON.stringify([panel().hidden, list().style.maxHeight, panel().style.maxHeight]);
    const before = layout();
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    const end = layout() === before ? target : under;
    end.dispatchEvent(new Event('pointerup', { bubbles: true }));
    end.click();
  }

  /** The legend bottom-left and the switcher top-left, its panel open: they share the left side. */
  function crowded(): void {
    renderLiveView(MAP + legend('bottom-left') + switcher('top-left'));
    mapAt();
    listAt(-10, 560);
    panelAt(49, 300);
    at(corner('top-left'), 0, () => 49 + shownPanel());
    at(corner('bottom-left'), () => 600 - 90 - shownList(), 600);
    byId('layers-button').click();
    expect(panel().hidden).toBe(false);
    expect(list().style.maxHeight).toBe('225px');
  }

  it('toggles the legend entry pressed, and closes the panel', () => {
    crowded();

    press(byId('entry-0'), list());

    expect(byId('entry-0').getAttribute('aria-pressed')).toBe('false');
    expect(panel().hidden).toBe(true);
  });

  it("collapses the legend whose title is pressed, and closes the panel", () => {
    crowded();
    const toggle = document.querySelector<HTMLButtonElement>('[data-legend-toggle]')!;

    press(toggle, byId('legend-content'));

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel().hidden).toBe(true);
  });

  it('keeps the panel open on a press inside it', () => {
    crowded();

    press(byId('overlay-3'), panel());

    expect(panel().hidden).toBe(false);
    expect((byId('overlay-3') as HTMLInputElement).checked).toBe(false);
  });
});

describe("a legend no wider than the map allows next to the controls of the other side (#177)", () => {
  /** Where `element` is, with its width: from `left` to `right`. */
  function box(element: Element, top: number, bottom: number, left: number, right: number): void {
    vi.spyOn(element, 'getBoundingClientRect').mockImplementation(
      () => ({ top, bottom, left, right, height: bottom - top, width: right - left, x: left, y: top, toJSON: () => ({}) }) as DOMRect
    );
  }

  /** A control of the application's in `position`, from `top` to `bottom`, `width` wide. */
  function other(position: string, top: number, bottom: number, width: number): HTMLElement {
    const control = document.createElement('div');
    control.className = 'maplibregl-ctrl';
    corner(position).appendChild(control);
    box(control, top, bottom, 375 - 10 - width, 375 - 10);
    return control;
  }

  const room = () => byId('legend-content').style.getPropertyValue('--maplibrex-legend-room');

  /** A phone: the map 375 wide and 600 tall, the legend bottom-left from 300 to 590. */
  function phone(position = 'bottom-left'): LiveViewHarness {
    const lv = renderLiveView(MAP + legend(position) + switcher('top-right'));
    mapAt();
    box(byId('map'), 0, 600, 0, 375);
    box(byId('legend-content'), 300, 590, 10, 250);
    listAt(340, 250);
    return lv;
  }

  const page = MAP + legend('bottom-left') + switcher('top-right');

  it('takes the width the map has beside a control of the other side next to it', () => {
    const lv = phone();
    other('bottom-right', 200, 590, 150);

    patch(lv, page);

    // 375 - 10 - 10 - (150 + 10): its edge, the gap, the other control and its edge.
    expect(room()).toBe('195px');
  });

  it('leaves out the controls of the other side above or below it', () => {
    const lv = phone();
    other('top-right', 10, 250, 150);

    patch(lv, page);

    expect(room()).toBe('355px');
  });

  it("counts a switcher's button beside it, and leaves out its open panel, drawn above the legend", () => {
    const lv = phone('top-left');
    box(byId('legend-content'), 10, 300, 10, 250);
    const control = byId('layers-content').closest('.maplibregl-ctrl')!;
    box(control, 10, 39, 336, 365);

    patch(lv, page.replace('bottom-left', 'top-left'));
    expect(room()).toBe('316px');

    box(control, 10, 300, 105, 365);
    byId('layers-button').click();
    expect(room()).toBe('355px');
  });

  it('stays at least 120px wide', () => {
    const lv = phone();
    other('bottom-right', 200, 590, 330);

    patch(lv, page);

    expect(room()).toBe('120px');
  });

  it('is left to its stylesheet while the map is not laid out', () => {
    const lv = phone();
    other('bottom-right', 200, 590, 150);
    patch(lv, page);
    box(byId('map'), 0, 0, 0, 0);

    patch(lv, page);

    expect(room()).toBe('');
  });
});
