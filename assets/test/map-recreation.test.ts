/**
 * A map element removed and rendered again under the same id (#82), in a
 * real LiveView with the real MapHook, while the components that point at
 * the map stay on the page:
 *
 * - by `:if`, in two patches: the old map goes with its element, then a new
 *   element brings a new map;
 * - by a patch that replaces the element (here, a new tag under the same
 *   id): LiveView mounts the new element, and so registers its map, before
 *   it destroys the old one in the same patch.
 *
 * Either way the registry ends up with the new map, and every component
 * that outlived the old one is on the new one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import type { FakeMap } from './mocks/maplibre-gl';
import { type LiveViewHarness, renderLiveView, resetEnvironment } from './helpers';

const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** What `<.map id="m" ...>` renders (lib/maplibrex/components/map.ex), as a `tag` element. */
function mapElement(tag = 'div'): string {
  const config = { id: 'm', center: [0, 0], zoom: 5, style: { version: 8, sources: {}, layers: [] } };
  return `<${tag} id="m" phx-hook="MapHook" phx-update="ignore" data-config="${attr(config)}" class="maplibrex-map"></${tag}>`;
}

/** A component element, as the components render them: hidden, with its config. */
function component(id: string, hook: string, config: Record<string, unknown>): string {
  return `<div id="${id}" phx-hook="${hook}" data-config="${attr({ mapId: 'm', ...config })}" style="display: none;"></div>`;
}

const NAVIGATION = component('nav', 'NavigationControlHook', {
  id: 'nav',
  position: 'top-left',
  showCompass: true,
  showZoom: true,
  visualizePitch: false
});

const SOURCE = component('places', 'VectorTileSourceHook', { id: 'places', url: 'https://tiles.example.com/places.json' });

const circles = (radius: number) =>
  component('points', 'CircleLayerHook', {
    id: 'points',
    sourceId: 'places',
    sourceLayer: 'place',
    paint: { 'circle-radius': radius },
    layout: {}
  });

const DOTS = component('dots', 'GeoJSONLayerHook', {
  id: 'dots',
  source: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  layer: { id: 'dots', type: 'circle', source: 'dots-source', paint: { 'circle-color': '#e11d48' } }
});

const DEM = component('dem', 'RasterDEMSourceHook', { id: 'dem', url: 'https://tiles.example.com/dem.json' });
const TERRAIN = component('terrain', 'TerrainHook', { sourceId: 'dem', exaggeration: 1.5 });

/** An animated custom layer: it asks its map for continuous repaint. */
const SWIRL = component('swirl', 'CustomLayerHook', {
  id: 'swirl',
  type: 'particle_system',
  preset: 'ocean_currents',
  uniforms: { u_time: 0 }
});

/** The map registered under `m`. */
const registered = () => MapManager.get('m') as unknown as FakeMap;

/** The names of the events pushed so far that start with `prefix`. */
const pushedNames = (lv: LiveViewHarness, prefix: string) =>
  lv.pushes.map(([name]) => name).filter((name) => name.startsWith(prefix));

/** The two ways LiveView renders the map again: each takes the page from `mapElement() + rest` to a new map. */
const RECREATIONS: [string, (lv: LiveViewHarness, rest: string) => void][] = [
  [
    ':if off, then on (two patches)',
    (lv, rest) => {
      lv.render(rest);
      lv.render(mapElement() + rest);
    }
  ],
  ['a patch that replaces the element', (lv, rest) => lv.render(mapElement('section') + rest)]
];

beforeEach(() => {
  // A map registered over another under its id says so; the one-patch replacement does that.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe.each(RECREATIONS)('a map rendered again under its id, by %s (#82)', (_name, recreate) => {
  it('is the map registered under the id', () => {
    const lv = renderLiveView(mapElement(), { realMapHook: true });
    const first = registered();

    recreate(lv, '');

    expect(registered()).toBeDefined();
    expect(registered()).not.toBe(first);
    expect(registered().getContainer()).toBe(document.getElementById('m'));
    expect(first.remove).toHaveBeenCalledTimes(1);
  });

  it('gets the controls of the components that outlived the old one', () => {
    const lv = renderLiveView(mapElement() + NAVIGATION, { realMapHook: true });
    const first = registered();
    expect(first.controlPositions['top-left'].children).toHaveLength(1);

    recreate(lv, NAVIGATION);

    expect(registered()).not.toBe(first);
    expect(registered().controlPositions['top-left'].querySelectorAll('.maplibregl-ctrl-zoom-in')).toHaveLength(1);
  });

  it('gets the sources and layers of the components that outlived the old one, as they are rendered now', () => {
    const lv = renderLiveView(mapElement() + SOURCE + circles(6) + DOTS, { realMapHook: true });
    const first = registered();
    expect(first.getLayer('points')).toMatchObject({ paint: { 'circle-radius': 6 } });

    // The layer's paint changes in the same re-render, or while there is no map.
    recreate(lv, SOURCE + circles(9) + DOTS);

    const map = registered();
    expect(map).not.toBe(first);
    expect(map.getSource('places')).toBeDefined();
    expect(map.getLayer('points')).toMatchObject({ type: 'circle', source: 'places', paint: { 'circle-radius': 9 } });
    expect(map.getSource('dots-source')).toBeDefined();
    expect(map.getLayer('dots')).toMatchObject({ type: 'circle', source: 'dots-source' });
    // Each component pushed its first add once, as before.
    expect(pushedNames(lv, 'layer:added')).toHaveLength(1);
    expect(pushedNames(lv, 'source:added')).toHaveLength(1);
    expect(pushedNames(lv, 'source:removed')).toEqual([]);
  });

  it('keeps a layer’s feature events and a source’s events, now from the new map only', () => {
    const lv = renderLiveView(mapElement() + SOURCE + circles(6), { realMapHook: true });
    const first = registered();

    recreate(lv, SOURCE + circles(6));
    const map = registered();
    lv.pushes.splice(0);
    const feature = { id: 1, properties: {} };
    first.emit('click', 'points', { features: [feature] });
    first.emit('sourcedata', { sourceId: 'places', dataType: 'source' });
    expect(lv.pushes).toEqual([]);

    map.emit('click', 'points', { features: [feature], lngLat: { lng: 0, lat: 0 } });
    map.emit('sourcedata', { sourceId: 'places', dataType: 'source' });

    expect(pushedNames(lv, 'layer:feature_clicked')).toHaveLength(1);
    expect(pushedNames(lv, 'source:data')).toHaveLength(1);
    expect(first.listenerKeys().filter((key) => key.endsWith(':points'))).toEqual([]);
  });

  it('gets the terrain of the component that outlived the old one, pushing no second terrain:enabled', () => {
    const lv = renderLiveView(mapElement() + DEM + TERRAIN, { realMapHook: true });
    const first = registered();
    expect(first.getTerrain()).toMatchObject({ source: 'dem', exaggeration: 1.5 });

    recreate(lv, DEM + TERRAIN);

    expect(registered()).not.toBe(first);
    expect(registered().getTerrain()).toMatchObject({ source: 'dem', exaggeration: 1.5 });
    expect(pushedNames(lv, 'terrain:')).toEqual(['terrain:enabled']);
  });

  it('gets a terrain control switched on, which sets its terrain there, and a <.terrain> standing by for it', () => {
    const control = component('relief', 'TerrainControlHook', {
      id: 'relief',
      position: 'top-left',
      terrainSourceId: 'dem',
      exaggeration: 2,
      enabled: true
    });
    const lv = renderLiveView(mapElement() + DEM + TERRAIN + control, { realMapHook: true });
    const first = registered();
    expect(first.getTerrain()).toMatchObject({ source: 'dem', exaggeration: 2 });

    recreate(lv, DEM + TERRAIN + control);

    const map = registered();
    expect(map).not.toBe(first);
    expect(map.controlPositions['top-left'].children).toHaveLength(1);
    expect(map.getTerrain()).toMatchObject({ source: 'dem', exaggeration: 2 });
  });

  it('gets the custom layer that outlived the old one, animating there', () => {
    const lv = renderLiveView(mapElement() + SWIRL, { realMapHook: true });
    const first = registered();
    expect(first.getLayer('swirl')).toBeDefined();

    recreate(lv, SWIRL);

    expect(registered()).not.toBe(first);
    expect(registered().getLayer('swirl')).toBeDefined();
    expect(registered().repaint).toBe(true);
  });
});
