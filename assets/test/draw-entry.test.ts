/**
 * `maplibrex/draw` (#121): the hook of `<.draw>`, in a built file of its
 * own, so that the `maplibrex` bundle imports no Terra Draw. An application
 * that does not draw changes nothing, and its bundler never looks for Terra
 * Draw; one that draws installs Terra Draw and adds `DrawHooks` to its
 * LiveSocket's hooks next to `MapHooks`:
 *
 *     import { DrawHooks } from "maplibrex/draw"
 *     hooks: {...MapHooks, ...DrawHooks}
 *
 * Its entry is js/draw.ts; package.json maps the subpath to the file
 * `mix assets.deploy` builds from it (priv/static/assets/js/draw.js). That
 * file holds its own copy of the modules it shares with the bundle, which
 * keep their state for the page on `globalThis` (core/shared-state.ts): the
 * built files are loaded here as they ship, and the drawing of the one
 * follows the maps and the style changes of the other.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as entry from '../js/draw';
import * as maplibrex from '../js/maplibrex';
import { DrawHook } from '../js/maplibrex/hooks/draw-hook';
import type { FakeMap } from './mocks/maplibre-gl';
import { type MountedHook, mountHook } from './helpers';

// The first drawing mounted here imports Terra Draw, through the built
// draw.js's own loader. That import is slowed down here as on a busy
// machine, where it once took longer than the tests waited (#197): they
// wait for the drawing, however long the import takes.
vi.mock('terra-draw', async (importOriginal) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  return importOriginal();
});

const ROOT = join(__dirname, '../..');
const BUNDLE = join(ROOT, 'priv/static/assets/js/maplibrex.js');
const BUILT = join(ROOT, 'priv/static/assets/js/draw.js');

/** The hook name `<.draw>` renders in its `phx-hook`. */
const RENDERED_HOOK = /phx-hook="(\w+)"/.exec(readFileSync(join(ROOT, 'lib/maplibrex/components/draw.ex'), 'utf8'))![1];

describe('the entry (js/draw.ts)', () => {
  it('exports DrawHooks, and nothing else', () => {
    expect(Object.keys(entry)).toEqual(['DrawHooks']);
  });

  it('holds the draw hook in DrawHooks, under the name <.draw> renders, and nothing else', () => {
    expect(RENDERED_HOOK).toBe('DrawHook');
    expect(entry.DrawHooks).toEqual({ [RENDERED_HOOK]: DrawHook });
  });

  it('is the subpath maplibrex/draw of package.json, with its types', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.exports['./draw']).toEqual({
      types: './assets/js/draw.ts',
      import: './priv/static/assets/js/draw.js',
      default: './priv/static/assets/js/draw.js'
    });
  });
});

describe('the maplibrex entry', () => {
  it('has no draw hook, in MapHooks or on its own', () => {
    expect(Object.keys(maplibrex.MapHooks)).not.toContain(RENDERED_HOOK);
    expect(Object.keys(maplibrex)).not.toContain(RENDERED_HOOK);
  });
});

describe('the built files', () => {
  it('maplibrex.js imports no Terra Draw: an application that does not draw needs neither it nor a flag', () => {
    // It names the packages only in the message for a <.draw> whose hook is missing (core/missing-hooks.ts).
    expect(readFileSync(BUNDLE, 'utf8')).not.toMatch(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']terra-draw/);
  });

  it('draw.js imports Terra Draw and its adapter by name, when a drawing mounts, and nothing else', () => {
    const built = readFileSync(BUILT, 'utf8');
    expect(built).not.toMatch(/\bfrom\s*["']|^import\s*["']/m);
    expect([...built.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map(([, name]) => name)).toEqual([
      'terra-draw',
      'terra-draw-maplibre-gl-adapter'
    ]);
    expect(built).not.toContain('sourceMappingURL');
  });

  it('draw.js exports DrawHooks, which holds DrawHook', async () => {
    const built = await import('../../priv/static/assets/js/draw.js');
    expect(Object.keys(built)).toEqual(['DrawHooks']);
    expect(Object.keys(built.DrawHooks)).toEqual([RENDERED_HOOK]);
  });
});

describe('maplibrex/draw with the maplibrex bundle, as an application bundle holds both', () => {
  type Api = Record<string, any>;
  let bundle: Api;
  let draw: Api;
  let error: ReturnType<typeof vi.spyOn>;
  /** The hooks a test mounted, destroyed after it as LiveView would: the bundle keeps its own state for them. */
  let mounted: MountedHook[] = [];

  const LIGHT = { version: 8, sources: {}, layers: [{ id: 'land', type: 'background' }] };
  const DARK = { version: 8, sources: {}, layers: [{ id: 'water', type: 'background' }] };
  const DARK_URL = 'https://tiles.example.com/dark.json';
  const mapConfig = (style: unknown) => ({ id: 'map', center: [0, 0], zoom: 2, style });

  /**
   * Wait until the draw hook has started Terra Draw on `map`: its sources
   * are on the style then. The first drawing mounted imports Terra Draw
   * before, which takes as long as it takes (#197).
   */
  const drawingOn = (map: FakeMap) => vi.waitFor(() => expect(map.getSource('geo-polygon')).toBeDefined());

  beforeEach(async () => {
    bundle = await import('../../priv/static/assets/js/maplibrex.js');
    draw = await import('../../priv/static/assets/js/draw.js');
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    mounted.splice(0).reverse().forEach((hook) => hook.destroy());
    bundle.MapManager.clear();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  /** The bundle's map hook draws a map with `LIGHT`; the draw hook of maplibrex/draw draws on it. */
  async function mapAndDrawing(mode: string | null = null) {
    const mapHook = mountHook(bundle.MapHooks.MapHook, mapConfig(LIGHT));
    const map = bundle.MapManager.get('map') as FakeMap;
    // A plane: a pixel is a thousandth of a degree.
    Object.assign(map, {
      project: ({ lng, lat }: { lng: number; lat: number }) => ({ x: lng * 1000, y: -lat * 1000 }),
      unproject: ({ x, y }: { x: number; y: number }) => ({ lng: x / 1000, lat: -y / 1000 })
    });
    const drawing = mountHook(draw.DrawHooks.DrawHook, {
      id: 'geo',
      mapId: 'map',
      mode,
      modes: ['polygon', 'point', 'select']
    });
    mounted.push(mapHook, drawing);
    await drawingOn(map);
    return { mapHook, map, drawing };
  }

  it('the draw hook finds the map registered through the bundle, and draws on it', async () => {
    const { map } = await mapAndDrawing();

    expect(map.getSource('geo-polygon')).toBeDefined();
    expect(map.getLayersOrder()).toEqual([
      'land',
      'geo-polygon',
      'geo-polygon-outline',
      'geo-linestring',
      'geo-point',
      'geo-point-marker'
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  it("a style change the bundle's map hook makes takes the drawing off the outgoing style, and brings it back with its shapes", async () => {
    const { mapHook, map, drawing } = await mapAndDrawing('point');
    const click = new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 200, button: 0 });
    const release = new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 200, button: 0 });
    for (const event of [click, release]) {
      Object.defineProperty(event, 'isPrimary', { value: true });
      map.getCanvas().dispatchEvent(event);
    }
    const [[event, { feature }]] = drawing.hook.pushEvent.mock.calls;
    expect(event).toBe('draw:created');

    mapHook.update(mapConfig(DARK_URL));
    // The style is being fetched: the drawing is off the map until it has settled.
    expect(map.getSource('geo-point')).toBeUndefined();

    map.respondToStyleRequest(DARK);
    // Terra Draw starts again once the style has settled, and draws the shape on the frame after.
    await vi.waitFor(() =>
      expect(map.getSource('geo-point')?.data.features).toEqual([
        expect.objectContaining({ id: feature.id, geometry: feature.geometry })
      ])
    );

    expect(map.getLayersOrder()[0]).toBe('water');
    expect(error).not.toHaveBeenCalled();
  });
});
