/**
 * guides/javascript-api.md (#101) is tested as written:
 *
 * - each `javascript` block runs here, in the order of the guide, with its
 *   `import { ... } from "maplibrex"` taken from the package entry, and the
 *   test for it checks what it does; a block with no test fails the count;
 * - each line of a `typescript` block is a line of the declaration of the
 *   documented signatures in public-api.test-d.ts, which `tsc` checks
 *   against the API;
 * - the guide documents every public export (public-api.ts) under a heading
 *   of its own, and no other;
 * - it has no other kind of code block.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as entry from '../js/maplibrex';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { mountHook, registerMap, resetEnvironment } from './helpers';
import { PUBLIC_FUNCTIONS, PUBLIC_MAP_MANAGER_METHODS, PUBLIC_TYPES } from './public-api';

const GUIDE = readFileSync(join(__dirname, '../../guides/javascript-api.md'), 'utf8');
const TYPE_TEST = readFileSync(join(__dirname, 'public-api.test-d.ts'), 'utf8');

/** The guide's fenced code blocks, as `{ info, code }`. */
const blocks = [...GUIDE.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map(([, info, code]) => ({ info, code }));
const samples = blocks.filter((block) => block.info === 'javascript').map((block) => block.code);

/**
 * Run `sample` as an application would, its imports from "maplibrex" taken
 * from the package entry and `globals` given to it; return its top-level
 * bindings named in `names`.
 */
function run(sample: string, globals: Record<string, unknown> = {}, names: string[] = []): Record<string, any> {
  const imported: string[] = [];
  const body = sample.replace(/^import \{([^}]*)\} from "maplibrex"\n/gm, (_line, list: string) => {
    imported.push(...list.split(',').map((name) => name.trim()));
    return '';
  });
  expect(body, 'a sample imports only from "maplibrex", in one line').not.toMatch(/^import /m);
  const scope: Record<string, unknown> = { ...globals };
  for (const name of imported) {
    expect(entry, `"maplibrex" exports ${name}`).toHaveProperty(name);
    scope[name] = (entry as Record<string, unknown>)[name];
  }
  const sampleFunction = new Function(...Object.keys(scope), `${body}\nreturn { ${names.join(', ')} };`);
  return sampleFunction(...Object.values(scope));
}

/** What MapHook does when the element of map `map` goes: unregister it, then remove it. */
function removeMap(map: FakeMap, id = 'map'): void {
  MapManager.unregister(id, map as never);
  map.remove();
}

const SAMPLE_TESTS: [string, (sample: string) => void][] = [
  [
    'imports the API from "maplibrex"',
    (sample) => {
      run(sample);
    }
  ],
  [
    'MapManager.whenReady: runs at once with a registered map, or once the map is registered',
    (sample) => {
      const onMove = vi.fn();
      const { cancel } = run(sample, { onMove }, ['cancel']);
      expect(typeof cancel).toBe('function');

      const map = registerMap('map');
      map.emit('moveend', { type: 'moveend' });
      expect(onMove).toHaveBeenCalledTimes(1);

      // With the map registered already, it runs before whenReady returns.
      const later = vi.fn();
      run(sample, { onMove: later });
      map.emit('moveend', { type: 'moveend' });
      expect(later).toHaveBeenCalledTimes(1);

      // Cancelled before the map comes, it never runs.
      removeMap(map);
      const never = vi.fn();
      run(sample, { onMove: never }, ['cancel']).cancel();
      registerMap('map').emit('moveend', { type: 'moveend' });
      expect(never).not.toHaveBeenCalled();
    }
  ],
  [
    'followMap: attaches to each map rendered under the id; stop() detaches from the current one',
    (sample) => {
      const onClick = vi.fn();
      const { stop } = run(sample, { onClick }, ['stop']);

      const first = registerMap('map');
      expect(first.listenerCount('click')).toBe(1);

      removeMap(first);
      const second = registerMap('map');
      second.emit('click', { type: 'click' });
      expect(onClick).toHaveBeenCalledTimes(1);

      stop();
      expect(second.listenerCount('click')).toBe(0);
      expect(MapManager.isRegistered('map', second as never)).toBe(true);
    }
  ],
  [
    'feature state: set again on each new source object, after style changes and on a new map',
    (sample) => {
      const point = (id: number) => ({ type: 'Feature', id, properties: {}, geometry: { type: 'Point', coordinates: [id, id] } });
      const config = {
        id: 'quakes',
        mapId: 'map',
        source: { type: 'geojson', generateId: false },
        layer: { id: 'quakes', type: 'circle', source: 'quakes-source', paint: {}, layout: {} },
        beforeId: null
      };
      const data = JSON.stringify({ type: 'FeatureCollection', features: [point(1), point(2)] });
      const basemap = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] };
      const quake = { source: 'quakes-source', id: 1 };

      let map = registerMap('map');
      mountHook(GeoJSONLayerHook, config, '', { attributes: { 'data-geojson': data } });
      const { selected } = run(sample, {}, ['selected']);
      // The application selects a quake.
      selected.add(1);
      map.setFeatureState(quake, { selected: true });

      const source = map.getSource('quakes-source');
      changeStyle(map as never, basemap as never);
      expect(map.getSource('quakes-source')).not.toBe(source);
      expect(map.getFeatureState(quake)).toEqual({ selected: true });

      map.setStyle(basemap as never, { diff: false });
      map.finishStyleLoad();
      expect(map.getFeatureState(quake)).toEqual({ selected: true });

      removeMap(map);
      map = registerMap('map');
      expect(map.getFeatureState(quake)).toEqual({ selected: true });
      expect(map.getFeatureState({ source: 'quakes-source', id: 2 })).toEqual({});
    }
  ]
];

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('the JavaScript API guide', () => {
  it('has a test for each of its javascript samples', () => {
    expect(samples).toHaveLength(SAMPLE_TESTS.length);
  });

  it.each(SAMPLE_TESTS.map(([name, test], index) => [name, test, index] as const))('sample %#: %s', (_name, test, index) => {
    test(samples[index]);
  });

  it('gives each signature as public-api.test-d.ts declares it', () => {
    const declared = new Set(TYPE_TEST.split('\n').map((line) => line.trim().replace(/;$/, '')));
    const lines = blocks
      .filter((block) => block.info === 'typescript')
      .flatMap((block) => block.code.split('\n'))
      .map((line) => line.trim())
      .filter((line) => line !== '');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(declared, line).toContain(line);
  });

  it('documents every public export under a heading of its own, and nothing else', () => {
    const headings = [...GUIDE.matchAll(/^### `([\w.]+)\(/gm)].map(([, name]) => name);
    const expected = [...PUBLIC_MAP_MANAGER_METHODS.map((name) => `MapManager.${name}`), ...PUBLIC_FUNCTIONS];
    expect([...headings].sort()).toEqual([...expected].sort());
    for (const type of PUBLIC_TYPES) expect(GUIDE).toContain(`\`${type}\``);
  });

  it('has javascript and typescript blocks only', () => {
    expect(blocks.length).toBeGreaterThan(0);
    for (const { info } of blocks) expect(['javascript', 'typescript']).toContain(info);
  });
});
