/**
 * Feature state set through the layer components over a source they name
 * (#170): `<.circle_layer>`, `<.line_layer>`, `<.fill_layer>`,
 * `<.symbol_layer>`, `<.fill_extrusion_layer>` and `<.heatmap_layer>`, the
 * layers whose paint properties can read feature state. Their attribute
 * (`data-feature-state`), pushes and DOM commands follow the same rules as
 * `<.geojson_layer>`'s (geojson-layer-feature-state.test.ts).
 *
 * These layers do not own their source: it may come after the layer, be
 * replaced, or belong to the map's style. The state goes to `source_id`,
 * and `source_layer` for a vector tile source, whenever MapLibre holds a
 * new source object for that id (core/source-state-keeper.ts); a source
 * that stays keeps it, and gets what was set meanwhile.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import {
  BackgroundLayerHook,
  CircleLayerHook,
  FillExtrusionLayerHook,
  FillLayerHook,
  GeoJSONLayerHook,
  HeatmapLayerHook,
  HillshadeLayerHook,
  LineLayerHook,
  RasterLayerHook,
  SymbolLayerHook
} from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment, withEvents } from './helpers';

const ID = 'regions-fill';
const SOURCE = 'regions';
const MADRID = { source: SOURCE, id: 'ES-MD' };
const BARCELONA = { source: SOURCE, id: 'ES-CT' };

const regions = (extra: Record<string, unknown> = {}) => ({
  type: 'geojson',
  data: { type: 'FeatureCollection', features: [] },
  promoteId: 'code',
  ...extra
});
const TILES = { type: 'vector', url: 'https://example.com/tiles.json', promoteId: { boundaries: 'code' } };
const STYLE = (sources: Record<string, unknown>, layers: unknown[] = []) => ({ version: 8, sources, layers });

/** The `data-config` the layer components render. */
const config = (extra: Record<string, unknown> = {}) => ({
  id: ID,
  mapId: 'map',
  sourceId: SOURCE,
  paint: {},
  layout: {},
  ...extra
});

function mountLayer(
  { hook = FillLayerHook, featureState, ...extra }: { hook?: unknown; featureState?: unknown } & Record<string, unknown> = {}
): MountedHook {
  const attributes: Record<string, string> = {};
  if (featureState !== undefined) attributes['data-feature-state'] = JSON.stringify(featureState);
  return mountHook(hook, config(extra), '', { attributes });
}

function rerender(m: MountedHook, featureState: unknown, extra: Record<string, unknown> = {}): void {
  m.update(config(extra), (el) => {
    if (featureState === undefined) {
      el.removeAttribute('data-feature-state');
    } else {
      el.setAttribute('data-feature-state', JSON.stringify(featureState));
    }
  });
}

/** A map whose style has `sources`, which a style change can keep. */
function styledMap(sources: Record<string, unknown>): FakeMap {
  const map = registerMap('map', undefined, { loaded: false });
  map.finishStyleLoad(STYLE(sources) as never);
  return map;
}

/** A map with the regions source on it. */
function mapWithRegions(source = regions()): FakeMap {
  const map = registerMap('map');
  map.addSource(SOURCE, source);
  return map;
}

const setState = (m: MountedHook, states: unknown, layerId = ID) =>
  m.pushFromServer('layer:set_feature_state', { layer_id: layerId, states });
const removeState = (m: MountedHook, payload: Record<string, unknown> = {}) =>
  m.pushFromServer('layer:remove_feature_state', { layer_id: ID, ...payload });
const dispatch = (el: HTMLElement, event: string, detail: Record<string, unknown>) =>
  el.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));

let consoleError: ReturnType<typeof vi.spyOn>;
let consoleWarn: ReturnType<typeof vi.spyOn>;
const logged = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((call) => call.join(' '));

beforeEach(() => {
  consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

const LAYERS: [string, unknown][] = [
  ['circle_layer', CircleLayerHook],
  ['line_layer', LineLayerHook],
  ['fill_layer', FillLayerHook],
  ['symbol_layer', SymbolLayerHook],
  ['fill_extrusion_layer', FillExtrusionLayerHook],
  ['heatmap_layer', HeatmapLayerHook]
];

describe.each(LAYERS)('%s', (_name, hook) => {
  it('sets the state of its attribute, pushes and DOM commands on the source it names', () => {
    const map = mapWithRegions();
    const m = mountLayer({ hook, featureState: { 'ES-MD': { selected: true } } });

    setState(m, { 'ES-CT': { alert: true } });
    dispatch(m.el, 'maplibrex:layer_set_feature_state', { states: { 'ES-MD': { alert: true } }, dispatcher: m.el });
    dispatch(m.el, 'maplibrex:layer_remove_feature_state', { ids: ['ES-CT'], dispatcher: m.el });

    expect(map.getFeatureState(MADRID)).toEqual({ selected: true, alert: true });
    expect(map.getFeatureState(BARCELONA)).toEqual({});
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('the layers whose paint cannot read feature state', () => {
  it.each([
    ['raster_layer', RasterLayerHook],
    ['hillshade_layer', HillshadeLayerHook],
    ['background_layer', BackgroundLayerHook]
  ])('%s takes no feature state command', (_name, hook) => {
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    mapWithRegions();
    const m = mountLayer({ hook });

    expect(add.mock.calls.map(([type]) => type)).not.toContain('maplibrex:layer_set_feature_state');
    expect(m.serverHandlers.has('layer:set_feature_state')).toBe(false);
  });
});

describe('the attribute, the pushes and the DOM commands', () => {
  it('follow the rules of <.geojson_layer>: only what changed, never a key they did not set, last write wins', () => {
    const map = mapWithRegions();
    const m = mountLayer({ featureState: { 'ES-MD': { selected: true, alert: true } } });
    map.setFeatureState(MADRID, { hover: true });
    map.setFeatureState.mockClear();

    setState(m, { 'ES-MD': { alert: false } });
    rerender(m, { 'ES-MD': { selected: true, alert: true } });
    expect(map.getFeatureState(MADRID)).toEqual({ selected: true, alert: false, hover: true });

    rerender(m, { 'ES-MD': { selected: true } });
    expect(map.getFeatureState(MADRID)).toEqual({ selected: true, hover: true });

    removeState(m);
    expect(map.getFeatureState(MADRID)).toEqual({ hover: true });
    expect(map.setFeatureState.mock.calls).toEqual([[MADRID, { alert: false }]]);
  });

  it('go to the source layer of a vector tile source', () => {
    const map = registerMap('map');
    map.addSource('tiles', TILES);
    const m = mountLayer({ sourceId: 'tiles', sourceLayer: 'boundaries', featureState: { 'ES-MD': { selected: true } } });

    setState(m, { 'ES-CT': { selected: true } });

    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'boundaries', id: 'ES-MD' })).toEqual({ selected: true });
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'boundaries', id: 'ES-CT' })).toEqual({ selected: true });
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'water', id: 'ES-MD' })).toEqual({});
  });

  it('take a blocking dispatch: its done is left out of the payload, and called once the command is applied', () => {
    const map = mapWithRegions();
    const m = mountLayer();
    const set = vi.fn(() => expect(map.getFeatureState(MADRID)).toEqual({ selected: true }));
    const removed = vi.fn();

    dispatch(m.el, 'maplibrex:layer_set_feature_state', { states: { 'ES-MD': { selected: true } }, dispatcher: m.el, done: set });
    dispatch(m.el, 'maplibrex:layer_remove_feature_state', { ids: ['ES-MD'], dispatcher: m.el, done: removed });

    expect(set).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledTimes(1);
    expect(map.getFeatureState(MADRID)).toEqual({});
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('leave a layer of another id alone, and refuse a payload they do not take', () => {
    const map = mapWithRegions();
    const m = mountLayer();

    setState(m, { 'ES-MD': { selected: true } }, 'other');
    removeState(m, { id: 'ES-MD' });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(logged(consoleError)).toEqual([
      '[MaplibreX] layer:remove_feature_state for layer "regions-fill" refused: its payload has keys it does not take: id; it takes layer_id, ids, key.'
    ]);
  });

  it('run from the ops the helpers render, through LiveView, in every form', () => {
    const view = renderLiveView(
      `<div id="map" phx-hook="MapHook"></div>` +
        `<div id="${ID}" phx-hook="FillLayerHook" data-config='${JSON.stringify(withEvents(config()))}'></div>` +
        `<button id="run">Run</button>`
    );
    const map = MapManager.get('map') as unknown as FakeMap;
    map.addSource(SOURCE, regions());
    const run = (event: string, detail: Record<string, unknown>) =>
      view.execJS(
        document.getElementById('run')!,
        JSON.stringify([['dispatch', { event, to: `#${ID}`, detail: { layer_id: ID, ...detail } }]])
      );
    const select = () => run('maplibrex:layer_set_feature_state', { states: { 'ES-MD': { selected: true, alert: true } } });

    select();
    expect(map.getFeatureState(MADRID)).toEqual({ selected: true, alert: true });
    run('maplibrex:layer_remove_feature_state', { ids: ['ES-MD'], key: 'alert' });
    expect(map.getFeatureState(MADRID)).toEqual({ selected: true });
    run('maplibrex:layer_remove_feature_state', { key: 'selected' });
    expect(map.getFeatureState(MADRID)).toEqual({});
    select();
    run('maplibrex:layer_remove_feature_state', { ids: ['ES-MD'] });
    expect(map.getFeatureState(MADRID)).toEqual({});
    select();
    run('maplibrex:layer_remove_feature_state', {});
    expect(map.getFeatureState(MADRID)).toEqual({});

    expect(consoleError).not.toHaveBeenCalled();
  });

  it('stop with the layer, which takes off the state it set and leaves the application’s', () => {
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    const remove = vi.spyOn(HTMLElement.prototype, 'removeEventListener');
    const commands = (spy: typeof add) =>
      spy.mock.calls.filter(([type]) => String(type).startsWith('maplibrex:')).map(([type, listener]) => [type, listener]);
    const map = mapWithRegions();
    const m = mountLayer({ featureState: { 'ES-MD': { selected: true } } });
    map.setFeatureState(MADRID, { hover: true });

    // With the hover commands of a layer with feature events (#171).
    expect(commands(add).map(([type]) => type).sort()).toEqual([
      'maplibrex:layer_hover',
      'maplibrex:layer_remove_feature_state',
      'maplibrex:layer_set_feature_state',
      'maplibrex:layer_unhover'
    ]);
    m.destroy();

    expect(commands(remove)).toEqual(commands(add));
    expect(map.getFeatureState(MADRID)).toEqual({ hover: true });
    setState(m, { 'ES-MD': { selected: true } });
    expect(map.getFeatureState(MADRID)).toEqual({ hover: true });
  });
});

describe('the source', () => {
  it('coming after the layer gets the state given before it', () => {
    const map = registerMap('map');
    const m = mountLayer({ featureState: { 'ES-MD': { selected: true } } });
    setState(m, { 'ES-CT': { alert: true } });

    map.addSource(SOURCE, regions());

    expect(map.getFeatureState(MADRID)).toEqual({ selected: true });
    expect(map.getFeatureState(BARCELONA)).toEqual({ alert: true });
  });

  it('and the map coming after the layer', () => {
    const m = mountLayer({ featureState: { 'ES-MD': { selected: true } } });
    setState(m, { 'ES-CT': { alert: true } });

    const map = mapWithRegions();

    expect(map.getFeatureState(MADRID)).toEqual({ selected: true });
    expect(map.getFeatureState(BARCELONA)).toEqual({ alert: true });
  });

  it('replaced, by anyone, gets the state again: once MapLibre tells of it, or before the next write', () => {
    const map = mapWithRegions();
    const m = mountLayer({ featureState: { 'ES-MD': { selected: true } } });
    map.setFeatureState(MADRID, { hover: true });

    map.removeLayer(ID);
    map.removeSource(SOURCE);
    map.addSource(SOURCE, regions());
    expect(map.getFeatureState(MADRID)).toEqual({ selected: true });

    // Replaced while the map's items pause, as ManagedSource replaces its own: no event is heard then.
    const geojson = mountHook(
      GeoJSONLayerHook,
      {
        id: 'fleet',
        mapId: 'map',
        source: { type: 'geojson', generateId: false, cluster: true, clusterMaxZoom: 14, clusterRadius: 50 },
        layer: { id: 'fleet', type: 'circle', source: 'fleet-source', paint: {}, layout: {} },
        beforeId: null
      },
      '',
      { attributes: { 'data-geojson': JSON.stringify({ type: 'FeatureCollection', features: [] }) } }
    );
    const fleet = mountLayer({ hook: CircleLayerHook, id: 'fleet-ring', sourceId: 'fleet-source', featureState: { 7: { selected: true } } });
    const source = map.getSource('fleet-source');
    geojson.update({
      id: 'fleet',
      mapId: 'map',
      source: { type: 'geojson', generateId: false },
      layer: { id: 'fleet', type: 'circle', source: 'fleet-source', paint: {}, layout: {} },
      beforeId: null
    });
    expect(map.getSource('fleet-source')).not.toBe(source);
    setState(fleet, { 8: { selected: true } }, 'fleet-ring');

    expect(map.getFeatureState({ source: 'fleet-source', id: 7 })).toEqual({ selected: true });
    expect(map.getFeatureState({ source: 'fleet-source', id: 8 })).toEqual({ selected: true });
  });

  it('of the map’s style, kept through a diff, keeps the state: nothing is set again', () => {
    const map = registerMap('map', undefined, { loaded: false });
    map.finishStyleLoad(STYLE({ tiles: TILES }));
    mountLayer({ sourceId: 'tiles', sourceLayer: 'boundaries', featureState: { 'ES-MD': { selected: true } } });
    const source = map.getSource('tiles');
    map.setFeatureState.mockClear();

    changeStyle(map as never, STYLE({ tiles: TILES }, [{ id: 'background', type: 'background' }]) as never);

    expect(map.getSource('tiles')).toBe(source);
    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'boundaries', id: 'ES-MD' })).toEqual({ selected: true });
  });

  it('of the map’s style, changed by a diff or rebuilt, gets the state again', () => {
    const tiles = { source: 'tiles', sourceLayer: 'boundaries', id: 'ES-MD' };
    const map = registerMap('map', undefined, { loaded: false });
    map.finishStyleLoad(STYLE({ tiles: TILES }));
    mountLayer({ sourceId: 'tiles', sourceLayer: 'boundaries', featureState: { 'ES-MD': { selected: true } } });

    changeStyle(map as never, STYLE({ tiles: { ...TILES, url: 'https://example.com/dark.json' } }) as never);
    expect(map.getFeatureState(tiles)).toEqual({ selected: true });

    map.setStyle(STYLE({ tiles: TILES }) as never, { diff: false });
    map.finishStyleLoad();
    expect(map.getFeatureState(tiles)).toEqual({ selected: true });
  });

  it('that stays through a style change gets what was set and removed while it changed', () => {
    const tiles = (id: string) => ({ source: 'tiles', sourceLayer: 'boundaries', id });
    const map = registerMap('map', undefined, { loaded: false });
    map.finishStyleLoad(STYLE({ tiles: TILES }));
    const m = mountLayer({ sourceId: 'tiles', sourceLayer: 'boundaries', featureState: { 'ES-MD': { selected: true } } });
    const source = map.getSource('tiles');

    changeStyle(map as never, 'https://example.com/style.json');
    setState(m, { 'ES-CT': { selected: true } });
    rerender(m, undefined, { sourceId: 'tiles', sourceLayer: 'boundaries' });
    map.respondToStyleRequest(STYLE({ tiles: TILES }) as never);

    expect(map.getSource('tiles')).toBe(source);
    expect(map.getFeatureState(tiles('ES-CT'))).toEqual({ selected: true });
    expect(map.getFeatureState(tiles('ES-MD'))).toEqual({});
  });

  it('kept by a style change keeps nothing of a layer removed while the style loaded', () => {
    const map = styledMap({ tiles: TILES });
    const fill = mountLayer({ sourceId: 'tiles', sourceLayer: 'boundaries', featureState: { 'ES-MD': { selected: true } } });
    mountLayer({ hook: LineLayerHook, id: 'outline', sourceId: 'tiles', sourceLayer: 'boundaries', featureState: { 'ES-CT': { alert: true } } });
    const source = map.getSource('tiles');

    changeStyle(map as never, 'https://example.com/style.json');
    fill.destroy();
    map.respondToStyleRequest(STYLE({ tiles: TILES }, [{ id: 'background', type: 'background' }]) as never);

    expect(map.getSource('tiles')).toBe(source);
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'boundaries', id: 'ES-MD' })).toEqual({});
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'boundaries', id: 'ES-CT' })).toEqual({ alert: true });
  });

  it('kept by a style change loses the state of a layer whose source_layer changed while the style loaded', () => {
    const map = styledMap({ tiles: TILES });
    const m = mountLayer({ sourceId: 'tiles', sourceLayer: 'boundaries', featureState: { 'ES-MD': { selected: true } } });

    changeStyle(map as never, 'https://example.com/style.json');
    rerender(m, { 'ES-MD': { selected: true } }, { sourceId: 'tiles', sourceLayer: 'regions' });
    map.respondToStyleRequest(STYLE({ tiles: TILES }, [{ id: 'background', type: 'background' }]) as never);

    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'boundaries', id: 'ES-MD' })).toEqual({});
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'regions', id: 'ES-MD' })).toEqual({ selected: true });
  });

  it('kept by a style change is sent nothing for a key set and removed while the style loaded (maplibre-gl 5 would freeze)', () => {
    const map = styledMap({ tiles: TILES });
    const m = mountLayer({ sourceId: 'tiles', sourceLayer: 'boundaries' });

    changeStyle(map as never, 'https://example.com/style.json');
    setState(m, { 6: { selected: true } });
    setState(m, { 6: { selected: null } });
    map.respondToStyleRequest(STYLE({ tiles: TILES }, [{ id: 'background', type: 'background' }]) as never);

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();
  });

  it('on a map rendered again under its id gets the state again', () => {
    const map = mapWithRegions();
    mountLayer({ featureState: { 'ES-MD': { selected: true } } });

    MapManager.unregister('map', map as never);
    map.remove();
    const next = mapWithRegions();

    expect(next.getFeatureState(MADRID)).toEqual({ selected: true });
  });

  it('another, named by a new source_id or source_layer, takes the state; the one before loses it', () => {
    const map = mapWithRegions();
    map.addSource('tiles', TILES);
    const m = mountLayer({ featureState: { 'ES-MD': { selected: true } } });
    map.setFeatureState(MADRID, { hover: true });

    rerender(m, { 'ES-MD': { selected: true } }, { sourceId: 'tiles', sourceLayer: 'boundaries' });
    expect(map.getFeatureState(MADRID)).toEqual({ hover: true });
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'boundaries', id: 'ES-MD' })).toEqual({ selected: true });

    rerender(m, { 'ES-MD': { selected: true } }, { sourceId: 'tiles', sourceLayer: 'regions' });
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'boundaries', id: 'ES-MD' })).toEqual({});
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'regions', id: 'ES-MD' })).toEqual({ selected: true });
  });
});

describe('two layers on one source', () => {
  it('each take off only what they set; the same key shows the value set last', () => {
    const map = mapWithRegions();
    const fill = mountLayer({ featureState: { 'ES-MD': { selected: true } } });
    const line = mountLayer({ hook: LineLayerHook, id: 'regions-outline', featureState: { 'ES-MD': { outlined: true } } });

    line.pushFromServer('layer:remove_feature_state', { layer_id: 'regions-outline' });
    expect(map.getFeatureState(MADRID)).toEqual({ selected: true });

    setState(fill, { 'ES-CT': { alert: true } });
    setState(line, { 'ES-CT': { alert: false } }, 'regions-outline');
    expect(map.getFeatureState(BARCELONA)).toEqual({ alert: false });

    fill.destroy();
    expect(map.getFeatureState(MADRID)).toEqual({});
  });

  it('show again the value the other set when the one that set it last takes it off, or is removed', () => {
    const map = mapWithRegions();
    const fill = mountLayer();
    const line = mountLayer({ hook: LineLayerHook, id: 'regions-outline' });
    setState(fill, { 'ES-CT': { selected: 'fill' } });
    setState(line, { 'ES-CT': { selected: 'line' } }, 'regions-outline');

    line.pushFromServer('layer:remove_feature_state', { layer_id: 'regions-outline', key: 'selected' });
    expect(map.getFeatureState(BARCELONA)).toEqual({ selected: 'fill' });

    setState(line, { 'ES-CT': { selected: 'line' } }, 'regions-outline');
    fill.destroy();
    expect(map.getFeatureState(BARCELONA)).toEqual({ selected: 'line' });

    line.destroy();
    expect(map.getFeatureState(BARCELONA)).toEqual({});
  });

  it('show the value set last after a style change gives the source back, whichever layer comes back last', () => {
    const map = styledMap({ [SOURCE]: regions() });
    const fill = mountLayer();
    const line = mountLayer({ hook: LineLayerHook, id: 'regions-outline' });
    setState(fill, { 'ES-CT': { selected: 'A' } });
    setState(line, { 'ES-CT': { selected: 'B' } }, 'regions-outline');
    setState(fill, { 'ES-CT': { selected: 'A2' } });

    map.setStyle(STYLE({ [SOURCE]: regions() }) as never, { diff: false });
    map.finishStyleLoad();
    expect(map.getFeatureState(BARCELONA)).toEqual({ selected: 'A2' });

    changeStyle(map as never, STYLE({ [SOURCE]: regions({ attribution: 'changed' }) }) as never);
    expect(map.getFeatureState(BARCELONA)).toEqual({ selected: 'A2' });
  });
});

describe('ids', () => {
  const warnings = () => logged(consoleWarn).filter((line) => line.includes('promoteId'));

  it('warn once when a string id that is not a number gets state on a source without promoteId', () => {
    const map = mapWithRegions(regions({ promoteId: undefined }));
    const m = mountLayer({ featureState: { 'ES-MD': { selected: true } } });
    setState(m, { 'ES-CT': { selected: true } });

    expect(map.getFeatureState(MADRID)).toEqual({ selected: true });
    expect(warnings()).toEqual([
      '[MaplibreX] <.fill_layer id="regions-fill">: feature state for "ES-MD": MapLibre draws the state of a feature by its "id" only when that is a number; give its source a promoteId (promote_id on the component that adds it) to address its features by a string id.'
    ]);
  });

  it('warn when the source comes without promoteId after the state was given', () => {
    const map = registerMap('map');
    mountLayer({ featureState: { 'ES-MD': { selected: true } } });

    map.addSource(SOURCE, regions({ promoteId: undefined }));

    expect(warnings()).toHaveLength(1);
  });

  it('do not warn with promoteId, a string or a map naming the layer’s source layer, or for numbers', () => {
    const map = mapWithRegions();
    map.addSource('tiles', TILES);
    map.addSource('plain', { type: 'vector', url: 'https://example.com/plain.json' });
    mountLayer({ featureState: { 'ES-MD': { selected: true } } });
    mountLayer({ id: 'boundaries', sourceId: 'tiles', sourceLayer: 'boundaries', featureState: { 'ES-MD': { selected: true } } });
    mountLayer({ id: 'roads', sourceId: 'plain', sourceLayer: 'roads', featureState: { 7: { selected: true } } });

    expect(warnings()).toEqual([]);
  });

  // FeatureIndex.getId reads properties[promoteId[sourceLayer]]: a source
  // layer the map leaves out has no property named, and its features no id,
  // not even the tile's.
  it('warn once when the source’s promoteId map leaves out the layer’s source layer: its features get no id', () => {
    const map = registerMap('map');
    map.addSource('tiles', TILES);

    const water = mountLayer({ id: 'water', sourceId: 'tiles', sourceLayer: 'water', featureState: { 7: { selected: true } } });
    setState(water, { 'lake-1': { selected: true } }, 'water');

    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'water', id: 7 })).toEqual({ selected: true });
    expect(warnings()).toEqual([
      '[MaplibreX] <.fill_layer id="water">: feature state for "7": the promoteId of its source "tiles" names no property for the source layer "water", so MapLibre gives the features of that layer no id, and their state is never drawn; name one for "water" in the source\'s promote_id.'
    ]);
  });

  it('warn of the promoteId map when the source comes after the state was given', () => {
    const map = registerMap('map');
    mountLayer({ id: 'water', sourceId: 'tiles', sourceLayer: 'water', featureState: { 7: { selected: true } } });

    map.addSource('tiles', TILES);

    expect(warnings()).toEqual([expect.stringContaining('names no property for the source layer "water"')]);
  });

  it('are refused, with an error in the console, on a GeoJSON source with generateId', () => {
    const map = mapWithRegions(regions({ promoteId: undefined, generateId: true }));
    const m = mountLayer();

    setState(m, { 1: { selected: true } });
    rerender(m, { 2: { selected: true } });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(logged(consoleError)).toEqual([
      expect.stringMatching(/^\[MaplibreX\] layer:set_feature_state for layer "regions-fill" refused: its source "regions" has generateId, /),
      expect.stringMatching(/^\[MaplibreX\] feature_state for layer "regions-fill" refused: its source "regions" has generateId, /)
    ]);
  });

  it('with a source_layer on a GeoJSON source are refused, with an error, and send nothing to remove', () => {
    const map = mapWithRegions();
    const m = mountLayer({ sourceLayer: 'boundaries' });

    setState(m, { 'ES-MD': { selected: true } });
    removeState(m, { key: 'selected' });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();
    expect(logged(consoleError)).toEqual([
      expect.stringMatching(/^\[MaplibreX\] layer:set_feature_state for layer "regions-fill" refused: its source "regions" is a GeoJSON source, which has no source layers/),
      expect.stringMatching(/^\[MaplibreX\] layer:remove_feature_state for layer "regions-fill" refused: its source "regions" is a GeoJSON source/)
    ]);
  });

  it('given before a source with generateId comes, are not set on it, with one error', () => {
    const map = registerMap('map');
    mountLayer({ featureState: { 1: { selected: true } } });

    map.addSource(SOURCE, regions({ promoteId: undefined, generateId: true }));

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(logged(consoleError)).toEqual([
      expect.stringMatching(/^\[MaplibreX\] feature state for layer "regions-fill" refused: its source "regions" has generateId, /)
    ]);
  });
});
