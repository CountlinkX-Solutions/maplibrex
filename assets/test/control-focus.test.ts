/**
 * A focused control on the map keeps the keyboard focus through a LiveView
 * patch of itself (#212), in a real LiveView (see `renderLiveView`).
 *
 * `<.control_button>`, `<.control>` and `<.control_group>` show the element
 * the server renders in a control on the map (core/content-control.ts), and
 * LiveView patches it where it rendered it, in the component's own element:
 * moved there and back in the middle of the patch, a focused button lost its
 * focus to the page, and LiveView gives it back only to selects and text
 * inputs. As the browser showed it: Tab to the button (here, `focus()`), the
 * LiveView changes the button's own attribute or text, and
 * `document.activeElement` afterwards.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderLiveView, resetEnvironment } from './helpers';

const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore" class="maplibrex-map"></div>';

/** What `<.control_button id={id} map_id="map" position="top-left" tooltip={tooltip} active={active}>★</.control_button>` renders. */
function controlButton(tooltip: string, active = false, id = 'star'): string {
  const config = { id, mapId: 'map', position: 'top-left', tooltip, active, hasSlot: true, icon: null };
  return (
    `<div id="${id}" phx-hook="ControlButtonHook" class="maplibrex-control-button" data-config="${attr(config)}" style="display: none;" phx-click="toggle">` +
    `<button id="${id}-button" type="button" class="maplibregl-ctrl-icon " title="${tooltip}" aria-label="${tooltip}" aria-pressed="${active}">★</button>` +
    `</div>`
  );
}

/** What `<.control id="panel" map_id="map" position="top-left">` renders, with a counter button in its slot. */
function control(count: number): string {
  return (
    `<div id="panel" phx-hook="ControlHook" data-config="${attr({ id: 'panel', mapId: 'map', position: 'top-left', className: '' })}" style="display: none;">` +
    `<div id="panel-content" class="" data-maplibrex-control-content>` +
    `<button id="count" type="button" phx-click="inc">${count}</button><input id="search" type="text" value="">` +
    `</div></div>`
  );
}

/** What `<.control_group id="tools" map_id="map" position="top-left">` renders, with two control buttons in it. */
function group(tooltip: string): string {
  const config = { id: 'tools', mapId: 'map', position: 'top-left', orientation: 'vertical', className: '' };
  return (
    `<div id="tools" phx-hook="ControlGroupHook" data-config="${attr(config)}" style="display: none;">` +
    `<div id="tools-content" class="control-group-vertical maplibrex-control-group maplibrex-control-group-vertical" data-maplibrex-control-content>` +
    controlButton(tooltip, false, 'zoom') +
    controlButton('Locate', false, 'locate') +
    `</div></div>`
  );
}

const focused = () => document.activeElement;
const byId = (id: string) => document.getElementById(id)!;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('a control on the map keeps the keyboard focus through a patch of itself (#212)', () => {
  it('a control_button whose tooltip, then active state, the LiveView changes', () => {
    const lv = renderLiveView(MAP + controlButton('Star'));
    const button = byId('star-button');
    button.focus();

    lv.render(MAP + controlButton('Unstar'));
    expect(focused()).toBe(button);
    expect(button.getAttribute('aria-label')).toBe('Unstar');

    lv.render(MAP + controlButton('Unstar', true));
    expect(focused()).toBe(button);
    expect(button.classList.contains('maplibregl-ctrl-active')).toBe(true);
  });

  it('a button in a control, whose count the LiveView changes after a press', () => {
    const lv = renderLiveView(MAP + control(1));
    const count = byId('count');
    count.focus();

    lv.render(MAP + control(2));

    expect(focused()).toBe(count);
    expect(count.textContent).toBe('2');
    expect(count.closest('.maplibregl-ctrl')).not.toBeNull();
  });

  it('a text field in a control, with what the user selected in it', () => {
    const lv = renderLiveView(MAP + control(1));
    const search = byId('search') as HTMLInputElement;
    search.value = 'depot';
    search.focus();
    search.setSelectionRange(1, 3);

    lv.render(MAP + control(2));

    expect(focused()).toBe(search);
    expect([search.selectionStart, search.selectionEnd]).toEqual([1, 3]);
  });

  it('a control_button in a control_group, whose tooltip the LiveView changes', () => {
    const lv = renderLiveView(MAP + group('Zoom'));
    const button = byId('zoom-button');
    button.focus();

    lv.render(MAP + group('Zoom in'));

    expect(focused()).toBe(button);
    expect(button.getAttribute('aria-label')).toBe('Zoom in');
  });

  it('leaves the focus where it is when it is not in the control', () => {
    const lv = renderLiveView(MAP + controlButton('Star') + '<input id="elsewhere" type="text">');
    byId('elsewhere').focus();

    lv.render(MAP + controlButton('Unstar') + '<input id="elsewhere" type="text">');

    expect(focused()).toBe(byId('elsewhere'));
  });

  it('still shows the patched content on the map, once, in the same place', () => {
    const lv = renderLiveView(MAP + control(1) + controlButton('Star'));
    const content = byId('panel-content');
    const container = content.parentElement;

    lv.render(MAP + control(5) + controlButton('Unstar'));

    expect(byId('panel-content')).toBe(content);
    expect(content.parentElement).toBe(container);
    expect(document.querySelectorAll('#panel-content')).toHaveLength(1);
    expect(document.querySelectorAll('#star-button')).toHaveLength(1);
    expect(byId('star-button').parentElement!.classList.contains('maplibregl-ctrl')).toBe(true);
  });
});
