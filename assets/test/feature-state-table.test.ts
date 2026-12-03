/**
 * The feature state the library sets on a source (#170), kept in a table
 * so that it can be given again to a source MapLibre added anew
 * (core/feature-state-table.ts). Tested against the mock's feature state,
 * which keeps it as MapLibre does: with the source object, by source layer,
 * keyed by the id as a string.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FeatureStateTable,
  needsPromoteId,
  readRemoval,
  readSetPayload,
  readStates
} from '../js/maplibrex/core/feature-state-table';
import { FakeMap } from './mocks/maplibre-gl';
import { resetEnvironment } from './helpers';

const SOURCE = 'fleet-source';
const POINTS = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
const V21 = { source: SOURCE, id: 'V-21' };
const V22 = { source: SOURCE, id: 'V-22' };

let map: FakeMap;
/** The map the table writes to, while there is one. */
let target: FakeMap | undefined;

function table(sourceLayer?: string): FeatureStateTable {
  return new FeatureStateTable({ source: SOURCE, sourceLayer }, () => target as never);
}

beforeEach(() => {
  map = new FakeMap();
  map.addSource(SOURCE, POINTS);
  target = map;
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('set', () => {
  it('merges into the state of each feature, on the map and in the table', () => {
    const states = table();

    states.set({ 'V-21': { selected: true }, 'V-22': { alert: true } });
    states.set({ 'V-21': { alert: true } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: true });
    expect(map.getFeatureState(V22)).toEqual({ alert: true });
    expect(states.state('V-21')).toEqual({ selected: true, alert: true });
  });

  it('removes a key given null, one the library set; never a key it did not set', () => {
    const states = table();
    states.set({ 'V-21': { selected: true, alert: true } });
    // The application's own JavaScript sets a key of its own.
    map.setFeatureState(V21, { hover: true });

    states.set({ 'V-21': { alert: null, hover: null } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true, hover: true });
    expect(map.removeFeatureState).toHaveBeenCalledTimes(1);
    expect(map.removeFeatureState).toHaveBeenCalledWith(V21, 'alert');
  });

  it('writes a value it holds again: the map may have been given another since', () => {
    const states = table();
    states.set({ 'V-21': { selected: true } });
    map.setFeatureState(V21, { selected: false });

    states.set({ 'V-21': { selected: true } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
  });

  it('lists the ids it holds state for', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true } });
    states.set({ 'V-22': { alert: true }, 'V-23': { alert: true } });
    states.remove(['V-23']);

    expect(states.ids()).toEqual(['V-21', 'V-22']);
  });

  it('keys the state by the id as a string, as MapLibre does: 21 and "21" are one feature', () => {
    const states = table();

    states.set({ 21: { selected: true } });
    states.remove([21], 'selected');

    expect(map.getFeatureState({ source: SOURCE, id: 21 })).toEqual({});
    expect(states.state('21')).toEqual({});
  });
});

describe('the attribute', () => {
  it('sets what it gives, then only what changed in it', () => {
    const states = table();

    states.setAttribute({ 'V-21': { selected: true, alert: true }, 'V-22': { selected: true } });
    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: true });
    expect(map.getFeatureState(V22)).toEqual({ selected: true });

    map.setFeatureState.mockClear();
    states.setAttribute({ 'V-21': { selected: true, alert: false }, 'V-22': { selected: true } });

    expect(map.setFeatureState).toHaveBeenCalledTimes(1);
    expect(map.setFeatureState).toHaveBeenCalledWith(V21, { alert: false });
    expect(map.removeFeatureState).not.toHaveBeenCalled();
  });

  it('sets nothing for the same value given again', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true, zone: ['a', 'b'] } });
    map.setFeatureState.mockClear();

    states.setAttribute({ 'V-21': { zone: ['a', 'b'], selected: true } });

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();
  });

  it('removes the keys it no longer gives, for a feature it keeps or one it drops, and no others', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true, alert: true }, 'V-22': { selected: true } });
    // The application's own key, and one a push set.
    map.setFeatureState(V21, { hover: true });
    states.set({ 'V-22': { alert: true } });

    states.setAttribute({ 'V-21': { selected: true } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true, hover: true });
    expect(map.getFeatureState(V22)).toEqual({ alert: true });
  });

  it('takes a null value, an empty state and no attribute at all as nothing given', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true }, 'V-22': { selected: true } });

    states.setAttribute({ 'V-21': { selected: null }, 'V-22': {} });
    expect(map.getFeatureState(V21)).toEqual({});
    expect(map.getFeatureState(V22)).toEqual({});

    states.setAttribute({ 'V-21': { selected: true } });
    states.setAttribute(undefined);
    expect(map.getFeatureState(V21)).toEqual({});
  });

  it('and a push: the last to set a key wins, and the attribute acts only when its value changes', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true, alert: true } });

    // A push changes a key the attribute set: it holds through a re-render that leaves the attribute alone.
    states.set({ 'V-21': { alert: false } });
    states.setAttribute({ 'V-21': { selected: true, alert: true } });
    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: false });

    // The attribute's value changes: the attribute wins.
    states.setAttribute({ 'V-21': { selected: false, alert: true } });
    expect(map.getFeatureState(V21)).toEqual({ selected: false, alert: false });

    // A push removes a key; the attribute, unchanged for it, leaves it removed.
    states.set({ 'V-21': { selected: null } });
    states.setAttribute({ 'V-21': { selected: false, alert: true } });
    expect(map.getFeatureState(V21)).toEqual({ alert: false });

    // The attribute drops a key a push changed since: its value changed, so it goes.
    states.setAttribute({ 'V-21': { selected: false } });
    expect(map.getFeatureState(V21)).toEqual({});
  });
});

describe('remove', () => {
  function filled(): FeatureStateTable {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true } });
    states.set({ 'V-21': { alert: true }, 'V-22': { selected: true, alert: true } });
    // The application's own key on each.
    map.setFeatureState(V21, { hover: true });
    map.setFeatureState(V22, { hover: true });
    return states;
  }

  it('removes one key of the features given', () => {
    const states = filled();

    states.remove(['V-21', 'V-22'], 'alert');

    expect(map.getFeatureState(V21)).toEqual({ selected: true, hover: true });
    expect(map.getFeatureState(V22)).toEqual({ selected: true, hover: true });
  });

  it('removes every key the library set on the features given', () => {
    const states = filled();

    states.remove(['V-21']);

    expect(map.getFeatureState(V21)).toEqual({ hover: true });
    expect(map.getFeatureState(V22)).toEqual({ selected: true, alert: true, hover: true });
  });

  it('removes from every feature the library set state on, without ids', () => {
    const states = filled();

    states.remove(undefined, 'selected');
    expect(map.getFeatureState(V21)).toEqual({ alert: true, hover: true });
    expect(map.getFeatureState(V22)).toEqual({ alert: true, hover: true });

    states.remove();
    expect(map.getFeatureState(V21)).toEqual({ hover: true });
    expect(map.getFeatureState(V22)).toEqual({ hover: true });
    // Never the whole feature, nor the whole source: that would take the application's keys.
    for (const [feature, key] of map.removeFeatureState.mock.calls) {
      expect(feature).toHaveProperty('id');
      expect(key).toEqual(expect.any(String));
    }
  });

  it('ignores a feature or a key the library holds nothing for', () => {
    const states = filled();

    states.remove(['V-99', 'V-21'], 'hover');
    states.remove(['V-99']);

    expect(map.removeFeatureState).not.toHaveBeenCalled();
    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: true, hover: true });
  });
});

describe('without a map to write to, and restore', () => {
  it('keeps what it is given, and gives all of it to the source restore names', () => {
    target = undefined;
    const states = table();
    states.setAttribute({ 'V-21': { selected: true } });
    states.set({ 'V-21': { alert: true }, 'V-22': { alert: true } });
    states.remove(['V-22']);
    expect(map.setFeatureState).not.toHaveBeenCalled();

    states.restore(map as never);

    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: true });
    expect(map.getFeatureState(V22)).toEqual({});
    expect(map.setFeatureState).toHaveBeenCalledTimes(1);
  });

  it('gives a source added again the state the library holds, not what the application set', () => {
    const states = table();
    states.set({ 'V-21': { selected: true } });
    map.setFeatureState(V21, { hover: true });

    map.removeSource(SOURCE);
    map.addSource(SOURCE, POINTS);
    states.restore(map as never);

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
  });

  it('forgets everything with clear, leaving the map as it is', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true } });

    states.clear();
    states.restore(map as never);
    states.setAttribute({ 'V-21': { selected: true } });

    expect(map.removeFeatureState).not.toHaveBeenCalled();
    // The attribute starts over: its value is new to it, so it sets it.
    expect(map.setFeatureState).toHaveBeenCalledTimes(2);
  });

  it('logs a write MapLibre throws for, and keeps the state', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const states = table();
    map.setFeatureState.mockImplementationOnce(() => {
      throw new Error('Style is not done loading.');
    });

    states.set({ 'V-21': { selected: true } });

    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain(`[MaplibreX] Error setting feature state on "${SOURCE}"`);
    expect(states.state('V-21')).toEqual({ selected: true });
  });
});

describe('changes made without a map, for a source that is still there after (#170)', () => {
  // A source the layer does not own, such as a basemap's, can stay on the
  // map through a style change, during which nothing is written to it.
  it('go with flush, removals included, to the source that kept the state', () => {
    const states = table();
    states.set({ 'V-21': { selected: true, alert: true }, 'V-22': { alert: true } });
    map.setFeatureState(V21, { hover: true });
    target = undefined;

    states.set({ 'V-21': { alert: null }, 'V-23': { selected: true } });
    states.remove(['V-22']);
    expect(states.hasPending()).toBe(true);
    target = map;
    map.setFeatureState.mockClear();
    states.flush(map as never);

    expect(map.getFeatureState(V21)).toEqual({ selected: true, hover: true });
    expect(map.getFeatureState(V22)).toEqual({});
    expect(map.getFeatureState({ source: SOURCE, id: 'V-23' })).toEqual({ selected: true });
    expect(states.hasPending()).toBe(false);
    // What did not change is not sent again.
    expect(map.setFeatureState.mock.calls).toEqual([[{ source: SOURCE, id: 'V-23' }, { selected: true }]]);
  });

  it('are dropped by restore, which gives a new source all the state held', () => {
    const states = table();
    states.set({ 'V-21': { selected: true } });
    target = undefined;
    states.remove(['V-21']);

    map.removeSource(SOURCE);
    map.addSource(SOURCE, POINTS);
    states.restore(map as never);
    states.flush(map as never);

    expect(states.hasPending()).toBe(false);
    expect(map.removeFeatureState).not.toHaveBeenCalled();
    expect(map.getFeatureState(V21)).toEqual({});
  });
});

describe('withdraw and retarget', () => {
  it('withdraw takes the state held off the map, key by key, and keeps it', () => {
    const states = table();
    states.set({ 'V-21': { selected: true } });
    map.setFeatureState(V21, { hover: true });

    states.withdraw(map as never);

    expect(map.getFeatureState(V21)).toEqual({ hover: true });
    expect(states.state('V-21')).toEqual({ selected: true });
  });

  it('retarget makes the next writes and restores go to another source or source layer', () => {
    map.addSource('tiles', { type: 'vector', url: 'tiles.json' });
    const states = table();
    states.set({ 7: { selected: true } });

    states.retarget({ source: 'tiles', sourceLayer: 'roads' });
    states.restore(map as never);
    states.set({ 7: { alert: true } });

    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'roads', id: 7 })).toEqual({ selected: true, alert: true });
    expect(states.target).toEqual({ source: 'tiles', sourceLayer: 'roads' });
  });
});

describe('a source layer', () => {
  it('goes with every write, for a vector tile source', () => {
    map.addSource('tiles', { type: 'vector', url: 'tiles.json' });
    const states = new FeatureStateTable({ source: 'tiles', sourceLayer: 'roads' }, () => map as never);
    const road = { source: 'tiles', sourceLayer: 'roads', id: '7' };

    states.set({ 7: { selected: true, alert: true } });
    states.remove(['7'], 'alert');

    expect(map.getFeatureState(road)).toEqual({ selected: true });
    expect(map.removeFeatureState).toHaveBeenCalledWith(road, 'alert');
  });
});

describe('readStates', () => {
  it('takes a map of feature id to a map of state', () => {
    expect(readStates({ 'V-21': { selected: true }, 7: { alert: null } })).toEqual({
      'V-21': { selected: true },
      7: { alert: null }
    });
  });

  it('says why it does not take anything else', () => {
    for (const value of [null, [], 'V-21', { 'V-21': true }, { 'V-21': null }, { 'V-21': [true] }]) {
      expect(readStates(value), JSON.stringify(value)).toEqual(expect.any(String));
    }
  });
});

describe('readSetPayload', () => {
  it('takes layer_id and states', () => {
    expect(readSetPayload({ layer_id: 'fleet', states: { 'V-21': { selected: true } } })).toEqual({ 'V-21': { selected: true } });
  });

  it('says why it does not take anything else: no states, other keys, a key MapLibre refuses', () => {
    for (const payload of [
      null,
      { layer_id: 'fleet' },
      { layer_id: 'fleet', state: { 'V-21': { selected: true } } },
      { layer_id: 'fleet', states: { 'V-21': JSON.parse('{"__proto__": {"selected": true}}') } }
    ]) {
      expect(readSetPayload(payload), JSON.stringify(payload)).toEqual(expect.any(String));
    }
  });
});

describe('readRemoval', () => {
  it('takes layer_id, optional ids, numbers or strings, and an optional key', () => {
    expect(readRemoval({ layer_id: 'fleet' })).toEqual({});
    expect(readRemoval({ ids: ['V-21', 7], key: 'alert' })).toEqual({ ids: ['V-21', '7'], key: 'alert' });
  });

  it('says why it does not take anything else; a mistyped key does not remove everything', () => {
    for (const payload of [
      { ids: 'V-21' },
      { ids: [null] },
      { ids: [{}] },
      { ids: null },
      { key: 1 },
      { key: '' },
      { key: null },
      { id: 'V-21' }
    ]) {
      expect(readRemoval(payload), JSON.stringify(payload)).toEqual(expect.any(String));
    }
  });
});

describe('needsPromoteId', () => {
  // MapLibre gives a GeoJSON feature's "id" to its tiles as a number
  // (`parseInt` in @maplibre/vt-pbf), and finds a feature's state by the
  // number of its id (`getNumericId`, data/feature_position_map.ts): a
  // string that is not a number never meets its state.
  it('is true for an id that is not a number, written as a string', () => {
    expect(needsPromoteId('V-21')).toBe(true);
    expect(needsPromoteId('')).toBe(true);
    expect(needsPromoteId(' ')).toBe(true);
  });

  it('is false for a number, or a string of one', () => {
    expect(needsPromoteId('21')).toBe(false);
    expect(needsPromoteId('-3')).toBe(false);
    expect(needsPromoteId('1.5')).toBe(false);
  });
});
