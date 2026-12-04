/**
 * Every control component keeps its control on its map through one shared
 * lifecycle (#3): it appears once its map is there, whatever the template
 * order; it follows its assigns after mount, in place where MapLibre allows
 * it and otherwise by replacing the control where it was; a new `position`
 * moves it; a basemap switch leaves it alone; it takes its control and its
 * listeners off the map when it goes, and a map removed before it is no
 * error and is left alone. Several controls in one corner keep the
 * template's order.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment } from './helpers';
import { ManagedControl } from '../js/maplibrex/core/managed-control';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import {
  AttributionControlHook,
  ControlButtonHook,
  ControlGroupHook,
  ControlHook,
  FullscreenControlHook,
  GeolocateControlHook,
  LayerSwitcherHook,
  LegendHook,
  NavigationControlHook,
  ScaleControlHook,
  TerrainControlHook,
  ZoomRangeHook
} from '../js/maplibrex/hooks';
import {
  AttributionControl,
  type FakeMap,
  FullscreenControl,
  GeolocateControl,
  NavigationControl,
  ScaleControl
} from './mocks/maplibre-gl';

type Config = Record<string, unknown>;

interface ControlCase {
  hook: any;
  /** The component's own config keys, as its component renders them by default. */
  config: Config;
  /** What the component renders inside its element. */
  inner?: (id: string) => string;
}

const CASES: [string, ControlCase][] = [
  ['NavigationControlHook', { hook: NavigationControlHook, config: { showCompass: true, showZoom: true, visualizePitch: false } }],
  ['ScaleControlHook', { hook: ScaleControlHook, config: { maxWidth: 100, unit: 'metric' } }],
  ['FullscreenControlHook', { hook: FullscreenControlHook, config: { containerSelector: null } }],
  [
    'GeolocateControlHook',
    {
      hook: GeolocateControlHook,
      config: { trackUserLocation: false, showAccuracyCircle: true, showUserHeading: true, fitBoundsOptions: {} }
    }
  ],
  ['AttributionControlHook', { hook: AttributionControlHook, config: { compact: true, customAttribution: null } }],
  ['TerrainControlHook', { hook: TerrainControlHook, config: { terrainSourceId: 'dem', exaggeration: 1.5, enabled: false } }],
  ['ControlHook', { hook: ControlHook, config: { className: '' }, inner: (id) => `<div id="${id}-content">x</div>` }],
  [
    'ControlGroupHook',
    {
      hook: ControlGroupHook,
      config: { orientation: 'vertical', className: '' },
      inner: (id) => `<div id="${id}-content"><button type="button">x</button></div>`
    }
  ],
  [
    'ControlButtonHook',
    {
      hook: ControlButtonHook,
      config: { tooltip: 'Go', active: false, hasSlot: false, icon: 'G' },
      inner: (id) => `<button id="${id}-button" type="button">G</button>`
    }
  ],
  [
    'LegendHook',
    {
      hook: LegendHook,
      config: {},
      inner: (id) => `<div id="${id}-content" class="maplibrex-legend"><ul id="${id}-items" role="list"></ul></div>`
    }
  ],
  [
    'LayerSwitcherHook',
    {
      hook: LayerSwitcherHook,
      config: { remember: false, bases: [] },
      inner: (id) =>
        `<div id="${id}-content" class="maplibrex-layer-switcher" data-layer-switcher-open="false">` +
        `<button type="button" id="${id}-button" class="maplibrex-layer-switcher-button" aria-expanded="false" data-layer-switcher-button></button>` +
        `<div id="${id}-panel" class="maplibrex-layer-switcher-panel" hidden></div></div>`
    }
  ]
];

/** A settled promise queue: MapLibre's GeolocateControl sets itself up a moment after it is added. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function configOf(c: ControlCase, extra: Config = {}): Config {
  return { id: 'ctl', mapId: 'map', position: 'top-left', ...c.config, ...extra };
}

function mount(c: ControlCase, extra: Config = {}): MountedHook {
  const config = configOf(c, extra);
  return mountHook(c.hook, config, c.inner?.(String(config.id)) ?? '');
}

/** The controls shown in a corner of `map`, as elements. */
const inCorner = (map: FakeMap, position: string): Element[] =>
  Array.from((map.controlPositions as Record<string, HTMLElement>)[position].children);

let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe.each(CASES)('%s keeps its control on the map (#3)', (_name, c) => {
  it('waits for a map rendered after it, and adds its control once the map is there', () => {
    mount(c);
    expect(errors).not.toHaveBeenCalled();

    const map = registerMap('map');

    expect(inCorner(map, 'top-left')).toHaveLength(1);
  });

  it('takes its control and every listener it added off the map when it is removed', async () => {
    const map = registerMap('map');
    const m = mount(c);
    await settle();
    expect(inCorner(map, 'top-left')).toHaveLength(1);

    m.destroy();

    expect(inCorner(map, 'top-left')).toHaveLength(0);
    expect(map.listenerKeys()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  it('is removed without an error after its map, which took the control with it', () => {
    const map = registerMap('map');
    const m = mount(c);

    // What MapHook.destroyed() does.
    map.remove();
    MapManager.unregister('map');
    map.removeControl.mockClear();
    m.destroy();

    expect(map.removeControl).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it('moves its control to a new position: the same control, in the new corner', () => {
    const map = registerMap('map');
    const m = mount(c);
    const [element] = inCorner(map, 'top-left');

    m.update(configOf(c, { position: 'bottom-right' }));

    expect(inCorner(map, 'top-left')).toHaveLength(0);
    expect(inCorner(map, 'bottom-right')).toContain(element);
    expect(errors).not.toHaveBeenCalled();
  });

  it('leaves its control alone on an update that changes nothing and on a basemap switch', () => {
    const map = registerMap('map');
    const m = mount(c);
    const [element] = inCorner(map, 'top-left');
    map.addControl.mockClear();

    m.update(configOf(c));
    changeStyle(map as never, { version: 8, sources: {}, layers: [] });

    expect(map.addControl).not.toHaveBeenCalled();
    expect(map.removeControl).not.toHaveBeenCalled();
    expect(inCorner(map, 'top-left')).toEqual([element]);
  });

  it('comes back on a map registered again under its id', async () => {
    const first = registerMap('map');
    mount(c);
    first.remove();
    MapManager.unregister('map');
    await settle();

    const second = registerMap('map');

    expect(inCorner(second, 'top-left')).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('a control follows its attributes after mount (#3)', () => {
  const nav = CASES[0][1];
  const scale = CASES[1][1];
  const fullscreen = CASES[2][1];
  const geolocate = CASES[3][1];
  const attribution = CASES[4][1];
  const control = CASES[6][1];
  const group = CASES[7][1];

  it.each([['showCompass', false], ['showZoom', false], ['visualizePitch', true]])(
    'navigation_control: a new %s replaces the control where it was',
    (key, value) => {
      const map = registerMap('map');
      const m = mount(nav);
      mountHook(ScaleControlHook, { id: 'after', mapId: 'map', position: 'top-left', ...scale.config });

      m.update(configOf(nav, { [key]: value }));

      expect(NavigationControl.instances).toHaveLength(2);
      expect(NavigationControl.instances[1].options[key]).toBe(value);
      expect(inCorner(map, 'top-left')).toEqual([NavigationControl.instances[1].element, ScaleControl.instances[0].element]);
    }
  );

  it('scale_control: a new unit or max_width applies to the same control', () => {
    registerMap('map');
    const m = mount(scale);
    const shown = ScaleControl.instances[0];

    m.update(configOf(scale, { unit: 'imperial' }));
    m.update(configOf(scale, { unit: 'imperial', maxWidth: 150 }));

    expect(ScaleControl.instances).toEqual([shown]);
    expect(shown.setUnit).toHaveBeenCalledWith('imperial');
    expect(shown.element.dataset.unit).toBe('imperial');
    expect(shown.element.style.width).toBe('150px');
  });

  it('fullscreen_control: a new container_id replaces the control, whose events are pushed', () => {
    registerMap('map');
    const wrapper = document.createElement('div');
    wrapper.id = 'wrapper';
    document.body.appendChild(wrapper);
    const m = mount(fullscreen);

    m.update(configOf(fullscreen, { containerSelector: 'wrapper' }));
    const [old, shown] = FullscreenControl.instances;
    old.emit('fullscreenstart');
    shown.emit('fullscreenstart');

    expect(shown.options.container).toBe(wrapper);
    expect(m.hook.pushEvent.mock.calls).toEqual([['fullscreen:entered', { controlId: 'ctl', mapId: 'map' }]]);
  });

  it('attribution_control: a new compact or custom_attribution replaces the control where it was', () => {
    const map = registerMap('map');
    const m = mount(attribution);

    m.update(configOf(attribution, { compact: false, customAttribution: '© Us' }));

    expect(AttributionControl.instances.map((a) => a.options)).toEqual([{ compact: true }, { compact: false, customAttribution: '© Us' }]);
    expect(inCorner(map, 'top-left')).toEqual([AttributionControl.instances[1].element]);
  });

  it('geolocate_control: new fit_bounds_options apply to the same control', () => {
    registerMap('map');
    const m = mount(geolocate);

    m.update(configOf(geolocate, { fitBoundsOptions: { maxZoom: 12 } }));

    expect(GeolocateControl.instances).toHaveLength(1);
    expect(GeolocateControl.instances[0].options.fitBoundsOptions).toEqual({ maxZoom: 12 });
  });

  it('geolocate_control: a new track_user_location or show_accuracy_circle replaces the control', () => {
    registerMap('map');
    const m = mount(geolocate);

    m.update(configOf(geolocate, { trackUserLocation: true }));
    m.update(configOf(geolocate, { trackUserLocation: true, showAccuracyCircle: false }));

    expect(GeolocateControl.instances.map((g) => [g.options.trackUserLocation, g.options.showAccuracyCircle])).toEqual([
      [false, true],
      [true, true],
      [true, false]
    ]);
  });

  it('geolocate_control: a replaced control that was following the user goes on following, with no event for the swap', async () => {
    registerMap('map');
    const m = mount(geolocate, { trackUserLocation: true });
    await settle();
    GeolocateControl.instances[0].trigger();

    m.update(configOf(geolocate, { trackUserLocation: true, showAccuracyCircle: false }));
    await settle();

    const shown = GeolocateControl.instances[1];
    expect(shown.trigger).toHaveBeenCalledTimes(1);
    expect(shown._watchState).toBe('WAITING_ACTIVE');
    expect(m.hook.pushEvent.mock.calls).toEqual([['geolocate:tracking_started', {}]]);
  });

  it('geolocate_control: a control that stops tracking when replaced says so', async () => {
    registerMap('map');
    const m = mount(geolocate, { trackUserLocation: true });
    await settle();
    GeolocateControl.instances[0].trigger();

    m.update(configOf(geolocate, { trackUserLocation: false }));
    await settle();

    expect(GeolocateControl.instances[1].trigger).not.toHaveBeenCalled();
    expect(m.hook.pushEvent.mock.calls).toEqual([
      ['geolocate:tracking_started', {}],
      ['geolocate:tracking_stopped', {}]
    ]);
  });

  it('control: a new class applies to the control container', () => {
    const map = registerMap('map');
    const m = mount(control, { className: 'panel wide' });

    m.update(configOf(control, { className: 'panel narrow' }));

    const container = inCorner(map, 'top-left')[0];
    expect(container.classList.contains('narrow')).toBe(true);
    expect(container.classList.contains('wide')).toBe(false);
    expect(container.classList.contains('panel')).toBe(true);
    expect(container.classList.contains('maplibregl-ctrl')).toBe(true);
  });

  it('control_group: a new class or orientation applies to the control container', () => {
    const map = registerMap('map');
    const m = mount(group, { className: 'tools' });

    m.update(configOf(group, { className: 'actions', orientation: 'horizontal' }));

    const container = inCorner(map, 'top-left')[0];
    expect(container.classList.contains('actions')).toBe(true);
    expect(container.classList.contains('tools')).toBe(false);
    expect(container.classList.contains('control-group-horizontal')).toBe(true);
    expect(container.classList.contains('control-group-vertical')).toBe(false);
  });

  it('control: the slot goes back into the component when the map is removed first, and onto the next map', async () => {
    const first = registerMap('map');
    const m = mount(control);
    first.remove();
    MapManager.unregister('map');

    expect(m.el.querySelector('#ctl-content')).not.toBeNull();

    await settle();
    const second = registerMap('map');
    expect(inCorner(second, 'top-left')[0].querySelector('#ctl-content')).not.toBeNull();
  });
});

describe('zoom_range follows its map and its attributes (#3)', () => {
  const zoomRange = (min: number | null, max: number | null) => ({ id: 'z', mapId: 'map', min, max });
  const content = (m: MountedHook) => m.el.querySelector('#z-content') as HTMLElement;

  it('keeps using the new min and max on later zoom events', () => {
    const map = registerMap('map');
    map.zoom = 7;
    const m = mountHook(ZoomRangeHook, zoomRange(5, 10), '<div id="z-content">x</div>');

    m.update(zoomRange(8, 10));
    expect(content(m).style.display).toBe('none');
    map.zoom = 9;
    map.emit('zoom');

    expect(content(m).style.display).toBe('');
    map.zoom = 6;
    map.emit('zoom');
    expect(content(m).style.display).toBe('none');
  });

  it('waits for a map rendered after it', () => {
    const m = mountHook(ZoomRangeHook, zoomRange(8, null), '<div id="z-content">x</div>');
    expect(errors).not.toHaveBeenCalled();

    const map = registerMap('map');
    expect(content(m).style.display).toBe('none'); // the map is at zoom 5
    map.zoom = 9;
    map.emit('zoom');
    expect(content(m).style.display).toBe('');
  });

  it('stops listening when removed, and is removed without an error after its map', () => {
    const map = registerMap('map');
    const m = mountHook(ZoomRangeHook, zoomRange(8, null), '<div id="z-content">x</div>');
    map.remove();
    MapManager.unregister('map');

    m.destroy();

    expect(map.listenerKeys()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });
});

// Server-rendered markup, as the components produce it.
const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore"></div>';

function rendered(name: string, c: ControlCase, id: string, position: string, extra: Config = {}): string {
  const config = { id, mapId: 'map', position, ...c.config, ...extra };
  return `<div id="${id}" phx-hook="${name}" data-config="${attr(config)}" style="display: none;">${c.inner?.(id) ?? ''}</div>`;
}

/** Which control each element in a corner of map "map" is, by the class MapLibre's control gives it. */
function cornerNames(position: string): string[] {
  const corner = document.querySelector(`#map .maplibregl-ctrl-${position}`)!;
  return Array.from(corner.children, (child) => {
    for (const [name, cls] of [
      ['nav', 'maplibregl-ctrl-zoom-in'],
      ['scale', 'maplibregl-ctrl-scale'],
      ['attribution', 'maplibregl-ctrl-attrib'],
      ['fullscreen', 'maplibregl-ctrl-fullscreen']
    ]) {
      if (child.classList.contains(cls) || child.querySelector(`.${cls}`)) return name;
    }
    return child.querySelector('[id$="-content"]')?.id ?? '?';
  });
}

describe('controls in one corner keep the order of the template (#3)', () => {
  const [, nav] = CASES[0];
  const [, scale] = CASES[1];
  const [, fullscreen] = CASES[2];
  const [, attribution] = CASES[4];

  function three(position: string, navExtra: Config = {}) {
    return (
      MAP +
      rendered('NavigationControlHook', nav, 'nav', position, navExtra) +
      rendered('ScaleControlHook', scale, 'scale', position) +
      rendered('AttributionControlHook', attribution, 'attribution', position)
    );
  }

  it.each([
    ['top-left', ['nav', 'scale', 'attribution']],
    ['bottom-right', ['attribution', 'scale', 'nav']]
  ])('in %s, a control replaced by an update stays where it was', (position, order) => {
    const lv = renderLiveView(three(position));
    expect(cornerNames(position)).toEqual(order);

    lv.render(three(position, { showZoom: false, showCompass: true }));
    lv.render(three(position, { showZoom: true }));

    expect(NavigationControl.instances).toHaveLength(3);
    expect(cornerNames(position)).toEqual(order);
  });

  it('a control rendered later takes its place in the order of the template', () => {
    const lv = renderLiveView(MAP + rendered('NavigationControlHook', nav, 'nav', 'top-left') + rendered('AttributionControlHook', attribution, 'attribution', 'top-left'));

    lv.render(three('top-left'));

    expect(cornerNames('top-left')).toEqual(['nav', 'scale', 'attribution']);
  });

  it('a control moved to another corner takes its place in the order of the template there', () => {
    const lv = renderLiveView(
      MAP +
        rendered('NavigationControlHook', nav, 'nav', 'top-left') +
        rendered('ScaleControlHook', scale, 'scale', 'top-right') +
        rendered('FullscreenControlHook', fullscreen, 'fullscreen', 'top-left')
    );

    lv.render(
      MAP +
        rendered('NavigationControlHook', nav, 'nav', 'top-left') +
        rendered('ScaleControlHook', scale, 'scale', 'top-left') +
        rendered('FullscreenControlHook', fullscreen, 'fullscreen', 'top-left')
    );

    expect(cornerNames('top-left')).toEqual(['nav', 'scale', 'fullscreen']);
    expect(cornerNames('top-right')).toEqual([]);
  });

  it("leaves a control the application added itself where it is", () => {
    const lv = renderLiveView(three('top-left'));
    const map = MapManager.get('map') as unknown as FakeMap;
    const own = document.createElement('div');
    own.className = 'maplibregl-ctrl own';
    map.addControl({ onAdd: () => own, onRemove: () => own.remove() } as never, 'top-left');

    lv.render(three('top-left', { visualizePitch: true }));

    expect(NavigationControl.instances).toHaveLength(2);
    expect(inCorner(map, 'top-left').at(-1)).toBe(own);
    expect(cornerNames('top-left').slice(0, 3)).toEqual(['nav', 'scale', 'attribution']);
  });

  it('the map and its controls removed together leave no error behind', () => {
    const lv = renderLiveView(three('top-left'));

    lv.render('');

    expect(errors).not.toHaveBeenCalled();
    expect(document.querySelector('.maplibregl-ctrl')).toBeNull();
  });
});

describe('ManagedControl tells what listen returned whether the map was removed', () => {
  function managed(): { control: ManagedControl<any, any>; stops: unknown[] } {
    const stops: unknown[] = [];
    const el = document.createElement('div');
    document.body.appendChild(el);
    const control = new ManagedControl(
      el,
      { id: 'c', mapId: 'map' },
      {
        create: () => ({ onAdd: () => document.createElement('div'), onRemove: () => {} }) as never,
        listen: () => (mapRemoved: boolean) => stops.push(mapRemoved)
      },
      { label: 'test control', defaultPosition: 'top-left' }
    );
    return { control, stops };
  }

  it('true for a map removed first, which took the control and must be left alone', () => {
    const map = registerMap('map');
    const { control, stops } = managed();

    map.remove();
    MapManager.unregister('map');
    control.destroy();

    expect(stops).toEqual([true]);
  });

  it('false for a control that leaves a map that stays: destroyed, hidden or replaced', () => {
    registerMap('map');
    const { control, stops } = managed();

    control.setShown(false);
    control.setShown(true);
    control.destroy();

    expect(stops).toEqual([false, false]);
  });
});

describe('a live navigation: the map hook is destroyed before the control components', () => {
  it('a terrain control with its terrain on leaves the map alone when both go', () => {
    const terrain = CASES.find(([name]) => name === 'TerrainControlHook')![1];
    const lv = renderLiveView(MAP + rendered('TerrainControlHook', terrain, 'tc', 'top-left', { enabled: true }));
    const map = MapManager.get('map') as unknown as FakeMap;
    map.addSource('dem', { type: 'raster-dem', tiles: [] });
    expect(map.getTerrain()).not.toBeNull();
    // Rendered before the source, the terrain warned that it waits for it.
    vi.mocked(console.warn).mockClear();

    lv.render('');

    expect(console.warn).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });
});
