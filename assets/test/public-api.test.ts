/**
 * The public JavaScript API (#101): what guides/javascript-api.md documents
 * as covered by the version number (see public-api.ts). A test here fails if
 * one of those exports disappears from the package entry or from the bundle
 * applications import; public-api.test-d.ts checks their signatures.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as entry from '../js/maplibrex';
import { MapManager, followMap, requireMap, useMap } from '../js/maplibrex/core/map-manager';
import { FakeMap } from './mocks/maplibre-gl';
import { PUBLIC_FUNCTIONS, PUBLIC_MAP_MANAGER_METHODS, TEST_MAP_MANAGER_METHODS } from './public-api';
import { resetEnvironment } from './helpers';

afterEach(resetEnvironment);

describe('the package entry', () => {
  it.each(PUBLIC_FUNCTIONS)('exports %s', (name) => {
    expect(typeof (entry as Record<string, unknown>)[name]).toBe('function');
  });

  it.each(PUBLIC_MAP_MANAGER_METHODS)('exports MapManager with %s', (name) => {
    expect(typeof (entry.MapManager as unknown as Record<string, unknown>)[name]).toBe('function');
  });

  it.each(TEST_MAP_MANAGER_METHODS)('exports MapManager with %s, for tests', (name) => {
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

// What applications import is the committed bundle, built from the entry by
// `mix assets.deploy` (CI fails when it is not rebuilt). It is loaded here
// as an application loads it, its `maplibre-gl` import resolved to the mock.
describe('the bundle (priv/static/assets/js/maplibrex.js)', () => {
  const BUNDLE = join(__dirname, '../../priv/static/assets/js/maplibrex.js');
  const load = async (): Promise<Record<string, any>> => import('../../priv/static/assets/js/maplibrex.js');

  /** The names in the bundle's export statement. */
  function exportedNames(): string[] {
    const statements = [...readFileSync(BUNDLE, 'utf8').matchAll(/export\s*\{([^}]*)\}/g)];
    expect(statements).toHaveLength(1);
    return statements[0][1].split(',').map((binding) => binding.trim().split(/\s+as\s+/).pop()!);
  }

  it.each(['MapHooks', 'default', 'MapManager', ...PUBLIC_FUNCTIONS])('exports %s', (name) => {
    expect(exportedNames()).toContain(name);
  });

  it('exports working functions: followMap follows the map its MapManager registers', async () => {
    const bundle = await load();
    for (const name of PUBLIC_FUNCTIONS) expect(typeof bundle[name]).toBe('function');
    for (const name of [...PUBLIC_MAP_MANAGER_METHODS, ...TEST_MAP_MANAGER_METHODS]) {
      expect(typeof bundle.MapManager[name]).toBe('function');
    }

    const attached: unknown[] = [];
    const stop = bundle.followMap('bundled', (map: unknown) => {
      attached.push(map);
      return () => {};
    });
    const map = new FakeMap();
    bundle.MapManager.register('bundled', map);

    expect(attached).toEqual([map]);
    expect(bundle.useMap('bundled')).toBe(map);
    expect(bundle.requireMap('bundled')).toBe(map);
    expect(bundle.MapManager.isRegistered('bundled', map)).toBe(true);
    stop();
    bundle.MapManager.unregister('bundled', map);
  });
});
