/**
 * The feature state the library sets on a source (#170)
 * (core/feature-state-table.ts). Each layer owns a FeatureStateTable, the
 * state it set; every table on one source, and source layer, of one map
 * writes through one shared record, which keeps each owner's value of each
 * key with the order it was set, shows the last one, and settles the map's
 * source from that: what it gave that source object, and nothing it did
 * not give (the mock throws, as maplibre-gl 5 does, for a key removed from
 * a feature with no state).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FeatureStateTable,
  needsPromoteId,
  readRemoval,
  readSetPayload,
  readStates
} from '../js/maplibrex/core/feature-state-table';
import { changeStyle } from '../js/maplibrex/core/style-change';
import type { FakeMap } from './mocks/maplibre-gl';
import { registerMap, resetEnvironment } from './helpers';

const SOURCE = 'fleet-source';
const POINTS = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
const V21 = { source: SOURCE, id: 'V-21' };
const V22 = { source: SOURCE, id: 'V-22' };
const STYLE = (sources: Record<string, unknown>) => ({ version: 8, sources, layers: [] });

let map: FakeMap;

function table(sourceLayer?: string, hooks?: { sourceAdded?: () => void; generatedIds?: boolean }): FeatureStateTable {
  return new FeatureStateTable('map', sourceLayer === undefined ? { source: SOURCE } : { source: SOURCE, sourceLayer }, hooks);
}

/** A style change by URL that keeps the source: until `arrives()`, the map takes no writes. */
function styleLoading(): { arrives: () => void } {
  changeStyle(map as never, 'https://example.com/style.json');
  const style = { ...STYLE({ [SOURCE]: POINTS }), layers: [{ id: 'background', type: 'background' }] };
  return { arrives: () => map.respondToStyleRequest(style as never) };
}

beforeEach(() => {
  map = registerMap('map', undefined, { loaded: false });
  map.finishStyleLoad(STYLE({ [SOURCE]: POINTS }) as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('one owner', () => {
  it('merges into the state of each feature, on the map and in its table', () => {
    const states = table();

    states.set({ 'V-21': { selected: true }, 'V-22': { alert: true } });
    states.set({ 'V-21': { alert: true } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: true });
    expect(map.getFeatureState(V22)).toEqual({ alert: true });
    expect(states.state('V-21')).toEqual({ selected: true, alert: true });
  });

  it('removes a key given null, one it set; never a key it did not set', () => {
    const states = table();
    states.set({ 'V-21': { selected: true, alert: true } });
    map.setFeatureState(V21, { hover: true });

    states.set({ 'V-21': { alert: null, hover: null } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true, hover: true });
    expect(map.removeFeatureState.mock.calls).toEqual([[V21, 'alert']]);
  });

  it('writes a value it holds again: the map may have been given another since', () => {
    const states = table();
    states.set({ 'V-21': { selected: true } });
    map.setFeatureState(V21, { selected: false });

    states.set({ 'V-21': { selected: true } });

    expect(map.getFeatureState(V21)).toEqual({ selected: true });
  });

  it('keys the state by the id as a string, as MapLibre does, and lists the ids it holds', () => {
    const states = table();

    states.set({ 21: { selected: true }, 'V-22': { alert: true }, 'V-23': { alert: true } });
    states.remove([21], 'selected');
    states.remove(['V-23']);

    expect(map.getFeatureState({ source: SOURCE, id: 21 })).toEqual({});
    expect(states.ids()).toEqual(['V-22']);
  });

  it('logs a write MapLibre throws for, keeps the state, and writes it again with the next change', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const states = table();
    map.setFeatureState.mockImplementationOnce(() => {
      throw new Error('Style is not done loading.');
    });

    states.set({ 'V-21': { selected: true } });
    expect(String(error.mock.calls[0][0])).toContain(`[MaplibreX] Error setting feature state on "${SOURCE}"`);
    expect(states.state('V-21')).toEqual({ selected: true });

    states.set({ 'V-22': { alert: true } });
    expect(map.getFeatureState(V21)).toEqual({ selected: true });
  });
});

describe('the attribute', () => {
  it('sets what it gives, then only what changed in it', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true, alert: true }, 'V-22': { selected: true } });
    map.setFeatureState.mockClear();

    states.setAttribute({ 'V-21': { selected: true, alert: false }, 'V-22': { selected: true } });

    expect(map.setFeatureState.mock.calls).toEqual([[V21, { alert: false }]]);
    expect(map.removeFeatureState).not.toHaveBeenCalled();
  });

  it('sets nothing for the same value given again', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true, zone: ['a', 'b'] } });
    map.setFeatureState.mockClear();

    states.setAttribute({ 'V-21': { zone: ['a', 'b'], selected: true } });

    expect(map.setFeatureState).not.toHaveBeenCalled();
  });

  it('removes the keys it no longer gives, and no others; null, {} and no attribute give nothing', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true, alert: true }, 'V-22': { selected: true } });
    map.setFeatureState(V21, { hover: true });
    states.set({ 'V-22': { alert: true } });

    states.setAttribute({ 'V-21': { selected: true, alert: null }, 'V-22': {} });
    expect(map.getFeatureState(V21)).toEqual({ selected: true, hover: true });
    expect(map.getFeatureState(V22)).toEqual({ alert: true });

    states.setAttribute(undefined);
    expect(map.getFeatureState(V21)).toEqual({ hover: true });
  });

  it('and a push: the last to set a key wins, the attribute acting only when its value changes', () => {
    const states = table();
    states.setAttribute({ 'V-21': { selected: true, alert: true } });

    states.set({ 'V-21': { alert: false } });
    states.setAttribute({ 'V-21': { selected: true, alert: true } });
    expect(map.getFeatureState(V21)).toEqual({ selected: true, alert: false });

    states.setAttribute({ 'V-21': { selected: false, alert: true } });
    expect(map.getFeatureState(V21)).toEqual({ selected: false, alert: false });

    states.set({ 'V-21': { selected: null } });
    states.setAttribute({ 'V-21': { selected: false, alert: true } });
    expect(map.getFeatureState(V21)).toEqual({ alert: false });

    states.setAttribute({ 'V-21': { selected: false } });
    expect(map.getFeatureState(V21)).toEqual({});
  });
});

describe('remove', () => {
  it('removes one key, every key it set, of the ids given or of all; ignores what it holds nothing for', () => {
    const states = table();
    states.set({ 'V-21': { selected: true, alert: true }, 'V-22': { selected: true, alert: true } });
    map.setFeatureState(V21, { hover: true });

    states.remove(['V-21', 'V-99'], 'alert');
    expect(map.getFeatureState(V21)).toEqual({ selected: true, hover: true });

    states.remove(undefined, 'selected');
    expect(map.getFeatureState(V22)).toEqual({ alert: true });

    states.remove(['V-99']);
    states.remove();
    expect(map.getFeatureState(V21)).toEqual({ hover: true });
    expect(map.getFeatureState(V22)).toEqual({});
    for (const [feature, key] of map.removeFeatureState.mock.calls) {
      expect(feature).toHaveProperty('id');
      expect(key).toEqual(expect.any(String));
    }
  });
});

describe('owners on one source', () => {
  it('show the value of a key set last, and the other owner’s again when that one is taken off', () => {
    const fill = table();
    const line = table();
    fill.set({ 'V-21': { selected: 'fill' } });
    line.set({ 'V-21': { selected: 'line' } });
    expect(map.getFeatureState(V21)).toEqual({ selected: 'line' });

    line.remove(['V-21'], 'selected');
    expect(map.getFeatureState(V21)).toEqual({ selected: 'fill' });

    line.set({ 'V-21': { selected: 'line' } });
    line.release();
    expect(map.getFeatureState(V21)).toEqual({ selected: 'fill' });

    fill.remove();
    expect(map.getFeatureState(V21)).toEqual({});
  });

  it('keep their own keys: one owner leaving takes off only what nobody else holds', () => {
    const fill = table();
    const line = table();
    fill.set({ 'V-21': { selected: true, alert: true } });
    line.set({ 'V-21': { alert: true, outlined: true } });
    map.setFeatureState(V21, { hover: true });

    fill.release();

    expect(map.getFeatureState(V21)).toEqual({ alert: true, outlined: true, hover: true });
  });

  it('a new source gets, in one pass, the value each key shows: the last set, not the last owner to come back', () => {
    const first = table();
    const second = table();
    second.set({ 'V-21': { selected: 'second' } });
    first.set({ 'V-21': { selected: 'first' } });

    map.removeSource(SOURCE);
    map.setFeatureState.mockClear();
    map.addSource(SOURCE, POINTS);

    expect(map.getFeatureState(V21)).toEqual({ selected: 'first' });
    expect(map.setFeatureState.mock.calls).toEqual([[V21, { selected: 'first' }]]);
  });
});

describe('while the map cannot take writes, its source staying', () => {
  it('sends nothing for a key set and then removed: the source never had it (maplibre-gl 5 would freeze)', () => {
    const states = table();
    const style = styleLoading();

    states.set({ 6: { selected: true } });
    states.set({ 6: { selected: null } });
    style.arrives();

    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();
  });

  it('settles from what it holds then: changes and removals of what the source had', () => {
    const states = table();
    states.set({ 'V-21': { selected: true, alert: true }, 'V-22': { alert: true } });
    map.setFeatureState(V21, { hover: true });
    const style = styleLoading();

    states.set({ 'V-21': { alert: null }, 'V-23': { selected: true } });
    states.remove(['V-22']);
    map.setFeatureState.mockClear();
    style.arrives();

    expect(map.getFeatureState(V21)).toEqual({ selected: true, hover: true });
    expect(map.getFeatureState(V22)).toEqual({});
    expect(map.getFeatureState({ source: SOURCE, id: 'V-23' })).toEqual({ selected: true });
    expect(map.setFeatureState.mock.calls).toEqual([[{ source: SOURCE, id: 'V-23' }, { selected: true }]]);
  });

  it('takes off, once it can, what an owner that left meanwhile had set', () => {
    const fill = table();
    const line = table();
    fill.set({ 'V-21': { selected: 'fill' }, 'V-22': { alert: true } });
    line.set({ 'V-21': { selected: 'line' } });
    const style = styleLoading();

    line.release();
    fill.retarget({ source: 'elsewhere' });
    style.arrives();

    expect(map.getFeatureState(V21)).toEqual({});
    expect(map.getFeatureState(V22)).toEqual({});
  });

  it('never removes from a new source a key it gave the one before', () => {
    const states = table();
    states.set({ 'V-21': { selected: true } });
    map.setStyle(STYLE({ [SOURCE]: POINTS }) as never, { diff: false });

    states.set({ 'V-21': { selected: null } });
    map.finishStyleLoad();

    expect(map.removeFeatureState).not.toHaveBeenCalled();
    expect(map.getFeatureState(V21)).toEqual({});
  });
});

describe('retarget', () => {
  it('takes the state off the source it named and gives it to the one it names now', () => {
    map.addSource('tiles', { type: 'vector', url: 'tiles.json' });
    const states = table();
    states.set({ 7: { selected: true } });
    map.setFeatureState({ source: SOURCE, id: 7 }, { hover: true });

    states.retarget({ source: 'tiles', sourceLayer: 'roads' });
    states.set({ 7: { alert: true } });

    expect(map.getFeatureState({ source: SOURCE, id: 7 })).toEqual({ hover: true });
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'roads', id: 7 })).toEqual({ selected: true, alert: true });
    expect(states.target).toEqual({ source: 'tiles', sourceLayer: 'roads' });
  });
});

describe('a source that takes no state for the target', () => {
  it('a GeoJSON source and a source layer: nothing is sent, so nothing is ever removed', () => {
    const states = table('regions');

    states.set({ 'V-21': { selected: true } });
    states.remove(['V-21'], 'selected');

    expect(states.sourceRefusal()).toMatch(/^its source "fleet-source" is a GeoJSON source, which has no source layers/);
    expect(map.setFeatureState).not.toHaveBeenCalled();
    expect(map.removeFeatureState).not.toHaveBeenCalled();
  });

  it('a vector tile source without a source layer, and a GeoJSON source with generateId, refuse too', () => {
    map.addSource('tiles', { type: 'vector', url: 'tiles.json' });
    map.addSource('numbered', { ...POINTS, generateId: true });

    expect(new FeatureStateTable('map', { source: 'tiles' }).sourceRefusal()).toMatch(/needs a source layer/);
    expect(new FeatureStateTable('map', { source: 'numbered' }).sourceRefusal()).toMatch(/has generateId/);
    expect(table().sourceRefusal()).toBeUndefined();
  });

  it('a GeoJSON source with generateId takes the state of an owner of the ids MapLibre gives, and of no other (#171)', () => {
    map.addSource('numbered', { ...POINTS, generateId: true });
    const third = { source: 'numbered', id: '3' };
    const pointer = new FeatureStateTable('map', { source: 'numbered' }, { generatedIds: true });
    const owner = new FeatureStateTable('map', { source: 'numbered' });

    pointer.set({ 3: { hover: true } });
    // Set last, but on ids that do not stay with their features: held, never shown.
    owner.set({ 3: { hover: false, selected: true } });
    expect(map.getFeatureState(third)).toEqual({ hover: true });

    pointer.remove(['3'], 'hover');
    expect(map.getFeatureState(third)).toEqual({});
    // The value shown is written again when a key changes; the owner's never.
    for (const call of map.setFeatureState.mock.calls) expect(call).toEqual([third, { hover: true }]);
    expect(pointer.sourceRefusal()).toMatch(/has generateId/);
  });

  it('nor does a GeoJSON source given a source layer take the state of an owner of generated ids', () => {
    const pointer = table('regions', { generatedIds: true });

    pointer.set({ 'V-21': { hover: true } });

    expect(map.setFeatureState).not.toHaveBeenCalled();
  });
});

describe('the source', () => {
  it('coming after the owner gets its state, and the owner hears of each new source', () => {
    const sourceAdded = vi.fn();
    const states = new FeatureStateTable('map', { source: 'later' }, { sourceAdded });
    states.set({ 'V-21': { selected: true } });
    expect(sourceAdded).not.toHaveBeenCalled();

    map.addSource('later', POINTS);

    expect(map.getFeatureState({ source: 'later', id: 'V-21' })).toEqual({ selected: true });
    expect(sourceAdded).toHaveBeenCalledTimes(1);
    expect(states.source()).toBe(map.getSource('later'));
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
