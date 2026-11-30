/**
 * A `<.deckgl_layer>` renders its data in `data-records`, apart from the rest
 * of its config in `data-config`, so that LiveView sends the data again only
 * when it changes (#47). Each update builds a new deck.gl layer, which
 * deck.gl matches to the one it replaces by id and diffs prop by prop
 * (`diffProps`, @deck.gl/core lifecycle/props.ts). It rebuilds every
 * attribute buffer of the layer when `props.data !== oldProps.data`, and
 * recomputes one attribute when that attribute's update trigger changes;
 * it does not compare accessor functions. So:
 *
 * - a change to `data-config` alone gives the new layer the same data
 *   object, parsed once: deck.gl sees no data change;
 * - new data in `data-records` gives it a new data object, and the props
 *   are as they were;
 * - an accessor given as a property name (`"position"`, `["get", "position"]`),
 *   which the layer factory turns into a new function for every layer, is
 *   recomputed when that name changes, through its update trigger, and not
 *   otherwise; the component's own `update_triggers` still apply;
 * - markup written for 0.3.0, with the data in `data-config`, keeps working.
 *
 * The layers are real deck.gl layers, and the diff is deck.gl's own; the
 * overlay is a stand-in, as deck.gl cannot draw without WebGL.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Layer } from '@deck.gl/core';
// Not exported by @deck.gl/core: the function deck.gl runs on a layer's new props.
import { diffProps } from '../node_modules/@deck.gl/core/src/lifecycle/props';

const { FakeOverlay } = vi.hoisted(() => {
  /** MapLibreOverlay: a map control that keeps the props it is given. */
  class FakeOverlay {
    static last?: FakeOverlay;
    constructor(public props: Record<string, any>) {
      FakeOverlay.last = this;
    }
    setProps(props: Record<string, unknown>): void {
      Object.assign(this.props, props);
    }
    onAdd(): HTMLElement {
      return document.createElement('div');
    }
    onRemove(): void {}
  }
  return { FakeOverlay };
});

vi.mock('../js/maplibrex/utils/deckgl-lazy-loader', async () => {
  const layers = await import('@deck.gl/layers');
  return {
    loadDeckGL: async () => ({}),
    requireDeckGL: () => ({ maplibre: { MapLibreOverlay: FakeOverlay }, layers, aggregation: {} })
  };
});

import { DeckGlLayerHook } from '../js/maplibrex/hooks';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const RECORDS = [{ position: [1, 2], coords: [3, 4] }, { position: [5, 6], coords: [7, 8] }];
const OTHER = [{ position: [9, 9], coords: [9, 9] }];

/** The `data-config` `<.deckgl_layer id="points" ...>` renders, without its data, with `props` and `extra`. */
function configWith(props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    id: 'points',
    mapId: 'map',
    layerType: 'ScatterplotLayer',
    props: { id: 'points', pickable: false, opacity: 1, getPosition: 'position', getRadius: 10, ...props },
    beforeId: null,
    updateTriggers: {},
    ...extra
  };
}

/** Mount the hook on the element the component renders: `config`, and `data` in `data-records`. */
async function mountLayer(config = configWith(), data: unknown = RECORDS): Promise<MountedHook> {
  const m = mountHook(DeckGlLayerHook, config, '', { attributes: { 'data-records': JSON.stringify(data) } });
  await flush();
  return m;
}

/** Re-render the component, as LiveView patches its element: `config`, and `data` in `data-records`. */
function rerender(m: MountedHook, config: Record<string, unknown>, data: unknown = RECORDS): void {
  m.update(config, (el) => el.setAttribute('data-records', JSON.stringify(data)));
}

/** The one layer the overlay draws. */
function layer(): Layer {
  const layers = FakeOverlay.last!.props.layers;
  expect(layers).toHaveLength(1);
  return layers[0];
}

/** What deck.gl finds changed from the layer `before` to the one drawn now. */
function changes(before: Layer) {
  return diffProps(layer().props, before.props);
}

beforeEach(() => {
  FakeOverlay.last = undefined;
  registerMap('map');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('the data of a deck.gl layer, in data-records apart from data-config (#47)', () => {
  it('gives the layer the data of data-records', async () => {
    await mountLayer();

    expect(layer().props.data).toEqual(RECORDS);
    expect(layer().props.getRadius).toBe(10);
  });

  it('keeps the same data object, parsed once, when only data-config changes: deck.gl sees no data change', async () => {
    const parse = vi.spyOn(JSON, 'parse');
    const m = await mountLayer();
    const before = layer();

    rerender(m, configWith({ getRadius: 20 }));

    expect(layer()).not.toBe(before);
    expect(layer().props.data).toBe(before.props.data);
    expect(parse.mock.calls.filter(([text]) => text === JSON.stringify(RECORDS))).toHaveLength(1);
    expect(changes(before)).toMatchObject({ dataChanged: false, propsChanged: expect.stringContaining('getRadius') });
  });

  it('gives deck.gl new data, and the same props, when only data-records changes', async () => {
    const m = await mountLayer();
    const before = layer();

    rerender(m, configWith(), OTHER);

    expect(layer().props.data).toEqual(OTHER);
    expect(changes(before)).toMatchObject({ dataChanged: expect.any(String), propsChanged: false });
  });

  it('applies both when both change in one patch', async () => {
    const m = await mountLayer();
    const before = layer();

    rerender(m, configWith({ getRadius: 20 }), OTHER);

    expect(layer().props.data).toEqual(OTHER);
    expect(changes(before)).toMatchObject({ dataChanged: expect.any(String), propsChanged: expect.stringContaining('getRadius') });
  });

  it.each([
    ['a property name', 'position', 'coords'],
    ['a ["get", name] expression', ['get', 'position'], ['get', 'coords']]
  ])('recomputes an accessor given as %s when the name changes, and not otherwise', async (_form, from, to) => {
    const m = await mountLayer(configWith({ getPosition: from }));
    let before = layer();

    rerender(m, configWith({ getPosition: from, getRadius: 20 }));
    expect(changes(before)).toMatchObject({ dataChanged: false, updateTriggersChanged: false });

    before = layer();
    rerender(m, configWith({ getPosition: to, getRadius: 20 }));
    expect(changes(before)).toMatchObject({ dataChanged: false, updateTriggersChanged: { getPosition: true } });
    expect((layer().props.getPosition as (d: unknown) => unknown)(RECORDS[0])).toEqual([3, 4]);
  });

  it('applies the update triggers the component is given', async () => {
    const m = await mountLayer(configWith({ getFillColor: 'color' }, { updateTriggers: { getFillColor: 1 } }));
    let before = layer();

    rerender(m, configWith({ getFillColor: 'color' }, { updateTriggers: { getFillColor: 1 } }));
    expect(changes(before).updateTriggersChanged).toBe(false);

    before = layer();
    rerender(m, configWith({ getFillColor: 'color' }, { updateTriggers: { getFillColor: 2 } }));
    expect(changes(before).updateTriggersChanged).toEqual({ getFillColor: true });
  });
});

describe('a deck.gl layer written for 0.3.0, with the data in data-config (#47)', () => {
  it('keeps working, and keeps the same data object while the data is the same', async () => {
    const m = mountHook(DeckGlLayerHook, { ...configWith(), data: RECORDS });
    await flush();
    const before = layer();
    expect(before.props.data).toEqual(RECORDS);

    m.update({ ...configWith({ getRadius: 20 }), data: RECORDS });
    expect(changes(before).dataChanged).toBe(false);

    m.update({ ...configWith({ getRadius: 20 }), data: OTHER });
    expect(layer().props.data).toEqual(OTHER);
  });
});
