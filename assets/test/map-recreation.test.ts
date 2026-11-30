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
import { type FakeMap, Marker, Popup } from './mocks/maplibre-gl';
import { type LiveViewHarness, renderLiveView, resetEnvironment, withEvents } from './helpers';

// A data-config, as its component renders it with `events={:all}` (see withEvents).
const attr = (config: Record<string, unknown>) => JSON.stringify(withEvents(config)).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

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
const sky = (color: string) => component('sky-m', 'SkyHook', { sky: { 'sky-color': color, 'atmosphere-blend': 0.5 } });

/** An animated custom layer: it asks its map for continuous repaint. */
const SWIRL = component('swirl', 'CustomLayerHook', {
  id: 'swirl',
  type: 'particle_system',
  vertexShader: 'attribute vec2 a_position; uniform mat4 u_matrix; uniform float u_time; void main() {}',
  fragmentShader: 'precision mediump float; void main() {}',
  uniforms: { u_time: 0 }
});

/** What `<.marker id="pin" map_id="m" lng_lat={...} draggable popup_text="Hello" />` renders. */
const pin = (lngLat: [number, number]) =>
  component('pin', 'MarkerHook', {
    id: 'pin',
    lngLat,
    color: '#3FB1CE',
    scale: 1,
    rotation: 0,
    draggable: true,
    pitchAlignment: 'auto',
    rotationAlignment: 'auto',
    popup: { id: 'pin-popup', text: 'Hello', closeButton: true, closeOnClick: true, maxWidth: '240px' }
  });

/** What `<.popup id="note" map_id="m" lng_lat={[1, 2]}>` with a button in its slot renders. */
const NOTE =
  `<div id="note" phx-hook="PopupHook" data-config="${attr({
    id: 'note',
    mapId: 'm',
    lngLat: [1, 2],
    maxWidth: '240px',
    closeButton: true,
    closeOnClick: true,
    closeOnMove: false,
    anchor: 'auto',
    open: true
  })}" style="display: none;">` +
  `<div id="note-content" data-popup-content style="display: contents;"><button id="note-like" type="button">Like</button></div>` +
  `</div>`;

/** The map registered under `m`. */
const registered = () => MapManager.get('m') as unknown as FakeMap;

/** The markers on a map now. */
const liveMarkers = () => Marker.instances.filter((marker) => !marker.removed);

/** The popup of `<.popup id="note">`: the last one created. */
const notePopup = () => Popup.instances.at(-1) as Popup;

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

  it('gets the sky of the component that outlived the old one, as it is rendered now, pushing no second sky:enabled (#14)', () => {
    const lv = renderLiveView(mapElement() + sky('#199EF3'), { realMapHook: true });
    const first = registered();
    expect(first.getSky()).toEqual({ 'sky-color': '#199EF3', 'atmosphere-blend': 0.5 });

    recreate(lv, sky('#ff8800'));

    expect(registered()).not.toBe(first);
    expect(registered().getSky()).toEqual({ 'sky-color': '#ff8800', 'atmosphere-blend': 0.5 });
    expect(pushedNames(lv, 'sky:')).toEqual(['sky:enabled']);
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

  it('gets the markers of the components that outlived the old one, with their popups, open if they were', () => {
    const lv = renderLiveView(mapElement() + pin([1, 2]), { realMapHook: true });
    const [marker] = liveMarkers();
    expect(marker.map).toBe(registered());
    marker.togglePopup();

    recreate(lv, pin([1, 2]));

    expect(marker.removed).toBe(true);
    const [next, ...others] = liveMarkers();
    expect(others).toEqual([]);
    expect(next.map).toBe(registered());
    expect(next.lngLat).toEqual([1, 2]);
    expect(next.getPopup()?.text).toBe('Hello');
    expect(next.getPopup()?.isOpen()).toBe(true);
  });

  it('keeps a marker where the user dropped it, unless the LiveView moved it since', () => {
    const lv = renderLiveView(mapElement() + pin([1, 2]), { realMapHook: true });
    const [marker] = liveMarkers();
    marker.pointerDown();
    registered().emit('mousemove', { lngLat: [5, 6] });
    registered().emit('mouseup');

    recreate(lv, pin([1, 2]));
    expect(liveMarkers().map((m) => [m.lngLat, m.map === registered()])).toEqual([[[5, 6], true]]);

    recreate(lv, pin([7, 8]));
    expect(liveMarkers().map((m) => [m.lngLat, m.map === registered()])).toEqual([[[7, 8], true]]);
  });

  it('gets the open popups of the components that outlived the old one, with their content, pushing nothing', () => {
    const lv = renderLiveView(mapElement() + NOTE, { realMapHook: true });
    expect(notePopup().map).toBe(registered());
    expect(registered().getContainer().querySelector('#note-like')).not.toBeNull();
    lv.pushes.splice(0);

    recreate(lv, NOTE);

    expect(notePopup().isOpen()).toBe(true);
    expect(notePopup().map).toBe(registered());
    expect(registered().getContainer().querySelector('#note-like')).not.toBeNull();
    expect(document.querySelectorAll('#note-like')).toHaveLength(1);
    expect(pushedNames(lv, 'popup:')).toEqual([]);
  });

  it('leaves closed on the new map a popup the user closed', () => {
    const lv = renderLiveView(mapElement() + NOTE, { realMapHook: true });
    notePopup().remove();
    expect(pushedNames(lv, 'popup:')).toEqual(['popup:closed']);

    recreate(lv, NOTE);

    expect(notePopup().isOpen()).toBe(false);
    expect(document.querySelectorAll('#note-like')).toHaveLength(1);
    expect(pushedNames(lv, 'popup:')).toEqual(['popup:closed']);
  });
});
