/**
 * The collection a `layer:update_data` push makes (#137): the features it
 * leaves alone are the same objects, in their order, so that the difference
 * to the source finds them unchanged at a glance.
 */
import { describe, expect, it } from 'vitest';
import { type Feature, type FeatureCollection, indexFeatures } from '../js/maplibrex/core/feature-diff';
import { readChanges, withChanges } from '../js/maplibrex/core/feature-changes';

const feat = (id: string, x = 0): Feature => ({ type: 'Feature', id, geometry: { type: 'Point', coordinates: [x, 0] }, properties: {} });
const DATA: FeatureCollection = { type: 'FeatureCollection', name: 'fleet', features: [feat('a'), feat('b'), feat('c'), feat('d')] };

describe('withChanges', () => {
  it('keeps the features it leaves alone, as they were and where they were', () => {
    const changed = withChanges(DATA, { remove: ['b'], add: [feat('e')], update: [feat('c', 5)] });

    expect(changed).toEqual({ type: 'FeatureCollection', name: 'fleet', features: [feat('a'), feat('c', 5), feat('d'), feat('e')] });
    expect(changed.features[0]).toBe(DATA.features[0]);
    expect(changed.features[2]).toBe(DATA.features[3]);
    expect(DATA.features).toHaveLength(4);
  });

  it('puts a feature removed and given again in one push after the others; the later of one id wins', () => {
    const changed = withChanges(DATA, { remove: ['a'], add: [feat('a', 1), feat('z', 1)], update: [feat('a', 2), feat('z', 2)] });

    expect(changed.features).toEqual([feat('b'), feat('c'), feat('d'), feat('a', 2), feat('z', 2)]);
    expect(indexFeatures(changed)?.size).toBe(5);
  });
});

describe('readChanges', () => {
  it('takes what is missing as nothing', () => {
    expect(readChanges({ layer_id: 'fleet' })).toEqual({ remove: [], add: [], update: [] });
    expect(readChanges({ layer_id: 'fleet', add: null, remove: [1, 'b'] })).toEqual({ remove: [1, 'b'], add: [], update: [] });
  });

  it('takes features with a null geometry or no properties', () => {
    const unlocated = { type: 'Feature', id: 'u', geometry: null };

    expect(readChanges({ update: [unlocated] })).toEqual({ remove: [], add: [], update: [unlocated] });
  });

  it('says why it cannot take a payload that is not a map', () => {
    expect(readChanges(null)).toBe('its payload is not a map');
    expect(readChanges([1])).toBe('its payload is not a map');
  });
});
