/**
 * Feature state set through `<.geojson_layer>` (#170): the `feature_state`
 * attribute (`data-feature-state`, a map of feature id => state), the
 * `layer:set_feature_state` and `layer:remove_feature_state` pushes, and
 * their DOM twins, `maplibrex:layer_set_feature_state` and
 * `maplibrex:layer_remove_feature_state`.
 *
 * The layer keeps the state it set (core/feature-state-table.ts) and sets
 * it again on each source MapLibre adds anew: after a style change, a
 * source replaced, a map rendered again. New data keeps it, as MapLibre
 * keeps it on the same source. The state the application sets with its own
 * JavaScript stays the application's (feature-state.test.ts): the layer
 * never clears a key it did not set, and never puts one back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { CircleLayerHook, GeoJSONLayerHook } from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment, withEvents } from './helpers';

const ID = 'fleet';
const SOURCE = 'fleet-source';
const V21 = { source: SOURCE, id: 'V-21' };
const V22 = { source: SOURCE, id: 'V-22' };
const BASEMAP = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] };

const vehicle = (id: string, x: number) => ({
  type: 'Feature',
  properties: { vehicle_id: id },
  geometry: { type: 'Point', coordinates: [x, 0] }
});
const FLEET = { type: 'FeatureCollection', features: [vehicle('V-21', 1), vehicle('V-22', 2)] };

/** The `data-config` the component renders, its features' ids promoted from `vehicle_id`. */
const config = (source: Record<string, unknown> = {}) => ({
  id: ID,
  mapId: 'map',
  source: { type: 'geojson', generateId: false, promoteId: 'vehicle_id', ...source },
  layer: { id: ID, type: 'circle', source: SOURCE, paint: {}, layout: {} },
  beforeId: null
});

interface Rendered {
  source?: Record<string, unknown>;
  featureState?: unknown;
  data?: unknown;
}

/** Give `el` the `data-feature-state` the component renders: none for `undefined`. */
function renderState(el: HTMLElement, featureState: unknown): void {
  if (featureState === undefined) {
    el.removeAttribute('data-feature-state');
  } else {
    el.setAttribute('data-feature-state', JSON.stringify(featureState));
  }
}

function mountLayer({ source, featureState, data = FLEET }: Rendered = {}): MountedHook {
  const attributes: Record<string, string> = { 'data-geojson': JSON.stringify(data) };
  if (featureState !== undefined) attributes['data-feature-state'] = JSON.stringify(featureState);
  return mountHook(GeoJSONLayerHook, config(source), '', { attributes });
}

/** A re-render with `featureState` (none for `undefined`), and new data if given. */
function rerender(m: MountedHook, { source, featureState, data }: Rendered): void {
  m.update(config(source), (el) => {
    renderState(el, featureState);
    if (data !== undefined) el.setAttribute('data-geojson', JSON.stringify(data));
  });
}

const setState = (m: MountedHook, states: unknown) => m.pushFromServer('layer:set_feature_state', { layer_id: ID, states });
const removeState = (m: MountedHook, payload: Record<string, unknown> = {}) =>
  m.pushFromServer('layer:remove_feature_state', { layer_id: ID, ...payload });

const dispatch = (el: HTMLElement, event: string, detail: Record<string, unknown>) =>
  el.dispatchEvent(new CustomEvent(event, { detail, bubbles: true }));

let consoleError: ReturnType<typeof vi.spyOn>;
let consoleWarn: ReturnType<typeof vi.spyOn>;

/** What the layer logged in the console with `spy`, one line per call. */
const logged = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((call) => call.join(' '));

beforeEach(() => {
  consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('the feature_state attribute', () => {
  it('sets the state it gives on the layer source', () => {
    const map = registerMap('map');

    mountLayer({ featureState: { 'V-21': { selected: true, alert: true } } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: true });
    expect(map.getFeatureState(V22)).toEqual({});
  });

  it('given before the map is there, is set once the source is added', () => {
    mountLayer({ featureState: { 'V-21': { selected: true } } });

    const map = registerMap('map');

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
  });

  it('re-rendered, sets only what changed in it, and removes what it no longer gives', () => {
    const map = registerMap('map');
    const m = mountLayer({ featureState: { 'V-21': { selected: true, alert: true }, 'V-22': { selected: true } } });
    map.setFeatureState.mockClear();

    rerender(m, { featureState: { 'V-21': { selected: true, alert: false } } });

    expect(map.setFeatureState.mock.calls).toEqual([[V21, { alert: false }]]);
    expect(map.removeFeatureState.mock.calls).toEqual([[V22, 'selected']]);
    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: false });
    expect(map.getFeatureState(V22)).toEqual({});
  });

  it('re-rendered with the same value, or with only other attributes changed, sets nothing', () => {
    const map = registerMap('map');
    const featureState = { 'V-21': { selected: true } };
    const m = mountLayer({ featureState });
    map.setFeatureState.mockClear();

    rerender(m, { featureState });
    m.update({ ...config(), layer: { ...config().layer, paint: { 'circle-radius': 9 } } });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();
  });

  it('never clears a key it did not set: the application’s own, or one a push set', () => {
    const map = registerMap('map');
    const m = mountLayer({ featureState: { 'V-21': { selected: true } } });
    // The application's own JavaScript, as in 0.6.3.
    map.setFeatureState(V21, { hover: true });
    setState(m, { 'V-21': { alert: true } });

    rerender(m, { featureState: undefined });

    expect(map.getFeatureState(V21)).toEqual({ hover: true, alert: true });
  });

  it('is refused, with an error in the console, on a layer with generate_id', () => {
    const map = registerMap('map');

    const m = mountLayer({ source: { promoteId: undefined, generateId: true }, featureState: { 1: { selected: true } } });
    rerender(m, { source: { promoteId: undefined, generateId: true }, featureState: { 2: { selected: true } } });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(logged(consoleError)).toEqual([
      expect.stringContaining('[MaplibreX] feature_state for layer "fleet" refused: the layer has generate_id'),
      expect.stringContaining('[MaplibreX] feature_state for layer "fleet" refused: the layer has generate_id')
    ]);
  });

  it('that is not a map of feature id => state is refused, with an error in the console', () => {
    const map = registerMap('map');

    mountLayer({ featureState: { 'V-21': true } });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(logged(consoleError)).toEqual([
      '[MaplibreX] feature_state for layer "fleet" refused: the state of feature "V-21" must be a map of key => value, got true.'
    ]);
  });
});

describe('layer:set_feature_state and layer:remove_feature_state', () => {
  it('merge into the state, a null value removing a key the library set', () => {
    const map = registerMap('map');
    const m = mountLayer();

    setState(m, { 'V-21': { selected: true, alert: true }, 'V-22': { alert: true } });
    setState(m, { 'V-21': { alert: null } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
    expect(map.getFeatureState(V22)).toEqual({ alert: true });
  });

  it('remove what the library set: of the ids given or all, one key or all, never the application’s', () => {
    const map = registerMap('map');
    const m = mountLayer({ featureState: { 'V-21': { selected: true } } });
    setState(m, { 'V-21': { alert: true }, 'V-22': { selected: true, alert: true } });
    map.setFeatureState(V21, { hover: true });

    removeState(m, { ids: ['V-22'], key: 'alert' });
    expect(map.getFeatureState(V22)).toEqual({ selected: true });

    removeState(m, { key: 'selected' });
    expect(map.getFeatureState(V21)).toEqual({ alert: true, hover: true });
    expect(map.getFeatureState(V22)).toEqual({});

    removeState(m, { ids: ['V-21'] });
    expect(map.getFeatureState(V21)).toEqual({ hover: true });

    setState(m, { 'V-22': { selected: true } });
    removeState(m);
    expect(map.getFeatureState(V22)).toEqual({});
    expect(map.getFeatureState(V21)).toEqual({ hover: true });
  });

  it('leave a layer of another id alone', () => {
    const map = registerMap('map');
    const m = mountLayer();

    m.pushFromServer('layer:set_feature_state', { layer_id: 'other', states: { 'V-21': { selected: true } } });

    expect(map.setFeatureState).not.toHaveBeenCalled();
  });

  it('and the attribute: the last to set a key wins, the attribute acting when its value changes', () => {
    const map = registerMap('map');
    const m = mountLayer({ featureState: { 'V-21': { selected: true, alert: true } } });

    setState(m, { 'V-21': { alert: false } });
    rerender(m, { featureState: { 'V-21': { selected: true, alert: true } } });
    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: false });

    rerender(m, { featureState: { 'V-21': { selected: false, alert: true } } });
    expect(map.getFeatureState(V21)).toEqual({ selected: false, alert: false });
  });

  it('given before the map is there, are kept and set once the source is added', () => {
    const m = mountLayer();
    setState(m, { 'V-21': { selected: true, alert: true } });
    removeState(m, { key: 'alert' });

    const map = registerMap('map');

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
  });

  it('refuse a payload they do not take, with one error in the console, and change nothing', () => {
    const map = registerMap('map');
    const m = mountLayer();
    setState(m, { 'V-21': { selected: true } });
    map.setFeatureState.mockClear();

    setState(m, ['V-21']);
    m.pushFromServer('layer:set_feature_state', { layer_id: ID, state: { 'V-21': { selected: false } } });
    removeState(m, { id: 'V-21' });
    removeState(m, { ids: 'V-21' });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();
    expect(map.getFeatureState(V21)).toEqual({ selected: true });
    expect(logged(consoleError)).toEqual([
      '[MaplibreX] layer:set_feature_state for layer "fleet" refused: states must be a map of feature id => map of state, got ["V-21"].',
      '[MaplibreX] layer:set_feature_state for layer "fleet" refused: its payload has keys it does not take: state; it takes layer_id, states.',
      '[MaplibreX] layer:remove_feature_state for layer "fleet" refused: its payload has keys it does not take: id; it takes layer_id, ids, key.',
      '[MaplibreX] layer:remove_feature_state for layer "fleet" refused: ids must be a list of feature ids, strings or numbers, got "V-21".'
    ]);
  });

  it('are refused, with an error in the console, on a layer with generate_id', () => {
    const map = registerMap('map');
    const m = mountLayer({ source: { promoteId: undefined, generateId: true } });

    setState(m, { 1: { selected: true } });
    removeState(m);

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();
    expect(logged(consoleError)).toEqual([
      expect.stringMatching(/^\[MaplibreX\] layer:set_feature_state for layer "fleet" refused: the layer has generate_id, /),
      expect.stringMatching(/^\[MaplibreX\] layer:remove_feature_state for layer "fleet" refused: the layer has generate_id, /)
    ]);
  });
});

describe('the DOM commands', () => {
  // LiveView's `JS.dispatch` gives the event's detail the element that ran
  // the command, as `dispatcher` (`exec_dispatch`, phoenix_live_view
  // assets/js/phoenix_live_view/js.js): the commands take it with the payload.
  const button = () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    return el;
  };

  it('do what the pushes do, with no event to the server', () => {
    const map = registerMap('map');
    const m = mountLayer();
    const pushes = m.hook.pushEvent.mock.calls.length;
    const dispatcher = button();

    dispatch(m.el, 'maplibrex:layer_set_feature_state', {
      layer_id: ID,
      states: { 'V-21': { selected: true, alert: true } },
      dispatcher
    });
    dispatch(m.el, 'maplibrex:layer_remove_feature_state', { layer_id: ID, ids: ['V-21'], key: 'alert', dispatcher });

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
    expect(m.hook.pushEvent.mock.calls.length).toBe(pushes);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('take a blocking dispatch: its done is left out of the payload, and called once the command is applied', () => {
    const map = registerMap('map');
    const m = mountLayer();
    const done = vi.fn(() => expect(map.getFeatureState(V21)).toEqual({ selected: true }));

    dispatch(m.el, 'maplibrex:layer_set_feature_state', { states: { 'V-21': { selected: true } }, dispatcher: button(), done });

    expect(done).toHaveBeenCalledTimes(1);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('take the dispatcher LiveView adds, for every form of removal', () => {
    const map = registerMap('map');
    const m = mountLayer();
    const dispatcher = button();
    const select = () =>
      dispatch(m.el, 'maplibrex:layer_set_feature_state', {
        layer_id: ID,
        states: { 'V-21': { selected: true, alert: true }, 'V-22': { selected: true, alert: true } },
        dispatcher
      });

    select();
    dispatch(m.el, 'maplibrex:layer_remove_feature_state', { layer_id: ID, ids: ['V-21'], key: 'alert', dispatcher });
    expect(map.getFeatureState(V21)).toEqual({ selected: true });
    expect(map.getFeatureState(V22)).toEqual({ selected: true, alert: true });

    dispatch(m.el, 'maplibrex:layer_remove_feature_state', { layer_id: ID, key: 'alert', dispatcher });
    expect(map.getFeatureState(V22)).toEqual({ selected: true });

    dispatch(m.el, 'maplibrex:layer_remove_feature_state', { layer_id: ID, ids: ['V-22'], dispatcher });
    expect(map.getFeatureState(V22)).toEqual({});
    expect(map.getFeatureState(V21)).toEqual({ selected: true });

    select();
    dispatch(m.el, 'maplibrex:layer_remove_feature_state', { layer_id: ID, dispatcher });
    expect(map.getFeatureState(V21)).toEqual({});
    expect(map.getFeatureState(V22)).toEqual({});
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('are taken without a layer_id, dispatched to the layer element', () => {
    const map = registerMap('map');
    const m = mountLayer();

    dispatch(m.el, 'maplibrex:layer_set_feature_state', { states: { 'V-21': { selected: true } } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
  });

  it('refuse other keys all the same; and a push from the server refuses a dispatcher', () => {
    const map = registerMap('map');
    const m = mountLayer();

    dispatch(m.el, 'maplibrex:layer_remove_feature_state', { layer_id: ID, id: 'V-21', dispatcher: button() });
    m.pushFromServer('layer:set_feature_state', { layer_id: ID, states: { 'V-21': { selected: true } }, dispatcher: 'button' });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(logged(consoleError)).toEqual([
      '[MaplibreX] layer:remove_feature_state for layer "fleet" refused: its payload has keys it does not take: id; it takes layer_id, ids, key.',
      '[MaplibreX] layer:set_feature_state for layer "fleet" refused: its payload has keys it does not take: dispatcher; it takes layer_id, states.'
    ]);
  });

  it('run from the ops the helpers render, through LiveView, in every form', () => {
    const view = renderLiveView(
      `<div id="map" phx-hook="MapHook"></div>` +
        `<div id="${ID}" phx-hook="GeoJSONLayerHook" data-config='${JSON.stringify(withEvents(config()))}' ` +
        `data-geojson='${JSON.stringify(FLEET)}'></div><button id="run">Run</button>`
    );
    const map = MapManager.get('map') as unknown as FakeMap;
    const run = (event: string, detail: Record<string, unknown>) =>
      view.execJS(
        document.getElementById('run')!,
        // What `GeoJSONLayer.set_feature_state/3` and `remove_feature_state/1,2` render into a `phx-click`.
        JSON.stringify([['dispatch', { event, to: `#${ID}`, detail: { layer_id: ID, ...detail } }]])
      );
    const select = () =>
      run('maplibrex:layer_set_feature_state', { states: { 'V-21': { selected: true, alert: true } } });

    select();
    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: true });

    run('maplibrex:layer_remove_feature_state', { ids: ['V-21'], key: 'alert' });
    expect(map.getFeatureState(V21)).toEqual({ selected: true });

    run('maplibrex:layer_remove_feature_state', { key: 'selected' });
    expect(map.getFeatureState(V21)).toEqual({});

    select();
    run('maplibrex:layer_remove_feature_state', { ids: ['V-21'] });
    expect(map.getFeatureState(V21)).toEqual({});

    select();
    run('maplibrex:layer_remove_feature_state', {});
    expect(map.getFeatureState(V21)).toEqual({});

    expect(consoleError).not.toHaveBeenCalled();
    expect(view.pushes.map(([event]) => event)).toEqual(['layer:source_loaded']);
  });
});

describe('the state the library set lasts', () => {
  /** A layer with state from its attribute and a push, and the application's own key on V-21. */
  function withState(source: Record<string, unknown> = {}): { map: FakeMap; m: MountedHook } {
    const map = registerMap('map');
    const m = mountLayer({ source, featureState: { 'V-21': { selected: true } } });
    setState(m, { 'V-22': { alert: true } });
    map.setFeatureState(V21, { hover: true });
    return { map, m };
  }

  it('through a style change diffed in: the source added again gets it, not the application’s', () => {
    const { map } = withState();
    const source = map.getSource(SOURCE);

    changeStyle(map as never, BASEMAP as never);

    expect(map.getSource(SOURCE)).not.toBe(source);
    expect(map.getFeatureState(V21)).toEqual({ selected: true });
    expect(map.getFeatureState(V22)).toEqual({ alert: true });
  });

  it('through a style rebuilt from scratch', () => {
    const { map } = withState();

    map.setStyle(BASEMAP as never, { diff: false });
    map.finishStyleLoad();

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
    expect(map.getFeatureState(V22)).toEqual({ alert: true });
  });

  it('through a change the source cannot take in place, which replaces it', () => {
    const clustered = { cluster: true, clusterMaxZoom: 14, clusterRadius: 50 };
    const { map, m } = withState(clustered);
    const source = map.getSource(SOURCE);

    // Turning clustering off replaces the source.
    rerender(m, { featureState: { 'V-21': { selected: true } } });

    expect(map.getSource(SOURCE)).not.toBe(source);
    expect(map.getFeatureState(V21)).toEqual({ selected: true });
    expect(map.getFeatureState(V22)).toEqual({ alert: true });
  });

  it('on a map rendered again under its id', () => {
    const { map } = withState();

    MapManager.unregister('map', map as never);
    map.remove();
    const next = registerMap('map');

    expect(next.getFeatureState(V21)).toEqual({ selected: true });
    expect(next.getFeatureState(V22)).toEqual({ alert: true });
  });

  it('through new data, a feature leaving and coming back: MapLibre keeps it, so nothing is set again', () => {
    const { map, m } = withState();
    const source = map.getSource(SOURCE);
    map.setFeatureState.mockClear();

    m.pushFromServer('layer:update_data', { layer_id: ID, remove: ['V-21'] });
    m.pushFromServer('layer:update_data', { layer_id: ID, add: [vehicle('V-21', 5)] });
    rerender(m, { featureState: { 'V-21': { selected: true } }, data: { ...FLEET, features: [vehicle('V-22', 2)] } });

    expect(map.getSource(SOURCE)).toBe(source);
    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.getFeatureState(V21)).toEqual({ selected: true, hover: true });
  });

  it('removed, is not set again', () => {
    const { map, m } = withState();
    removeState(m, { ids: ['V-22'] });

    changeStyle(map as never, BASEMAP as never);

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
    expect(map.getFeatureState(V22)).toEqual({});
  });
});

describe('a layer over the same source', () => {
  // A <.circle_layer> may name a <.geojson_layer>'s source: both write
  // through the one record of that source.
  const ring = (featureState?: unknown) =>
    mountHook(CircleLayerHook, { id: 'ring', mapId: 'map', sourceId: SOURCE, paint: {}, layout: {} }, '', {
      attributes: featureState === undefined ? {} : { 'data-feature-state': JSON.stringify(featureState) }
    });

  it('shares the source: the same key shows the value set last, the other’s again once that one is taken off', () => {
    const map = registerMap('map');
    const m = mountLayer({ featureState: { 'V-21': { selected: 'layer' } } });
    const r = ring();
    r.pushFromServer('layer:set_feature_state', { layer_id: 'ring', states: { 'V-21': { selected: 'ring' } } });
    expect(map.getFeatureState(V21)).toEqual({ selected: 'ring' });

    r.destroy();
    expect(map.getFeatureState(V21)).toEqual({ selected: 'layer' });

    ring({ 'V-21': { alert: true } });
    rerender(m, { featureState: undefined });
    expect(map.getFeatureState(V21)).toEqual({ alert: true });
  });
});

describe('a key set and removed before the source has it', () => {
  it('is never removed from the source, which never got it (maplibre-gl 5 would freeze)', () => {
    const m = mountLayer();
    setState(m, { 'V-21': { selected: true } });
    setState(m, { 'V-21': { selected: null } });

    const map = registerMap('map');

    expect(map.removeFeatureState).not.toHaveBeenCalled();
    expect(map.getFeatureState(V21)).toEqual({});
  });
});

describe('ids', () => {
  const byOwnId = (id: string) => ({ ...vehicle(id, 1), id });
  const warnings = () => logged(consoleWarn).filter((line) => line.includes('promote_id'));

  it('warns once when a string id that is not a number gets state on a layer without promote_id', () => {
    registerMap('map');
    const m = mountLayer({
      source: { promoteId: undefined },
      data: { type: 'FeatureCollection', features: [byOwnId('V-21')] },
      featureState: { 'V-21': { selected: true } }
    });
    setState(m, { 'V-22': { selected: true } });

    expect(warnings()).toEqual([
      '[MaplibreX] <.geojson_layer id="fleet">: feature state for "V-21": MapLibre draws the state of a feature by its "id" only when that is a number; give the layer promote_id to address its features by a string id.'
    ]);
  });

  it('warns when promote_id is taken off while such state is held, once each time', () => {
    const map = registerMap('map');
    const featureState = { 'V-21': { selected: true } };
    const m = mountLayer({ featureState });
    setState(m, { 'V-22': { alert: true } });
    const unpromoted = { source: { promoteId: undefined }, featureState };
    expect(warnings()).toEqual([]);

    // The source is replaced, and gets the state again under ids MapLibre now reads from "id".
    rerender(m, unpromoted);
    expect(map.getFeatureState(V21)).toEqual({ selected: true });
    expect(warnings()).toEqual([expect.stringContaining('feature state for "V-21"')]);

    rerender(m, { ...unpromoted, data: { ...FLEET, features: [vehicle('V-21', 3)] } });
    expect(warnings()).toHaveLength(1);

    rerender(m, { featureState });
    rerender(m, unpromoted);
    expect(warnings()).toHaveLength(2);
  });

  it('does not warn when promote_id is taken off with only numbers held', () => {
    registerMap('map');
    const m = mountLayer({ featureState: { 21: { selected: true } } });

    rerender(m, { source: { promoteId: undefined }, featureState: { 21: { selected: true } } });

    expect(warnings()).toEqual([]);
  });

  it('does not warn for a number written as a string, or on a layer with promote_id', () => {
    registerMap('map');
    const m = mountLayer({ source: { promoteId: undefined }, featureState: { 21: { selected: true } } });
    setState(m, { '22': { selected: true } });
    const promoted = mountLayer({ featureState: { 'V-21': { selected: true } } });
    setState(promoted, { 'V-22': { selected: true } });

    expect(warnings()).toEqual([]);
  });
});
