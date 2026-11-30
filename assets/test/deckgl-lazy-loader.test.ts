/**
 * deck.gl is imported the first time a `<.deckgl_layer>` mounts. MaplibreX
 * draws its layers with MapLibreOverlay from @deck.gl/maplibre, the package
 * deck.gl 9.4 added for MapLibre, which works on maplibre-gl 5 and 6 (#11).
 * Until 0.4 it used MapboxOverlay from @deck.gl/mapbox, which reads the
 * `map.transform` that maplibre-gl 6 removed, and refused to load on v6.
 *
 * An application that cannot load deck.gl 9.4 or later, @deck.gl/maplibre
 * included (it has only @deck.gl/mapbox, or an older deck.gl), gets an error
 * that names the packages to install, also as the layer's `deckgl:error`.
 *
 * deck.gl itself is not loaded: each package is a stand-in module, set up
 * before MaplibreX is imported afresh for each test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakeMap } from './mocks/maplibre-gl';

/** deck.gl's MapLibreOverlay: a map control that keeps the props it is given. */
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

/** A deck.gl layer class: keeps the props it is given. */
class FakeLayer {
  constructor(public props: Record<string, any>) {}
}

/** What the error tells an application to install. */
const INSTALL =
  'npm install @deck.gl/core@^9.4.0 @deck.gl/layers@^9.4.0 @deck.gl/aggregation-layers@^9.4.0 @deck.gl/maplibre@^9.4.0';

interface Installed {
  /** The `VERSION` @deck.gl/core exports. */
  deckgl?: string;
  /** What maplibre-gl's `getVersion()` returns. */
  maplibre?: string;
  /** Whether @deck.gl/maplibre can be imported: not with only @deck.gl/mapbox, or a deck.gl before 9.4. */
  overlayPackage?: boolean;
}

type MaplibreX = Awaited<ReturnType<typeof install>>;
let current: MaplibreX | undefined;

/** Stand in for the packages an application has installed, then import MaplibreX afresh. */
async function install({ deckgl = '9.4.2', maplibre = '6.9.1', overlayPackage = true }: Installed = {}) {
  vi.resetModules();
  vi.doMock('maplibre-gl', async (importOriginal) => ({ ...(await importOriginal<object>()), getVersion: () => maplibre }));
  vi.doMock('@deck.gl/core', () => ({ VERSION: deckgl, Deck: class {} }));
  vi.doMock('@deck.gl/layers', () => ({ ScatterplotLayer: FakeLayer }));
  vi.doMock('@deck.gl/aggregation-layers', () => ({}));
  vi.doMock('@deck.gl/maplibre', () => {
    if (!overlayPackage) throw new Error('Failed to resolve module specifier "@deck.gl/maplibre"');
    return { MapLibreOverlay: FakeOverlay };
  });

  current = {
    ...(await import('../js/maplibrex/utils/deckgl-lazy-loader')),
    ...(await import('../js/maplibrex/hooks')),
    ...(await import('./helpers'))
  };
  return current;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The `data-config` `<.deckgl_layer id="points" map_id="map" ...>` renders, plus `extra`; its data, in `data-records` (#47), plays no part here. */
function layerConfig(extra: Record<string, unknown> = {}) {
  return {
    id: 'points',
    mapId: 'map',
    layerType: 'ScatterplotLayer',
    props: { id: 'points', opacity: 1 },
    beforeId: null,
    updateTriggers: {},
    ...extra
  };
}

beforeEach(() => {
  FakeOverlay.last = undefined;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  current?.resetEnvironment();
  current = undefined;
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('deck.gl loads with MapLibreOverlay from @deck.gl/maplibre (#11)', () => {
  it('hands out MapLibreOverlay from @deck.gl/maplibre', async () => {
    const { loadDeckGL, requireDeckGL, isDeckGLLoaded } = await install();

    const modules = await loadDeckGL();

    expect(modules.maplibre.MapLibreOverlay).toBe(FakeOverlay);
    expect(requireDeckGL()).toBe(modules);
    expect(isDeckGLLoaded()).toBe(true);
  });

  it.each(['5.0.0', '5.24.0', '6.0.0', '6.9.1'])('loads on maplibre-gl %s', async (maplibre) => {
    const { loadDeckGL } = await install({ maplibre });

    await expect(loadDeckGL()).resolves.toMatchObject({ maplibre: { MapLibreOverlay: FakeOverlay } });
  });

  // deck.gl reports "untranspiled source" when it runs from its sources.
  it.each(['9.4.0', '9.4.2', '9.5.0', '10.0.0', 'untranspiled source'])('loads deck.gl %s', async (deckgl) => {
    const { loadDeckGL } = await install({ deckgl });

    await expect(loadDeckGL()).resolves.toMatchObject({ maplibre: { MapLibreOverlay: FakeOverlay } });
  });
});

describe('without deck.gl 9.4, the error names the packages to install (#11)', () => {
  it('when @deck.gl/maplibre cannot be imported, as with only @deck.gl/mapbox installed', async () => {
    const { loadDeckGL, isDeckGLLoaded } = await install({ overlayPackage: false });

    const error: Error = await loadDeckGL().then(
      () => expect.fail('deck.gl loaded'),
      (reason) => reason
    );

    expect(error.message).toContain(INSTALL);
    expect(error.message).toContain('@deck.gl/maplibre replaces @deck.gl/mapbox');
    expect(error.cause).toBeInstanceOf(Error);
    expect(isDeckGLLoaded()).toBe(false);
  });

  it.each(['9.3.10', '9.0.0', '8.9.36'])('when the installed deck.gl is %s, older than 9.4', async (deckgl) => {
    const { loadDeckGL, isDeckGLLoaded } = await install({ deckgl });

    const error: Error = await loadDeckGL().then(
      () => expect.fail('deck.gl loaded'),
      (reason) => reason
    );

    expect(error.message).toContain(`deck.gl ${deckgl}`);
    expect(error.message).toContain(INSTALL);
    expect(isDeckGLLoaded()).toBe(false);
  });

  it('a <.deckgl_layer> pushes it as deckgl:error', async () => {
    const { DeckGlLayerHook, mountHook, registerMap } = await install({ overlayPackage: false });
    registerMap('map');

    const m = mountHook(DeckGlLayerHook, layerConfig());
    await flush(); // mounted() waits for deck.gl to load

    expect(m.hook.pushEvent.mock.calls.map(([event, payload]: unknown[]) => [event, payload])).toEqual([
      ['deckgl:error', { error: expect.stringContaining(INSTALL) }]
    ]);
    expect(FakeOverlay.last).toBeUndefined();
  });
});

describe('a <.deckgl_layer> draws through an interleaved MapLibreOverlay on its map (#11)', () => {
  async function mounted() {
    const { DeckGlLayerHook, mountHook, registerMap } = await install();
    const map: FakeMap = registerMap('map');
    const m = mountHook(DeckGlLayerHook, layerConfig());
    await flush(); // mounted() waits for deck.gl to load
    return { map, m, overlay: FakeOverlay.last! };
  }

  const layerProps = (overlay: FakeOverlay) => overlay.props.layers.map((layer: FakeLayer) => layer.props);

  it('adds the overlay to the map as a control, interleaved, with the layer', async () => {
    const { map, overlay } = await mounted();

    expect(overlay.props.interleaved).toBe(true);
    expect(map.hasControl(overlay as never)).toBe(true);
    expect(layerProps(overlay)).toEqual([expect.objectContaining({ id: 'points', opacity: 1 })]);
  });

  it('replaces the layer when the component changes', async () => {
    const { m, overlay } = await mounted();

    m.update(layerConfig({ props: { id: 'points', opacity: 0.5 } }));

    expect(layerProps(overlay)).toEqual([expect.objectContaining({ id: 'points', opacity: 0.5 })]);
  });

  it('takes the layer and the overlay off the map when the component goes', async () => {
    const { map, m, overlay } = await mounted();

    m.destroy();

    expect(overlay.props.layers).toEqual([]);
    expect(map.hasControl(overlay as never)).toBe(false);
  });
});
