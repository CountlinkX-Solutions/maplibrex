import { afterEach, describe, expect, it } from 'vitest';
import { mountHook, registerMap, renderLiveView, resetEnvironment } from './helpers';
import {
  ControlHook,
  ControlButtonHook,
  ControlGroupHook,
  ZoomRangeHook
} from '../js/maplibrex/hooks';

// The markup below mirrors what lib/maplibrex/components/{control,control_button,
// control_group,zoom_range}.ex render around `data-config`.
describe('custom control hooks against their component markup', () => {
  afterEach(resetEnvironment);

  it('ControlHook adds the slot content to the map as a control', () => {
    const map = registerMap('m');
    const { el } = mountHook(
      ControlHook,
      { id: 'c1', mapId: 'm', position: 'top-left', className: '' },
      '<div id="c1-content"><span>hi</span></div>'
    );

    expect(map.controlPositions['top-left'].querySelector('.maplibregl-ctrl #c1-content span')).not.toBeNull();
    expect(el.querySelector('#c1-content')).toBeNull();
  });

  it('ControlGroupHook adds the slot content with its orientation class', () => {
    const map = registerMap('m');
    mountHook(
      ControlGroupHook,
      { id: 'g1', mapId: 'm', position: 'top-right', orientation: 'horizontal', className: '' },
      '<div id="g1-content"></div>'
    );

    const container = map.controlPositions['top-right'].querySelector('#g1-content')!.parentElement!;
    expect(container.className).toContain('control-group-horizontal');
  });

  it('ControlButtonHook adds the button and tracks the active state', () => {
    const map = registerMap('m');
    const m = mountHook(
      ControlButtonHook,
      { id: 'b1', mapId: 'm', position: 'top-right', tooltip: 'Go', active: false },
      '<button id="b1-button" type="button">L</button>'
    );

    const button = map.controlPositions['top-right'].querySelector('.maplibregl-ctrl #b1-button')!;
    expect(button).not.toBeNull();

    m.update({ id: 'b1', mapId: 'm', position: 'top-right', tooltip: 'Go', active: true });
    expect(button.classList.contains('maplibregl-ctrl-active')).toBe(true);
  });

  it('ControlButtonHook forwards phx-* bindings from the wrapper to the moved button', () => {
    registerMap('m');
    const el = document.createElement('div');
    el.id = 'b2';
    el.setAttribute('phx-click', 'locate');
    el.setAttribute('phx-value-kind', 'gps');
    el.dataset.config = JSON.stringify({ id: 'b2', mapId: 'm', position: 'top-right' });
    el.innerHTML = '<button id="b2-button" type="button">L</button>';
    document.body.appendChild(el);

    const hook: any = Object.create(ControlButtonHook);
    hook.el = el;
    hook.mounted();

    const button = document.getElementById('b2-button')!;
    expect(button.getAttribute('phx-click')).toBe('locate');
    expect(button.getAttribute('phx-value-kind')).toBe('gps');
    // The hook attribute itself must never be copied.
    expect(button.hasAttribute('phx-hook')).toBe(false);
  });

  describe('ControlButtonHook binding forwarding', () => {
    function mountButton(attrs: Record<string, string>) {
      registerMap('m');
      const el = document.createElement('div');
      el.id = 'b3';
      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      el.dataset.config = JSON.stringify({ id: 'b3', mapId: 'm', position: 'top-right' });
      el.innerHTML = '<button id="b3-button" type="button">L</button>';
      document.body.appendChild(el);
      const hook: any = Object.create(ControlButtonHook);
      hook.el = el;
      hook.mounted();
      return { el, hook, button: document.getElementById('b3-button')! };
    }

    it('forwards only event bindings and their values', () => {
      const { button } = mountButton({
        'phx-click': 'go',
        'phx-value-id': '7',
        'phx-target': '#t',
        'phx-disable-with': '...',
        'phx-keydown': 'k',
        'phx-key': 'Enter',
        'phx-debounce': '100',
        'phx-throttle': '50',
        'phx-hook': 'ControlButtonHook',
        'phx-update': 'ignore',
        'phx-mounted': '[]',
        'phx-remove': '[]',
        'phx-connected': '[]',
        'phx-disconnected': '[]'
      });

      ['phx-click', 'phx-value-id', 'phx-target', 'phx-disable-with', 'phx-keydown',
        'phx-key', 'phx-debounce', 'phx-throttle'].forEach((n) =>
        expect(button.hasAttribute(n), n).toBe(true)
      );
      ['phx-hook', 'phx-update', 'phx-mounted', 'phx-remove', 'phx-connected', 'phx-disconnected']
        .forEach((n) => expect(button.hasAttribute(n), n).toBe(false));
    });

    // LiveView runs a window binding for every element in the document that
    // carries it, hidden or not: on both the wrapper and the button, each
    // window event would be pushed twice.
    it('leaves window bindings on the wrapper only', () => {
      const { button } = mountButton({
        'phx-window-keydown': 'k',
        'phx-window-keyup': 'k',
        'phx-window-focus': 'f',
        'phx-window-blur': 'b'
      });

      expect(document.querySelectorAll('[phx-window-keydown]')).toHaveLength(1);
      ['phx-window-keydown', 'phx-window-keyup', 'phx-window-focus', 'phx-window-blur']
        .forEach((n) => expect(button.hasAttribute(n), n).toBe(false));
    });

    it('removes forwarded bindings that disappear from the wrapper on update', () => {
      const { el, hook, button } = mountButton({ 'phx-click': 'go', 'phx-value-id': '7' });
      button.setAttribute('data-keep', 'yes');

      el.removeAttribute('phx-value-id');
      el.setAttribute('phx-click', 'other');
      hook.updated();

      expect(button.getAttribute('phx-click')).toBe('other');
      expect(button.hasAttribute('phx-value-id')).toBe(false);
      expect(button.getAttribute('data-keep')).toBe('yes');
    });
  });

  it('ZoomRangeHook hides its content outside the range and unsubscribes on destroy', () => {
    const map = registerMap('m');
    map.zoom = 3;
    const m = mountHook(
      ZoomRangeHook,
      { id: 'z1', mapId: 'm', min: 5, max: 10 },
      '<div id="z1-content">x</div>'
    );
    const content = m.el.querySelector('#z1-content') as HTMLElement;

    expect(content.style.display).toBe('none');
    map.zoom = 7;
    map.emit('zoom');
    expect(content.style.display).toBe('');

    m.destroy();
    expect(map.listenerCount('zoom')).toBe(0);
  });
});

// Server-rendered markup, as the components produce it.
const attr = (value: unknown) =>
  String(typeof value === 'string' ? value : JSON.stringify(value)).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

const MAP = '<div id="m" phx-hook="MapHook" phx-update="ignore"></div>';

function controlButton({ active = false, tooltip = 'Filter', cls = '', label = 'F', bindings = 'phx-click="toggle_filter"' } = {}) {
  const config = { id: 'f', mapId: 'm', position: 'top-right', tooltip, active, hasSlot: false, icon: label };
  return `<div id="f" phx-hook="ControlButtonHook" data-config="${attr(config)}" style="display: none;" ${bindings}>` +
    `<button id="f-button" type="button" class="maplibregl-ctrl-icon ${cls}" title="${tooltip}" aria-label="${tooltip}">${label}</button>` +
    '</div>';
}

function control(slot: string) {
  const config = { id: 'c', mapId: 'm', position: 'top-left', className: 'panel' };
  return `<div id="c" phx-hook="ControlHook" data-config="${attr(config)}" style="display: none;">` +
    `<div id="c-content" class="panel">${slot}</div></div>`;
}

function controlGroup(slot: string) {
  const config = { id: 'g', mapId: 'm', position: 'bottom-left', orientation: 'horizontal', className: '' };
  return `<div id="g" phx-hook="ControlGroupHook" data-config="${attr(config)}" style="display: none;">` +
    `<div id="g-content" class="control-group-horizontal ">${slot}</div></div>`;
}

/** The single element with this id; fails if there is none or more than one. */
function only(id: string): HTMLElement {
  const found = document.querySelectorAll(`[id="${id}"]`);
  expect(found, `elements with id "${id}"`).toHaveLength(1);
  return found[0] as HTMLElement;
}

/** Whether `el` is shown as a MapLibre control in that corner of map "m". */
const inMapControl = (el: Element, position: string) =>
  el.closest(`#m .maplibregl-ctrl-${position} > .maplibregl-ctrl`) !== null;

/** Whether map "m" shows no control at all. */
const noControls = () => document.querySelector('#m .maplibregl-ctrl') === null;

// LiveView's patch finds an element by id anywhere in the view, including the
// moved control content inside the map's `phx-update="ignore"` element, and
// puts it back where the server rendered it: the hidden wrapper (#2).
describe('custom controls across LiveView re-renders (#2)', () => {
  afterEach(resetEnvironment);

  it('control_button stays in the map with the newly rendered state and bindings', () => {
    const lv = renderLiveView(MAP + controlButton());

    lv.render(MAP + controlButton({
      active: true,
      tooltip: 'Filtering',
      cls: 'wide',
      label: 'On',
      bindings: 'phx-click="toggle_filter" phx-value-scope="all"'
    }));

    let button = only('f-button');
    expect(inMapControl(button, 'top-right')).toBe(true);
    expect(button.classList.contains('maplibregl-ctrl-active')).toBe(true);
    expect(button.classList.contains('wide')).toBe(true);
    expect(button.title).toBe('Filtering');
    expect(button.textContent).toBe('On');
    expect(button.getAttribute('phx-click')).toBe('toggle_filter');
    expect(button.getAttribute('phx-value-scope')).toBe('all');

    lv.render(MAP + controlButton({ active: false, bindings: 'phx-click="clear_filter"' }));

    button = only('f-button');
    expect(inMapControl(button, 'top-right')).toBe(true);
    expect(button.classList.contains('maplibregl-ctrl-active')).toBe(false);
    expect(button.getAttribute('phx-click')).toBe('clear_filter');
    expect(button.hasAttribute('phx-value-scope')).toBe(false);

    lv.render(MAP);
    expect(document.getElementById('f-button')).toBeNull();
    expect(noControls()).toBe(true);
  });

  it('control stays in the map with its new slot content, and leaves it when removed', () => {
    const lv = renderLiveView(MAP + control('<button phx-click="toggle_layers">Layers: 1</button>'));

    lv.render(MAP + control('<button phx-click="toggle_layers">Layers: 2</button>'));

    const content = only('c-content');
    expect(inMapControl(content, 'top-left')).toBe(true);
    expect(content.textContent).toBe('Layers: 2');
    expect(content.querySelector('button')!.getAttribute('phx-click')).toBe('toggle_layers');

    lv.render(MAP);
    expect(document.getElementById('c-content')).toBeNull();
    expect(noControls()).toBe(true);
  });

  it('control_group stays in the map with its new slot content, and leaves it when removed', () => {
    const lv = renderLiveView(MAP + controlGroup('<button phx-click="north">N</button>'));

    lv.render(MAP + controlGroup('<button phx-click="north">N</button><button phx-click="home">H</button>'));

    const content = only('g-content');
    expect(inMapControl(content, 'bottom-left')).toBe(true);
    expect(Array.from(content.querySelectorAll('button'), (b) => b.getAttribute('phx-click'))).toEqual(['north', 'home']);

    lv.render(MAP);
    expect(document.getElementById('g-content')).toBeNull();
    expect(noControls()).toBe(true);
  });

  it('zoom_range keeps out-of-range content hidden after a re-render', () => {
    const zoomRange = (text: string) =>
      `<div id="z" phx-hook="ZoomRangeHook" data-config="${attr({ id: 'z', mapId: 'm', min: 8, max: null })}">` +
      `<div id="z-content">${text}</div></div>`;
    const lv = renderLiveView(MAP + zoomRange('Zoom in'));
    expect(only('z-content').style.display).toBe('none'); // the map is at zoom 5

    lv.render(MAP + zoomRange('Zoom in further'));

    expect(only('z-content').style.display).toBe('none');
    expect(only('z-content').textContent).toBe('Zoom in further');
  });
});

// A control_button inside a control_group (or a control), as the components
// render it: the button's own hidden element, inside the group's content
// element, which the group shows on the map (#38).
function nestedButton(id: string, { label = id.toUpperCase(), active = false, click = `press_${id}` } = {}) {
  const config = { id, mapId: 'm', position: 'top-right', tooltip: `Tip ${id}`, active, hasSlot: false, icon: label };
  return `<div id="${id}" phx-hook="ControlButtonHook" class="maplibrex-control-button" data-config="${attr(config)}" style="display: none;" phx-click="${click}" phx-value-id="${id}">` +
    `<button id="${id}-button" type="button" class="maplibregl-ctrl-icon " title="Tip ${id}" aria-label="Tip ${id}">${label}</button>` +
    '</div>';
}

function groupOf(buttons: string, { position = 'top-left', orientation = 'vertical' } = {}) {
  const config = { id: 'g', mapId: 'm', position, orientation, className: '' };
  return `<div id="g" phx-hook="ControlGroupHook" data-config="${attr(config)}" style="display: none;">` +
    `<div id="g-content" class="maplibrex-control-group maplibrex-control-group-${orientation} control-group-${orientation} " data-maplibrex-control-content>${buttons}</div></div>`;
}

function controlOf(buttons: string) {
  const config = { id: 'c', mapId: 'm', position: 'top-left', className: '' };
  return `<div id="c" phx-hook="ControlHook" data-config="${attr(config)}" style="display: none;">` +
    `<div id="c-content" class="" data-maplibrex-control-content>${buttons}</div></div>`;
}

/** The map controls of map "m", as elements, in a corner. */
const controlsIn = (position: string) => Array.from(document.querySelectorAll(`#m .maplibregl-ctrl-${position} > .maplibregl-ctrl`));

describe('control_button components nested in a control_group (#38)', () => {
  afterEach(resetEnvironment);

  it('are shown inside the group, in their order, not as controls of their own', () => {
    renderLiveView(MAP + groupOf(nestedButton('in') + nestedButton('out')));

    expect(controlsIn('top-right')).toHaveLength(0);
    const [group] = controlsIn('top-left');
    expect(controlsIn('top-left')).toHaveLength(1);
    expect(Array.from(group.querySelectorAll('button'), (b) => b.id)).toEqual(['in-button', 'out-button']);
    for (const id of ['in', 'out']) {
      expect(only(id).style.display, `${id} is shown in place`).toBe('contents');
      expect(only(`${id}-button`).closest('#g-content')).not.toBeNull();
    }
  });

  it('follow their label, active state and bindings through re-renders, and stay in the group', () => {
    const lv = renderLiveView(MAP + groupOf(nestedButton('in') + nestedButton('out')));

    lv.render(MAP + groupOf(nestedButton('in', { label: 'Plus', active: true, click: 'zoom_more' }) + nestedButton('out')));

    const button = only('in-button');
    expect(button.closest('#m .maplibregl-ctrl-top-left #g-content')).not.toBeNull();
    expect(button.textContent).toBe('Plus');
    expect(button.classList.contains('maplibregl-ctrl-active')).toBe(true);
    expect(button.getAttribute('phx-click')).toBe('zoom_more');
    expect(only('in').style.display).toBe('contents');
    expect(controlsIn('top-right')).toHaveLength(0);

    lv.render(MAP + groupOf(nestedButton('in') + nestedButton('out')));
    expect(only('in-button').classList.contains('maplibregl-ctrl-active')).toBe(false);
  });

  it('push their click once, with their values, before and after a re-render', () => {
    const lv = renderLiveView(MAP + groupOf(nestedButton('in') + nestedButton('out')), { bindings: true });

    only('in-button').click();
    lv.render(MAP + groupOf(nestedButton('in', { label: 'Plus' }) + nestedButton('out')));
    only('out-button').click();

    expect(lv.events.map(([type, event, value]) => [type, event, (value as { id: string }).id])).toEqual([
      ['click', 'press_in', 'in'],
      ['click', 'press_out', 'out']
    ]);
  });

  it('a nested button removed leaves the group; the group removed leaves nothing', () => {
    const lv = renderLiveView(MAP + groupOf(nestedButton('in') + nestedButton('out')));

    lv.render(MAP + groupOf(nestedButton('out')));
    expect(document.getElementById('in-button')).toBeNull();
    expect(Array.from(controlsIn('top-left')[0].querySelectorAll('button'), (b) => b.id)).toEqual(['out-button']);

    lv.render(MAP);
    expect(noControls()).toBe(true);
  });

  it('a group rendered before its map shows its buttons once the map is there', () => {
    const lv = renderLiveView(groupOf(nestedButton('in')));
    expect(only('in-button').closest('#g')).not.toBeNull();

    lv.render(groupOf(nestedButton('in')) + MAP);

    expect(controlsIn('top-left')).toHaveLength(1);
    expect(only('in-button').closest('#m #g-content')).not.toBeNull();
  });

  it('work the same inside a control', () => {
    renderLiveView(MAP + controlOf(nestedButton('in')));

    expect(controlsIn('top-right')).toHaveLength(0);
    expect(only('in-button').closest('#m .maplibregl-ctrl-top-left #c-content')).not.toBeNull();
  });
});
