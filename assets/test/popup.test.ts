/**
 * PopupHook keeps a MapLibre popup for a `<.popup>`: its options, content
 * (the component's slot), position and open state follow the component's
 * config after mount (#37), it waits for its map, and it pushes
 * `popup:opened` and `popup:closed`. The popup shows the slot's own
 * elements (#66; popup-content.test.ts covers that in a real LiveView).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { PopupHook } from '../js/maplibrex/hooks';
import { type FakeMap, Popup } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment, withEvents } from './helpers';

/** The config `<.popup id="tip" map_id="map" lng_lat={[1, 2]}>` renders: every attribute at its default. */
const base = {
  id: 'tip',
  mapId: 'map',
  maxWidth: '240px',
  closeButton: true,
  closeOnClick: true,
  closeOnMove: false,
  anchor: 'auto',
  open: true,
  lngLat: [1, 2]
};

const slot = (html: string) => `<div id="tip-content" data-popup-content>${html}</div>`;

function mount(config: Record<string, unknown> = base, html = 'Hello'): MountedHook {
  return mountHook(PopupHook, config, slot(html));
}

/** Re-render the config with `config` and the slot with `html`, as LiveView patches them. */
function rerender(m: MountedHook, config: Record<string, unknown>, html?: string): void {
  m.update(config, (el) => {
    if (html !== undefined) el.querySelector('[data-popup-content]')!.innerHTML = html;
  });
}

/** What `popup` shows: the HTML of the slot element in it, while it is on the map (#66). */
const shownHTML = (popup: Popup) => popup.getElement()?.querySelector('[data-popup-content]')?.innerHTML;

const pushes = (m: MountedHook) => m.hook.pushEvent.mock.calls.map(([name]: [string]) => name);
const latest = () => Popup.instances[Popup.instances.length - 1];

let map: FakeMap;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  map = registerMap('map');
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('anchor (#37)', () => {
  it('"auto", the default, lets MapLibre pick the anchor: no anchor option, and the popup opens', () => {
    mount();

    const popup = Popup.instances[0];
    expect(popup.options).not.toHaveProperty('anchor');
    expect(popup.isOpen()).toBe(true);
    expect(popup.map).toBe(map);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('nil does the same', () => {
    mount({ ...base, anchor: null });

    expect(Popup.instances[0].options).not.toHaveProperty('anchor');
    expect(Popup.instances[0].isOpen()).toBe(true);
  });

  it('a real anchor is passed on', () => {
    mount({ ...base, anchor: 'bottom' });

    expect(Popup.instances[0].options.anchor).toBe('bottom');
  });

  it('with the default anchor, the popup follows its position after mount', () => {
    const m = mount();
    m.update({ ...base, lngLat: [3, 4] });

    expect(Popup.instances[0].lngLat).toEqual([3, 4]);
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('after mount, the popup follows its config', () => {
  it('moves to a new position', () => {
    const m = mount();
    m.update({ ...base, lngLat: [3, 4] });

    expect(Popup.instances).toHaveLength(1);
    expect(Popup.instances[0].lngLat).toEqual([3, 4]);
    expect(Popup.instances[0].isOpen()).toBe(true);
  });

  it('shows the slot element itself, with the content LiveView patched into it (#66)', () => {
    const m = mount();
    const popup = Popup.instances[0];
    const slotEl = document.getElementById('tip-content')!;
    expect(shownHTML(popup)).toBe('Hello');
    expect(popup.getElement()!.contains(slotEl)).toBe(true);

    rerender(m, { ...base, lngLat: [3, 4] });
    rerender(m, base, '<b>Bye</b>');

    expect(shownHTML(popup)).toBe('<b>Bye</b>');
    expect(document.getElementById('tip-content')).toBe(slotEl);
    expect(document.querySelectorAll('[data-popup-content]')).toHaveLength(1);
    expect(popup.setDOMContent).toHaveBeenCalledTimes(1);
    expect(popup.setHTML).not.toHaveBeenCalled();
  });

  it('keeps the slot in the popup element while closed', () => {
    const m = mount({ ...base, open: false });

    expect(m.el.querySelector('#tip-content')).not.toBeNull();
    expect(Popup.instances[0].getElement()).toBeUndefined();
  });

  it('closes and opens with `open`, pushing popup:closed and popup:opened', () => {
    const m = mount();
    const popup = Popup.instances[0];

    m.update({ ...base, open: false });
    expect(popup.isOpen()).toBe(false);

    m.update(base);
    expect(popup.isOpen()).toBe(true);
    expect(pushes(m)).toEqual(['popup:closed', 'popup:opened']);
  });

  it('opens once it is given a position, and closes when it loses it', () => {
    const m = mount({ ...base, lngLat: undefined, open: false });
    const popup = Popup.instances[0];
    expect(popup.isOpen()).toBe(false);

    m.update(base);
    expect(popup.isOpen()).toBe(true);
    expect(popup.lngLat).toEqual([1, 2]);

    m.update({ ...base, lngLat: undefined, open: false });
    expect(popup.isOpen()).toBe(false);
  });

  it('a popup the user closed stays closed through re-renders that change neither `open` nor the position', () => {
    const m = mount();
    const popup = Popup.instances[0];
    popup.remove(); // the close button, or a click on the map

    rerender(m, { ...base, maxWidth: '300px' }, 'Other');
    expect(popup.isOpen()).toBe(false);

    // A new position, with `open` still true, opens it there.
    m.update({ ...base, maxWidth: '300px', lngLat: [5, 6] });
    expect(popup.isOpen()).toBe(true);
    expect(popup.lngLat).toEqual([5, 6]);
  });

  it('changes max width and offset in place', () => {
    const m = mount();
    const popup = Popup.instances[0];

    m.update({ ...base, maxWidth: '400px', offset: [0, -10] });
    expect(popup.setMaxWidth).toHaveBeenCalledWith('400px');
    expect(popup.setOffset).toHaveBeenCalledWith([0, -10]);
    expect(popup.options).toMatchObject({ maxWidth: '400px', offset: [0, -10] });

    m.update({ ...base, maxWidth: '400px', offset: 15 });
    expect(popup.options.offset).toBe(15);

    // An offset no longer given goes back to none.
    m.update({ ...base, maxWidth: '400px' });
    expect(popup.options.offset).toBeUndefined();
    expect(Popup.instances).toHaveLength(1);
  });

  it.each([
    ['anchor', { anchor: 'top' }, 'anchor', 'top'],
    ['close_button', { closeButton: false }, 'closeButton', false],
    ['close_on_click', { closeOnClick: false }, 'closeOnClick', false],
    ['close_on_move', { closeOnMove: true }, 'closeOnMove', true],
    ['class_name', { className: 'fancy' }, 'className', 'fancy'],
    ['focus_after_open (#75)', { focusAfterOpen: false }, 'focusAfterOpen', false]
  ])('builds a new popup when %s changes, keeping content, position and open state, silently', (_n, change, option, value) => {
    const m = mount();
    const first = Popup.instances[0];

    rerender(m, { ...base, ...change }, 'Changed');

    expect(Popup.instances).toHaveLength(2);
    const second = Popup.instances[1];
    expect(second.options[option]).toBe(value);
    expect(shownHTML(second)).toBe('Changed');
    expect(second.lngLat).toEqual([1, 2]);
    expect(first.isOpen()).toBe(false);
    expect(second.isOpen()).toBe(true);
    expect(pushes(m)).toEqual([]);
    expect(first.listenerCount('open') + first.listenerCount('close')).toBe(0);

    // The new popup's own events are pushed.
    second.remove();
    expect(pushes(m)).toEqual(['popup:closed']);
  });

  it('a closed popup stays closed when it is rebuilt', () => {
    const m = mount({ ...base, open: false });

    m.update({ ...base, open: false, anchor: 'left' });

    expect(Popup.instances).toHaveLength(2);
    expect(latest().isOpen()).toBe(false);
  });

  it('a rebuilt popup keeps a position it was moved to after mount', () => {
    const m = mount();
    m.pushFromServer('popup:set_location', { popup_id: 'tip', lng_lat: [7, 8] });

    m.update({ ...base, anchor: 'top' });

    expect(latest().lngLat).toEqual([7, 8]);
  });
});

describe('focus_after_open (#75)', () => {
  const BUTTON = '<button id="tip-ok" type="button">OK</button>';
  /** A field on the page the visitor is typing in. */
  const typing = () => {
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    return field;
  };

  it('by default, the popup takes the focus as it opens, as MapLibre does', () => {
    typing();
    const m = mount({ ...base, open: false }, BUTTON);

    m.update(base);

    expect(latest().isOpen()).toBe(true);
    expect(latest().options.focusAfterOpen).toBe(true);
    expect(document.activeElement?.id).toBe('tip-ok');
  });

  it('`false` opens the popup, from its assigns or a command, without taking the focus', () => {
    const field = typing();
    const config = { ...base, focusAfterOpen: false };
    const m = mount({ ...config, open: false }, BUTTON);

    m.update(config);
    expect(latest().isOpen()).toBe(true);
    expect(document.activeElement).toBe(field);

    m.pushFromServer('popup:close', { popup_id: 'tip' });
    m.pushFromServer('popup:open', { popup_id: 'tip', lng_lat: [3, 4] });
    expect(latest().isOpen()).toBe(true);
    expect(latest().options.focusAfterOpen).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it('`false` keeps the focus where it is when the popup opens at mount, as its map arrives', () => {
    MapManager.unregister('map');
    const field = typing();
    mount({ ...base, focusAfterOpen: false }, BUTTON);

    registerMap('map');

    expect(latest().isOpen()).toBe(true);
    expect(document.activeElement).toBe(field);
  });
});

describe('the map', () => {
  it('a popup mounted before its map opens once the map registers, as last rendered, without a push', () => {
    const later = { ...base, mapId: 'later' };
    const m = mount(later);
    rerender(m, { ...later, lngLat: [3, 4] }, 'Later');
    expect(Popup.instances[0].isOpen()).toBe(false);

    const lateMap = registerMap('later');

    const popup = latest();
    expect(popup.isOpen()).toBe(true);
    expect(popup.map).toBe(lateMap);
    expect(popup.lngLat).toEqual([3, 4]);
    expect(shownHTML(popup)).toBe('Later');
    expect(pushes(m)).toEqual([]);
  });

  it('a popup destroyed before its map registers never opens', () => {
    const m = mount({ ...base, mapId: 'later' });
    m.destroy();

    registerMap('later');

    expect(Popup.instances.every((popup) => !popup.isOpen())).toBe(true);
  });

  it('works when rendered before its map in the template, and follows the slot through LiveView patches', () => {
    const config = (lngLat: number[]) => JSON.stringify(withEvents({ ...base, mapId: 'tpl', lngLat }));
    const html = (lngLat: number[], content: string) =>
      `<div id="tip" phx-hook="PopupHook" data-config='${config(lngLat)}'>${slot(content)}</div>` +
      // As `<.map>` renders it: LiveView leaves MapLibre's DOM, popups included, alone.
      '<div id="tpl" phx-hook="MapHook" phx-update="ignore"></div>';
    const view = renderLiveView(html([1, 2], 'Hello'));

    const popup = Popup.instances[0];
    expect(popup.isOpen()).toBe(true);
    expect(popup.map).toBe(MapManager.get('tpl'));

    view.render(html([3, 4], 'Moved'));
    expect(popup.lngLat).toEqual([3, 4]);
    expect(shownHTML(popup)).toBe('Moved');
  });

  it('a basemap switch leaves the popup open, and changes during it apply at once', () => {
    const m = mount();
    const popup = Popup.instances[0];

    changeStyle(map as never, 'https://example.com/style.json');
    rerender(m, { ...base, lngLat: [3, 4] }, 'During');
    expect(popup.lngLat).toEqual([3, 4]);
    expect(shownHTML(popup)).toBe('During');

    map.respondToStyleRequest();
    expect(popup.isOpen()).toBe(true);
    expect(Popup.instances).toHaveLength(1);
  });
});

describe('destroyed()', () => {
  it('removes the popup and its listeners, and pushes nothing', () => {
    const m = mount();
    const popup = Popup.instances[0];

    m.destroy();

    expect(popup.isOpen()).toBe(false);
    expect(popup.listenerCount('open') + popup.listenerCount('close')).toBe(0);
    expect(pushes(m)).toEqual([]);
  });

  it('brings the slot back into the element, which is all that is left of the popup (#66)', () => {
    const m = mount();
    const slotEl = document.getElementById('tip-content')!;

    m.hook.destroyed();

    expect(m.el.contains(slotEl)).toBe(true);
    expect(m.el.querySelector('maplibrex-popup-placeholder')).toBeNull();
    expect(map.getContainer().querySelector('.maplibregl-popup')).toBeNull();
  });
});

describe('a LiveView patch (#66)', () => {
  it('finds the slot in the element: beforeUpdate brings it home, updated shows it again', () => {
    const m = mount();
    const slotEl = document.getElementById('tip-content')!;

    m.hook.beforeUpdate();
    expect(m.el.contains(slotEl)).toBe(true);

    m.hook.updated();
    expect(Popup.instances[0].getElement()!.contains(slotEl)).toBe(true);
    expect(m.el.querySelector('maplibrex-popup-placeholder')).not.toBeNull();
  });

  it('a patch that never runs updated() leaves the slot shown again right after', async () => {
    const m = mount();
    const slotEl = document.getElementById('tip-content')!;

    m.hook.beforeUpdate();
    await Promise.resolve();

    expect(Popup.instances[0].getElement()!.contains(slotEl)).toBe(true);
  });
});

describe('server commands', () => {
  it('open, close, toggle and set_location act on this popup only', () => {
    const m = mount({ ...base, open: false });
    const popup = Popup.instances[0];

    m.pushFromServer('popup:open', { popup_id: 'other', lng_lat: [9, 9] });
    expect(popup.isOpen()).toBe(false);

    m.pushFromServer('popup:open', { popup_id: 'tip', lng_lat: [5, 6] });
    expect(popup.isOpen()).toBe(true);
    expect(popup.lngLat).toEqual([5, 6]);

    m.pushFromServer('popup:toggle', { popup_id: 'tip' });
    expect(popup.isOpen()).toBe(false);
    m.pushFromServer('popup:toggle', { popup_id: 'tip' });
    expect(popup.isOpen()).toBe(true);

    m.pushFromServer('popup:set_location', { popup_id: 'tip', lng_lat: [7, 8] });
    expect(popup.lngLat).toEqual([7, 8]);

    m.pushFromServer('popup:close', { popup_id: 'tip' });
    expect(popup.isOpen()).toBe(false);
  });
});

describe('a popup without a position (#65)', () => {
  /** What `<.popup id="tip" map_id="map">` renders: no `lng_lat`, so closed. */
  const unplaced = { ...base, lngLat: undefined, open: false };
  const dispatch = (el: Element, event: string, detail: Record<string, unknown> = {}) =>
    el.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));
  let warn: ReturnType<typeof vi.spyOn>;
  /** The popup's warnings (the LiveView test's map, registered twice, warns too). */
  const warnings = () =>
    warn.mock.calls.map((args: unknown[]) => args.join(' ')).filter((text: string) => text.includes('Popup "'));

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('a toggle from the server leaves it closed, warns once naming it, and the next toggle with a position opens it', () => {
    const m = mount(unplaced);
    const popup = Popup.instances[0];

    m.pushFromServer('popup:toggle', { popup_id: 'tip' });

    expect(popup.isOpen()).toBe(false);
    expect(popup.addTo).not.toHaveBeenCalled();
    expect(pushes(m)).toEqual([]);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain('"tip"');

    m.pushFromServer('popup:set_location', { popup_id: 'tip', lng_lat: [5, 6] });
    m.pushFromServer('popup:toggle', { popup_id: 'tip' });

    expect(popup.isOpen()).toBe(true);
    expect(popup.lngLat).toEqual([5, 6]);
    expect(pushes(m)).toEqual(['popup:opened']);
    expect(warnings()).toHaveLength(1);
  });

  it('open and toggle dispatched in the browser do the same, and open with a position opens it', () => {
    const m = mount(unplaced);
    const popup = Popup.instances[0];

    dispatch(m.el, 'maplibrex:popup_open', { popup_id: 'tip' });
    dispatch(m.el, 'maplibrex:popup_toggle', { popup_id: 'tip' });

    expect(popup.isOpen()).toBe(false);
    expect(pushes(m)).toEqual([]);
    expect(warnings()).toHaveLength(2);
    expect(warnings().every((text: string) => text.includes('"tip"'))).toBe(true);

    dispatch(m.el, 'maplibrex:popup_open', { popup_id: 'tip', lng_lat: [5, 6] });
    expect(popup.isOpen()).toBe(true);
    expect(pushes(m)).toEqual(['popup:opened']);
    expect(warnings()).toHaveLength(2);
  });

  it('open from the server without a position, after set_location, opens where it was put', () => {
    const m = mount(unplaced);
    m.pushFromServer('popup:set_location', { popup_id: 'tip', lng_lat: [7, 8] });

    m.pushFromServer('popup:open', { popup_id: 'tip' });

    expect(Popup.instances[0].isOpen()).toBe(true);
    expect(Popup.instances[0].lngLat).toEqual([7, 8]);
    expect(warnings()).toEqual([]);
  });

  it('`open` true with no `lng_lat` keeps it closed with one warning, and it opens when a position arrives', () => {
    const m = mount({ ...base, lngLat: undefined, open: true });
    const popup = Popup.instances[0];

    expect(popup.isOpen()).toBe(false);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toContain('"tip"');

    // Re-renders that change neither `open` nor `lng_lat` do not warn again.
    m.update({ ...base, lngLat: undefined, open: true, maxWidth: '300px' });
    expect(warnings()).toHaveLength(1);

    m.update({ ...base, lngLat: [3, 4], open: true, maxWidth: '300px' });
    expect(popup.isOpen()).toBe(true);
    expect(popup.lngLat).toEqual([3, 4]);
    expect(pushes(m)).toEqual(['popup:opened']);
    expect(warnings()).toHaveLength(1);
  });

  it('`open` turned true after set_location opens it where it was put, without a warning', () => {
    const m = mount(unplaced);
    m.pushFromServer('popup:set_location', { popup_id: 'tip', lng_lat: [7, 8] });

    m.update({ ...unplaced, open: true });

    expect(Popup.instances[0].isOpen()).toBe(true);
    expect(Popup.instances[0].lngLat).toEqual([7, 8]);
    expect(warnings()).toEqual([]);
  });

  it('a position removed by the server closes it, and a later toggle does not reopen it at the old one', () => {
    const m = mount();
    const popup = Popup.instances[0];

    m.update({ ...base, lngLat: undefined, open: false });
    expect(popup.isOpen()).toBe(false);

    m.pushFromServer('popup:toggle', { popup_id: 'tip' });
    expect(popup.isOpen()).toBe(false);
    expect(warnings()).toHaveLength(1);
  });

  it('a toggle before its map arrives does not open it on the map without a position', () => {
    const m = mount({ ...unplaced, mapId: 'later' });
    m.pushFromServer('popup:toggle', { popup_id: 'tip' });

    registerMap('later');

    expect(Popup.instances[0].isOpen()).toBe(false);
    expect(Popup.instances[0].addTo).not.toHaveBeenCalled();
    expect(pushes(m)).toEqual([]);
    expect(warnings()).toHaveLength(1);
  });

  it('a rebuilt popup without a position stays closed', () => {
    const m = mount(unplaced);

    m.update({ ...unplaced, anchor: 'top' });

    expect(Popup.instances).toHaveLength(2);
    expect(latest().isOpen()).toBe(false);
    expect(warnings()).toEqual([]);
  });

  it('the toggle helper, run through LiveView, leaves a popup without a position closed', () => {
    const view = renderLiveView(
      `<div id="map" phx-hook="MapHook"></div>` +
        `<div id="tip" phx-hook="PopupHook" data-config='${JSON.stringify(withEvents(unplaced))}'>${slot('Hello')}</div>` +
        '<button id="toggle">Toggle</button>'
    );
    const toggle = JSON.stringify([['dispatch', { event: 'maplibrex:popup_toggle', to: '#tip', detail: { popup_id: 'tip' } }]]);

    view.execJS(document.getElementById('toggle')!, toggle);

    expect(Popup.instances[0].isOpen()).toBe(false);
    expect(view.pushes).toEqual([]);
    expect(warnings()).toHaveLength(1);
  });
});

describe('JS commands, in the browser (#22)', () => {
  const dispatch = (el: Element, event: string, detail: Record<string, unknown> = {}) =>
    el.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));

  it('open, close, toggle and set_location act on the popup, pushing only its own events', () => {
    const m = mount({ ...base, open: false });
    const popup = Popup.instances[0];

    dispatch(m.el, 'maplibrex:popup_open', { popup_id: 'tip', lng_lat: [5, 6] });
    expect(popup.isOpen()).toBe(true);
    expect(popup.lngLat).toEqual([5, 6]);

    dispatch(m.el, 'maplibrex:popup_toggle', { popup_id: 'tip' });
    expect(popup.isOpen()).toBe(false);
    dispatch(m.el, 'maplibrex:popup_toggle', { popup_id: 'tip' });
    expect(popup.isOpen()).toBe(true);

    dispatch(m.el, 'maplibrex:popup_set_location', { popup_id: 'tip', lng_lat: [7, 8] });
    expect(popup.lngLat).toEqual([7, 8]);
    expect(popup.isOpen()).toBe(true);

    dispatch(m.el, 'maplibrex:popup_close', { popup_id: 'tip' });
    expect(popup.isOpen()).toBe(false);

    expect(pushes(m)).toEqual(['popup:opened', 'popup:closed', 'popup:opened', 'popup:closed']);
  });

  it('set_location moves a closed popup without opening it', () => {
    const m = mount({ ...base, open: false });

    dispatch(m.el, 'maplibrex:popup_set_location', { lng_lat: [7, 8] });

    expect(Popup.instances[0].lngLat).toEqual([7, 8]);
    expect(Popup.instances[0].isOpen()).toBe(false);
  });

  it('what they do holds until a re-render changes `open` or the position', () => {
    const m = mount();
    const popup = Popup.instances[0];

    dispatch(m.el, 'maplibrex:popup_close');
    rerender(m, base, 'Other');
    expect(popup.isOpen()).toBe(false);

    m.update({ ...base, lngLat: [3, 4] });
    expect(popup.isOpen()).toBe(true);
  });

  it('act on the popup that replaced the first one', () => {
    const m = mount();
    m.update({ ...base, anchor: 'top' });

    dispatch(m.el, 'maplibrex:popup_close');

    expect(latest().isOpen()).toBe(false);
  });

  it('run from the ops the helpers render, through LiveView', () => {
    const view = renderLiveView(
      `<div id="map" phx-hook="MapHook"></div>` +
        `<div id="tip" phx-hook="PopupHook" data-config='${JSON.stringify(withEvents({ ...base, open: false }))}'>${slot('Hello')}</div>` +
        '<button id="show">Show</button>'
    );

    view.execJS(
      document.getElementById('show')!,
      JSON.stringify([['dispatch', { event: 'maplibrex:popup_open', to: '#tip', detail: { popup_id: 'tip', lng_lat: [5, 6] } }]])
    );

    const popup = Popup.instances[0];
    expect(popup.isOpen()).toBe(true);
    expect(popup.lngLat).toEqual([5, 6]);
    expect(view.pushes.map(([event]) => event)).toEqual(['popup:opened']);
  });

  it('are not taken from events dispatched inside the popup element, and stop with the popup', () => {
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    const remove = vi.spyOn(HTMLElement.prototype, 'removeEventListener');
    const commands = (spy: typeof add) =>
      spy.mock.calls.filter(([type]) => String(type).startsWith('maplibrex:')).map(([type, listener]) => [type, listener]);
    const m = mount({ ...base, open: false });

    dispatch(m.el.querySelector('[data-popup-content]')!, 'maplibrex:popup_open');
    expect(Popup.instances[0].isOpen()).toBe(false);

    expect(commands(add).map(([type]) => type).sort()).toEqual([
      'maplibrex:popup_close',
      'maplibrex:popup_open',
      'maplibrex:popup_set_location',
      'maplibrex:popup_toggle'
    ]);
    m.destroy();
    expect(commands(remove)).toEqual(commands(add));
  });
});
