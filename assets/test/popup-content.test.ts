/**
 * A `<.popup>`'s slot is its content, and exists once in the document (#66).
 *
 * The popup shows the very elements LiveView rendered in the slot, moved
 * into the MapLibre popup while it is on the map, instead of a copy of their
 * HTML: ids are unique, and `phx-click`, forms, labels and `phx-hook`
 * elements inside work. These tests run in a real LiveView (see
 * `renderLiveView`), whose patches must keep reaching that content, wherever
 * it is shown, through re-renders, closing and reopening, the popup's or
 * the map's removal, a rejoin and LiveComponent patches.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { type FakeMap, Popup } from './mocks/maplibre-gl';
import { renderLiveView, resetEnvironment } from './helpers';

const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** What `<.map id="map" />` renders: LiveView never patches inside it (lib/maplibrex/components/map.ex). */
const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore" class="maplibrex-map"></div>';

/** What `<.popup id={id} map_id="map" lng_lat={[1, 2]} ...>slot</.popup>` renders (lib/maplibrex/components/popup.ex). */
function popup(slot: string, config: Record<string, unknown> = {}, id = 'tip'): string {
  const full = {
    id,
    mapId: 'map',
    maxWidth: '240px',
    closeButton: true,
    closeOnClick: true,
    closeOnMove: false,
    anchor: 'auto',
    open: true,
    lngLat: [1, 2],
    ...config
  };
  return (
    `<div id="${id}" phx-hook="PopupHook" data-config="${attr(full)}" style="display: none;">\n` +
    `  <div id="${id}-content" data-popup-content style="display: contents;">\n    ${slot}\n  </div>\n</div>`
  );
}

const button = (label = 'More', n = 1) => `<button id="more" phx-click="more" phx-value-n="${n}">${label}</button>`;
const count = (selector: string) => document.querySelectorAll(selector).length;
/** The content element of the MapLibre popup of the popup with `id`, while it is on the map. */
const shown = (id = 'tip') => {
  const popups = Popup.instances.filter((p) => p.isOpen() && p.getElement());
  return popups
    .map((p) => p.getElement()!.querySelector<HTMLElement>('.maplibregl-popup-content'))
    .find((content) => content?.querySelector(`#${id}-content`));
};
const home = (id = 'tip') => document.getElementById(id)!;

/** A hook that records what LiveView does with the element it is on. */
function probe() {
  const calls: [string, HTMLElement][] = [];
  const hook = {
    mounted(this: { el: HTMLElement }) {
      calls.push(['mounted', this.el]);
    },
    updated(this: { el: HTMLElement }) {
      calls.push(['updated', this.el]);
    },
    destroyed(this: { el: HTMLElement }) {
      calls.push(['destroyed', this.el]);
    }
  };
  return { calls, hooks: { Probe: hook } };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('while the popup is open', () => {
  it('its slot is shown in the MapLibre popup, once: the elements LiveView rendered, not a copy', () => {
    renderLiveView(MAP + popup(button()));

    expect(count('#more')).toBe(1);
    expect(shown()!.querySelector('#more')).toBe(document.getElementById('more'));
    expect(home().querySelector('#more')).toBeNull();
    // Before the close button, as MapLibre puts the content it is given.
    expect(shown()!.lastElementChild!.className).toBe('maplibregl-popup-close-button');
  });

  it('LiveView patches it in place: the same elements, with their new text and attributes, still once', () => {
    const lv = renderLiveView(MAP + popup(button('More', 1)));
    const more = document.getElementById('more')!;

    lv.render(MAP + popup(button('Even more', 2)));

    expect(document.getElementById('more')).toBe(more);
    expect(more.textContent).toBe('Even more');
    expect(more.getAttribute('phx-value-n')).toBe('2');
    expect(shown()!.contains(more)).toBe(true);
    expect(count('#more')).toBe(1);
  });

  it('elements added to and removed from the slot come and go in the popup', () => {
    const lv = renderLiveView(MAP + popup('<span id="a">A</span><span id="b">B</span>'));

    lv.render(MAP + popup('<span id="a">A</span><span id="c">C</span>'));

    expect(count('#b')).toBe(0);
    expect(count('#a')).toBe(1);
    expect(shown()!.querySelector('#c')).not.toBeNull();
  });

  it('a phx-hook element in it is mounted once, on the element shown, updated in place and destroyed with it', () => {
    const { calls, hooks } = probe();
    const inner = (text: string) => `<div id="inner" phx-hook="Probe">${text}</div>`;
    const lv = renderLiveView(MAP + popup(inner('one')), { hooks });
    const el = document.getElementById('inner')!;

    expect(calls).toEqual([['mounted', el]]);
    expect(shown()!.contains(el)).toBe(true);

    lv.render(MAP + popup(inner('two')));
    expect(calls).toEqual([
      ['mounted', el],
      ['updated', el]
    ]);
    expect(el.textContent).toBe('two');
    expect(shown()!.contains(el)).toBe(true);

    lv.render(MAP + popup('nothing'));
    expect(calls.map(([name]) => name)).toEqual(['mounted', 'updated', 'destroyed']);
    expect(count('#inner')).toBe(0);
  });

  it('a focused input keeps its focus and selection through a re-render of the popup', () => {
    const form = (hint: string) =>
      `<form id="f" phx-change="validate"><input id="name" name="name" value="Ana"><p id="hint">${hint}</p></form>`;
    const lv = renderLiveView(MAP + popup(form('')));
    const input = document.getElementById('name') as HTMLInputElement;
    input.focus();
    input.setSelectionRange(1, 2);

    lv.render(MAP + popup(form('Looks good')));

    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2]);
    expect(document.getElementById('hint')!.textContent).toBe('Looks good');
    expect(shown()!.contains(input)).toBe(true);
  });
});

describe('closed', () => {
  it('a closed popup keeps its slot in its own element, once, where LiveView patches it', () => {
    const lv = renderLiveView(MAP + popup(button('More', 1), { open: false }));
    const more = document.getElementById('more')!;
    expect(home().contains(more)).toBe(true);

    lv.render(MAP + popup(button('Changed', 2), { open: false }));

    expect(document.getElementById('more')).toBe(more);
    expect(more.textContent).toBe('Changed');
    expect(count('#more')).toBe(1);

    // Content changed while closed is what it shows when it opens.
    lv.render(MAP + popup(button('Changed', 2), { open: true }));
    expect(shown()!.querySelector('#more')).toBe(more);
    expect(count('#more')).toBe(1);
  });

  it('closed by the user, its content goes back to its element; reopened, the same elements come back', () => {
    const lv = renderLiveView(MAP + popup(button()) + '<button id="toggle">Toggle</button>');
    const more = document.getElementById('more')!;

    shown()!.querySelector<HTMLButtonElement>('.maplibregl-popup-close-button')!.click();

    expect(Popup.instances[0].isOpen()).toBe(false);
    expect(document.querySelector('#map .maplibregl-popup')).toBeNull();
    expect(home().contains(more)).toBe(true);
    expect(count('#more')).toBe(1);

    lv.render(MAP + popup(button('Again', 3)) + '<button id="toggle">Toggle</button>');
    expect(more.textContent).toBe('Again');
    expect(home().contains(more)).toBe(true);

    lv.execJS(
      document.getElementById('toggle')!,
      JSON.stringify([['dispatch', { event: 'maplibrex:popup_toggle', to: '#tip', detail: { popup_id: 'tip' } }]])
    );
    expect(shown()!.querySelector('#more')).toBe(more);
    expect(count('#more')).toBe(1);
  });

  it('a popup rebuilt for a new option shows the same elements', () => {
    const lv = renderLiveView(MAP + popup(button()));
    const more = document.getElementById('more')!;

    lv.render(MAP + popup(button(), { anchor: 'top' }));

    expect(Popup.instances).toHaveLength(2);
    expect(Popup.instances[0].isOpen()).toBe(false);
    expect(shown()!.querySelector('#more')).toBe(more);
    expect(count('#more')).toBe(1);
  });
});

describe('removal', () => {
  it('a popup removed from the page while open takes its content along, and the hooks in it are destroyed', () => {
    const { calls, hooks } = probe();
    const lv = renderLiveView(MAP + popup(button() + '<div id="inner" phx-hook="Probe"></div>'), { hooks });
    const popupInstance = Popup.instances[0];

    lv.render(MAP);

    expect(count('#more')).toBe(0);
    expect(count('#inner')).toBe(0);
    expect(calls.map(([name]) => name)).toEqual(['mounted', 'destroyed']);
    expect(popupInstance.isOpen()).toBe(false);
    expect(document.querySelector('#map .maplibregl-popup')).toBeNull();
  });

  it('when the map goes first, the content goes back to the popup element, stays patchable, and its hooks live on', () => {
    const { calls, hooks } = probe();
    const slot = (label: string) => button(label) + '<div id="inner" phx-hook="Probe"></div>';
    const lv = renderLiveView(MAP + popup(slot('More')), { hooks });
    const more = document.getElementById('more')!;

    lv.render(popup(slot('More')));

    expect(MapManager.get('map')).toBeUndefined();
    expect(Popup.instances[0].isOpen()).toBe(false);
    expect(home().contains(more)).toBe(true);
    expect(count('#more')).toBe(1);
    expect(calls.map(([name]) => name)).toEqual(['mounted']);

    lv.render(popup(slot('Later')));
    expect(document.getElementById('more')).toBe(more);
    expect(more.textContent).toBe('Later');
    expect(calls.map(([name]) => name)).toEqual(['mounted']);
  });

  it('when the map goes in a re-render that leaves the popup alone, its content and hooks survive too', () => {
    // In a LiveComponent the re-render does not touch, LiveView skips the popup's element.
    const { calls, hooks } = probe();
    const lv = renderLiveView(MAP, {
      hooks,
      component: `<div id="card">${popup(button() + '<div id="inner" phx-hook="Probe"></div>')}</div>`
    });
    const more = document.getElementById('more')!;

    lv.render('');

    expect(MapManager.get('map')).toBeUndefined();
    expect(home().contains(more)).toBe(true);
    expect(count('#more')).toBe(1);
    expect(calls.map(([name]) => name)).toEqual(['mounted']);
  });

  it('when the map goes in the same re-render that changes the popup, the content survives too', () => {
    const lv = renderLiveView(MAP + popup(button('More')));
    const more = document.getElementById('more')!;

    lv.render(popup(button('Changed'), { maxWidth: '300px' }));

    expect(home().contains(more)).toBe(true);
    expect(more.textContent).toBe('Changed');
    expect(count('#more')).toBe(1);
  });
});

describe('the rest of the page', () => {
  it('a basemap switch leaves the content where it is', () => {
    const lv = renderLiveView(MAP + popup(button()));
    const more = document.getElementById('more')!;
    const map = MapManager.get('map') as unknown as FakeMap;

    changeStyle(map as never, 'https://example.com/style.json');
    map.respondToStyleRequest();
    lv.render(MAP + popup(button('After')));

    expect(shown()!.querySelector('#more')).toBe(more);
    expect(more.textContent).toBe('After');
  });

  it('two popups each show their own content, once', () => {
    const two = (a: string, b: string) =>
      MAP + popup(`<b id="a-text">${a}</b>`, {}, 'a') + popup(`<b id="b-text">${b}</b>`, { lngLat: [3, 4] }, 'b');
    const lv = renderLiveView(two('A', 'B'));

    lv.render(two('A2', 'B2'));

    expect(shown('a')!.querySelector('#a-text')!.textContent).toBe('A2');
    expect(shown('b')!.querySelector('#b-text')!.textContent).toBe('B2');
    expect(shown('a')!.querySelector('#b-text')).toBeNull();
    expect(count('#a-text') + count('#b-text')).toBe(2);
  });

  it('a rejoin after a lost connection patches the content where it is shown', () => {
    const lv = renderLiveView(MAP + popup(button('More')));
    const more = document.getElementById('more')!;

    lv.rejoin(MAP + popup(button('Rejoined')));

    expect(document.getElementById('more')).toBe(more);
    expect(more.textContent).toBe('Rejoined');
    expect(shown()!.contains(more)).toBe(true);
    expect(count('#more')).toBe(1);
  });

  it('a popup in a LiveComponent, patched alone, is patched where it is shown, removals included', () => {
    const component = (slot: string) => `<div id="card">${popup(slot)}</div>`;
    const lv = renderLiveView(MAP, { component: component('<span id="a">A</span><span id="b">B</span>') });
    const a = document.getElementById('a')!;

    lv.renderComponent(component('<span id="a">A2</span>'));

    expect(document.getElementById('a')).toBe(a);
    expect(a.textContent).toBe('A2');
    expect(count('#b')).toBe(0);
    expect(shown()!.contains(a)).toBe(true);
  });
});

describe('LiveView bindings in the popup', () => {
  it('a click on a button in it reaches the LiveView with its values, before and after a re-render', () => {
    const lv = renderLiveView(MAP + popup(button('More', 1)), { bindings: true });

    document.getElementById('more')!.click();
    lv.render(MAP + popup(button('More', 2)));
    document.getElementById('more')!.click();

    expect(lv.events.map(([type, event, value]) => [type, event, (value as { n: string }).n])).toEqual([
      ['click', 'more', '1'],
      ['click', 'more', '2']
    ]);
  });

  it('an input in it pushes phx-change with its value', () => {
    const form = '<form id="f" phx-change="validate"><input id="name" name="name" value="Ana"></form>';
    const lv = renderLiveView(MAP + popup(form), { bindings: true });
    const input = document.getElementById('name') as HTMLInputElement;

    input.value = 'Ada';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    expect(lv.events.map(([type, event]) => [type, event])).toEqual([['form', 'validate']]);
    expect(String(lv.events[0][2])).toContain('name=Ada');
  });

  it('a JS command aimed at an element in it reaches the element shown, and holds through a re-render', () => {
    const lv = renderLiveView(MAP + popup(button('More')) + '<button id="mark">Mark</button>');

    lv.execJS(document.getElementById('mark')!, JSON.stringify([['set_attr', { attr: ['data-marked', 'yes'], to: '#more' }]]));
    lv.render(MAP + popup(button('Changed')) + '<button id="mark">Mark</button>');

    const more = shown()!.querySelector('#more')!;
    expect(more.getAttribute('data-marked')).toBe('yes');
    expect(more.textContent).toBe('Changed');
  });

  it('a form in it submits its fields, and its label points at its input', () => {
    const form =
      '<form id="f" phx-submit="save"><label id="label" for="name">Name</label>' +
      '<input id="name" name="name" value="Ana"><button id="go">Save</button></form>';
    const lv = renderLiveView(MAP + popup(form), { bindings: true });

    document.getElementById('go')!.click();

    expect((document.getElementById('label') as HTMLLabelElement).control).toBe(document.getElementById('name'));
    expect(shown()!.contains(document.getElementById('name'))).toBe(true);
    expect(lv.events).toHaveLength(1);
    expect(lv.events[0].slice(0, 2)).toEqual(['form', 'save']);
    expect(String(lv.events[0][2])).toContain('name=Ana');
  });
});
