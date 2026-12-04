/**
 * The `javascript` samples of guides/fleet-tracking.md run here, as those of
 * the JavaScript API guide do in javascript-api-guide.test.ts: each with its
 * `import { ... } from "maplibrex"` taken from the package entry, and a test
 * that checks what it does; a sample with no test fails the count. (The
 * guide's HEEx examples compile in test/maplibrex/doc_examples_test.exs.)
 *
 * The route of "A route, travelled and to go" (#179) is a GeoJSON source
 * with line metrics, which no component gives an application's line: the
 * guide's hook keeps it on the map, and a `<.line_layer>` draws it with a
 * `line-gradient`. Its tests mount the hook next to the line layer's own
 * hook, on a FakeMap, as the guide's LiveView renders them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as entry from '../js/maplibrex';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { LineLayerHook } from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const GUIDE = readFileSync(join(__dirname, '../../guides/fleet-tracking.md'), 'utf8');

/** The guide's fenced `javascript` blocks. */
const samples = [...GUIDE.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)]
  .filter(([, info]) => info === 'javascript')
  .map(([, , code]) => code);

/**
 * Run `sample`, a module of an application: its imports taken from the
 * `maplibrex` package entry, its `export`s kept as top-level bindings;
 * return those named in `names`.
 */
function run(sample: string, names: string[]): Record<string, any> {
  const imported: string[] = [];
  const body = sample
    .replace(/^import \{([^}]*)\} from "maplibrex"\n/gm, (_line, list: string) => {
      imported.push(...list.split(',').map((name) => name.trim()));
      return '';
    })
    .replace(/^export (const|function) /gm, '$1 ');
  expect(body, 'a sample imports only from "maplibrex", in one line').not.toMatch(/^import /m);
  for (const name of imported) expect(entry, `"maplibrex" exports ${name}`).toHaveProperty(name);
  const scope = Object.fromEntries(imported.map((name) => [name, (entry as Record<string, unknown>)[name]]));
  const sampleFunction = new Function(...Object.keys(scope), `${body}\nreturn { ${names.join(', ')} };`);
  return sampleFunction(...Object.values(scope));
}

/** What MapHook does when the element of map `id` goes: unregister it, then remove it. */
function removeMap(map: FakeMap, id = 'fleet-map'): void {
  MapManager.unregister(id, map as never);
  map.remove();
}

const line = (coordinates: number[][]) => ({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', id: 1, properties: {}, geometry: { type: 'LineString', coordinates } }]
});

/** The route the LiveView renders in `data-route`, and the next one. */
const ROUTE = line([
  [-3.7, 40.42],
  [-3.69, 40.42],
  [-3.69, 40.43]
]);
const NEXT_ROUTE = line([
  [-3.69, 40.43],
  [-3.68, 40.43]
]);

/** The paint of the guide's `<.line_layer>`, with the progress `progress`. */
const paint = (progress: number) => ({
  'line-width': 6,
  'line-gradient': ['step', ['line-progress'], '#94a3b8', progress, '#2563eb']
});

/** The `data-config` of `<.line_layer id="route-line" source_id="route">` at `progress`. */
const routeLine = (progress: number) => ({
  id: 'route-line',
  mapId: 'fleet-map',
  sourceId: 'route',
  paint: paint(progress),
  layout: { 'line-cap': 'round', 'line-join': 'round' },
  events: []
});

/**
 * The guide's hook, mounted as LiveView mounts it on
 * `<div id="route" phx-hook="RouteSource" data-map-id="fleet-map" data-route={...}>`,
 * and the line layer after it.
 */
function mountRoute(sample: string): { route: MountedHook; layer: MountedHook } {
  const { RouteSource } = run(sample, ['RouteSource']);
  const route = mountHook(RouteSource, { id: 'route' }, '', {
    attributes: { 'data-map-id': 'fleet-map', 'data-route': JSON.stringify(ROUTE) }
  });
  const layer = mountHook(LineLayerHook, routeLine(0));
  return { route, layer };
}

/** The source spec `addSource` was last given for `id`. */
const addedSpec = (map: FakeMap, id: string) => map.addSource.mock.calls.filter((call) => call[0] === id).at(-1)?.[1];

const BASEMAP = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] };

const SAMPLE_TESTS: [string, (sample: string) => void][] = [
  [
    'route source: added with line metrics once the style has loaded, before the line layer looks for it',
    (sample) => {
      const map = registerMap('fleet-map', undefined, { loaded: false });
      mountRoute(sample);
      expect(map.getSource('route')).toBeUndefined();

      map.finishStyleLoad();
      expect(addedSpec(map, 'route')).toEqual({ type: 'geojson', lineMetrics: true, data: ROUTE });
      expect(map.getLayer('route-line')).toMatchObject({ source: 'route', paint: paint(0) });
      // The line layer found its source: it did not wait for it, with a warning.
      expect(console.warn).not.toHaveBeenCalled();
    }
  ]
];

/** The same sample, with what it does when the route or the progress changes, and through style changes. */
const MORE_TESTS: [string, (sample: string) => void][] = [
  [
    'route source: a new data-route goes to the source; a new progress changes the paint only',
    (sample) => {
      const map = registerMap('fleet-map');
      const { route, layer } = mountRoute(sample);
      const source = map.getSource('route');
      expect(addedSpec(map, 'route')).toEqual({ type: 'geojson', lineMetrics: true, data: ROUTE });

      route.update({ id: 'route' }, (el) => (el.dataset.route = JSON.stringify(NEXT_ROUTE)));
      expect(source.setData).toHaveBeenCalledTimes(1);
      expect(source.setData).toHaveBeenLastCalledWith(NEXT_ROUTE);

      layer.update(routeLine(0.42));
      expect(map.setPaintProperty).toHaveBeenLastCalledWith('route-line', 'line-gradient', paint(0.42)['line-gradient']);
      expect(source.setData).toHaveBeenCalledTimes(1);
      expect(map.addSource.mock.calls.filter((call) => call[0] === 'route')).toHaveLength(1);
    }
  ],
  [
    'route source: put back after a style change, diffed or rebuilt, and the line layer with it',
    (sample) => {
      const map = registerMap('fleet-map');
      mountRoute(sample);
      const first = map.getSource('route');

      // A diff keeps only what the new style has: the source goes, and comes back.
      changeStyle(map as never, BASEMAP as never);
      expect(map.getSource('route')).toBeDefined();
      expect(map.getSource('route')).not.toBe(first);
      expect(addedSpec(map, 'route')).toEqual({ type: 'geojson', lineMetrics: true, data: ROUTE });
      expect(map.getLayer('route-line')).toMatchObject({ source: 'route' });

      const second = map.getSource('route');
      map.setStyle(BASEMAP as never, { diff: false });
      map.finishStyleLoad();
      expect(map.getSource('route')).not.toBe(second);
      expect(addedSpec(map, 'route')).toEqual({ type: 'geojson', lineMetrics: true, data: ROUTE });
      expect(map.getLayer('route-line')).toMatchObject({ source: 'route' });
    }
  ],
  [
    'route source: follows a map rendered again under its id, and stops with its element',
    (sample) => {
      const first = registerMap('fleet-map');
      const { route, layer } = mountRoute(sample);
      removeMap(first);

      const second = registerMap('fleet-map');
      expect(addedSpec(second, 'route')).toEqual({ type: 'geojson', lineMetrics: true, data: ROUTE });
      expect(second.getLayer('route-line')).toMatchObject({ source: 'route' });

      layer.destroy();
      const listening = second.listenerCount('styledata');
      route.destroy();
      expect(second.listenerCount('styledata')).toBe(listening - 1);
      second.setStyle(BASEMAP as never, { diff: false });
      second.finishStyleLoad();
      expect(second.getSource('route')).toBeUndefined();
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

describe('the guide Tracking a fleet', () => {
  it('has a test for each of its javascript samples', () => {
    expect(samples).toHaveLength(SAMPLE_TESTS.length);
  });

  it.each(SAMPLE_TESTS.map(([name, test], index) => [name, test, index] as const))('sample %#: %s', (_name, test, index) => {
    test(samples[index]);
  });

  it.each(MORE_TESTS)('sample 0: %s', (_name, test) => {
    test(samples[0]);
  });

  it('gives the route hook to the LiveSocket with MapHooks, spread last', () => {
    expect(GUIDE).toContain('import { RouteSource } from "./route_source"');
    expect(GUIDE).toContain('hooks: {...colocatedHooks, RouteSource, ...MapHooks}');
    expect(samples[0]).toMatch(/^\/\/ assets\/js\/route_source\.js$/m);
  });
});
