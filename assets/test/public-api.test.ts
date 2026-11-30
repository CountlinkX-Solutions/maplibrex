/**
 * The public JavaScript API (#101): what guides/javascript-api.md documents
 * as covered by the version number. A test here fails if one of those exports
 * disappears from the package entry; public-api.test-d.ts checks their
 * signatures.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as entry from '../js/maplibrex';
import { MapManager, followMap, requireMap, useMap } from '../js/maplibrex/core/map-manager';
import { resetEnvironment } from './helpers';

/** The documented exports of the package entry, besides `MapHooks` and the default export. */
export const PUBLIC_FUNCTIONS = ['useMap', 'requireMap', 'followMap'] as const;

/** The documented methods of `MapManager`. */
export const PUBLIC_MAP_MANAGER_METHODS = ['whenReady', 'whenNextRegistered', 'get', 'isRegistered'] as const;

afterEach(resetEnvironment);

describe('the package entry', () => {
  it.each(PUBLIC_FUNCTIONS)('exports %s', (name) => {
    expect(typeof (entry as Record<string, unknown>)[name]).toBe('function');
  });

  it.each(PUBLIC_MAP_MANAGER_METHODS)('exports MapManager with %s', (name) => {
    expect(typeof (entry.MapManager as unknown as Record<string, unknown>)[name]).toBe('function');
  });

  it('exports MapHooks, also as the default export', () => {
    expect(entry.MapHooks.MapHook).toBeDefined();
    expect(entry.default).toBe(entry.MapHooks);
  });

  // The registry is one object: the one the hooks register their maps in.
  it('exports the registry and the helpers the hooks use, not copies of them', () => {
    expect(entry.MapManager).toBe(MapManager);
    expect(entry.followMap).toBe(followMap);
    expect(entry.useMap).toBe(useMap);
    expect(entry.requireMap).toBe(requireMap);
  });
});
