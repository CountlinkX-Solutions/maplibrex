/**
 * A tall control stays inside its map (#177, #206, browser check): the
 * legend's list of entries and the layer switcher's open panel take no more
 * height than the room left in the map, below them in a top corner and above
 * them in a bottom one, less MapLibre's 10px margin, and scroll inside; the
 * legend's title stays above its list. The room is measured when the panel
 * opens, after a LiveView patch, when the map resizes and when a control in
 * the same corner changes size, and a focused entry is scrolled into view.
 *
 * jsdom lays nothing out: each test says where the map and the control are
 * (`at`), as a browser would measure them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import type { FakeMap } from './mocks/maplibre-gl';
import { useFrameClock } from './frame-clock';
import { renderLiveView, resetEnvironment } from './helpers';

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

/** Where `element` is on the screen, as the browser would measure it: from `top` to `bottom`. */
function at(element: Element, top: number, bottom: number): void {
  vi.spyOn(element, 'getBoundingClientRect').mockImplementation(
    () => ({ top, bottom, height: bottom - top, left: 0, right: 200, width: 200, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
  );
}

/** The map's element: 600 px tall, at the top of the page. */
const mapAt = (top = 0, bottom = 600) => at(byId('map'), top, bottom);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetEnvironment();
});

describe('a long legend, in the room left in its map (#177)', () => {
  it('scrolls its list inside the room below it in a top corner, its title above the list', () => {
    const lv = renderLiveView(MAP + legend('top-left'));
    mapAt();
    // Under the navigation control and a button: the legend starts at 100, 600 tall, its list 560 of it.
    at(byId('legend-content'), 100, 700);
    at(byId('legend-items'), 140, 700);

    lv.render(MAP + legend('top-left'));

    // 600 - 100 - 10 = 490 for the legend; 490 - 40 for its title and padding.
    expect(byId('legend-items').style.maxHeight).toBe('450px');
    expect(byId('legend-title').contains(byId('legend-items'))).toBe(false);
  });

  it('scrolls its list inside the room above it in a bottom corner', () => {
    const lv = renderLiveView(MAP + legend('bottom-left'));
    mapAt();
    at(byId('legend-content'), -100, 590);
    at(byId('legend-items'), -60, 590);

    lv.render(MAP + legend('bottom-left'));

    // 590 - 0 - 10 = 580 for the legend; 580 - 40.
    expect(byId('legend-items').style.maxHeight).toBe('540px');
  });

  it('measures again when the map resizes', () => {
    renderLiveView(MAP + legend('top-left'));
    at(byId('legend-content'), 100, 700);
    at(byId('legend-items'), 140, 700);
    mapAt(0, 400);

    map().emit('resize', { type: 'resize' });

    expect(byId('legend-items').style.maxHeight).toBe('250px');
  });

  it('measures again, on the next frame, when a control of its corner changes size', () => {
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
    at(byId('legend-content'), 200, 800);
    at(byId('legend-items'), 240, 800);

    // The switcher above it opened its panel: the corner grew.
    observers.forEach((callback) => callback());
    expect(byId('legend-items').style.maxHeight).not.toBe('350px');
    clock.frame(32);

    expect(byId('legend-items').style.maxHeight).toBe('350px');
  });

  it('leaves its list alone while the map is not laid out, and while it is collapsed', () => {
    const lv = renderLiveView(MAP + legend('top-left'));
    at(byId('map'), 0, 0);
    lv.render(MAP + legend('top-left'));
    expect(byId('legend-items').style.maxHeight).toBe('');

    mapAt();
    at(byId('legend-content'), 100, 700);
    at(byId('legend-items'), 140, 700);
    document.querySelector<HTMLButtonElement>('[data-legend-toggle]')!.click();
    expect(byId('legend-items').hidden).toBe(true);
    expect(byId('legend-items').style.maxHeight).toBe('');
  });

  it('scrolls a focused entry into view', () => {
    const lv = renderLiveView(MAP + legend('top-left'));
    mapAt();
    at(byId('legend-content'), 100, 300);
    at(byId('legend-items'), 140, 290);
    lv.render(MAP + legend('top-left'));
    at(byId('entry-11'), 310, 330);

    byId('entry-11').focus();

    expect(byId('legend-items').scrollTop).toBe(40);
  });
});

describe("the layer switcher's panel, in the room left in its map (#206)", () => {
  const open = () => byId('layers-button').click();

  it('opens no taller than the room below it in a top corner, and scrolls inside', () => {
    renderLiveView(MAP + switcher('top-left'));
    mapAt();
    // Under the navigation control, a button and the legend, its button at 371, the panel from 400.
    at(byId('layers-panel'), 400, 632);

    open();

    expect(byId('layers-panel').style.maxHeight).toBe('190px');
  });

  it('opens no taller than the room above it in a bottom corner', () => {
    renderLiveView(MAP + switcher('bottom-right'));
    mapAt();
    at(byId('layers-panel'), 100, 551);

    open();

    expect(byId('layers-panel').style.maxHeight).toBe('541px');
  });

  it('keeps room for a few options in a map with almost none left', () => {
    renderLiveView(MAP + switcher('top-left'));
    mapAt();
    at(byId('layers-panel'), 580, 812);

    open();

    expect(byId('layers-panel').style.maxHeight).toBe('64px');
  });

  it('measures again when the map resizes while it is open, and after a LiveView patch', () => {
    const lv = renderLiveView(MAP + switcher('top-left'));
    mapAt();
    at(byId('layers-panel'), 400, 632);
    open();

    mapAt(0, 500);
    map().emit('resize', { type: 'resize' });
    expect(byId('layers-panel').style.maxHeight).toBe('90px');

    mapAt(0, 550);
    lv.render(MAP + switcher('top-left', 13));
    expect(byId('layers-panel').style.maxHeight).toBe('140px');
  });

  it('scrolls an option focused from the keyboard into view, down and back up', () => {
    renderLiveView(MAP + switcher('top-left'));
    mapAt();
    at(byId('layers-panel'), 400, 590);
    open();
    at(byId('option-11'), 600, 620);

    byId('overlay-11').focus();
    expect(byId('layers-panel').scrollTop).toBe(30);

    at(byId('option-0'), 380, 400);
    byId('overlay-0').focus();
    expect(byId('layers-panel').scrollTop).toBe(10);
  });
});
