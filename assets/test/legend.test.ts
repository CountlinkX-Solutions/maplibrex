/**
 * `<.legend>` (#177): the legend LiveView renders, shown in a control on its
 * map, where LiveView keeps patching it.
 *
 * The legend is the component's content element, moved onto the map as a
 * popup's slot is (core/slot-content.ts): it exists once in the document,
 * LiveView patches it where it rendered it (at home, for the length of the
 * patch), and the focus inside it stays through a patch. These tests run in
 * a real LiveView (see `renderLiveView`). With `collapsible`, the title is
 * a button that collapses the legend in the browser, which a patch does not
 * undo. The control's own lifecycle (a map rendered before or after it, a
 * new position, a map rendered again, removal) is that of every control
 * and is checked in control-lifecycle.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import type { FakeMap } from './mocks/maplibre-gl';
import { registerMap, renderLiveView, resetEnvironment } from './helpers';

const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** What `<.map id="map" />` renders: LiveView never patches inside it (lib/maplibrex/components/map.ex). */
const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore" class="maplibrex-map"></div>';

interface Item {
  label: string;
  color?: string;
}

/** What `<.legend id="legend" map_id="map" title=... collapsible=...>` renders, with an item for each of `items` (lib/maplibrex/components/legend.ex). */
function legend(
  items: Item[],
  { title = 'Fleet', collapsible = false, position = 'bottom-left' }: { title?: string; collapsible?: boolean; position?: string } = {}
): string {
  const heading = collapsible
    ? `<button type="button" class="maplibrex-legend-toggle" aria-expanded="true" aria-controls="legend-items" data-legend-toggle>` +
      `<span>${title}</span><svg class="maplibrex-legend-chevron" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"></path></svg></button>`
    : title;
  const entries = items
    .map(
      ({ label, color = '#ef4444' }) =>
        `<li class="maplibrex-legend-item"><span class="maplibrex-legend-swatch" aria-hidden="true">` +
        `<span class="maplibrex-legend-shape maplibrex-legend-shape-square" style="background-color: ${color}"></span></span>` +
        `<span class="maplibrex-legend-label">${label}</span></li>`
    )
    .join('');
  return (
    `<div id="legend" phx-hook="LegendHook" data-config="${attr({ id: 'legend', mapId: 'map', position })}" style="display: none;">` +
    `<div id="legend-content" class="maplibrex-legend">` +
    `<h2 id="legend-title" class="maplibrex-legend-title">${heading}</h2>` +
    `<ul id="legend-items" class="maplibrex-legend-items" role="list" aria-labelledby="legend-title">${entries}</ul>` +
    `</div></div>`
  );
}

const FLEET: Item[] = [{ label: 'Alert' }, { label: 'On route', color: '#22c55e' }];

/** The map registered under "map": the stub MapHook's FakeMap. */
const map = () => MapManager.get('map') as unknown as FakeMap;
/** The corner `position` of the map. */
const corner = (position = 'bottom-left') => (map().controlPositions as Record<string, HTMLElement>)[position];
const content = () => document.getElementById('legend-content')!;
const toggle = () => content().querySelector<HTMLButtonElement>('[data-legend-toggle]')!;
const list = () => document.getElementById('legend-items')!;
const labels = () => [...content().querySelectorAll('.maplibrex-legend-label')].map((label) => label.textContent);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('<.legend> on the map (#177)', () => {
  it('shows the legend LiveView rendered in a control in its corner, once', () => {
    renderLiveView(MAP + legend(FLEET));

    const control = content().closest('.maplibregl-ctrl');
    expect(control?.parentElement).toBe(corner('bottom-left'));
    expect(document.querySelectorAll('#legend-content')).toHaveLength(1);
    expect(document.getElementById('legend')!.contains(content())).toBe(false);
    expect(labels()).toEqual(['Alert', 'On route']);
  });

  it('is not a control group, whose rules would size its buttons as icons', () => {
    renderLiveView(MAP + legend(FLEET));

    const control = content().closest('.maplibregl-ctrl')!;
    expect(control.classList.contains('maplibregl-ctrl-group')).toBe(false);
  });

  it('LiveView patches it in place: a new label, a new colour, an item added or removed', () => {
    const lv = renderLiveView(MAP + legend(FLEET));
    const shown = content();

    lv.render(MAP + legend([{ label: 'Alarm', color: '#000000' }, { label: 'On route' }, { label: 'Idle' }]));

    expect(content()).toBe(shown);
    expect(corner().contains(shown)).toBe(true);
    expect(labels()).toEqual(['Alarm', 'On route', 'Idle']);
    expect(shown.querySelector<HTMLElement>('.maplibrex-legend-shape')!.style.backgroundColor).toBe('rgb(0, 0, 0)');

    lv.render(MAP + legend([{ label: 'Idle' }]));

    expect(labels()).toEqual(['Idle']);
    expect(document.querySelectorAll('#legend-content')).toHaveLength(1);
  });

  it('moves to a new corner, and is taken off the map with its component', () => {
    const lv = renderLiveView(MAP + legend(FLEET));

    lv.render(MAP + legend(FLEET, { position: 'top-right' }));
    expect(corner('top-right').contains(content())).toBe(true);
    expect(corner('bottom-left').children).toHaveLength(0);

    lv.render(MAP);
    expect(corner('top-right').children).toHaveLength(0);
    expect(document.getElementById('legend-content')).toBeNull();
  });

  it('is left alone by a map style change', () => {
    renderLiveView(MAP + legend(FLEET));
    const shown = content();

    changeStyle(map() as never, { version: 8, sources: {}, layers: [] });

    expect(corner().contains(shown)).toBe(true);
  });
});

describe('<.legend collapsible> (#177)', () => {
  it('collapses to its title on a press of its button, and opens again on the next', () => {
    renderLiveView(MAP + legend(FLEET, { collapsible: true }));

    toggle().click();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(list().hidden).toBe(true);
    expect(content().classList.contains('maplibrex-legend-collapsed')).toBe(true);

    toggle().click();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(list().hidden).toBe(false);
    expect(content().classList.contains('maplibrex-legend-collapsed')).toBe(false);
  });

  it('stays collapsed through a LiveView patch, which renders it open', () => {
    const lv = renderLiveView(MAP + legend(FLEET, { collapsible: true }));
    toggle().click();

    lv.render(MAP + legend([...FLEET, { label: 'Idle' }], { collapsible: true }));

    expect(labels()).toEqual(['Alert', 'On route', 'Idle']);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(list().hidden).toBe(true);
  });

  it('keeps the focus on its button through a LiveView patch', () => {
    const lv = renderLiveView(MAP + legend(FLEET, { collapsible: true }));
    toggle().focus();
    toggle().click();

    lv.render(MAP + legend(FLEET, { title: 'Vehicles', collapsible: true }));

    expect(document.activeElement).toBe(toggle());
    expect(toggle().textContent).toBe('Vehicles');
  });

  it('shows the whole legend again when it is no longer collapsible', () => {
    const lv = renderLiveView(MAP + legend(FLEET, { collapsible: true }));
    toggle().click();

    lv.render(MAP + legend(FLEET));

    expect(list().hidden).toBe(false);
    expect(content().classList.contains('maplibrex-legend-collapsed')).toBe(false);

    lv.render(MAP + legend(FLEET, { collapsible: true }));
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
  });

  it('stays collapsed on a map rendered again under its id', () => {
    const lv = renderLiveView(MAP + legend(FLEET, { collapsible: true }));
    toggle().click();

    lv.render(legend(FLEET, { collapsible: true }));
    expect(document.getElementById('legend')!.contains(content())).toBe(true);
    lv.render(MAP + legend(FLEET, { collapsible: true }));

    expect(corner().contains(content())).toBe(true);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(list().hidden).toBe(true);
  });

  it('waits for a map rendered after it', () => {
    renderLiveView(legend(FLEET, { collapsible: true }));
    expect(document.getElementById('legend')!.contains(content())).toBe(true);

    registerMap('map');

    expect(corner().contains(content())).toBe(true);
  });
});

describe('<.legend> items that hide and show layers (#177)', () => {
  interface Toggle {
    label: string;
    layers: string[];
    visible?: boolean;
  }

  /** What `<.legend id={id} map_id="map" events={events}>` renders with an item with `layers` for each of `items`. */
  function toggles(items: Toggle[], { id = 'legend', events = [] as string[] | 'all' } = {}): string {
    const entries = items
      .map(
        ({ label, layers, visible = true }) =>
          `<li class="maplibrex-legend-item"><button type="button" class="maplibrex-legend-entry" aria-pressed="${visible}" ` +
          `data-legend-layers="${attr(layers)}" data-legend-visible="${visible}">` +
          `<span class="maplibrex-legend-swatch" aria-hidden="true"><span class="maplibrex-legend-shape maplibrex-legend-shape-square" style="background-color: #ef4444"></span></span>` +
          `<span class="maplibrex-legend-label">${label}</span></button></li>`
      )
      .join('');
    return (
      `<div id="${id}" phx-hook="LegendHook" data-config="${attr({ id, mapId: 'map', position: 'bottom-left', events })}" style="display: none;">` +
      `<div id="${id}-content" class="maplibrex-legend">` +
      `<ul id="${id}-items" class="maplibrex-legend-items" role="list">${entries}</ul>` +
      `</div></div>`
    );
  }

  /** What `<.background_layer id={id} map_id="map" layout={layout} />` renders. */
  const layer = (id: string, layout: Record<string, unknown> = {}) =>
    `<div id="${id}" phx-hook="BackgroundLayerHook" data-config="${attr({ id, mapId: 'map', paint: {}, layout, events: [] })}" style="display: none;"></div>`;

  const ZONES: Toggle = { label: 'Zones', layers: ['zones', 'zone-outline'] };
  const ROUTES: Toggle = { label: 'Routes', layers: ['routes'] };
  const LAYERS = layer('zones') + layer('zone-outline') + layer('routes');

  /** The entry of the legend `id` labelled `label`. */
  const entry = (label: string, id = 'legend') =>
    [...document.querySelectorAll<HTMLButtonElement>(`#${id}-content .maplibrex-legend-entry`)].find(
      (button) => button.textContent === label
    )!;
  const pressed = (label: string, id = 'legend') => entry(label, id).getAttribute('aria-pressed');
  const shown = (id: string) => map().getLayer(id)?.layout?.visibility ?? 'visible';

  let errors: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('hides its layers on a press and shows them on the next, saying which with aria-pressed', () => {
    renderLiveView(MAP + LAYERS + toggles([ZONES, ROUTES]));
    expect(pressed('Zones')).toBe('true');

    entry('Zones').click();

    expect(shown('zones')).toBe('none');
    expect(shown('zone-outline')).toBe('none');
    expect(shown('routes')).toBe('visible');
    expect(pressed('Zones')).toBe('false');

    entry('Zones').click();

    expect(shown('zones')).toBe('visible');
    expect(pressed('Zones')).toBe('true');
    expect(errors).not.toHaveBeenCalled();
  });

  it('pushes legend:layer_toggled when events names it, and nothing otherwise', () => {
    const quiet = renderLiveView(MAP + LAYERS + toggles([ZONES]));
    entry('Zones').click();
    expect(quiet.pushes).toEqual([]);
    resetEnvironment();

    const lv = renderLiveView(MAP + LAYERS + toggles([ZONES], { events: ['legend:layer_toggled'] }));
    entry('Zones').click();
    entry('Zones').click();

    expect(lv.pushes).toEqual([
      ['legend:layer_toggled', { legend_id: 'legend', layers: ['zones', 'zone-outline'], visible: false }],
      ['legend:layer_toggled', { legend_id: 'legend', layers: ['zones', 'zone-outline'], visible: true }]
    ]);
  });

  it('starts as visible says: visible={false} hides its layers when the legend mounts', () => {
    renderLiveView(MAP + LAYERS + toggles([ZONES, { ...ROUTES, visible: false }]));

    expect(shown('routes')).toBe('none');
    expect(shown('zones')).toBe('visible');
    expect(pressed('Routes')).toBe('false');
  });

  it('works for layers not on the map yet, silently, and they arrive hidden', () => {
    const lv = renderLiveView(MAP + toggles([ROUTES]));
    const warnings = vi.mocked(console.warn);

    entry('Routes').click();
    expect(pressed('Routes')).toBe('false');

    lv.render(MAP + layer('routes') + toggles([ROUTES]));

    expect(shown('routes')).toBe('none');
    expect(map().addLayer.mock.calls.at(-1)![0].layout).toEqual({ visibility: 'none' });
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('keeps what the user chose through a LiveView patch, which renders the item pressed, and keeps the focus on it', () => {
    const lv = renderLiveView(MAP + LAYERS + toggles([ZONES, ROUTES]));
    entry('Zones').focus();
    entry('Zones').click();

    lv.render(MAP + LAYERS + toggles([ZONES, ROUTES, { label: 'Depots', layers: ['depots'] }]));

    expect(pressed('Zones')).toBe('false');
    expect(shown('zones')).toBe('none');
    expect(document.activeElement).toBe(entry('Zones'));
  });

  it('shows a new visibility the LiveView gives a layer in place of the choice', () => {
    const lv = renderLiveView(MAP + layer('routes', { visibility: 'visible' }) + toggles([ROUTES]));
    entry('Routes').click();

    // The same visibility: the choice stands.
    lv.render(MAP + layer('routes', { visibility: 'visible' }) + toggles([ROUTES]));
    expect(shown('routes')).toBe('none');

    lv.render(MAP + layer('routes', { visibility: 'none' }) + toggles([ROUTES]));
    entry('Routes').click();
    expect(shown('routes')).toBe('visible');

    lv.render(MAP + layer('routes', { visibility: 'none' }) + toggles([ROUTES]));
    expect(shown('routes')).toBe('visible');

    lv.render(MAP + layer('routes', { visibility: 'visible' }) + toggles([ROUTES]));
    lv.render(MAP + layer('routes', {}) + toggles([ROUTES]));
    expect(shown('routes')).toBe('visible');
    expect(pressed('Routes')).toBe('true');

    entry('Routes').click();
    lv.render(MAP + layer('routes', { visibility: 'none' }) + toggles([ROUTES]));
    expect(pressed('Routes')).toBe('false');
    lv.render(MAP + layer('routes', { visibility: 'visible' }) + toggles([ROUTES]));
    expect(shown('routes')).toBe('visible');
    expect(pressed('Routes')).toBe('true');
  });

  it('gives its layers a new visible from the LiveView', () => {
    const lv = renderLiveView(MAP + LAYERS + toggles([ROUTES]));

    lv.render(MAP + LAYERS + toggles([{ ...ROUTES, visible: false }]));
    expect(shown('routes')).toBe('none');
    expect(pressed('Routes')).toBe('false');

    // Rendered again as it was: nothing new, and the user's choice stands.
    entry('Routes').click();
    lv.render(MAP + LAYERS + toggles([{ ...ROUTES, visible: false }]));
    expect(shown('routes')).toBe('visible');
  });

  it('two legends over the same layers stay in step', () => {
    renderLiveView(MAP + LAYERS + toggles([ZONES]) + toggles([ZONES], { id: 'other' }));

    entry('Zones').click();

    expect(pressed('Zones', 'other')).toBe('false');
    entry('Zones', 'other').click();
    expect(pressed('Zones')).toBe('true');
    expect(shown('zones')).toBe('visible');
  });

  it('gives a layer back what the LiveView gives it once no item holds it', () => {
    const lv = renderLiveView(MAP + LAYERS + toggles([ZONES, ROUTES]));
    entry('Zones').click();
    entry('Routes').click();

    lv.render(MAP + LAYERS + toggles([ROUTES]));
    expect(shown('zones')).toBe('visible');
    expect(shown('routes')).toBe('none');

    lv.render(MAP + LAYERS);
    expect(shown('routes')).toBe('visible');
  });

  it('keeps the layers hidden, and the item unpressed, on a map rendered again', () => {
    const lv = renderLiveView(MAP + LAYERS + toggles([ZONES]));
    entry('Zones').click();

    lv.render(LAYERS + toggles([ZONES]));
    lv.render(MAP + LAYERS + toggles([ZONES]));

    expect(shown('zones')).toBe('none');
    expect(pressed('Zones')).toBe('false');
  });
});
