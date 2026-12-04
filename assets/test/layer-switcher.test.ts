/**
 * `<.layer_switcher>` (#206): a button on the map that opens a panel of
 * bases (one style of the map at a time) and overlays (layers to show or
 * hide, any number at a time), in a real LiveView with the real MapHook.
 *
 * - The panel opens and closes with the button, closes with Escape (the
 *   focus back on the button) and with a press outside, and keeps its
 *   state, and the focus inside it, through LiveView patches.
 * - Bases: the one shown as chosen is the one whose style the map was
 *   given; choosing one changes the map's style as `map:set_style` does.
 *   The choice stands while the LiveView gives the map the same `style`;
 *   a new one wins. A map rendered again gets the choice back.
 * - Overlays hold their layers in the record of the visibility the user
 *   chose (core/layer-visibility.ts), as a legend's items do: a legend and
 *   a switcher over the same layers stay in step. A group's heading turns
 *   the whole group off or on, and is mixed while its overlays differ.
 * - `remember` keeps the choice in `localStorage` and gives it back on the
 *   next visit; without storage it works, silently.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { type FakeMap, Map as MapLibreMap } from './mocks/maplibre-gl';
import { type LiveViewHarness, renderLiveView, resetEnvironment } from './helpers';

const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

const STREETS = 'https://example.com/streets.json';
const SATELLITE = 'https://example.com/satellite.json';
const DARK = { version: 8, name: 'dark', sources: {}, layers: [{ id: 'dark-background', type: 'background' }] };

/** What `<.map id="map" style={style} />` renders (lib/maplibrex/components/map.ex), as a `tag` element. */
function mapElement(style: unknown = STREETS, tag = 'div'): string {
  const config = { id: 'map', center: [0, 0], zoom: 2, style, events: [] };
  return `<${tag} id="map" phx-hook="MapHook" phx-update="ignore" data-config="${attr(config)}" class="maplibrex-map"></${tag}>`;
}

interface Base {
  label: string;
  style: unknown;
  key?: string;
}

interface Overlay {
  label: string;
  layers: string[];
  visible?: boolean;
  group?: string;
  key?: string;
}

interface Options {
  id?: string;
  open?: boolean;
  remember?: boolean;
  events?: string[] | 'all';
  label?: string;
}

const option = (input: string, label: string) =>
  `<label class="maplibrex-layer-switcher-option">${input}<span>${label}</span></label>`;

function overlayInput({ label, layers, visible = true, key = label }: Overlay): string {
  return option(
    `<input type="checkbox" data-layer-switcher-overlay="${key}" data-layer-switcher-layers="${attr(layers)}" ` +
      `data-layer-switcher-visible="${visible}"${visible ? ' checked' : ''}>`,
    label
  );
}

/** What `<.layer_switcher>` renders (lib/maplibrex/components/layer_switcher.ex) with `bases` and `overlays`. */
function switcher(bases: Base[], overlays: Overlay[], { id = 'layers', open = false, remember = false, events = [], label = 'Layers' }: Options = {}): string {
  const config = {
    id,
    mapId: 'map',
    position: 'top-right',
    remember,
    bases: bases.map(({ label, style, key = label }) => ({ key, style })),
    events
  };
  const baseInputs = bases.length
    ? `<fieldset class="maplibrex-layer-switcher-bases"><legend class="maplibrex-layer-switcher-heading">Base map</legend>` +
      bases
        .map(({ label, key = label }) =>
          option(`<input type="radio" name="${id}-base" value="${key}" data-layer-switcher-base="${key}">`, label)
        )
        .join('') +
      `</fieldset>`
    : '';
  const seen = new Set<string>();
  const sections = overlays
    .map((overlay) => {
      if (!overlay.group) return overlayInput(overlay);
      if (seen.has(overlay.group)) return '';
      seen.add(overlay.group);
      const members = overlays.filter((other) => other.group === overlay.group);
      const checked = members.every((member) => member.visible !== false);
      return (
        `<fieldset class="maplibrex-layer-switcher-group"><legend class="maplibrex-layer-switcher-heading">` +
        option(`<input type="checkbox" data-layer-switcher-group="${overlay.group}"${checked ? ' checked' : ''}>`, overlay.group) +
        `</legend>${members.map(overlayInput).join('')}</fieldset>`
      );
    })
    .join('');
  return (
    `<div id="${id}" phx-hook="LayerSwitcherHook" data-config="${attr(config)}" style="display: none;">` +
    `<div id="${id}-content" class="maplibrex-layer-switcher" data-layer-switcher-open="${open}">` +
    `<button type="button" id="${id}-button" class="maplibrex-layer-switcher-button" aria-expanded="${open}" aria-controls="${id}-panel" ` +
    `aria-label="${label}" title="${label}" data-layer-switcher-button><svg aria-hidden="true" focusable="false"></svg></button>` +
    `<div id="${id}-panel" class="maplibrex-layer-switcher-panel"${open ? '' : ' hidden'}>${baseInputs}${sections}</div>` +
    `</div></div>`
  );
}

/** What `<.background_layer id={id} map_id="map" layout={layout} />` renders. */
const layer = (id: string, layout: Record<string, unknown> = {}) =>
  `<div id="${id}" phx-hook="BackgroundLayerHook" data-config="${attr({ id, mapId: 'map', paint: {}, layout, events: [] })}" style="display: none;"></div>`;

const BASES: Base[] = [
  { label: 'Streets', style: STREETS },
  { label: 'Satellite', style: SATELLITE },
  { label: 'Dark', key: 'dark', style: DARK }
];
const OVERLAYS: Overlay[] = [
  { label: 'Zones', layers: ['zones', 'zone-outline'], group: 'Operation' },
  { label: 'Routes', layers: ['routes'], group: 'Operation' },
  { label: 'Traffic', layers: ['traffic'], visible: false }
];
const LAYERS = layer('zones') + layer('zone-outline') + layer('routes') + layer('traffic');

const map = () => MapManager.get('map') as unknown as FakeMap;
const content = (id = 'layers') => document.getElementById(`${id}-content`)!;
const button = (id = 'layers') => document.getElementById(`${id}-button`) as HTMLButtonElement;
const panel = (id = 'layers') => document.getElementById(`${id}-panel`)!;
const baseInput = (key: string) => content().querySelector<HTMLInputElement>(`[data-layer-switcher-base="${key}"]`)!;
const overlayInputOf = (key: string, id = 'layers') =>
  content(id).querySelector<HTMLInputElement>(`[data-layer-switcher-overlay="${key}"]`)!;
const groupInput = (group: string) => content().querySelector<HTMLInputElement>(`[data-layer-switcher-group="${group}"]`)!;
const checkedBase = () =>
  [...content().querySelectorAll<HTMLInputElement>('[data-layer-switcher-base]')].find((input) => input.checked)?.value;
const shown = (id: string) => map().getLayer(id)?.layout?.visibility ?? 'visible';

/** Choose `input` as the user does: a click, which checks it and fires `change`. */
const pick = (input: HTMLInputElement) => input.click();

const keydown = (target: Element, key: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

let errors: ReturnType<typeof vi.spyOn>;
let warnings: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    localStorage.clear();
  } catch {
    // Nothing kept.
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

function render(html: string, events?: LiveViewHarness): LiveViewHarness {
  return events ?? renderLiveView(html, { realMapHook: true });
}

describe('<.layer_switcher> on the map (#206)', () => {
  it("is a control in its corner, a group as MapLibre's own controls are, its panel closed", () => {
    render(mapElement() + switcher(BASES, OVERLAYS));

    const control = content().closest('.maplibregl-ctrl')!;
    expect(control.classList.contains('maplibregl-ctrl-group')).toBe(true);
    expect(control.parentElement).toBe(map().controlPositions['top-right']);
    expect(panel().hidden).toBe(true);
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('opens and closes its panel with its button', () => {
    render(mapElement() + switcher(BASES, OVERLAYS));

    button().click();
    expect(panel().hidden).toBe(false);
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(content().classList.contains('maplibrex-layer-switcher-open')).toBe(true);

    button().click();
    expect(panel().hidden).toBe(true);
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('closes with Escape, giving the focus back to the button', () => {
    render(mapElement() + switcher(BASES, OVERLAYS, { open: true }));
    overlayInputOf('Traffic').focus();

    keydown(overlayInputOf('Traffic'), 'Escape');

    expect(panel().hidden).toBe(true);
    expect(document.activeElement).toBe(button());
  });

  it('closes on a press outside it, once the press is done, and not on one inside', () => {
    render(mapElement() + switcher(BASES, OVERLAYS, { open: true }));
    const press = (target: Element) => {
      target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      target.dispatchEvent(new Event('pointerup', { bubbles: true }));
      (target as HTMLElement).click();
    };

    press(panel());
    expect(panel().hidden).toBe(false);

    map().getCanvas().dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(panel().hidden).toBe(false);
    press(map().getCanvas());
    expect(panel().hidden).toBe(true);
  });

  it('keeps the panel as the user left it, and the focus in it, through a LiveView patch', () => {
    const lv = render(mapElement() + LAYERS + switcher(BASES, OVERLAYS));
    button().click();
    overlayInputOf('Zones').focus();

    lv.render(mapElement() + LAYERS + switcher(BASES, [...OVERLAYS, { label: 'Depots', layers: ['depots'] }]));

    expect(panel().hidden).toBe(false);
    expect(document.activeElement).toBe(overlayInputOf('Zones'));
  });

  it('opens or closes as a new open from the LiveView says', () => {
    const lv = render(mapElement() + switcher(BASES, OVERLAYS));

    lv.render(mapElement() + switcher(BASES, OVERLAYS, { open: true }));
    expect(panel().hidden).toBe(false);

    button().click();
    lv.render(mapElement() + switcher(BASES, OVERLAYS, { open: true }));
    expect(panel().hidden).toBe(true);
  });
});

describe('<.layer_switcher> bases (#206)', () => {
  it("shows as chosen the base whose style the map was given, a URL or a style map, and none when none is", () => {
    render(mapElement(SATELLITE) + switcher(BASES, OVERLAYS));
    expect(checkedBase()).toBe('Satellite');
    resetEnvironment();

    render(mapElement(DARK) + switcher(BASES, OVERLAYS));
    expect(checkedBase()).toBe('dark');
    resetEnvironment();

    render(mapElement('https://example.com/other.json') + switcher(BASES, OVERLAYS));
    expect(checkedBase()).toBeUndefined();
  });

  it("changes the map's style as map:set_style does, and pushes layer_switcher:base_changed when asked", () => {
    const lv = render(mapElement() + switcher(BASES, OVERLAYS, { events: ['layer_switcher:base_changed'] }));

    pick(baseInput('Satellite'));
    expect(map().setStyle).toHaveBeenLastCalledWith(SATELLITE, expect.objectContaining({ transformStyle: expect.any(Function) }));
    expect(checkedBase()).toBe('Satellite');

    pick(baseInput('dark'));
    expect(map().setStyle).toHaveBeenLastCalledWith(DARK, expect.anything());

    expect(lv.pushes).toEqual([
      ['layer_switcher:base_changed', { switcher_id: 'layers', key: 'Satellite', style: SATELLITE }],
      ['layer_switcher:base_changed', { switcher_id: 'layers', key: 'dark' }]
    ]);
  });

  it("keeps the user's base while the LiveView gives the map the same style", () => {
    const lv = render(mapElement() + switcher(BASES, OVERLAYS));
    pick(baseInput('Satellite'));
    map().setStyle.mockClear();

    lv.render(mapElement() + switcher(BASES, OVERLAYS));

    expect(map().setStyle).not.toHaveBeenCalled();
    expect(checkedBase()).toBe('Satellite');
  });

  it('takes a new style from the LiveView in place of the choice, and shows the base it is, or none', () => {
    const lv = render(mapElement() + switcher(BASES, OVERLAYS));
    pick(baseInput('Satellite'));

    lv.render(mapElement(DARK) + switcher(BASES, OVERLAYS));
    expect(map().setStyle).toHaveBeenLastCalledWith(DARK, expect.anything());
    expect(checkedBase()).toBe('dark');

    lv.render(mapElement('https://example.com/other.json') + switcher(BASES, OVERLAYS));
    expect(checkedBase()).toBeUndefined();

    // The same style again: the user's next choice stands.
    pick(baseInput('Streets'));
    lv.render(mapElement('https://example.com/other.json') + switcher(BASES, OVERLAYS));
    expect(checkedBase()).toBe('Streets');
  });

  it('shows the base a map:set_style push from the server gives the map', () => {
    const lv = render(mapElement() + switcher(BASES, OVERLAYS));
    pick(baseInput('Satellite'));

    // What MapHook's dispatcher does with `push_event(socket, "map:set_style", %{style: ...})`.
    document.getElementById('map')!.dispatchEvent(new CustomEvent('maplibrex:set_style', { detail: { style: DARK } }));

    expect(checkedBase()).toBe('dark');
    expect(lv.pushes).toEqual([]);
  });

  it('puts the base the user chose back on a map rendered again', () => {
    const lv = render(mapElement() + switcher(BASES, OVERLAYS));
    pick(baseInput('Satellite'));

    lv.render(switcher(BASES, OVERLAYS));
    lv.render(mapElement() + switcher(BASES, OVERLAYS));

    expect(map().setStyle).toHaveBeenLastCalledWith(SATELLITE, expect.anything());
    expect(checkedBase()).toBe('Satellite');
  });

  it('waits for the style a map rendered again loads before putting the base back, so that MapLibre can diff it', () => {
    const lv = render(mapElement() + switcher(BASES, OVERLAYS));
    pick(baseInput('Satellite'));

    lv.render(switcher(BASES, OVERLAYS));
    MapLibreMap.deferStyleLoad = true;
    lv.render(mapElement() + switcher(BASES, OVERLAYS));
    expect(map().setStyle).not.toHaveBeenCalled();
    expect(checkedBase()).toBe('Satellite');

    map().finishStyleLoad();

    expect(map().setStyle).toHaveBeenLastCalledWith(SATELLITE, expect.anything());
    expect(checkedBase()).toBe('Satellite');
  });

  it('keeps the overlays as the user left them through a base change', () => {
    render(mapElement() + LAYERS + switcher(BASES, OVERLAYS));
    pick(overlayInputOf('Routes'));
    expect(shown('routes')).toBe('none');

    pick(baseInput('dark'));

    expect(map().getLayer('routes')).toBeDefined();
    expect(shown('routes')).toBe('none');
    expect(shown('zones')).toBe('visible');
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('<.layer_switcher> overlays (#206)', () => {
  it('hides and shows its layers, starting as visible says, and pushes layer_switcher:overlay_toggled when asked', () => {
    const lv = render(mapElement() + LAYERS + switcher(BASES, OVERLAYS, { events: 'all' }));
    expect(shown('traffic')).toBe('none');
    expect(overlayInputOf('Traffic').checked).toBe(false);

    pick(overlayInputOf('Traffic'));
    pick(overlayInputOf('Zones'));

    expect(shown('traffic')).toBe('visible');
    expect(shown('zones')).toBe('none');
    expect(shown('zone-outline')).toBe('none');
    expect(overlayInputOf('Zones').checked).toBe(false);
    expect(lv.pushes).toEqual([
      ['layer_switcher:overlay_toggled', { switcher_id: 'layers', key: 'Traffic', layers: ['traffic'], visible: true }],
      ['layer_switcher:overlay_toggled', { switcher_id: 'layers', key: 'Zones', layers: ['zones', 'zone-outline'], visible: false }]
    ]);
  });

  it("turns a whole group off and on with its heading, which is mixed while its overlays differ", () => {
    const lv = render(mapElement() + LAYERS + switcher(BASES, OVERLAYS, { events: ['layer_switcher:overlay_toggled'] }));
    expect(groupInput('Operation').checked).toBe(true);
    expect(groupInput('Operation').indeterminate).toBe(false);

    pick(overlayInputOf('Routes'));
    expect(groupInput('Operation').indeterminate).toBe(true);
    lv.pushes.splice(0);

    // Mixed: the heading turns the group on.
    pick(groupInput('Operation'));
    expect(shown('routes')).toBe('visible');
    expect(groupInput('Operation').checked).toBe(true);
    expect(groupInput('Operation').indeterminate).toBe(false);
    expect(lv.pushes).toEqual([
      ['layer_switcher:overlay_toggled', { switcher_id: 'layers', key: 'Routes', layers: ['routes'], visible: true }]
    ]);

    // All on: the heading turns the group off, one event for each overlay.
    pick(groupInput('Operation'));
    expect(shown('zones')).toBe('none');
    expect(shown('routes')).toBe('none');
    expect(groupInput('Operation').checked).toBe(false);
    expect(lv.pushes.map(([, payload]) => (payload as { key: string }).key)).toEqual(['Routes', 'Zones', 'Routes']);
    expect(shown('traffic')).toBe('none');
  });

  it('stays in step with a legend over the same layers', () => {
    const legend =
      `<div id="legend" phx-hook="LegendHook" data-config="${attr({ id: 'legend', mapId: 'map', position: 'bottom-left', events: [] })}" style="display: none;">` +
      `<div id="legend-content" class="maplibrex-legend"><ul id="legend-items" class="maplibrex-legend-items" role="list">` +
      `<li class="maplibrex-legend-item"><button type="button" class="maplibrex-legend-entry" aria-pressed="true" data-legend-layers="${attr(['routes'])}" data-legend-visible="true">` +
      `<span class="maplibrex-legend-label">Routes</span></button></li></ul></div></div>`;
    render(mapElement() + LAYERS + switcher(BASES, OVERLAYS) + legend);
    const entry = document.querySelector<HTMLButtonElement>('.maplibrex-legend-entry')!;

    pick(overlayInputOf('Routes'));
    expect(entry.getAttribute('aria-pressed')).toBe('false');

    entry.click();
    expect(overlayInputOf('Routes').checked).toBe(true);
    expect(shown('routes')).toBe('visible');
  });

  it("shows a new visibility the LiveView gives an overlay's layer", () => {
    const lv = render(mapElement() + layer('traffic', { visibility: 'visible' }) + switcher([], OVERLAYS));
    expect(overlayInputOf('Traffic').checked).toBe(false);

    lv.render(mapElement() + layer('traffic', { visibility: 'none' }) + switcher([], OVERLAYS));
    lv.render(mapElement() + layer('traffic', { visibility: 'visible' }) + switcher([], OVERLAYS));

    expect(overlayInputOf('Traffic').checked).toBe(true);
    expect(shown('traffic')).toBe('visible');
  });
});

describe('<.layer_switcher remember> (#206)', () => {
  const KEY = 'maplibrex:layer_switcher:layers';

  it('keeps the base and the overlays the user chose, under a key from its id, and gives them back on the next visit', () => {
    render(mapElement() + LAYERS + switcher(BASES, OVERLAYS, { remember: true }));
    pick(baseInput('Satellite'));
    pick(overlayInputOf('Routes'));

    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({
      base: 'Satellite',
      overlays: { Zones: true, Routes: false, Traffic: false }
    });

    // The next visit: a new page, the LiveView rendering its first state.
    resetEnvironment();
    const lv = render(mapElement() + LAYERS + switcher(BASES, OVERLAYS, { remember: true, events: 'all' }));

    expect(checkedBase()).toBe('Satellite');
    expect(map().setStyle).toHaveBeenLastCalledWith(SATELLITE, expect.anything());
    expect(shown('routes')).toBe('none');
    expect(overlayInputOf('Routes').checked).toBe(false);
    expect(lv.pushes).toEqual([]);
  });

  it('leaves out what it kept for entries that no longer exist', () => {
    localStorage.setItem(KEY, JSON.stringify({ base: 'Terrain', overlays: { Zones: false, Rivers: false } }));

    render(mapElement() + LAYERS + switcher(BASES, OVERLAYS, { remember: true }));

    expect(checkedBase()).toBe('Streets');
    expect(shown('zones')).toBe('none');
    expect(errors).not.toHaveBeenCalled();
  });

  it('keeps nothing without remember', () => {
    render(mapElement() + LAYERS + switcher(BASES, OVERLAYS));
    pick(baseInput('Satellite'));

    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('works without remembering, and says nothing, when the browser refuses storage', () => {
    // Refused for the switcher's keys only: LiveView reads its own from storage too.
    const { getItem, setItem } = Storage.prototype;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key.startsWith('maplibrex:')) throw new DOMException('The operation is insecure.', 'SecurityError');
      return getItem.call(this, key);
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith('maplibrex:')) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      setItem.call(this, key, value);
    });

    render(mapElement() + LAYERS + switcher(BASES, OVERLAYS, { remember: true }));
    pick(overlayInputOf('Routes'));
    pick(baseInput('Satellite'));

    expect(shown('routes')).toBe('none');
    expect(checkedBase()).toBe('Satellite');
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('forgets the base kept when the LiveView gives the map a new style', () => {
    const lv = render(mapElement() + switcher(BASES, OVERLAYS, { remember: true }));
    pick(baseInput('Satellite'));

    lv.render(mapElement(DARK) + switcher(BASES, OVERLAYS, { remember: true }));

    expect(JSON.parse(localStorage.getItem(KEY)!).base).toBeNull();
  });
});
