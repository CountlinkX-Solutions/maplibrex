/**
 * Every `<.deckgl_layer>` on a map draws through one deck.gl overlay (#11):
 * MapLibreOverlay allows one interleaved overlay per map, and throws for a
 * second one. So:
 *
 * - the first layer on a map creates the overlay and adds it to the map as a
 *   control, each component puts in its own layer, an update replaces only
 *   that layer, and the last component to go takes the overlay off the map;
 * - the overlay draws the layers in the order of their components in the
 *   page, whatever order they mounted in;
 * - a component that replaces another on the map in one patch, mounted
 *   before or after the other one is destroyed, leaves the map with its own
 *   layer only, and no error;
 * - a layer whose id another component already has on the map is refused,
 *   with an error, and the other layer stays;
 * - a picked object is pushed by the component whose layer it is, as that
 *   component's `events` ask: each layer carries its own picking callbacks,
 *   which deck.gl calls for the layer it picked;
 * - the layer follows the map registered under its map id: it waits for a
 *   map rendered after it, and moves to a map rendered again under that id.
 *
 * deck.gl itself is not loaded: the overlay is a stand-in that, like
 * MapLibreOverlay, refuses a second interleaved overlay on a map.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { FakeOverlay, FakeLayer } = vi.hoisted(() => {
  /** MapLibreOverlay: a map control that keeps its props, one per map. */
  class FakeOverlay {
    static instances: FakeOverlay[] = [];
    private static maps = new WeakSet<object>();
    /** The map it is on. */
    map?: object;
    constructor(public props: Record<string, any>) {
      FakeOverlay.instances.push(this);
    }
    setProps(props: Record<string, unknown>): void {
      Object.assign(this.props, props);
    }
    onAdd(map: object): HTMLElement {
      if (FakeOverlay.maps.has(map)) throw new Error('MapLibreOverlay supports one interleaved overlay per map');
      FakeOverlay.maps.add(map);
      this.map = map;
      return document.createElement('div');
    }
    // A second call, as MapLibre makes from removeControl on a removed map, does nothing.
    onRemove(): void {
      if (this.map) FakeOverlay.maps.delete(this.map);
      this.map = undefined;
    }
  }
  /** A deck.gl layer: it keeps its props, picking callbacks included. */
  class FakeLayer {
    constructor(public props: Record<string, any>) {}
    get id(): string {
      return this.props.id;
    }
  }
  return { FakeOverlay, FakeLayer };
});

vi.mock('../js/maplibrex/utils/deckgl-lazy-loader', () => ({
  loadDeckGL: async () => ({}),
  requireDeckGL: () => ({
    maplibre: { MapLibreOverlay: FakeOverlay },
    layers: { ScatterplotLayer: FakeLayer, ArcLayer: FakeLayer },
    aggregation: {}
  })
}));

import { MapManager } from '../js/maplibrex/core/map-manager';
import { DeckGlLayerHook } from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment, withEvents } from './helpers';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The `data-config` `<.deckgl_layer id={id} map_id="map" ...>` renders, plus
 * `extra`; its data, `[]`, is in `data-records` (#47).
 */
function layerConfig(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    mapId: 'map',
    layerType: 'ScatterplotLayer',
    props: { id, pickable: true, opacity: 1 },
    beforeId: null,
    updateTriggers: {},
    ...extra
  };
}

const RECORDS = { attributes: { 'data-records': '[]' } };

/** Mount `<.deckgl_layer>` components, in this order, and let deck.gl load. */
async function mount(...configs: Record<string, unknown>[]): Promise<MountedHook[]> {
  const mounted = configs.map((config) => mountHook(DeckGlLayerHook, config, '', RECORDS));
  await flush();
  return mounted;
}

/** The overlays on `map` now. */
const overlaysOn = (map: object) => FakeOverlay.instances.filter((overlay) => overlay.map === map);

/** The one overlay on `map`. */
function overlayOn(map: object): InstanceType<typeof FakeOverlay> {
  const overlays = overlaysOn(map);
  expect(overlays).toHaveLength(1);
  return overlays[0];
}

/** The ids of the layers the overlay on `map` draws, in order. */
const layerIds = (map: object): string[] => overlayOn(map).props.layers.map((layer: InstanceType<typeof FakeLayer>) => layer.id);

/** The layer with `id` in the overlay on `map`. */
const layerOn = (map: object, id: string): InstanceType<typeof FakeLayer> =>
  overlayOn(map).props.layers.find((layer: InstanceType<typeof FakeLayer>) => layer.id === id);

/** What a hook pushed, in order, as [event, payload]. */
const pushes = (m: MountedHook): [string, unknown][] => m.hook.pushEvent.mock.calls.map(([event, payload]: [string, unknown]) => [event, payload]);

/** The names of the events a hook pushed. */
const pushed = (m: MountedHook): string[] => pushes(m).map(([event]) => event);

beforeEach(() => {
  FakeOverlay.instances = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('the <.deckgl_layer> components on a map share one overlay (#11)', () => {
  it('two components draw their layers through one overlay, added to the map once', async () => {
    const map = registerMap('map');

    const [points, arcs] = await mount(layerConfig('points'), layerConfig('arcs', { layerType: 'ArcLayer' }));

    expect(FakeOverlay.instances).toHaveLength(1);
    expect(map.addControl).toHaveBeenCalledTimes(1);
    expect(map.hasControl(overlayOn(map) as never)).toBe(true);
    expect(overlayOn(map).props.interleaved).toBe(true);
    expect(layerIds(map)).toEqual(['points', 'arcs']);
    expect(pushes(points)).toEqual([['deckgl:layer_loaded', { layerId: 'points' }]]);
    expect(pushes(arcs)).toEqual([['deckgl:layer_loaded', { layerId: 'arcs' }]]);
  });

  it('an update replaces only the layer of the component updated', async () => {
    const map = registerMap('map');
    const [points] = await mount(layerConfig('points'), layerConfig('arcs'));
    const arcsLayer = layerOn(map, 'arcs');

    points.update(layerConfig('points', { props: { id: 'points', opacity: 0.5 } }));

    expect(layerIds(map)).toEqual(['points', 'arcs']);
    expect(layerOn(map, 'points').props.opacity).toBe(0.5);
    expect(layerOn(map, 'arcs')).toBe(arcsLayer);
  });

  it('a component that goes takes only its own layer out', async () => {
    const map = registerMap('map');
    const [points] = await mount(layerConfig('points'), layerConfig('arcs'), layerConfig('hexagons'));
    const overlay = overlayOn(map);

    points.destroy();

    expect(layerIds(map)).toEqual(['arcs', 'hexagons']);
    expect(overlayOn(map)).toBe(overlay);
    expect(map.removeControl).not.toHaveBeenCalled();
  });

  it('the last component to go takes the overlay off the map', async () => {
    const map = registerMap('map');
    const [points, arcs] = await mount(layerConfig('points'), layerConfig('arcs'));
    const overlay = overlayOn(map);

    points.destroy();
    arcs.destroy();

    expect(map.removeControl).toHaveBeenCalledTimes(1);
    expect(map.hasControl(overlay as never)).toBe(false);
    expect(overlaysOn(map)).toEqual([]);
  });

  it('a component that comes after the last one went gets a new overlay', async () => {
    const map = registerMap('map');
    const [points] = await mount(layerConfig('points'));
    points.destroy();

    const [arcs] = await mount(layerConfig('arcs'));

    expect(FakeOverlay.instances).toHaveLength(2);
    expect(layerIds(map)).toEqual(['arcs']);
    expect(pushed(arcs)).toEqual(['deckgl:layer_loaded']);
  });

  it('each map has its own overlay', async () => {
    const first = registerMap('map');
    const second = registerMap('other');

    await mount(layerConfig('points'), layerConfig('arcs', { mapId: 'other' }));

    expect(layerIds(first)).toEqual(['points']);
    expect(layerIds(second)).toEqual(['arcs']);
  });

  it('a component destroyed before deck.gl has loaded puts no layer on the map', async () => {
    const map = registerMap('map');

    mountHook(DeckGlLayerHook, layerConfig('points'), '', RECORDS).destroy();
    await flush();

    expect(FakeOverlay.instances).toEqual([]);
    expect(map.addControl).not.toHaveBeenCalled();
  });
});

describe('the overlay draws the layers in the order of their components in the page (#11)', () => {
  const attr = (config: Record<string, unknown>) => JSON.stringify(withEvents(config)).replace(/"/g, '&quot;');
  const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore"></div>';
  const deck = (id: string, extra: Record<string, unknown> = {}) =>
    `<div id="${id}" phx-hook="DeckGlLayerHook" data-config="${attr(layerConfig(id, extra))}" data-records="[]" style="display: none;"></div>`;

  it('a component rendered later, before the others in the template, is drawn under them', async () => {
    const lv = renderLiveView(MAP + deck('arcs') + deck('labels'));
    await flush();

    lv.render(MAP + deck('points') + deck('arcs') + deck('labels'));
    await flush();

    expect(layerIds(MapManager.get('map')!)).toEqual(['points', 'arcs', 'labels']);
  });

  it('keeps that order through updates', async () => {
    const lv = renderLiveView(MAP + deck('arcs'));
    await flush();
    lv.render(MAP + deck('points') + deck('arcs'));
    await flush();

    lv.render(MAP + deck('points', { props: { id: 'points', opacity: 0.5 } }) + deck('arcs', { props: { id: 'arcs', opacity: 0.2 } }));

    expect(layerIds(MapManager.get('map')!)).toEqual(['points', 'arcs']);
  });

  it('one patch that swaps a component for another on the map leaves the new layer only, with no error', async () => {
    const lv = renderLiveView(MAP + deck('scatter'));
    await flush();

    lv.render(MAP + deck('arcs'));
    await flush();
    lv.render(MAP + deck('hexagons'));
    await flush();

    const map = MapManager.get('map')!;
    expect(layerIds(map)).toEqual(['hexagons']);
    expect(lv.pushes.map(([event]) => event)).not.toContain('deckgl:error');
  });
});

describe('a component that replaces another on the map (#11)', () => {
  it('mounted before the other is destroyed: the map ends with its layer only, and no error', async () => {
    const map = registerMap('map');
    const [scatter] = await mount(layerConfig('scatter'));

    const [arcs] = await mount(layerConfig('arcs'));
    scatter.destroy();

    expect(layerIds(map)).toEqual(['arcs']);
    expect(pushed(arcs)).toEqual(['deckgl:layer_loaded']);
    expect(map.hasControl(overlayOn(map) as never)).toBe(true);
  });

  it('mounted after the other is destroyed: the map ends with its layer only, and no error', async () => {
    const map = registerMap('map');
    const [scatter] = await mount(layerConfig('scatter'));

    scatter.destroy();
    const [arcs] = await mount(layerConfig('arcs'));

    expect(layerIds(map)).toEqual(['arcs']);
    expect(pushed(arcs)).toEqual(['deckgl:layer_loaded']);
    expect(map.hasControl(overlayOn(map) as never)).toBe(true);
  });
});

describe('a layer id another component already has on the map is refused (#11)', () => {
  it('the second component pushes an error naming the id, and the first layer stays', async () => {
    const map = registerMap('map');
    const [first] = await mount(layerConfig('points'));
    const layer = layerOn(map, 'points');

    const [second] = await mount(layerConfig('points', { layerType: 'ArcLayer' }));

    expect(pushes(second)).toEqual([['deckgl:error', { error: expect.stringContaining('"points"') }]]);
    expect(layerIds(map)).toEqual(['points']);
    expect(layerOn(map, 'points')).toBe(layer);
    expect(pushed(first)).toEqual(['deckgl:layer_loaded']);
  });

  it('the refused component going leaves the first layer drawn', async () => {
    const map = registerMap('map');
    const [, second] = await mount(layerConfig('points'), layerConfig('points'));

    second.destroy();

    expect(layerIds(map)).toEqual(['points']);
  });

  it('the same id on another map is no conflict', async () => {
    registerMap('map');
    const other = registerMap('other');

    const [, second] = await mount(layerConfig('points'), layerConfig('points', { mapId: 'other' }));

    expect(layerIds(other)).toEqual(['points']);
    expect(pushed(second)).toEqual(['deckgl:layer_loaded']);
  });
});

describe('a picked object is pushed by the component whose layer it is (#11)', () => {
  const object = { name: 'A' };
  const pick = (layer: InstanceType<typeof FakeLayer>) => ({ object, layer, x: 1, y: 2, coordinate: [3, 4] });

  async function twoLayers() {
    const map = registerMap('map');
    const [points, arcs] = await mount(layerConfig('points'), layerConfig('arcs'));
    points.hook.pushEvent.mockClear();
    arcs.hook.pushEvent.mockClear();
    return { map, points, arcs };
  }

  it('the overlay has no picking callbacks of its own: each layer carries its own', async () => {
    const { map } = await twoLayers();

    for (const callback of ['onClick', 'onHover', 'onDragStart', 'onDrag', 'onDragEnd']) {
      expect(overlayOn(map).props[callback]).toBeUndefined();
      expect(layerOn(map, 'points').props[callback]).toBeTypeOf('function');
    }
  });

  it('clicks, hovers and drags on a layer are pushed by its component only', async () => {
    const { map, points, arcs } = await twoLayers();
    const layer = layerOn(map, 'arcs');

    layer.props.onClick(pick(layer));
    layer.props.onHover(pick(layer));
    layer.props.onDragStart(pick(layer));
    layer.props.onDrag(pick(layer));
    layer.props.onDragEnd(pick(layer));

    expect(pushes(arcs)).toEqual([
      ['deckgl:click', { layerId: 'arcs', object, x: 1, y: 2, coordinate: [3, 4] }],
      ['deckgl:hover', { layerId: 'arcs', object, x: 1, y: 2 }],
      ['deckgl:drag_start', { layerId: 'arcs', object }],
      ['deckgl:drag', { layerId: 'arcs', object, coordinate: [3, 4] }],
      ['deckgl:drag_end', { layerId: 'arcs' }]
    ]);
    expect(pushes(points)).toEqual([]);
  });

  it("each component's events decide what it pushes", async () => {
    const map = registerMap('map');
    const [points, arcs] = await mount(layerConfig('points', { events: ['deckgl:hover'] }), layerConfig('arcs', { events: [] }));

    for (const id of ['points', 'arcs']) {
      const layer = layerOn(map, id);
      layer.props.onClick(pick(layer));
      layer.props.onHover(pick(layer));
    }

    expect(pushed(points)).toEqual(['deckgl:hover']);
    expect(pushed(arcs)).toEqual([]);
  });

  it('a layer replaced by an update still pushes through its component', async () => {
    const { map, points } = await twoLayers();
    points.update(layerConfig('points', { props: { id: 'points', opacity: 0.5 } }));
    const layer = layerOn(map, 'points');

    layer.props.onClick(pick(layer));

    expect(pushed(points)).toEqual(['deckgl:click']);
  });
});

describe('a <.deckgl_layer> follows the map registered under its map id (#11)', () => {
  const attr = (config: Record<string, unknown>) => JSON.stringify(withEvents(config)).replace(/"/g, '&quot;');
  const mapElement = (tag = 'div') => `<${tag} id="map" phx-hook="MapHook" phx-update="ignore"></${tag}>`;
  const POINTS = `<div id="points" phx-hook="DeckGlLayerHook" data-config="${attr(layerConfig('points'))}" data-records="[]" style="display: none;"></div>`;

  it('waits for a map rendered after it', async () => {
    const lv = renderLiveView(POINTS);
    await flush();
    expect(FakeOverlay.instances).toEqual([]);

    lv.render(POINTS + mapElement());

    expect(layerIds(MapManager.get('map')!)).toEqual(['points']);
    expect(lv.pushes).toEqual([['deckgl:layer_loaded', { layerId: 'points' }]]);
  });

  it.each([
    [':if off, then on (two patches)', (lv: ReturnType<typeof renderLiveView>) => {
      lv.render(POINTS);
      lv.render(mapElement() + POINTS);
    }],
    ['a patch that replaces the element', (lv: ReturnType<typeof renderLiveView>) => lv.render(mapElement('section') + POINTS)]
  ])('moves to a map rendered again under its id, by %s', async (_name, recreate) => {
    const lv = renderLiveView(mapElement() + POINTS);
    await flush();
    const first = MapManager.get('map') as unknown as FakeMap;

    recreate(lv);

    const second = MapManager.get('map') as unknown as FakeMap;
    expect(second).not.toBe(first);
    expect(overlaysOn(first)).toEqual([]);
    expect(layerIds(second)).toEqual(['points']);
    expect(lv.pushes.map(([event]) => event)).toEqual(['deckgl:layer_loaded']);
  });
});
