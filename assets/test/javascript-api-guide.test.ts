/**
 * guides/javascript-api.md (#101) is tested as written:
 *
 * - each `javascript` block runs here, in the order of the guide, with its
 *   `import { ... } from "maplibrex"` taken from the package entry, or from
 *   "maplibrex/map-manager" from js/map-manager.ts, and the test for it
 *   checks what it does; a block with no test fails the count;
 * - each line of a `typescript` block is a line of the declaration of the
 *   documented signatures in public-api.test-d.ts, which `tsc` checks
 *   against the API;
 * - the guide documents every public export, and each method of
 *   `MapManager` documented for tests (public-api.ts), under a heading of
 *   its own, and no other, and does not list the latter as internal;
 * - it has no other kind of code block.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as entry from '../js/maplibrex';
import * as mapManagerEntry from '../js/map-manager';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { GeoJSONLayerHook } from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';
import { mountHook, registerMap, renderLiveView, resetEnvironment } from './helpers';
import { PUBLIC_FUNCTIONS, PUBLIC_MAP_MANAGER_METHODS, PUBLIC_TYPES, TEST_MAP_MANAGER_METHODS } from './public-api';

const GUIDE = readFileSync(join(__dirname, '../../guides/javascript-api.md'), 'utf8');
const TYPE_TEST = readFileSync(join(__dirname, 'public-api.test-d.ts'), 'utf8');

/** The guide's fenced code blocks, as `{ info, code }`. */
const blocks = [...GUIDE.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map(([, info, code]) => ({ info, code }));
const samples = blocks.filter((block) => block.info === 'javascript').map((block) => block.code);

/** The modules a sample may import from, by the name it imports them by. */
const MODULES: Record<string, Record<string, unknown>> = {
  maplibrex: entry,
  'maplibrex/map-manager': mapManagerEntry
};

/**
 * Run `sample` as an application would, its imports taken from MODULES and
 * `globals` given to it; return its top-level bindings named in `names`.
 */
function run(sample: string, globals: Record<string, unknown> = {}, names: string[] = []): Record<string, any> {
  const imported: [name: string, module: string][] = [];
  const body = sample.replace(/^import \{([^}]*)\} from "([^"]+)"\n/gm, (_line, list: string, module: string) => {
    expect(Object.keys(MODULES), `a sample imports from "${module}"`).toContain(module);
    for (const name of list.split(',')) imported.push([name.trim(), module]);
    return '';
  });
  expect(body, 'a sample imports only from "maplibrex" or "maplibrex/map-manager", in one line').not.toMatch(/^import /m);
  const scope: Record<string, unknown> = { ...globals };
  for (const [name, module] of imported) {
    expect(MODULES[module], `"${module}" exports ${name}`).toHaveProperty(name);
    scope[name] = MODULES[module][name];
  }
  const sampleFunction = new Function(...Object.keys(scope), `${body}\nreturn { ${names.join(', ')} };`);
  return sampleFunction(...Object.values(scope));
}

/** What MapHook does when the element of map `map` goes: unregister it, then remove it. */
function removeMap(map: FakeMap, id = 'map'): void {
  MapManager.unregister(id, map as never);
  map.remove();
}

/** The `data-config` of `<.geojson_layer id="zones" hover>` of the hover samples, its ids promoted from `code`. */
const ZONES = {
  id: 'zones',
  mapId: 'map',
  source: { type: 'geojson', generateId: false, promoteId: 'code', data: { type: 'FeatureCollection', features: [] } },
  layer: { id: 'zones', type: 'fill', source: 'zones-source', paint: {}, layout: {} },
  beforeId: null,
  hover: true
};

/** A map with `<.geojson_layer id="zones" hover>` on it, which draws the zone "Z 1" at x = 1. */
function hoveredZones(): FakeMap {
  const map = registerMap('map');
  mountHook(GeoJSONLayerHook, ZONES);
  map.drawFeatures('zones', (point: { x: number }) =>
    point.x === 1 ? [{ type: 'Feature', id: 'Z 1', properties: { code: 'Z 1' }, geometry: null }] : []
  );
  return map;
}

/** The mouse pointer moves to `x` on the map's canvas. */
const pointer = (map: FakeMap, x: number) =>
  map.emit('mousemove', { type: 'mousemove', point: { x, y: 0 }, originalEvent: { timeStamp: 1e9 + x } });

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
  ],
  [
    'hover: a row lights up while the pointer is over its zone on the map',
    (sample) => {
      // jsdom has no CSS.escape.
      const escape = (value: string) => value.replace(/[^\w-]/g, (char) => `\\${char}`);
      const { highlight } = run(sample, { CSS: { escape } }, ['highlight']);
      const map = hoveredZones();

      try {
        pointer(map, 1);
        expect(highlight.textContent).toBe('#zone-Z\\ 1 { background: #fef3c7; }');
        pointer(map, 0);
        expect(highlight.textContent).toBe('');
      } finally {
        highlight.remove();
      }
    }
  ],
  [
    'hover: a hook sends the zone under the pointer to the server',
    (sample) => {
      const { HoveredZone } = run(sample, {}, ['HoveredZone']);
      const pushEvent = vi.fn();
      const hook = Object.assign(Object.create(HoveredZone), { el: document.createElement('div'), pushEvent });
      const map = hoveredZones();

      hook.mounted();
      pointer(map, 1);
      pointer(map, 0);
      hook.destroyed();
      pointer(map, 1);

      expect(pushEvent.mock.calls).toEqual([
        ['zone_hovered', { id: 'Z 1' }],
        ['zone_hovered', { id: null }]
      ]);
    }
  ],
  [
    'hover: a hook runs hover/2 and unhover/1 as the pointer enters and leaves a row',
    (sample) => {
      const { HoverRow } = run(sample, {}, ['HoverRow']);
      // What `GeoJSONLayer.hover("zones", "Z 1")` and `unhover("zones")` render.
      const ops = (event: string, detail: Record<string, unknown>) =>
        JSON.stringify([['dispatch', { event, to: '#zones', detail }]]);
      renderLiveView(
        `<div id="map" phx-hook="MapHook"></div>` +
          `<div id="zones" phx-hook="GeoJSONLayerHook" data-config='${JSON.stringify(ZONES)}'></div>` +
          `<div id="zone-Z1" phx-hook="HoverRow" ` +
          `data-hover='${ops('maplibrex:layer_hover', { layer_id: 'zones', feature_id: 'Z 1' })}' ` +
          `data-unhover='${ops('maplibrex:layer_unhover', { layer_id: 'zones' })}'></div>`,
        { hooks: { HoverRow } }
      );
      const map = MapManager.get('map') as unknown as FakeMap;
      const row = document.getElementById('zone-Z1')!;
      const zone = { source: 'zones-source', id: 'Z 1' };

      row.dispatchEvent(new MouseEvent('mouseenter'));
      expect(map.getFeatureState(zone)).toEqual({ hover: true });
      row.dispatchEvent(new MouseEvent('mouseleave'));
      expect(map.getFeatureState(zone)).toEqual({});
    }
  ],
  [
    'testing: follows plain fake maps from maplibrex/map-manager, registered and removed as the map hook does',
    (sample) => {
      expect(sample).toMatch(/^import \{[^}]*\} from "maplibrex\/map-manager"$/m);
      const { seen, fakeMap } = run(sample, {}, ['seen', 'fakeMap']);
      expect(seen).toEqual(['attached', 'map removed', 'attached', 'stopped']);
      // The sample leaves the registry as it found it: no map under "map".
      expect(MapManager.get('map')).toBeUndefined();

      // Its fake map is what followMap needs: `on`, `off`, and `remove`,
      // which calls the `remove` listeners still on.
      const map = fakeMap();
      const kept = vi.fn();
      const dropped = vi.fn();
      map.on('remove', kept);
      map.on('remove', dropped);
      map.off('remove', dropped);
      map.remove();
      expect(kept).toHaveBeenCalledTimes(1);
      expect(dropped).not.toHaveBeenCalled();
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

  it('documents every public export, and the methods for tests, under a heading of its own, and nothing else', () => {
    const headings = [...GUIDE.matchAll(/^### `([\w.]+)\(/gm)].map(([, name]) => name);
    const methods = [...PUBLIC_MAP_MANAGER_METHODS, ...TEST_MAP_MANAGER_METHODS];
    const expected = [...methods.map((name) => `MapManager.${name}`), ...PUBLIC_FUNCTIONS];
    expect([...headings].sort()).toEqual([...expected].sort());
    for (const type of PUBLIC_TYPES) expect(GUIDE).toContain(`\`${type}\``);
  });

  it('does not list the methods for tests among the internal exports', () => {
    const internal = GUIDE.split(/^## Internal exports$/m)[1];
    expect(internal).toBeDefined();
    for (const name of TEST_MAP_MANAGER_METHODS) expect(internal).not.toContain(`\`${name}\``);
  });

  it('has javascript and typescript blocks only', () => {
    expect(blocks.length).toBeGreaterThan(0);
    for (const { info } of blocks) expect(['javascript', 'typescript']).toContain(info);
  });
});
