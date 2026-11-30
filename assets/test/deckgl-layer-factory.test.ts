/**
 * createDeckLayer builds the deck.gl layer a `<.deckgl_layer>` config asks
 * for. deck.gl itself is not loaded here: the lazy loader hands out a fake
 * layer class that keeps the props it is given, which is what the overlay
 * reads.
 *
 * In interleaved mode, the overlay MaplibreX creates, @deck.gl/maplibre draws
 * each layer under the MapLibre layer named by its own `beforeId` prop
 * (`resolve-layer-groups`); without one, on top. So `before_id` reaches the
 * map only as that prop (#10).
 */
import { describe, expect, it, vi } from 'vitest';

const { FakeLayer } = vi.hoisted(() => {
  class FakeLayer {
    constructor(public props: Record<string, any>) {}
  }
  return { FakeLayer };
});

vi.mock('../js/maplibrex/utils/deckgl-lazy-loader', () => ({
  requireDeckGL: () => ({ layers: { ScatterplotLayer: FakeLayer }, aggregation: {} })
}));

import { createDeckLayer } from '../js/maplibrex/utils/deckgl-layer-factory';

/** The `data-config` the component renders, plus `extra`. */
function configFor(extra: Record<string, unknown> = {}) {
  return {
    id: 'trips',
    mapId: 'map',
    layerType: 'ScatterplotLayer',
    data: [],
    props: { id: 'trips', getRadius: 50 },
    beforeId: null,
    updateTriggers: {},
    ...extra
  };
}

function propsOf(layer: unknown): Record<string, any> {
  return (layer as InstanceType<typeof FakeLayer>).props;
}

describe('createDeckLayer and before_id (#10)', () => {
  it('gives the layer the before_id as its beforeId prop, so that deck.gl draws it under that map layer', () => {
    const layer = createDeckLayer(configFor({ beforeId: 'waterway-label' }));

    expect(propsOf(layer).beforeId).toBe('waterway-label');
  });

  it('gives a layer without before_id no beforeId, so that it is drawn on top as before', () => {
    const props = propsOf(createDeckLayer(configFor()));

    expect(props).not.toHaveProperty('beforeId');
  });

  it('leaves a beforeId given in props alone when before_id is not given', () => {
    const props = propsOf(createDeckLayer(configFor({ props: { beforeId: 'road-label' } })));

    expect(props.beforeId).toBe('road-label');
  });

  it('lets before_id win over a beforeId given in props', () => {
    const props = propsOf(createDeckLayer(configFor({ beforeId: 'waterway-label', props: { beforeId: 'road-label' } })));

    expect(props.beforeId).toBe('waterway-label');
  });
});

describe('createDeckLayer and the picking callbacks (#11)', () => {
  // The overlay is shared by every component on the map: deck.gl calls the
  // callbacks of the layer it picked, which push through that layer's component.
  it('gives the layer the picking callbacks it is handed', () => {
    const callbacks = { onClick: () => {}, onHover: () => {}, onDragStart: () => {}, onDrag: () => {}, onDragEnd: () => {} };

    const props = propsOf(createDeckLayer(configFor(), callbacks));

    expect(props).toMatchObject(callbacks);
  });

  it('gives a layer handed no callbacks none', () => {
    const props = propsOf(createDeckLayer(configFor()));

    expect(props).not.toHaveProperty('onClick');
  });
});
