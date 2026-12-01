// @vitest-environment node
/**
 * `maplibrex/map-manager` (#115): `MapManager`, `followMap`, `useMap` and
 * `requireMap` without the hooks, and so without maplibre-gl, for
 * application code run or tested where maplibre-gl cannot load: Node, with
 * no DOM and no WebGL. Its entry is js/map-manager.ts; package.json maps the
 * subpath to the file `mix assets.deploy` builds from it
 * (priv/static/assets/js/map-manager.js), which is loaded here as it ships.
 *
 * This file runs in Node, with no DOM (the environment above).
 * shared-registry.test.ts checks that this file and the `maplibrex` bundle
 * keep their maps in the same registry.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as entry from '../js/map-manager';
import * as core from '../js/maplibrex/core/map-manager';
import { PUBLIC_MAP_MANAGER_METHODS, TEST_MAP_MANAGER_METHODS } from './public-api';

const ROOT = join(__dirname, '../..');
const BUILT = join(ROOT, 'priv/static/assets/js/map-manager.js');
const EXPORTS = ['MapManager', 'followMap', 'requireMap', 'useMap'];

describe('the entry (js/map-manager.ts)', () => {
  it('exports MapManager, followMap, useMap and requireMap, and nothing else', () => {
    expect(Object.keys(entry).sort()).toEqual(EXPORTS);
  });

  it('exports the registry and the functions of the package entry, not copies of them', () => {
    expect(entry.MapManager).toBe(core.MapManager);
    expect(entry.followMap).toBe(core.followMap);
    expect(entry.useMap).toBe(core.useMap);
    expect(entry.requireMap).toBe(core.requireMap);
  });

  it('is the subpath maplibrex/map-manager of package.json, with its types', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.exports['./map-manager']).toEqual({
      types: './assets/js/map-manager.ts',
      import: './priv/static/assets/js/map-manager.js',
      default: './priv/static/assets/js/map-manager.js'
    });
  });
});

describe('the built file (priv/static/assets/js/map-manager.js)', () => {
  it('imports nothing: no maplibre-gl, no file of its own', () => {
    expect(readFileSync(BUILT, 'utf8')).not.toMatch(/\bfrom\s*["']|\bimport\s*[("']/);
  });

  it('exports MapManager, followMap, useMap and requireMap, and nothing else', async () => {
    const built = await import('../../priv/static/assets/js/map-manager.js');
    expect(Object.keys(built).sort()).toEqual(EXPORTS);
    for (const name of [...PUBLIC_MAP_MANAGER_METHODS, ...TEST_MAP_MANAGER_METHODS]) {
      expect(typeof built.MapManager[name], `MapManager.${name}`).toBe('function');
    }
  });

  // A Node process of its own, outside vitest, which would resolve the
  // `maplibre-gl` of a test: from assets/, where maplibre-gl is installed,
  // with a resolve hook that fails any import of it.
  it('loads in Node with no DOM, without touching maplibre-gl, and follows a map from one to the next', () => {
    const hooks = `
      export async function resolve(specifier, context, nextResolve) {
        if (/^maplibre-gl($|\\/)/.test(specifier)) throw new Error('maplibre-gl was imported: ' + specifier);
        return nextResolve(specifier, context);
      }`;
    const script = `
      import { register } from 'node:module';
      register('data:text/javascript,' + encodeURIComponent(${JSON.stringify(hooks)}));
      // The hook is on: maplibre-gl, installed in assets/, cannot be imported.
      const blocked = await import('maplibre-gl').then(
        () => false,
        (error) => error.message.includes('maplibre-gl was imported')
      );
      const { MapManager, followMap } = await import(${JSON.stringify(pathToFileURL(BUILT).href)});

      // A map as followMap uses it: on, off, and remove, which fires "remove".
      function fakeMap(name) {
        const listeners = new Map();
        return {
          name,
          on(type, listener) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(listener);
          },
          off(type, listener) {
            listeners.get(type)?.delete(listener);
          },
          remove() {
            for (const listener of [...(listeners.get('remove') ?? [])]) listener({ type: 'remove' });
          }
        };
      }

      const events = [];
      const stop = followMap('map', (map) => {
        events.push('attach ' + map.name);
        return (mapRemoved) => events.push('detach ' + map.name + ' ' + mapRemoved);
      });
      // What the map hook does: register a map; when its element goes,
      // unregister it, then remove it.
      const first = fakeMap('first');
      MapManager.register('map', first);
      MapManager.unregister('map', first);
      first.remove();
      const second = fakeMap('second');
      MapManager.register('map', second);
      stop();

      const dom = ['window', 'document', 'HTMLElement'].filter((name) => name in globalThis);
      console.log(JSON.stringify({ blocked, dom, events, registered: MapManager.get('map') === second }));
    `;

    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: join(ROOT, 'assets'),
      encoding: 'utf8'
    });

    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({
      blocked: true,
      dom: [],
      events: ['attach first', 'detach first true', 'attach second', 'detach second false'],
      registered: true
    });
  });
});
