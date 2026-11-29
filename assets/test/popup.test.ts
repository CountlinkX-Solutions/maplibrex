/**
 * PopupHook keeps a MapLibre popup for a `<.popup>`: its options, content
 * (the component's slot), position and open state follow the component's
 * config after mount (#37), it waits for its map, and it pushes
 * `popup:opened` and `popup:closed`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { PopupHook } from '../js/maplibrex/hooks';
import { type FakeMap, Popup } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment } from './helpers';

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

/** Re-render the slot with `html` and the config with `config`, then run `updated()`. */
function rerender(m: MountedHook, config: Record<string, unknown>, html?: string): void {
  if (html !== undefined) m.el.querySelector('[data-popup-content]')!.innerHTML = html;
  m.update(config);
}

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

  it('shows new slot content, and leaves unchanged content alone', () => {
    const m = mount();
    const popup = Popup.instances[0];
    expect(popup.html).toBe('Hello');

    rerender(m, { ...base, lngLat: [3, 4] });
    expect(popup.setHTML).toHaveBeenCalledTimes(1);

    rerender(m, base, '<b>Bye</b>');
    expect(popup.html).toBe('<b>Bye</b>');
    expect(popup.setHTML).toHaveBeenCalledTimes(2);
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
    ['class_name', { className: 'fancy' }, 'className', 'fancy']
  ])('builds a new popup when %s changes, keeping content, position and open state, silently', (_n, change, option, value) => {
    const m = mount();
    const first = Popup.instances[0];

    rerender(m, { ...base, ...change }, 'Changed');

    expect(Popup.instances).toHaveLength(2);
    const second = Popup.instances[1];
    expect(second.options[option]).toBe(value);
    expect(second.html).toBe('Changed');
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
    expect(popup.html).toBe('Later');
    expect(pushes(m)).toEqual([]);
  });

  it('a popup destroyed before its map registers never opens', () => {
    const m = mount({ ...base, mapId: 'later' });
    m.destroy();

    registerMap('later');

    expect(Popup.instances.every((popup) => !popup.isOpen())).toBe(true);
  });

  it('works when rendered before its map in the template, and follows the slot through LiveView patches', () => {
    const config = (lngLat: number[]) => JSON.stringify({ ...base, mapId: 'tpl', lngLat });
    const html = (lngLat: number[], content: string) =>
      `<div id="tip" phx-hook="PopupHook" data-config='${config(lngLat)}'>${slot(content)}</div>` +
      '<div id="tpl" phx-hook="MapHook"></div>';
    const view = renderLiveView(html([1, 2], 'Hello'));

    const popup = Popup.instances[0];
    expect(popup.isOpen()).toBe(true);
    expect(popup.map).toBe(MapManager.get('tpl'));

    view.render(html([3, 4], 'Moved'));
    expect(popup.lngLat).toEqual([3, 4]);
    expect(popup.html).toBe('Moved');
  });

  it('a basemap switch leaves the popup open, and changes during it apply at once', () => {
    const m = mount();
    const popup = Popup.instances[0];

    changeStyle(map as never, 'https://example.com/style.json');
    rerender(m, { ...base, lngLat: [3, 4] }, 'During');
    expect(popup.lngLat).toEqual([3, 4]);
    expect(popup.html).toBe('During');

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
        `<div id="tip" phx-hook="PopupHook" data-config='${JSON.stringify({ ...base, open: false })}'>${slot('Hello')}</div>` +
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
