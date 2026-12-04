/**
 * Covers the FakeMap stand-in itself: the hook tests rely on it behaving like
 * MapLibre GL JS (checked against maplibre-gl 6.5.0's `ui/map.ts` and
 * `style/style.ts`) where layer and source lifecycle bugs live.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AttributionControl,
  FakeMap,
  FullscreenControl,
  GeolocateControl,
  MARKER_POPUP_OFFSET,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  REMOVED_STYLE,
  REMOVED_TWICE,
  ScaleControl,
  type StyleSpec,
  resetMocks,
  useCameraStopOf5,
  useClustersOf5
} from './mocks/maplibre-gl';
import type { FakeProgram, FakeWebGL } from './mocks/webgl';
import { registerMap, resetEnvironment } from './helpers';

const NOT_LOADED = 'Style is not done loading.';

/** Record the order in which the given map events fire. */
function recordEvents(map: FakeMap, types: string[]): string[] {
  const fired: string[] = [];
  types.forEach((type) => map.on(type, () => fired.push(type)));
  return fired;
}

describe('FakeMap load lifecycle', () => {
  afterEach(resetEnvironment);

  it('starts with its style loaded and accepting sources and layers', () => {
    const map = new FakeMap();

    expect(map.isStyleLoaded()).toBe(true);
    expect(map.loaded()).toBe(true);
    expect(map.getStyle()).toEqual({ version: 8, sources: {}, layers: [] });
    expect(map.listImages()).toEqual([]);

    map.addSource('s', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'l', type: 'circle', source: 's' });
    expect(map.getLayer('l')).toBeDefined();
  });

  it('refuses style changes while its style document is still loading', () => {
    const map = new FakeMap(undefined, { loaded: false });

    expect(map.isStyleLoaded()).toBe(false);
    expect(map.loaded()).toBe(false);
    expect(map.getStyle()).toBeUndefined();
    expect(() => map.listImages()).toThrow(NOT_LOADED);
    expect(() => map.addSource('s', { type: 'geojson' })).toThrow(NOT_LOADED);
    expect(() => map.removeSource('s')).toThrow(NOT_LOADED);
    expect(() => map.addLayer({ id: 'l', type: 'background' })).toThrow(NOT_LOADED);
    expect(() => map.removeLayer('l')).toThrow(NOT_LOADED);
    expect(() => map.setTerrain(null)).toThrow(NOT_LOADED);
  });

  it('registerMap can register a map whose style is still loading', () => {
    const map = registerMap('map', undefined, { loaded: false });

    expect(map.isStyleLoaded()).toBe(false);
    expect(() => map.addSource('s', { type: 'geojson' })).toThrow(NOT_LOADED);
  });

  it('fires styledata, style.load and then load when the style document arrives', () => {
    const map = new FakeMap(undefined, { loaded: false });
    const fired = recordEvents(map, ['styledata', 'style.load', 'load']);

    map.finishStyleLoad();

    expect(fired).toEqual(['styledata', 'style.load', 'load']);
    expect(map.isStyleLoaded()).toBe(true);
    expect(() => map.addSource('s', { type: 'geojson' })).not.toThrow();
  });

  it('accepts sources and layers while tiles load, although isStyleLoaded() and loaded() are false (#12)', () => {
    const map = new FakeMap();

    map.setTilesLoading(true);

    expect(map.isStyleLoaded()).toBe(false);
    expect(map.loaded()).toBe(false);
    expect(map.getStyle()).toBeDefined();
    expect(() => map.listImages()).not.toThrow();
    map.addSource('s', { type: 'geojson' });
    map.addLayer({ id: 'l', type: 'circle', source: 's' });
    expect(map.getLayer('l')).toBeDefined();

    map.setTilesLoading(false);
    expect(map.isStyleLoaded()).toBe(true);
  });

  it('holds load back until tiles have loaded on the first load', () => {
    const map = new FakeMap(undefined, { loaded: false });
    const fired = recordEvents(map, ['styledata', 'style.load', 'load']);

    map.setTilesLoading(true);
    map.finishStyleLoad();
    expect(fired).toEqual(['styledata', 'style.load']);

    map.setTilesLoading(false);
    expect(fired).toEqual(['styledata', 'style.load', 'load']);
  });

  it('fires load once per map', () => {
    const map = new FakeMap(undefined, { loaded: false });
    const fired = recordEvents(map, ['load']);

    map.finishStyleLoad();
    map.setTilesLoading(true);
    map.setTilesLoading(false);
    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    map.finishStyleLoad();

    expect(fired).toEqual(['load']);
  });

  it('never fires load for a map created already loaded', () => {
    const map = new FakeMap();
    const fired = recordEvents(map, ['load']);

    map.setTilesLoading(true);
    map.setTilesLoading(false);

    expect(fired).toEqual([]);
  });

  it('refuses finishStyleLoad() when no style is loading', () => {
    expect(() => new FakeMap().finishStyleLoad()).toThrow(/no style is loading/);
  });

  it('a style document that cannot be fetched fires an error about no source or tile, and the style stays loading', () => {
    const map = new FakeMap(undefined, { loaded: false });
    const fired = recordEvents(map, ['styledata', 'style.load', 'load']);
    const errors: any[] = [];
    map.on('error', (event) => errors.push(event));

    map.failStyleLoad('Failed to fetch');

    expect(errors).toEqual([{ type: 'error', error: new Error('Failed to fetch') }]);
    expect(errors[0]).not.toHaveProperty('sourceId');
    expect(fired).toEqual([]);
    expect(() => map.listImages()).toThrow(NOT_LOADED);
    expect(() => new FakeMap().failStyleLoad()).toThrow(/no style is loading/);
  });

  it('with Map.failToCreate, a new Map throws it after building its DOM, as maplibre-gl 5 does without WebGL', () => {
    const container = document.createElement('div');
    MapLibreMap.failToCreate = new Error('Failed to initialize WebGL');

    expect(() => new MapLibreMap({ container })).toThrow('Failed to initialize WebGL');
    expect(container.querySelector('.maplibregl-canvas-container')).not.toBeNull();

    resetEnvironment();
    expect(MapLibreMap.failToCreate).toBeUndefined();
    expect(() => new MapLibreMap({ container })).not.toThrow();
  });
});

describe("FakeMap refuses what MapLibre refuses", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvironment();
  });

  /** Collect the messages of the `error` events the map fires. */
  function recordErrors(map: FakeMap): string[] {
    const messages: string[] = [];
    map.on('error', (e: { error: Error }) => messages.push(e.error.message));
    return messages;
  }

  function mapWithSource(): FakeMap {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    return map;
  }

  it('throws on a duplicate source id and keeps the first source', () => {
    const map = mapWithSource();
    const first = map.getSource('s');

    expect(() => map.addSource('s', { type: 'vector', url: 'x' })).toThrow('Source "s" already exists.');
    expect(map.getSource('s')).toBe(first);
  });

  it('throws on a source without a type', () => {
    const map = new FakeMap();

    expect(() => map.addSource('s', { url: 'x' })).toThrow(
      'The type property must be defined, but only the following properties were given: url.'
    );
    expect(map.getSource('s')).toBeUndefined();
  });

  it('fires an error event for a duplicate layer id and keeps the first layer', () => {
    const map = mapWithSource();
    const errors = recordErrors(map);
    map.addLayer({ id: 'l', type: 'circle', source: 's' });

    map.addLayer({ id: 'l', type: 'line', source: 's' });

    expect(errors).toEqual(['Layer "l" already exists on this map.']);
    expect(map.getLayer('l').type).toBe('circle');
  });

  it('fires an error event for a layer whose source does not exist, and does not add it', () => {
    const map = new FakeMap();
    const errors = recordErrors(map);

    map.addLayer({ id: 'l', type: 'circle', source: 'missing' });
    map.addLayer({ id: 'm', type: 'circle' });

    expect(errors).toEqual(['layers.l: source "missing" not found', 'layers.m: missing required property "source"']);
    expect(map.getLayer('l')).toBeUndefined();
    expect(map.getLayer('m')).toBeUndefined();
  });

  it('adds background and custom layers without a source', () => {
    const map = new FakeMap();
    const errors = recordErrors(map);

    map.addLayer({ id: 'bg', type: 'background' });
    map.addLayer({ id: 'c', type: 'custom', render: () => {} });

    expect(errors).toEqual([]);
    expect(map.getLayersOrder()).toEqual(['bg', 'c']);
  });

  it('adds the source a layer gives inline, under the layer id', () => {
    const map = new FakeMap();

    map.addLayer({ id: 'l', type: 'circle', source: { type: 'geojson', data: null } });

    expect(map.getSource('l')).toBeDefined();
    expect(map.getLayer('l').source).toBe('l');
  });

  it('fires an error event instead of removing a source a layer still uses', () => {
    const map = mapWithSource();
    const errors = recordErrors(map);
    map.addLayer({ id: 'l', type: 'circle', source: 's' });

    expect(() => map.removeSource('s')).not.toThrow();

    expect(errors).toEqual(['Source "s" cannot be removed while layer "l" is using it.']);
    expect(map.getSource('s')).toBeDefined();
  });

  it('throws when removing a source that does not exist', () => {
    expect(() => new FakeMap().removeSource('s')).toThrow('There is no source with this ID=s');
  });

  it('fires an error event when removing a layer that does not exist', () => {
    const map = new FakeMap();
    const errors = recordErrors(map);

    expect(() => map.removeLayer('l')).not.toThrow();

    expect(errors).toEqual(['Cannot remove non-existing layer "l".']);
  });

  it('fires an error event for a beforeId that does not exist, and does not add the layer', () => {
    const map = mapWithSource();
    const errors = recordErrors(map);

    map.addLayer({ id: 'l', type: 'circle', source: 's' }, 'missing');

    expect(errors).toEqual(['Cannot add layer "l" before non-existing layer "missing".']);
    expect(map.getLayer('l')).toBeUndefined();
  });

  it('logs the error to the console when nothing listens for error events', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const map = new FakeMap();

    map.removeLayer('l');

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0][0]).toEqual(new Error('Cannot remove non-existing layer "l".'));
  });
});

describe('FakeMap layer order and layer properties', () => {
  afterEach(resetEnvironment);

  function mapWithLayers(...ids: string[]): FakeMap {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: null });
    ids.forEach((id) => map.addLayer({ id, type: 'circle', source: 's' }));
    return map;
  }

  function recordErrors(map: FakeMap): string[] {
    const messages: string[] = [];
    map.on('error', (e: { error: Error }) => messages.push(e.error.message));
    return messages;
  }

  it('inserts a layer before beforeId, and on top without one', () => {
    const map = mapWithLayers('a', 'b');

    map.addLayer({ id: 'c', type: 'circle', source: 's' }, 'b');
    map.addLayer({ id: 'd', type: 'circle', source: 's' });

    expect(map.getLayersOrder()).toEqual(['a', 'c', 'b', 'd']);
  });

  it('keeps the order after a layer is removed', () => {
    const map = mapWithLayers('a', 'b', 'c');

    map.removeLayer('b');

    expect(map.getLayersOrder()).toEqual(['a', 'c']);
  });

  it('moves a layer before another one, or to the top', () => {
    const map = mapWithLayers('a', 'b', 'c');

    map.moveLayer('c', 'a');
    expect(map.getLayersOrder()).toEqual(['c', 'a', 'b']);

    map.moveLayer('c');
    expect(map.getLayersOrder()).toEqual(['a', 'b', 'c']);
  });

  it('refuses to move a missing layer', () => {
    const map = mapWithLayers('a');
    const errors = recordErrors(map);

    map.moveLayer('x', 'a');

    expect(errors).toEqual(["The layer 'x' does not exist in the map's style and cannot be moved."]);
    expect(map.getLayersOrder()).toEqual(['a']);
  });

  it('drops a layer out of the order when moving it before a missing layer, as MapLibre does', () => {
    const map = mapWithLayers('a', 'b');
    const errors = recordErrors(map);

    map.moveLayer('a', 'missing');

    expect(errors).toEqual(['Cannot move layer "a" before non-existing layer "missing".']);
    expect(map.getLayersOrder()).toEqual(['b']);
    expect(map.getLayer('a')).toBeDefined();
  });

  it('sets a layer zoom range, leaving a bound alone when given null', () => {
    const map = mapWithLayers('a');

    map.setLayerZoomRange('a', 3, 10);
    expect(map.getLayer('a')).toMatchObject({ minzoom: 3, maxzoom: 10 });

    map.setLayerZoomRange('a', null, 12);
    expect(map.getLayer('a')).toMatchObject({ minzoom: 3, maxzoom: 12 });
  });

  it('refuses the zoom range of a missing layer', () => {
    const map = new FakeMap();
    const errors = recordErrors(map);

    map.setLayerZoomRange('x', 1, 2);

    expect(errors).toEqual(['Cannot set the zoom range of non-existing layer "x".']);
  });

  it('applies paint, layout and filter changes, and resets them when given undefined or null', () => {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: null });
    map.addLayer({ id: 'a', type: 'circle', source: 's', paint: { 'circle-radius': 4 }, filter: ['==', 'k', 1] });

    map.setPaintProperty('a', 'circle-color', '#f00');
    map.setPaintProperty('a', 'circle-radius', undefined);
    map.setLayoutProperty('a', 'visibility', 'none');
    map.setFilter('a', null);

    expect(map.getLayer('a').paint).toEqual({ 'circle-color': '#f00' });
    expect(map.getLayer('a').layout).toEqual({ visibility: 'none' });
    expect(map.getLayer('a').filter).toBeUndefined();
    expect(map.setPaintProperty).toHaveBeenCalledTimes(2);
  });

  it('refuses paint, layout and filter changes on a missing layer', () => {
    const map = new FakeMap();
    const errors = recordErrors(map);

    map.setPaintProperty('x', 'circle-color', '#f00');
    map.setLayoutProperty('x', 'visibility', 'none');
    map.setFilter('x', ['==', 'k', 1]);

    expect(errors).toEqual([
      'Cannot style non-existing layer "x".',
      'Cannot style non-existing layer "x".',
      'Cannot filter non-existing layer "x".'
    ]);
  });

  it('does not let later changes to the caller’s layer object reach the map', () => {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: null });
    const spec = { id: 'a', type: 'circle', source: 's', paint: { 'circle-radius': 4 } };

    map.addLayer(spec);
    spec.paint['circle-radius'] = 9;

    expect(map.getLayer('a').paint).toEqual({ 'circle-radius': 4 });
  });

  it('serializes sources, ordered layers and terrain in getStyle()', () => {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: null });
    map.addSource('dem', { type: 'raster-dem', url: 'dem.json' });
    map.addLayer({ id: 'b', type: 'circle', source: 's' });
    map.addLayer({ id: 'a', type: 'line', source: 's' }, 'b');
    map.addLayer({ id: 'c', type: 'custom', render: () => {} });
    map.setTerrain({ source: 'dem', exaggeration: 2 });

    expect(map.getStyle()).toEqual({
      version: 8,
      sources: { s: { type: 'geojson', data: null }, dem: { type: 'raster-dem', url: 'dem.json' } },
      // Custom layers are left out, as MapLibre's serialization does.
      layers: [
        { id: 'a', type: 'line', source: 's' },
        { id: 'b', type: 'circle', source: 's' }
      ],
      terrain: { source: 'dem', exaggeration: 2 }
    });
  });
});

describe('FakeMap custom layers', () => {
  afterEach(resetEnvironment);

  const VERTEX = 'attribute vec2 a_position; uniform mat4 u_matrix; uniform float u_size; void main() {}';
  const FRAGMENT = 'precision mediump float; uniform vec3 u_color; void main() {}';

  /** A custom layer that records what the map calls on it, and draws once per render. */
  function customLayer(id: string) {
    const calls: string[] = [];
    const layer = {
      id,
      type: 'custom' as const,
      onAdd: vi.fn((map: FakeMap, gl: FakeWebGL) => {
        calls.push(`onAdd ${map.getLayersOrder().join(',')}`);
        expect(gl).toBe(map.gl);
      }),
      render: vi.fn(() => calls.push('render')),
      onRemove: vi.fn((map: FakeMap, gl: FakeWebGL) => {
        calls.push(`onRemove ${map.getLayersOrder().join(',')}`);
        expect(gl).toBe(map.gl);
      })
    };
    return { layer, calls };
  }

  it('adds a custom layer as a style layer of its own, a new one on each add, and calls onAdd once it is in the order', () => {
    const map = new FakeMap();
    const { layer, calls } = customLayer('c');

    map.addLayer(layer);
    const first = map.getLayer('c');
    map.removeLayer('c');
    map.addLayer(layer);

    expect(map.getLayer('c')).toMatchObject({ id: 'c', type: 'custom', implementation: layer });
    expect(map.getLayer('c')).not.toBe(layer);
    expect(map.getLayer('c')).not.toBe(first);
    expect(calls).toEqual(['onAdd c', 'onRemove ', 'onAdd c']);
  });

  it('refuses a custom layer without a render method, as MapLibre validates it', () => {
    const map = new FakeMap();
    const errors: string[] = [];
    map.on('error', (e: { error: Error }) => errors.push(e.error.message));

    map.addLayer({ id: 'c', type: 'custom' });

    expect(errors).toEqual(['layers.c: missing required method "render"']);
    expect(map.getLayer('c')).toBeUndefined();
  });

  it('a diffing setStyle leaves a custom layer on the map, untouched, under the new style’s layers', () => {
    const map = new FakeMap();
    map.setStyle({ version: 8, sources: { a: { type: 'vector', url: 'a.json' } }, layers: [{ id: 'old', type: 'fill', source: 'a' }] });
    const { layer, calls } = customLayer('c');
    map.addLayer(layer);

    map.setStyle({
      version: 8,
      sources: { b: { type: 'vector', url: 'b.json' } },
      layers: [
        { id: 'land', type: 'fill', source: 'b' },
        { id: 'labels', type: 'symbol', source: 'b' }
      ]
    });

    expect(map.getLayersOrder()).toEqual(['c', 'land', 'labels']);
    expect(calls).toEqual(['onAdd old,c']);
  });

  it('a style rebuilt from scratch and Map.remove() drop a custom layer without calling its onRemove', () => {
    const rebuilt = new FakeMap();
    const kept = customLayer('c');
    rebuilt.addLayer(kept.layer);
    rebuilt.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    rebuilt.finishStyleLoad();

    const removed = new FakeMap();
    const gone = customLayer('c');
    removed.addLayer(gone.layer);
    removed.remove();

    expect(rebuilt.getLayer('c')).toBeUndefined();
    expect(kept.calls).toEqual(['onAdd c']);
    expect(removed.getLayer('c')).toBeUndefined();
    expect(gone.calls).toEqual(['onAdd c']);
  });

  it('Map.remove() loses its WebGL context, as MapLibre does', () => {
    const map = new FakeMap();
    expect(map.gl.isContextLost()).toBe(false);

    map.remove();

    expect(map.gl.isContextLost()).toBe(true);
  });

  it('renderFrame() draws the custom layers in the layer order, with the WebGL context and a matrix, skipping those hidden at the zoom', () => {
    const map = new FakeMap();
    map.zoom = 5;
    const drawn: string[] = [];
    const draw = (id: string) => ({
      id,
      type: 'custom',
      render: (gl: unknown, args: { defaultProjectionData: { mainMatrix: Float32Array } }) => {
        expect(gl).toBe(map.gl);
        expect(args.defaultProjectionData.mainMatrix).toHaveLength(16);
        drawn.push(id);
      }
    });
    map.addLayer(draw('top'));
    map.addLayer(draw('under'), 'top');
    map.addLayer(draw('far'));
    map.addLayer(draw('near'));
    map.setLayerZoomRange('far', undefined, 4);
    map.setLayerZoomRange('near', 6, undefined);

    map.renderFrame();

    expect(map.getLayer('far')).toMatchObject({ maxzoom: 4 });
    expect(map.getLayer('near')).toMatchObject({ minzoom: 6 });
    expect(drawn).toEqual(['under', 'top']);
  });

  it('renderFrame() runs every prerender before any render, with MapLibre’s options for the projection drawn', () => {
    const map = new FakeMap();
    const passes: string[] = [];
    const seen: any[] = [];
    const layer = (id: string) => ({
      id,
      type: 'custom',
      prerender: (gl: unknown, options: unknown) => {
        expect(gl).toBe(map.gl);
        seen.push(options);
        passes.push(`prerender ${id}`);
      },
      render: () => passes.push(`render ${id}`)
    });
    map.addLayer(layer('a'));
    map.addLayer(layer('b'));

    map.renderFrame();
    map.setProjection({ type: 'globe' });
    map.renderFrame();

    expect(passes.slice(0, 4)).toEqual(['prerender a', 'prerender b', 'render a', 'render b']);
    expect(seen[0].shaderData).toMatchObject({ variantName: 'mercator', define: '' });
    expect(seen[0].shaderData.vertexShaderPrelude).toContain('vec4 projectTile(vec2 p)');
    expect(seen[2].shaderData).toMatchObject({ variantName: 'globe', define: '#define GLOBE' });
    expect(seen[2].shaderData.vertexShaderPrelude).toContain('uniform highp float u_projection_transition;');
    expect(seen[2].defaultProjectionData).toMatchObject({ tileMercatorCoords: [0, 0, 1, 1], projectionTransition: 1 });
  });

  it('renderFrame() gives a mainMatrix that changes with the camera', () => {
    const map = new FakeMap();
    const matrices: number[][] = [];
    map.addLayer({ id: 'c', type: 'custom', render: (_gl: unknown, o: any) => matrices.push(Array.from(o.defaultProjectionData.mainMatrix)) });

    map.renderFrame();
    map.renderFrame();
    map.zoom += 1;
    map.renderFrame();

    expect(matrices[1]).toEqual(matrices[0]);
    expect(matrices[2]).not.toEqual(matrices[1]);
  });

  it('getBounds() is the view of a 1024 by 512 viewport around the centre, unwrapped across the antimeridian', () => {
    const map = new FakeMap();
    map.zoom = 2;
    map.center = [170, 0];

    const bounds = map.getBounds();

    // 1024 px at zoom 2 (a world of 2048 px) is half the world: 180 degrees.
    expect(bounds.getWest()).toBeCloseTo(80, 6);
    expect(bounds.getEast()).toBeCloseTo(260, 6);
    // 256 px is an eighth of the world: Mercator's y 0.375, 40.98°N.
    expect(bounds.getNorth()).toBeCloseTo(-bounds.getSouth(), 6);
    expect(bounds.getNorth()).toBeCloseTo(40.98, 2);
    expect(map.getPixelRatio()).toBe(1);
  });

  it('redraw() draws a frame at once, as renderFrame() does, and nothing on a removed map', () => {
    const map = new FakeMap();
    const drawn: string[] = [];
    map.addLayer({ id: 'probe', type: 'custom', render: () => drawn.push('probe') });

    map.redraw();
    map.remove();
    map.redraw();

    expect(drawn).toEqual(['probe']);
    expect(map.redraw).toHaveBeenCalledTimes(2);
  });

  it('has triggerRepaint as a spy and repaint off', () => {
    const map = new FakeMap();

    map.triggerRepaint();

    expect(map.triggerRepaint).toHaveBeenCalledTimes(1);
    expect(map.repaint).toBe(false);
  });

  describe('its WebGL context', () => {
    function program(gl: FakeWebGL, vertex = VERTEX, fragment = FRAGMENT): FakeProgram {
      const shaders = [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment]
      ].map(([type, source]) => {
        const shader = gl.createShader(type as number)!;
        gl.shaderSource(shader, source as string);
        gl.compileShader(shader);
        expect(gl.getShaderParameter(shader, gl.COMPILE_STATUS)).toBe(true);
        return shader;
      });
      const linked = gl.createProgram()!;
      shaders.forEach((shader) => gl.attachShader(linked, shader));
      gl.linkProgram(linked);
      expect(gl.getProgramParameter(linked, gl.LINK_STATUS)).toBe(true);
      return linked;
    }

    it('gives a program the attributes and uniforms its shaders declare, and keeps the uniform values set on it', () => {
      const gl = new FakeMap().gl;
      const linked = program(gl);
      const active = (count: number, info: (i: number) => { name: string } | null) =>
        Array.from({ length: count }, (_, i) => info(i)!.name);

      expect(active(gl.getProgramParameter(linked, gl.ACTIVE_ATTRIBUTES), (i) => gl.getActiveAttrib(linked, i))).toEqual(['a_position']);
      expect(active(gl.getProgramParameter(linked, gl.ACTIVE_UNIFORMS), (i) => gl.getActiveUniform(linked, i))).toEqual([
        'u_matrix',
        'u_size',
        'u_color'
      ]);

      gl.useProgram(linked);
      gl.uniform1f(gl.getUniformLocation(linked, 'u_size'), 3);
      gl.uniform3fv(gl.getUniformLocation(linked, 'u_color'), [0.1, 0.2, 0.3]);
      gl.drawArrays(gl.POINTS, 0, 10);

      expect(gl.programs).toEqual([linked]);
      expect(gl.valuesOf(linked)).toEqual({ u_size: 3, u_color: [0.1, 0.2, 0.3] });
      expect(gl.drawsOf(linked)).toBe(1);
      expect(gl.getParameter(gl.CURRENT_PROGRAM)).toBe(linked);
    });

    it('keeps what textures, framebuffers, vertex arrays and transform feedback hold, and lists each draw', () => {
      const gl = new FakeMap().gl;
      const linked = program(gl, 'in vec4 a_state; out vec4 v_state; void main() {}');
      gl.transformFeedbackVaryings(linked, ['v_state'], gl.INTERLEAVED_ATTRIBS);
      const [source, target] = [gl.createBuffer()!, gl.createBuffer()!];
      gl.bindBuffer(gl.ARRAY_BUFFER, source);
      gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_COPY);
      const array = gl.createVertexArray()!;
      gl.bindVertexArray(array);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
      const texture = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 2, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(8));
      const framebuffer = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      const feedback = gl.createTransformFeedback()!;
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, target);
      gl.useProgram(linked);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, 4);
      gl.endTransformFeedback();
      gl.bindBuffer(gl.COPY_READ_BUFFER, source);
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, target);
      gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, 32);

      expect(linked.varyings).toEqual(['v_state']);
      expect(linked.attributes).toEqual(['a_state']);
      expect(source.size).toBe(64);
      expect(array.attributes.get(0)).toBe(source);
      expect(texture).toMatchObject({ width: 2, height: 1, uploads: 1 });
      expect(texture.parameters[gl.TEXTURE_WRAP_S]).toBe(gl.REPEAT);
      expect(framebuffer.color).toBe(texture);
      expect(gl.draws).toEqual([
        { program: linked, mode: gl.POINTS, count: 4, framebuffer, vertexArray: array, texture, feedback: target, discarded: true, depthTest: false }
      ]);
      expect(gl.copies).toEqual([{ from: source, to: target, size: 32 }]);
      expect(gl.bindings()).toMatchObject({ framebuffer, vertexArray: array, transformFeedback: feedback, rasterizerDiscard: true });
    });

    it('webgl1() takes WebGL 2’s functions away', () => {
      const gl = new FakeMap().gl.webgl1();

      expect(typeof (gl as any).createTransformFeedback).toBe('undefined');
      expect(typeof (gl as any).createVertexArray).toBe('undefined');
      expect(typeof gl.createProgram).toBe('function');
    });

    it('marks what is deleted, and does nothing once the context is lost, though it lists every call', () => {
      const map = new FakeMap();
      const gl = map.gl;
      const linked = program(gl);
      const buffer = gl.createBuffer()!;

      gl.deleteProgram(linked);
      gl.deleteBuffer(buffer);
      expect(gl.isDeleted(linked)).toBe(true);
      expect(gl.isDeleted(buffer)).toBe(true);

      const kept = program(gl);
      map.remove();
      gl.deleteProgram(kept);
      gl.useProgram(kept);

      expect(gl.isDeleted(kept)).toBe(false);
      expect(gl.createProgram()).toBeNull();
      expect(gl.getParameter(gl.CURRENT_PROGRAM)).toBeNull();
      expect(gl.calls.slice(-4)).toEqual(['deleteProgram', 'useProgram', 'createProgram', 'getParameter']);
    });
  });
});

describe('FakeMap terrain', () => {
  afterEach(resetEnvironment);

  it('sets, reports and clears terrain, firing a terrain event each time', () => {
    const map = new FakeMap();
    const terrainEvents: unknown[] = [];
    map.on('terrain', (e: { terrain: unknown }) => terrainEvents.push(e.terrain));
    map.addSource('dem', { type: 'raster-dem', url: 'dem.json' });

    expect(map.getTerrain()).toBeNull();
    map.setTerrain({ source: 'dem', exaggeration: 1.5 });
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    map.setTerrain(null);
    expect(map.getTerrain()).toBeNull();

    expect(terrainEvents).toEqual([{ source: 'dem', exaggeration: 1.5 }, null]);
  });

  it('throws when the terrain source does not exist', () => {
    const map = new FakeMap();

    expect(() => map.setTerrain({ source: 'dem' })).toThrow(
      'cannot load terrain, because there exists no source with ID: dem'
    );
    expect(map.getTerrain()).toBeNull();
  });

  // maplibre-gl 5.24.0 and 6.5.0: Painter.maybeDrawDepth draws the terrain's
  // depth through useProgram, which reads the style's projection, and a
  // rebuilt Style has none until Style._load (#51, #78).
  it('renderFrame() throws as MapLibre’s render loop does while terrain is on and a rebuilt style loads', () => {
    const map = new FakeMap();
    map.addSource('dem', { type: 'raster-dem', url: 'dem.json' });
    map.setTerrain({ source: 'dem' });
    expect(() => map.renderFrame()).not.toThrow();

    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });

    expect(() => map.renderFrame()).toThrow(new TypeError("Cannot read properties of undefined (reading 'shaderPreludeCode')"));
    map.finishStyleLoad();
    expect(() => map.renderFrame()).not.toThrow();
  });

  it('renderFrame() draws a loading style without terrain', () => {
    const map = new FakeMap();

    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });

    expect(() => map.renderFrame()).not.toThrow();
  });
});

// maplibre-gl 6.5.0 and 5.24.0 alike: `Map.setProjection` and
// `Map.getProjection` go to `Style.setProjection` and `Style.getProjection`,
// which keep the projection in the style's stylesheet; `Style._load` and the
// diff of `Style.setState` replace it with the next style's.
describe('FakeMap projection', () => {
  afterEach(resetEnvironment);

  const GLOBE = { type: 'globe' };
  const plain = { version: 8, sources: {}, layers: [] };
  const globeStyle = { ...plain, projection: { type: 'globe' } };

  /** The `newProjection` of every `projectiontransition` the map fires. */
  function transitions(map: FakeMap): unknown[] {
    const fired: unknown[] = [];
    map.on('projectiontransition', (e: { newProjection: unknown }) => fired.push(e.newProjection));
    return fired;
  }

  it('draws the projection a style declares, mercator when it declares none, and reports the declaration', () => {
    const declared = new MapLibreMap({ container: document.createElement('div'), style: globeStyle });
    const undeclared = new MapLibreMap({ container: document.createElement('div'), style: plain });

    expect(declared.getProjection()).toEqual({ type: 'globe' });
    expect(declared.drawnProjection).toBe('globe');
    expect(undeclared.getProjection()).toBeUndefined();
    expect(undeclared.drawnProjection).toBe('mercator');
  });

  it('setProjection keeps the very object it is given, and fires projectiontransition when the drawn projection changes', () => {
    const map = new FakeMap();
    const fired = transitions(map);

    map.setProjection(GLOBE);
    map.setProjection({ type: 'globe' });
    expect(map.getProjection()).not.toBe(GLOBE);
    map.setProjection(GLOBE);

    expect(map.getProjection()).toBe(GLOBE);
    expect(map.drawnProjection).toBe('globe');
    // MapLibre's Style.setProjection returns early for the projection it draws.
    expect(fired).toEqual(['globe']);

    map.setProjection(undefined);
    expect(map.getProjection()).toBeUndefined();
    expect(map.drawnProjection).toBe('mercator');
    expect(fired).toEqual(['globe', 'mercator']);
  });

  it('refuses setProjection, and reports no projection, while the style document loads', () => {
    const map = new FakeMap(undefined, { loaded: false });

    expect(() => map.setProjection(GLOBE)).toThrow(NOT_LOADED);
    expect(map.getProjection()).toBeUndefined();
  });

  it('a style load puts the style’s own projection in place, firing projectiontransition before the style events', () => {
    const map = new FakeMap();
    map.setProjection(GLOBE);
    const fired = recordEvents(map, ['projectiontransition', 'terrain', 'styledata', 'style.load']);

    map.setStyle(plain, { diff: false });
    expect(map.getProjection()).toBeUndefined();
    map.finishStyleLoad();

    expect(map.getProjection()).toBeUndefined();
    expect(map.drawnProjection).toBe('mercator');
    expect(fired).toEqual(['projectiontransition', 'terrain', 'styledata', 'style.load']);
  });

  it('a diff puts the next style’s projection in place, as a copy of it, and drops one set before', () => {
    const map = new FakeMap();
    map.setProjection(GLOBE);
    const next = { ...globeStyle, layers: [{ id: 'bg', type: 'background' }] };

    map.setStyle(next);
    expect(map.drawnProjection).toBe('globe');
    expect(map.getProjection()).toEqual({ type: 'globe' });
    expect(map.getProjection()).not.toBe(GLOBE);
    expect(map.getProjection()).not.toBe(next.projection);

    map.setStyle({ ...plain, layers: next.layers });
    expect(map.getProjection()).toBeUndefined();
    expect(map.drawnProjection).toBe('mercator');
  });

  it('a diff that changes the projection only applies it and fires nothing, as Style.setState then returns false', () => {
    const map = new FakeMap();
    map.setProjection(GLOBE);
    const fired = recordEvents(map, ['projectiontransition', 'styledata', 'style.load']);

    map.setStyle(plain);

    expect(map.getProjection()).toBeUndefined();
    expect(map.drawnProjection).toBe('mercator');
    expect(fired).toEqual(['projectiontransition']);
  });

  it('lists setProjection in styleLog, refused or not', () => {
    const map = new FakeMap();

    map.setProjection(GLOBE);
    map.setProjection(undefined);
    map.setStyle(plain, { diff: false });
    expect(() => map.setProjection({ type: 'vertical-perspective' })).toThrow(NOT_LOADED);

    expect(map.styleLog).toEqual(['setProjection globe', 'setProjection null', 'setStyle', 'setProjection vertical-perspective']);
  });

  it('with Map.deferStyleLoad, a new Map’s style stays loading until finishStyleLoad()', () => {
    MapLibreMap.deferStyleLoad = true;
    const map = new MapLibreMap({ container: document.createElement('div'), style: globeStyle });

    expect(map.getStyle()).toBeUndefined();
    expect(() => map.setProjection(GLOBE)).toThrow(NOT_LOADED);
    map.finishStyleLoad();
    expect(map.getProjection()).toEqual({ type: 'globe' });

    resetEnvironment();
    expect(MapLibreMap.deferStyleLoad).toBe(false);
  });
});

// maplibre-gl 6.5.0 and 5.24.1 alike: `Map.setSky` and `Map.getSky` go to
// `Style.setSky` and `Style.getSky`, which keep the sky in the style's
// stylesheet; `Style._load` and the diff of `Style.setState` replace it with
// the next style's (#14).
describe('FakeMap sky', () => {
  afterEach(resetEnvironment);

  const BLUE = { 'sky-color': '#199EF3', 'atmosphere-blend': 0.5 };
  const plain = { version: 8, sources: {}, layers: [] };
  const skyStyle = { ...plain, sky: { 'sky-color': '#ff0000' } };

  it('setSky keeps the very object it is given, undefined takes it out, and neither fires an event', () => {
    const map = new FakeMap();
    const fired = recordEvents(map, ['styledata', 'style.load', 'data']);

    expect(map.getSky()).toBeUndefined();
    map.setSky(BLUE);
    expect(map.getSky()).toBe(BLUE);
    map.setSky(undefined);
    expect(map.getSky()).toBeUndefined();

    expect(fired).toEqual([]);
  });

  it('leaves the sky, and its object, as they are when each property given already has that value, as Style.setSky does', () => {
    const map = new FakeMap();
    map.setSky(BLUE);

    map.setSky({ 'sky-color': '#199EF3', 'atmosphere-blend': 0.5 });
    expect(map.getSky()).toBe(BLUE);
    // Only the properties given are compared.
    map.setSky({ 'sky-color': '#199EF3' });
    expect(map.getSky()).toBe(BLUE);

    const red = { ...BLUE, 'sky-color': '#ff0000' };
    map.setSky(red);
    expect(map.getSky()).toBe(red);
  });

  it('refuses setSky, and reports no sky, while the style document loads', () => {
    const map = new FakeMap(undefined, { loaded: false });

    expect(() => map.setSky(BLUE)).toThrow(NOT_LOADED);
    expect(map.getSky()).toBeUndefined();
  });

  it('a style rebuilt from scratch has no sky until it loads, and then the sky it declares, or none', () => {
    const map = new FakeMap();
    map.setSky(BLUE);

    map.setStyle(skyStyle, { diff: false });
    expect(map.getSky()).toBeUndefined();
    map.finishStyleLoad();
    expect(map.getSky()).toEqual({ 'sky-color': '#ff0000' });

    map.setStyle(plain, { diff: false });
    map.finishStyleLoad();
    expect(map.getSky()).toBeUndefined();
  });

  it('a diff puts the next style’s sky in place, as a copy of it, and drops one set before', () => {
    const map = new FakeMap();
    map.setSky(BLUE);
    const fired = recordEvents(map, ['styledata']);

    map.setStyle(skyStyle);
    expect(map.getSky()).toEqual({ 'sky-color': '#ff0000' });
    expect(map.getSky()).not.toBe(skyStyle.sky);
    expect(fired).toEqual(['styledata']);

    map.setStyle(plain);
    expect(map.getSky()).toBeUndefined();
    expect(fired).toEqual(['styledata', 'styledata']);
  });

  it('a diff that changes something else replaces the sky with a copy, as Style.setState replaces the whole stylesheet', () => {
    const map = new FakeMap();
    map.setSky(BLUE);

    map.setStyle({ ...plain, sky: BLUE, layers: [{ id: 'bg', type: 'background' }] });

    expect(map.getSky()).toEqual(BLUE);
    expect(map.getSky()).not.toBe(BLUE);
  });

  it('serializes the sky in getStyle(), and a diff to an equal style keeps the sky object', () => {
    const map = new FakeMap();
    map.setSky(BLUE);
    const style = map.getStyle()!;
    expect(style.sky).toEqual(BLUE);

    map.setStyle(style);

    expect(map.getSky()).toBe(BLUE);
  });

  it('lists setSky in styleLog, refused or not', () => {
    const map = new FakeMap();

    map.setSky(BLUE);
    map.setSky(undefined);
    map.setStyle(plain, { diff: false });
    expect(() => map.setSky(BLUE)).toThrow(NOT_LOADED);

    expect(map.styleLog).toEqual(['setSky', 'setSky null', 'setStyle', 'setSky']);
  });
});

describe('FakeMap setStyle', () => {
  afterEach(resetEnvironment);

  const basemap = {
    version: 8,
    name: 'basemap',
    sources: { base: { type: 'vector', url: 'base.json' } },
    layers: [
      { id: 'water', type: 'fill', source: 'base', 'source-layer': 'water' },
      { id: 'roads', type: 'line', source: 'base', 'source-layer': 'roads' }
    ]
  };

  /** A map showing `basemap`, plus a source and a layer added at runtime. */
  function mapWithRuntimeContent(): FakeMap {
    const map = new FakeMap(undefined, { loaded: false });
    map.finishStyleLoad(basemap);
    map.addSource('points', { type: 'geojson', data: null });
    map.addLayer({ id: 'points', type: 'circle', source: 'points' });
    return map;
  }

  /** `mapWithRuntimeContent()` with terrain on a runtime DEM source too. */
  function mapWithRuntimeTerrain(): FakeMap {
    const map = mapWithRuntimeContent();
    map.addSource('dem', { type: 'raster-dem', url: 'dem.json' });
    map.setTerrain({ source: 'dem' });
    return map;
  }

  it('loads the given style document on finishStyleLoad()', () => {
    const map = new FakeMap(undefined, { loaded: false });

    map.finishStyleLoad(basemap);

    expect(map.getStyle()).toEqual(basemap);
    expect(map.getLayersOrder()).toEqual(['water', 'roads']);
  });

  it('diffs by default: drops sources and layers the new style lacks, and fires styledata', () => {
    const map = mapWithRuntimeContent();
    const fired = recordEvents(map, ['styledataloading', 'styledata', 'style.load', 'load']);
    const next = {
      version: 8,
      sources: { base: basemap.sources.base, labels: { type: 'vector', url: 'labels.json' } },
      layers: [basemap.layers[0], { id: 'places', type: 'symbol', source: 'labels', 'source-layer': 'places' }]
    };

    map.setStyle(next);

    expect(map.getStyle()).toEqual(next);
    expect(map.getSource('points')).toBeUndefined();
    expect(map.getLayer('points')).toBeUndefined();
    expect(map.getLayer('roads')).toBeUndefined();
    expect(fired).toEqual(['styledata']);
    // The style document stays loaded on this path.
    expect(map.isStyleLoaded()).toBe(true);
    expect(() => map.addSource('points', { type: 'geojson', data: null })).not.toThrow();
  });

  it('keeps the source objects a diff leaves unchanged', () => {
    const map = mapWithRuntimeContent();
    const base = map.getSource('base');

    map.setStyle(basemap);

    expect(map.getSource('base')).toBe(base);
  });

  it('fires nothing when the new style matches the current one', () => {
    const map = new FakeMap(undefined, { loaded: false });
    map.finishStyleLoad(basemap);
    const fired = recordEvents(map, ['styledata', 'style.load', 'terrain']);

    map.setStyle(basemap);

    expect(fired).toEqual([]);
  });

  // MapLibre's `_diffStyle` fetches a style URL before it diffs to it; the
  // current style stays, and accepts changes, until the response arrives.
  it('fetches a style URL first: the current style stays until respondToStyleRequest() diffs to it', () => {
    const map = mapWithRuntimeContent();
    const fired = recordEvents(map, ['styledataloading', 'styledata']);

    map.setStyle('https://example.com/style.json');

    expect(map.getLayersOrder()).toEqual(['water', 'roads', 'points']);
    expect(fired).toEqual([]);
    expect(() => map.setPaintProperty('points', 'circle-radius', 4)).not.toThrow();

    map.respondToStyleRequest(basemap);

    expect(map.getStyle()).toEqual(basemap);
    expect(fired).toEqual(['styledata']);
  });

  it('treats a fetched style URL without a given document as a style with no sources or layers', () => {
    const map = mapWithRuntimeContent();

    map.setStyle('https://example.com/style.json');
    map.respondToStyleRequest();

    expect(map.getStyle()).toEqual({ version: 8, sources: {}, layers: [] });
  });

  it('drops the style URL request still in flight when setStyle is called again, as MapLibre aborts it', () => {
    const map = mapWithRuntimeContent();

    map.setStyle('https://example.com/a.json');
    map.setStyle(basemap);

    expect(map.getStyle()).toEqual(basemap);
    expect(() => map.respondToStyleRequest()).toThrow('no style URL is being fetched');
  });

  // maplibre-gl 5.24.0 and 6.5.0, `ui/map.ts` `_diffStyle`: `setStyle` aborts
  // the URL request MapLibre holds in `_diffStyleRequest`, and the aborted
  // request's own handler sets `_diffStyleRequest` to null a microtask later,
  // whatever request it holds by then. A request started in a later task is
  // then aborted by no later setStyle, and its response is applied whenever
  // it comes.
  describe('overlapping style URL requests, as MapLibre handles them', () => {
    const style = (color: string) => ({
      version: 8,
      sources: {},
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': color } }]
    });
    const A = 'https://example.com/a.json';
    const B = 'https://example.com/b.json';
    const C = 'https://example.com/c.json';

    it('several setStyle calls in one task: each aborts the one before, and only the last is answered', () => {
      const map = mapWithRuntimeContent();

      map.setStyle(A);
      map.setStyle(B);
      map.setStyle(C);

      expect(() => map.respondToStyleRequest(style('#aaa'), A)).toThrow('no style URL is being fetched');
      expect(() => map.respondToStyleRequest(style('#bbb'), B)).toThrow('no style URL is being fetched');
      map.respondToStyleRequest(style('#ccc'), C);
      expect(map.getStyle()).toEqual(style('#ccc'));
    });

    it('once a request has been aborted, the next one is aborted by no later setStyle: both are answered, the late one last', async () => {
      const map = mapWithRuntimeContent();

      map.setStyle(A);
      map.setStyle(B);
      await Promise.resolve();
      map.setStyle(C);

      expect(() => map.respondToStyleRequest(style('#aaa'), A)).toThrow('no style URL is being fetched');
      map.respondToStyleRequest(style('#ccc'), C);
      expect(map.getStyle()).toEqual(style('#ccc'));
      map.respondToStyleRequest(style('#bbb'), B);
      expect(map.getStyle()).toEqual(style('#bbb'));
    });

    it('answers the last request asked for when no URL is named', async () => {
      const map = mapWithRuntimeContent();
      map.setStyle(A);
      map.setStyle(B);
      await Promise.resolve();
      map.setStyle(C);

      map.respondToStyleRequest(style('#ccc'));

      expect(map.getStyle()).toEqual(style('#ccc'));
      map.respondToStyleRequest(style('#bbb'));
      expect(map.getStyle()).toEqual(style('#bbb'));
    });

    it('marks ready in the style log only for the style last asked for', async () => {
      const map = mapWithRuntimeContent();
      map.setStyle(A);
      map.setStyle(B);
      await Promise.resolve();
      map.setStyle(C);
      map.styleLog.length = 0;

      map.respondToStyleRequest(style('#bbb'), B);
      expect(map.styleLog).toEqual([]);
      map.respondToStyleRequest(style('#ccc'), C);
      expect(map.styleLog).toEqual(['ready']);
    });
  });

  // maplibre-gl 5.24.0 and 6.5.0: `Style.setState` passes `transformStyle`
  // the serialized current style and the new one, and diffs to what it
  // returns (`style/style.ts` 867 and 843); `Style._load` passes it the style
  // the rebuild replaces, serialized by `Map._updateStyle`, and loads what it
  // returns (471 and 468).
  describe('setStyle with transformStyle', () => {
    it('diffs to what transformStyle returns, given the serialized current style and the new one', () => {
      const map = mapWithRuntimeContent();
      const current = map.getStyle();
      const transformStyle = vi.fn((_previous: unknown, next: StyleSpec) => next);

      map.setStyle(basemap, { transformStyle });

      expect(transformStyle).toHaveBeenCalledWith(current, basemap);
      expect(map.getStyle()).toEqual(basemap);
    });

    it('a fetched style is given to it when it arrives; returning the current style changes nothing and fires nothing', () => {
      const map = mapWithRuntimeContent();
      const current = map.getStyle();
      const fired = recordEvents(map, ['styledata', 'style.load', 'sourcedata']);
      const transformStyle = vi.fn((previous: StyleSpec | undefined, _next: StyleSpec) => previous!);

      map.setStyle('https://example.com/style.json', { transformStyle });
      expect(transformStyle).not.toHaveBeenCalled();
      map.respondToStyleRequest(basemap);

      expect(transformStyle).toHaveBeenCalledTimes(1);
      expect(map.getStyle()).toEqual(current);
      expect(fired).toEqual([]);
    });

    it('a style rebuilt from scratch is given the style it replaces when it loads, and loads what it returns', () => {
      const map = mapWithRuntimeContent();
      const current = map.getStyle();
      const transformStyle = vi.fn((_previous: unknown, next: StyleSpec) => ({ ...next, name: 'transformed' }));

      map.setStyle(basemap, { diff: false, transformStyle });
      expect(transformStyle).not.toHaveBeenCalled();
      map.finishStyleLoad();

      expect(transformStyle).toHaveBeenCalledWith(current, basemap);
      expect(map.getStyle()).toEqual({ ...basemap, name: 'transformed' });
    });
  });

  it('fires an error event and keeps the current style when the style URL request fails', () => {
    const map = mapWithRuntimeContent();
    const errors: string[] = [];
    map.on('error', (e: { error: Error }) => errors.push(e.error.message));

    map.setStyle('https://example.com/style.json');
    map.failStyleRequest('Failed to fetch');

    expect(errors).toEqual(['Failed to fetch']);
    expect(map.getLayersOrder()).toEqual(['water', 'roads', 'points']);
    expect(() => map.respondToStyleRequest()).toThrow('no style URL is being fetched');
  });

  it('rebuilds from scratch when the fetched style would change the terrain', () => {
    const map = mapWithRuntimeTerrain();
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    map.setStyle('https://example.com/style.json');
    expect(map.getTerrain()).toEqual({ source: 'dem' });
    map.respondToStyleRequest(basemap);

    expect(map.getStyle()).toBeUndefined();
    map.finishStyleLoad();
    expect(map.getStyle()).toEqual(basemap);
    expect(map.getTerrain()).toBeNull();
    vi.restoreAllMocks();
  });

  // Not fetched: the URL is the map's first style, which the constructor loads.
  it('loads a style URL given to the constructor as a style with no sources or layers', () => {
    const map = new MapLibreMap({ container: document.createElement('div'), style: 'https://example.com/style.json' });

    expect(map.getStyle()).toEqual({ version: 8, sources: {}, layers: [] });
  });

  // maplibre-gl 5.24.0 and 6.5.0 in a browser: the diff's setTerrain
  // operation calls Map.setTerrain on the Style, which throws, and the map
  // rebuilds the style from scratch instead.
  it('rebuilds from scratch when the diff would change the terrain, as MapLibre does', () => {
    const map = mapWithRuntimeTerrain();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fired = recordEvents(map, ['styledataloading', 'styledata', 'terrain']);

    map.setStyle(basemap);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unable to perform style diff'));
    expect(fired).toEqual(['styledataloading']);
    expect(map.getStyle()).toBeUndefined();
    expect(map.getTerrain()).toEqual({ source: 'dem' });

    map.finishStyleLoad();

    expect(fired).toEqual(['styledataloading', 'terrain', 'styledata']);
    expect(map.getTerrain()).toBeNull();
    expect(map.getStyle()).toEqual(basemap);
    warn.mockRestore();
  });

  it('rebuilds from scratch with { diff: false }: style changes throw until the new style has loaded', () => {
    const map = mapWithRuntimeTerrain();
    const fired = recordEvents(map, ['styledataloading', 'styledata', 'style.load', 'load']);
    const next = { version: 8, sources: { dem: { type: 'raster-dem', url: 'dem.json' } }, layers: [], terrain: { source: 'dem' } };

    map.setStyle(next, { diff: false });

    expect(fired).toEqual(['styledataloading']);
    expect(map.getStyle()).toBeUndefined();
    expect(map.getSource('base')).toBeUndefined();
    expect(map.getLayer('points')).toBeUndefined();
    expect(() => map.addSource('points', { type: 'geojson', data: null })).toThrow(NOT_LOADED);
    // MapLibre keeps the old terrain until the new style has loaded.
    expect(map.getTerrain()).toEqual({ source: 'dem' });

    map.finishStyleLoad();

    expect(fired).toEqual(['styledataloading', 'styledata', 'style.load']);
    expect(map.getStyle()).toEqual(next);
    expect(map.getTerrain()).toEqual({ source: 'dem' });
  });

  it('rebuilds from scratch when the style document has not loaded yet', () => {
    const map = new FakeMap(undefined, { loaded: false });

    map.setStyle(basemap);
    expect(() => map.addSource('s', { type: 'geojson' })).toThrow(NOT_LOADED);

    map.finishStyleLoad();
    expect(map.getStyle()).toEqual(basemap);
  });

  it('fires sourcedata for the style sources a load or a diff adds', () => {
    const map = new FakeMap(undefined, { loaded: false });
    const sourceIds: string[] = [];
    map.on('sourcedata', (e: { sourceId: string }) => sourceIds.push(e.sourceId));
    const fired = recordEvents(map, ['style.load', 'sourcedata']);

    map.finishStyleLoad(basemap);
    expect(fired).toEqual(['style.load', 'sourcedata']);

    map.setStyle({ ...basemap, sources: { ...basemap.sources, labels: { type: 'vector', url: 'labels.json' } } });
    expect(sourceIds).toEqual(['base', 'labels']);
  });

  it('keeps the listeners attached across style changes', () => {
    const map = mapWithRuntimeContent();
    const handler = vi.fn();
    map.on('click', 'points', handler);

    map.setStyle(basemap, { diff: false });
    map.finishStyleLoad();
    map.emit('click', 'points', {});

    expect(handler).toHaveBeenCalledTimes(1);
  });

  describe('a diff applied one operation at a time, as maplibre-gl-style-spec orders them', () => {
    const streets = {
      version: 8,
      sources: { streets: { type: 'vector', url: 'streets.json' } },
      layers: [
        { id: 'land', type: 'fill', source: 'streets', 'source-layer': 'land' },
        { id: 'building', type: 'fill', source: 'streets', 'source-layer': 'building' },
        { id: 'labels', type: 'symbol', source: 'streets', 'source-layer': 'place' }
      ]
    };

    /** `basemap` plus a runtime source and a layer on it, added after the style's own. */
    function mapWithRuntimeLayer(): FakeMap {
      const map = new FakeMap(undefined, { loaded: false });
      map.finishStyleLoad(basemap);
      map.addSource('points', { type: 'geojson', data: null });
      map.addLayer({ id: 'points', type: 'circle', source: 'points' });
      return map;
    }

    it('removes the layers of removed sources, then the sources in their old order, then adds the new layers', () => {
      const map = mapWithRuntimeLayer();
      const seen: [string, string[]][] = [];
      map.on('sourcedata', (e: { sourceId: string }) => seen.push([e.sourceId, map.getLayersOrder()]));

      map.setStyle(streets);

      // Removing a source fires sourcedata synchronously, while the diff is
      // half done; a new source's sourcedata arrives after it.
      expect(seen).toEqual([
        ['base', []],
        ['points', []],
        ['streets', ['land', 'building', 'labels']]
      ]);
      expect(map.getStyle()).toEqual(streets);
      expect(map.removeSource).not.toHaveBeenCalled();
      expect(map.addLayer).toHaveBeenCalledTimes(1);
    });

    it('leaves a layer added by a listener during the diff under the layers the diff adds after it', () => {
      const map = mapWithRuntimeLayer();
      const errors: string[] = [];
      map.on('error', (e: { error: Error }) => errors.push(e.error.message));
      // A listener that puts "points" back as soon as anything changes, while
      // its source is still there.
      map.on('sourcedata', () => {
        if (!map.getLayer('points') && map.getSource('points')) {
          map.addLayer({ id: 'points', type: 'circle', source: 'points' });
        }
      });

      map.setStyle(streets);

      expect(map.getLayersOrder()).toEqual(['points', 'land', 'building', 'labels']);
      expect(map.getSource('points')).toBeDefined();
      expect(errors).toEqual(['Source "points" cannot be removed while layer "points" is using it.']);
    });

    it('keeps the layers a diff leaves in place, and inserts the new ones between them', () => {
      const map = new FakeMap(undefined, { loaded: false });
      map.finishStyleLoad(streets);
      map.addLayer({ id: 'mine', type: 'background' });
      const next = {
        ...streets,
        layers: [streets.layers[0], { id: 'roads', type: 'line', source: 'streets', 'source-layer': 'roads' }, ...streets.layers.slice(1)]
      };

      map.setStyle(next);

      expect(map.getLayersOrder()).toEqual(['land', 'roads', 'building', 'labels']);
      expect(map.getSource('streets')).toBeDefined();
    });

    it('restyles a layer in place, keeping the map’s layer object, and re-creates one whose source changes', () => {
      const map = new FakeMap(undefined, { loaded: false });
      map.finishStyleLoad(streets);
      const land = map.getLayer('land');
      const building = map.getLayer('building');
      const next = {
        ...streets,
        sources: { ...streets.sources, other: { type: 'vector', url: 'other.json' } },
        layers: [
          { ...streets.layers[0], paint: { 'fill-color': '#000' } },
          { ...streets.layers[1], source: 'other' },
          streets.layers[2]
        ]
      };

      map.setStyle(next);

      // MapLibre's setPaintProperty and the other style setters change its
      // StyleLayer object; a layer on another source is removed and added again.
      expect(map.getLayer('land')).toBe(land);
      expect(map.getLayer('building')).not.toBe(building);
      expect(map.getStyle()).toEqual(next);
    });

    it('updates a GeoJSON source in place when only its data changed', () => {
      const style = { version: 8, sources: { points: { type: 'geojson', data: null } }, layers: [{ id: 'points', type: 'circle', source: 'points' }] };
      const map = new FakeMap(undefined, { loaded: false });
      map.finishStyleLoad(style);
      const source = map.getSource('points');
      const data = { type: 'FeatureCollection', features: [] };

      map.setStyle({ ...style, sources: { points: { type: 'geojson', data } } });

      expect(map.getSource('points')).toBe(source);
      expect(map.getSource('points').serialize()).toEqual({ type: 'geojson', data });
      expect(map.getLayersOrder()).toEqual(['points']);
    });

    it('rebuilds the style from scratch when an operation throws, as MapLibre does', () => {
      const map = mapWithRuntimeLayer();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const putBack = () => {
        if (!map.getLayer('points') && map.getSource('points')) {
          map.addLayer({ id: 'points', type: 'circle', source: 'points' });
          map.off('sourcedata', putBack);
        }
      };
      map.on('sourcedata', putBack);
      // "points" changes, so the diff removes and re-adds it; the layer put
      // back meanwhile makes the removal fail and the add throw.
      const next = { ...streets, sources: { ...streets.sources, points: { type: 'geojson', data: null, cluster: true } } };

      map.setStyle(next);

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Unable to perform style diff'));
      expect(map.getStyle()).toBeUndefined();
      map.finishStyleLoad();
      expect(map.getStyle()).toEqual(next);
      vi.restoreAllMocks();
    });
  });
});

describe('FakeMap styleLog', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvironment();
  });

  const DEM = { type: 'raster-dem', url: 'dem.json' };

  it('lists the layer, source and terrain calls made on the map, in order', () => {
    const map = new FakeMap();

    map.addSource('dem', DEM);
    map.addLayer({ id: 'shade', type: 'hillshade', source: 'dem' });
    map.setPaintProperty('shade', 'hillshade-exaggeration', 0.8);
    map.setLayoutProperty('shade', 'visibility', 'none');
    map.setFilter('shade', null);
    map.setLayerZoomRange('shade', 2, 12);
    map.moveLayer('shade');
    map.setTerrain({ source: 'dem' });
    map.setTerrain(null);
    map.removeLayer('shade');
    map.removeSource('dem');

    expect(map.styleLog).toEqual([
      'addSource dem',
      'addLayer shade',
      'setPaintProperty shade',
      'setLayoutProperty shade',
      'setFilter shade',
      'setLayerZoomRange shade',
      'moveLayer shade',
      'setTerrain dem',
      'setTerrain null',
      'removeLayer shade',
      'removeSource dem'
    ]);
  });

  it('lists a call even when MapLibre refuses it', () => {
    const map = new FakeMap(undefined, { loaded: false });

    expect(() => map.setPaintProperty('shade', 'hillshade-exaggeration', 0.8)).toThrow(NOT_LOADED);

    expect(map.styleLog).toEqual(['setPaintProperty shade']);
  });

  it('marks a diffed style ready at once, before the styledata that follows it', () => {
    const map = new FakeMap();
    map.on('styledata', () => map.addSource('dem', DEM));

    map.setStyle({ version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }] });

    expect(map.styleLog).toEqual(['setStyle', 'ready', 'addSource dem']);
  });

  it('marks a style ready even when the diff changes nothing', () => {
    const map = new FakeMap();

    map.setStyle({ version: 8, sources: {}, layers: [] });

    expect(map.styleLog).toEqual(['setStyle', 'ready']);
  });

  it('marks a fetched style URL ready only once the response is diffed in', () => {
    const map = new FakeMap();

    map.setStyle('https://example.com/style.json');
    map.addSource('dem', DEM);
    map.respondToStyleRequest();

    expect(map.styleLog).toEqual(['setStyle', 'addSource dem', 'ready']);
  });

  it('marks a rebuilt style ready only once it has loaded, and not the initial load', () => {
    const map = new FakeMap(undefined, { loaded: false });
    map.finishStyleLoad();
    map.addSource('dem', DEM);
    map.setTerrain({ source: 'dem' });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    map.styleLog.length = 0;

    // The terrain makes the diff fail: MapLibre rebuilds the style.
    map.setStyle({ version: 8, sources: {}, layers: [] });
    expect(() => map.addSource('dem', DEM)).toThrow(NOT_LOADED);
    map.finishStyleLoad();

    expect(map.styleLog).toEqual(['setStyle', 'addSource dem', 'ready']);
  });

  it('marks one ready for a style change that replaced another still in progress', () => {
    const map = new FakeMap();

    map.setStyle('https://example.com/a.json');
    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    map.finishStyleLoad();

    expect(map.styleLog).toEqual(['setStyle', 'setStyle', 'ready']);
  });
});

describe('FakeMap listener bookkeeping', () => {
  afterEach(resetEnvironment);

  it('lists every attached listener by event type and layer id, until it is removed', () => {
    const map = new FakeMap();
    const onStyle = () => {};
    const onClick = () => {};
    expect(map.listenerKeys()).toEqual([]);

    map.on('styledata', onStyle);
    map.on('click', 'points', onClick);
    map.once('load', () => {});
    expect(map.listenerKeys()).toEqual(['styledata', 'click:points', 'load']);

    map.off('styledata', onStyle);
    map.off('click', 'points', onClick);
    map.emit('load');
    expect(map.listenerKeys()).toEqual([]);
  });
});

describe('FakeMap camera', () => {
  afterEach(resetEnvironment);

  const MOVE_EVENTS = [
    'movestart',
    'move',
    'zoomstart',
    'zoom',
    'zoomend',
    'rotatestart',
    'rotate',
    'rotateend',
    'pitchstart',
    'pitch',
    'pitchend',
    'moveend'
  ];

  function camera(map: FakeMap) {
    const { lng, lat } = map.getCenter();
    return { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  }

  it('starts a map made with new Map(options) at the camera its options give', () => {
    const map = new MapLibreMap({ container: document.createElement('div'), center: [1, 2], zoom: 3, bearing: 4, pitch: 5 });

    expect(camera(map)).toEqual({ center: [1, 2], zoom: 3, bearing: 4, pitch: 5 });
  });

  it('takes a centre given as { lng, lat } too', () => {
    const map = new MapLibreMap({ container: document.createElement('div'), center: { lng: 1, lat: 2 } });

    expect(map.getCenter()).toEqual({ lng: 1, lat: 2 });
  });

  it('throws for a null centre, as MapLibre’s jumpTo in the constructor does', () => {
    expect(() => new MapLibreMap({ container: document.createElement('div'), center: null })).toThrow(
      '`LngLatLike` argument must be specified as a LngLat instance'
    );
  });

  it('leaves the camera alone for an undefined centre and zoom', () => {
    const map = new MapLibreMap({ container: document.createElement('div'), center: undefined, zoom: undefined });

    expect(camera(map)).toEqual({ center: [0, 0], zoom: 5, bearing: 0, pitch: 0 });
  });

  it('opens on bounds rather than on the centre and zoom, as MapLibre fits them after the jump', () => {
    const map = new MapLibreMap({ container: document.createElement('div'), center: [10, 10], zoom: 3, bounds: [[0, 0], [2, 4]] });

    expect(map.getCenter()).toEqual({ lng: 1, lat: 2 });
    // Fitted inside the constructor, not through the spy.
    expect(map.fitBounds).not.toHaveBeenCalled();
  });

  it('jumpTo moves the camera at once and fires movestart, move, the events of what changed, and moveend', () => {
    const map = new FakeMap();
    const fired = recordEvents(map, MOVE_EVENTS);

    map.jumpTo({ center: [1, 2], zoom: 6 });

    expect(camera(map)).toEqual({ center: [1, 2], zoom: 6, bearing: 0, pitch: 0 });
    expect(fired).toEqual(['movestart', 'move', 'zoomstart', 'zoom', 'zoomend', 'moveend']);
  });

  it.each([
    ['setCenter', (m: FakeMap) => m.setCenter([1, 2]), { center: [1, 2] }, []],
    ['setZoom', (m: FakeMap) => m.setZoom(7), { zoom: 7 }, ['zoomstart', 'zoom', 'zoomend']],
    ['setBearing', (m: FakeMap) => m.setBearing(30), { bearing: 30 }, ['rotatestart', 'rotate', 'rotateend']],
    ['setPitch', (m: FakeMap) => m.setPitch(20), { pitch: 20 }, ['pitchstart', 'pitch', 'pitchend']]
  ] as const)('%s jumps at once, as MapLibre does', (_name, move, changed, events) => {
    const map = new FakeMap();
    const before = camera(map);
    const fired = recordEvents(map, MOVE_EVENTS);

    move(map);

    expect(camera(map)).toEqual({ ...before, ...changed });
    expect(fired).toEqual(['movestart', 'move', ...events, 'moveend']);
  });

  it('fires movestart, move and moveend for a jump to where the map already is, as MapLibre does', () => {
    const map = new FakeMap();
    map.jumpTo({ center: [1, 2], zoom: 6, bearing: 10, pitch: 20 });
    const fired = recordEvents(map, MOVE_EVENTS);

    map.jumpTo({ center: [1, 2], zoom: 6, bearing: 10, pitch: 20 });

    expect(fired).toEqual(['movestart', 'move', 'moveend']);
  });

  it('passes the event data on to every event it fires', () => {
    const map = new FakeMap();
    const seen: unknown[] = [];
    ['movestart', 'zoomend', 'moveend'].forEach((type) => map.on(type, (e) => seen.push(e)));

    map.setZoom(8, { origin: 'test' });

    expect(seen).toEqual([
      { type: 'movestart', origin: 'test' },
      { type: 'zoomend', origin: 'test' },
      { type: 'moveend', origin: 'test' }
    ]);
  });

  // MapLibre animates these over several frames and fires moveend when the
  // animation ends; the mock ends it at once.
  it.each([
    ['flyTo', (m: FakeMap) => m.flyTo({ center: [1, 2], zoom: 9, bearing: 10, pitch: 20 }), { center: [1, 2], zoom: 9, bearing: 10, pitch: 20 }],
    ['easeTo', (m: FakeMap) => m.easeTo({ center: [3, 4] }), { center: [3, 4] }],
    ['fitBounds', (m: FakeMap) => m.fitBounds([[0, 0], [2, 4]]), { center: [1, 2] }],
    ['zoomIn', (m: FakeMap) => m.zoomIn(), { zoom: 6 }],
    ['zoomOut', (m: FakeMap) => m.zoomOut(), { zoom: 4 }],
    ['rotateTo', (m: FakeMap) => m.rotateTo(45), { bearing: 45 }],
    ['resetNorth', (m: FakeMap) => m.resetNorth(), { bearing: 0 }]
  ] as const)('%s ends at once where it was going, with one moveend', (_name, move, changed) => {
    const map = new FakeMap();
    map.setBearing(90);
    const before = camera(map);
    const fired = recordEvents(map, ['moveend']);

    move(map);

    expect(camera(map)).toEqual({ ...before, ...changed });
    expect(fired).toEqual(['moveend']);
  });

  it('keeps every camera method a spy', () => {
    const map = new FakeMap();

    map.setCenter([1, 2]);
    map.flyTo({ zoom: 3 });

    expect(map.setCenter).toHaveBeenCalledWith([1, 2]);
    expect(map.flyTo).toHaveBeenCalledWith({ zoom: 3 });
    expect(map.jumpTo).not.toHaveBeenCalled();
  });

  it('userMove moves the camera the way a gesture does: its events carry originalEvent', () => {
    const map = new FakeMap();
    const seen: any[] = [];
    MOVE_EVENTS.forEach((type) => map.on(type, (e) => seen.push(e)));

    map.userMove({ center: [1, 2], zoom: 7 });

    expect(camera(map)).toMatchObject({ center: [1, 2], zoom: 7 });
    expect(seen.map((e) => e.type)).toEqual(['movestart', 'zoomstart', 'move', 'zoom', 'zoomend', 'moveend']);
    expect(seen.every((e) => e.originalEvent instanceof Event)).toBe(true);
    expect(map.setCenter).not.toHaveBeenCalled();
    expect(map.jumpTo).not.toHaveBeenCalled();
  });

  it('userMove with { ended: false } leaves the gesture going: moveend waits for the call that ends it', () => {
    const map = new FakeMap();
    const fired = recordEvents(map, MOVE_EVENTS);

    map.userMove({ center: [1, 2] }, { ended: false });
    map.userMove({ center: [3, 4], bearing: 20 }, { ended: false });
    expect(fired).toEqual(['movestart', 'move', 'rotatestart', 'move', 'rotate']);
    expect(map.getCenter()).toEqual({ lng: 3, lat: 4 });

    map.userMove({ center: [5, 6] });
    expect(fired.slice(5)).toEqual(['move', 'rotateend', 'moveend']);
  });

  it('isMoving() is true during a gesture only, for a map whose flights end at once', () => {
    const map = new FakeMap();

    map.userMove({ center: [1, 2] }, { ended: false });
    expect(map.isMoving()).toBe(true);
    map.userMove({ center: [3, 4] });
    expect(map.isMoving()).toBe(false);
  });
});

describe('FakeMap animated flights', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    resetEnvironment();
  });

  function camera(map: FakeMap) {
    const { lng, lat } = map.getCenter();
    return { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  }

  /** A map at [0, 0], zoom 2, whose flyTo animates. */
  function animatedMap(): FakeMap {
    const map = new FakeMap();
    map.jumpTo({ center: [0, 0], zoom: 2 });
    map.animateFlights = true;
    return map;
  }

  it('flies over the duration, as MapLibre animates flyTo: movestart and zoomstart first, move on every frame, moveend at the end', () => {
    const map = animatedMap();
    const fired = recordEvents(map, ['movestart', 'zoomstart', 'rotatestart', 'move', 'zoomend', 'rotateend', 'moveend']);

    map.flyTo({ center: [10, 20], zoom: 6, bearing: 40, duration: 1000 });
    expect(fired).toEqual(['movestart', 'zoomstart', 'rotatestart']);
    expect(map.isMoving()).toBe(true);

    vi.advanceTimersByTime(500);
    const halfway = camera(map);
    expect(halfway.center[0]).toBeGreaterThan(0);
    expect(halfway.center[0]).toBeLessThan(10);
    expect(halfway.zoom).toBeGreaterThan(2);
    expect(halfway.zoom).toBeLessThan(6);
    expect(fired).not.toContain('moveend');
    expect(fired.filter((type) => type === 'move').length).toBeGreaterThan(1);

    vi.advanceTimersByTime(500);
    expect(camera(map)).toEqual({ center: [10, 20], zoom: 6, bearing: 40, pitch: 0 });
    expect(fired.slice(-3)).toEqual(['zoomend', 'rotateend', 'moveend']);
    expect(fired.filter((type) => type === 'moveend')).toHaveLength(1);
    expect(map.isMoving()).toBe(false);
  });

  it('takes a nominal second when MapLibre would work the duration out from speed and curve', () => {
    const map = animatedMap();

    map.flyTo({ center: [10, 20], speed: 0.8, curve: 1.6 });
    vi.advanceTimersByTime(999);
    expect(map.isMoving()).toBe(true);
    vi.advanceTimersByTime(1);

    expect(map.getCenter()).toEqual({ lng: 10, lat: 20 });
    expect(map.isMoving()).toBe(false);
  });

  it('ends a flight of duration 0 at once', () => {
    const map = animatedMap();
    const fired = recordEvents(map, ['moveend']);

    map.flyTo({ center: [10, 20], duration: 0 });

    expect(map.getCenter()).toEqual({ lng: 10, lat: 20 });
    expect(fired).toEqual(['moveend']);
  });

  it.each([
    ['stop()', (m: FakeMap) => m.stop()],
    ['jumpTo', (m: FakeMap) => m.jumpTo({ pitch: 10 })],
    ['setCenter', (m: FakeMap) => m.setCenter([50, 50])],
    ['another flyTo', (m: FakeMap) => m.flyTo({ center: [-10, -20], duration: 1000 })],
    ['a gesture', (m: FakeMap) => m.userMove({ center: [50, 50] })]
  ] as const)('%s stops a flight where it is, with its moveend, as MapLibre stops animations', (name, interrupt) => {
    const map = animatedMap();
    map.flyTo({ center: [10, 20], zoom: 6, duration: 1000 }, { origin: 'flight' });
    vi.advanceTimersByTime(500);
    const ends: any[] = [];
    map.on('moveend', (e) => ends.push(e));

    interrupt(map);
    const stoppedAt = camera(map);
    vi.advanceTimersByTime(2000);

    // The flight's own moveend comes first, with the flight's event data.
    expect(ends[0]).toEqual({ type: 'moveend', origin: 'flight' });
    expect(ends.filter((e) => e.origin === 'flight')).toHaveLength(1);
    // Nothing moves the map after the interruption has ended, but a new flight.
    if (name !== 'another flyTo') expect(camera(map)).toEqual(stoppedAt);
    expect(map.isMoving()).toBe(false);
  });

  it('stop() on a map that is not flying fires nothing', () => {
    const map = animatedMap();
    const fired = recordEvents(map, ['moveend']);

    map.stop();

    expect(fired).toEqual([]);
  });
});

describe('FakeMap zoom and pitch limits', () => {
  afterEach(resetEnvironment);

  const container = () => document.createElement('div');

  it('starts with MapLibre’s default limits', () => {
    const map = new FakeMap();

    expect([map.getMinZoom(), map.getMaxZoom(), map.getMinPitch(), map.getMaxPitch()]).toEqual([-2, 22, 0, 60]);
  });

  it('takes the limits new Map(options) gives; an explicit undefined minZoom is 0, as MapLibre’s transform makes it', () => {
    const map = new MapLibreMap({ container: container(), minZoom: 3, maxZoom: 15, minPitch: 10, maxPitch: 85 });
    const unset = new MapLibreMap({ container: container(), minZoom: undefined, maxZoom: undefined, minPitch: undefined, maxPitch: undefined });

    expect([map.getMinZoom(), map.getMaxZoom(), map.getMinPitch(), map.getMaxPitch()]).toEqual([3, 15, 10, 85]);
    expect([unset.getMinZoom(), unset.getMaxZoom(), unset.getMinPitch(), unset.getMaxPitch()]).toEqual([0, 22, 0, 60]);
  });

  it('keeps the camera within the limits, as MapLibre’s transform does', () => {
    const map = new MapLibreMap({ container: container(), zoom: 30, pitch: 70, maxZoom: 15 });

    expect([map.getZoom(), map.getPitch()]).toEqual([15, 60]);
    map.zoomIn();
    map.userMove({ pitch: 80 });
    expect([map.getZoom(), map.getPitch()]).toEqual([15, 60]);
  });

  it.each([
    ['setMinZoom', (m: FakeMap) => m.getMinZoom(), 4, -2],
    ['setMaxZoom', (m: FakeMap) => m.getMaxZoom(), 12, 22],
    ['setMinPitch', (m: FakeMap) => m.getMinPitch(), 10, 0],
    ['setMaxPitch', (m: FakeMap) => m.getMaxPitch(), 85, 60]
  ] as const)('%s sets the limit, and resets it to MapLibre’s default for null or undefined', (setter, get, value, reset) => {
    const map = new FakeMap();

    map[setter](value);
    expect(get(map)).toBe(value);
    map[setter](null);
    expect(get(map)).toBe(reset);
    map[setter](value);
    map[setter](undefined);
    expect(get(map)).toBe(reset);
    expect(map[setter]).toHaveBeenCalledTimes(4);
  });

  it('refuses a limit that crosses the other one, with MapLibre’s errors', () => {
    const map = new FakeMap();
    map.setMaxZoom(10);
    map.setMaxPitch(40);

    expect(() => map.setMinZoom(12)).toThrow('minZoom must be between -2 and the current maxZoom, inclusive');
    expect(() => map.setMinZoom(-3)).toThrow('minZoom must be between -2 and the current maxZoom, inclusive');
    map.setMinZoom(5);
    expect(() => map.setMaxZoom(4)).toThrow('maxZoom must be greater than the current minZoom');
    expect(() => map.setMinPitch(50)).toThrow('minPitch must be between 0 and the current maxPitch, inclusive');
    expect(() => map.setMinPitch(-1)).toThrow('minPitch must be greater than or equal to 0');
    map.setMinPitch(20);
    expect(() => map.setMaxPitch(10)).toThrow('maxPitch must be greater than the current minPitch');
    expect(() => map.setMaxPitch(181)).toThrow('maxPitch must be less than or equal to 180');
    expect([map.getMinZoom(), map.getMaxZoom(), map.getMinPitch(), map.getMaxPitch()]).toEqual([5, 10, 20, 40]);
  });

  it('moves the camera into a new range and fires the zoom or pitch events, then the move events, as MapLibre does', () => {
    const map = new FakeMap();
    map.jumpTo({ zoom: 12, pitch: 50 });
    const fired = recordEvents(map, ['zoomstart', 'zoom', 'zoomend', 'pitchstart', 'pitch', 'pitchend', 'movestart', 'move', 'moveend']);

    map.setMaxZoom(8);
    map.setMaxPitch(30);
    map.setMinZoom(2);

    expect([map.getZoom(), map.getPitch()]).toEqual([8, 30]);
    expect(fired).toEqual([
      ...['zoomstart', 'zoom', 'zoomend', 'movestart', 'move', 'moveend'],
      ...['pitchstart', 'pitch', 'pitchend', 'movestart', 'move', 'moveend']
    ]);
  });
});

// maplibre-gl 5.24.0 and 6.5.0 (#74). While a globe is drawn as one (the
// "globe" projection below zoom 12, where its transition to mercator ends,
// and "vertical-perspective" at any zoom), VerticalPerspectiveCameraHelper's
// handleJumpToCenterZoom, handleEaseTo and handleFlyTo add
// getZoomAdjustment(oldLat, newLat) = log2(cos(newLat) / cos(oldLat)) to
// the zoom when they are given a centre and no zoom, to keep the planet's
// apparent size. And a "globe" map's GlobeTransform constrains its zoom with
// its inner transforms, which get a new zoom limit only on their next
// `_calcMatrices`: `setMinZoom` / `setMaxZoom` leave the zoom where it is,
// with no event, until the next camera change constrains it.
describe('FakeMap on a globe (#74)', () => {
  afterEach(() => {
    vi.useRealTimers();
    resetEnvironment();
  });

  const MADRID: [number, number] = [-3.7038, 40.4168];
  const NAIROBI: [number, number] = [36.8219, -1.2921];
  const ADJUSTED = 11 + Math.log2(Math.cos((-1.2921 * Math.PI) / 180) / Math.cos((40.4168 * Math.PI) / 180));

  function mapIn(projection: string, zoom = 11): FakeMap {
    const map = new FakeMap();
    map.setProjection({ type: projection });
    map.jumpTo({ center: MADRID, zoom });
    return map;
  }

  it('a centre alone changes the zoom by the latitude: Madrid to Nairobi at zoom 11 lands at 11.393', () => {
    const map = mapIn('globe');
    const fired = recordEvents(map, ['zoomend', 'moveend']);

    map.setCenter(NAIROBI);

    expect(map.getZoom()).toBeCloseTo(11.393, 3);
    expect(map.getZoom()).toBe(ADJUSTED);
    expect(fired).toEqual(['zoomend', 'moveend']);
  });

  it.each([
    ['jumpTo', (map: FakeMap) => map.jumpTo({ center: NAIROBI })],
    ['easeTo', (map: FakeMap) => map.easeTo({ center: NAIROBI })],
    ['flyTo', (map: FakeMap) => map.flyTo({ center: NAIROBI })]
  ])('%s with a centre alone does the same', (_name, move) => {
    const map = mapIn('globe');
    move(map);
    expect(map.getZoom()).toBe(ADJUSTED);
  });

  it('an animated flyTo with a centre alone lands at the adjusted zoom', () => {
    vi.useFakeTimers();
    const map = mapIn('globe');
    map.animateFlights = true;

    map.flyTo({ center: NAIROBI, duration: 100 });
    vi.advanceTimersByTime(100);

    expect(map.getZoom()).toBe(ADJUSTED);
  });

  it('a zoom given with the centre is the zoom it lands at', () => {
    const map = mapIn('globe');
    map.jumpTo({ center: NAIROBI, zoom: 11 });
    expect(map.getZoom()).toBe(11);
  });

  it('a vertical-perspective map adjusts at any zoom; a globe drawn as mercator, at zoom 12 and above, and a mercator map do not', () => {
    const perspective = mapIn('vertical-perspective', 14);
    const high = mapIn('globe', 12);
    const mercator = mapIn('mercator');

    [perspective, high, mercator].forEach((map) => map.setCenter(NAIROBI));

    expect(perspective.getZoom()).toBe(ADJUSTED + 3);
    expect(high.getZoom()).toBe(12);
    expect(mercator.getZoom()).toBe(11);
  });

  it('a user pan adjusts the zoom too', () => {
    const map = mapIn('globe');
    map.userMove({ center: NAIROBI });
    expect(map.getZoom()).toBe(ADJUSTED);
  });

  it.each([
    ['setMaxZoom', (map: FakeMap) => map.setMaxZoom(6), 6],
    ['setMinZoom', (map: FakeMap) => map.setMinZoom(14), 14]
  ])('%s past the zoom leaves the zoom as it is, with no event, until the next camera change', (_name, setLimit, limit) => {
    const map = mapIn('globe');
    const fired = recordEvents(map, ['zoom', 'move']);

    setLimit(map);

    expect(map.getZoom()).toBe(11);
    expect(fired).toEqual([]);
    // The same centre: no latitude change, only the constraint.
    map.setCenter(MADRID);
    expect(map.getZoom()).toBe(limit);
  });

  it('a vertical-perspective map, which has no inner transforms, keeps to a new limit at once', () => {
    const map = mapIn('vertical-perspective');
    map.setMaxZoom(6);
    expect(map.getZoom()).toBe(6);
  });

  it('a zoom asked for after a new limit keeps to it', () => {
    const map = mapIn('globe');
    map.setMaxZoom(6);
    map.setZoom(9);
    expect(map.getZoom()).toBe(6);
  });
});

describe('FakeMap max bounds', () => {
  afterEach(resetEnvironment);

  it('sets, reports and clears max bounds, and keeps the centre inside them', () => {
    const map = new FakeMap();
    map.setCenter([20, 20]);

    map.setMaxBounds([[-10, 35], [5, 44]]);
    expect(map.getMaxBounds()).toEqual([[-10, 35], [5, 44]]);
    expect(map.getCenter()).toEqual({ lng: 5, lat: 35 });

    map.setMaxBounds(null);
    expect(map.getMaxBounds()).toBeNull();
    map.setCenter([20, 20]);
    expect(map.getCenter()).toEqual({ lng: 20, lat: 20 });
    expect(map.setMaxBounds).toHaveBeenCalledTimes(2);
  });

  it('takes the max bounds new Map(options) gives', () => {
    const map = new MapLibreMap({ container: document.createElement('div'), center: [20, 20], maxBounds: [[-10, 35], [5, 44]] });

    expect(map.getMaxBounds()).toEqual([[-10, 35], [5, 44]]);
    expect(map.getCenter()).toEqual({ lng: 5, lat: 35 });
    expect(map.setMaxBounds).not.toHaveBeenCalled();
  });
});

describe('FakeMap interaction', () => {
  afterEach(resetEnvironment);

  const HANDLERS = ['boxZoom', 'doubleClickZoom', 'touchPitch', 'dragRotate', 'dragPan', 'touchZoomRotate', 'scrollZoom', 'keyboard'] as const;

  it('has MapLibre’s interaction handlers, enabled, and cooperativeGestures disabled', () => {
    const map = new MapLibreMap({ container: document.createElement('div') });

    for (const name of HANDLERS) expect(map[name].isEnabled(), name).toBe(true);
    expect(map.cooperativeGestures.isEnabled()).toBe(false);
    expect(map.getCanvasContainer().classList.contains('maplibregl-interactive')).toBe(true);
    expect(map.getCanvas().getAttribute('tabindex')).toBe('0');
  });

  it('builds the same handlers disabled for interactive: false, as MapLibre does, with no grab cursor or tab stop', () => {
    const map = new MapLibreMap({ container: document.createElement('div'), interactive: false });

    for (const name of HANDLERS) {
      expect(map[name].isEnabled(), name).toBe(false);
      expect(map[name].enable, name).not.toHaveBeenCalled();
    }
    expect(map.getCanvasContainer().classList.contains('maplibregl-interactive')).toBe(false);
    expect(map.getCanvas().getAttribute('tabindex')).toBe('-1');
  });

  it('switches a handler with its enable and disable spies', () => {
    const map = new FakeMap();

    map.scrollZoom.disable();
    expect(map.scrollZoom.isEnabled()).toBe(false);
    map.scrollZoom.enable();
    expect(map.scrollZoom.isEnabled()).toBe(true);
    expect(map.scrollZoom.disable).toHaveBeenCalledTimes(1);
    expect(map.scrollZoom.enable).toHaveBeenCalledTimes(1);
  });

  it('puts its canvas in a canvas container inside the map container, before the control corners', () => {
    const container = document.createElement('div');
    const map = new FakeMap(container);

    expect(container.firstElementChild).toBe(map.getCanvasContainer());
    expect(map.getCanvasContainer().className).toContain('maplibregl-canvas-container');
    expect(map.getCanvas().parentElement).toBe(map.getCanvasContainer());
    expect(container.children[1].className).toBe('maplibregl-control-container');
  });
});

describe('FakeMap touch zoom and rotation (#193)', () => {
  let now = 0;
  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    resetEnvironment();
    vi.restoreAllMocks();
  });

  /** A touch event on the map's canvas, with `count` fingers on it, the first at `at` (client pixels), the others 50 pixels apart. */
  function touch(map: FakeMap, type: string, count: number, at: [number, number] = [100, 100]): void {
    const event = new Event(type, { bubbles: true });
    const canvas = map.getCanvas();
    const touches = Array.from({ length: count }, (_, i) => ({ target: canvas, identifier: i, clientX: at[0] + 50 * i, clientY: at[1] }));
    Object.defineProperty(event, 'touches', { value: touches });
    canvas.dispatchEvent(event);
  }

  /** A one-finger tap at `at`, from `now` to 100 ms later. */
  function tap(map: FakeMap, at: [number, number] = [100, 100]): void {
    touch(map, 'touchstart', 1, at);
    now += 100;
    touch(map, 'touchend', 0, at);
  }

  /** A pinch step: true when it zoomed the map. */
  function pinched(map: FakeMap): boolean {
    const zoom = map.zoom;
    map.userMove({ zoom: zoom + 1 }, { handler: 'touchZoomRotate' });
    return map.zoom === zoom + 1;
  }

  it('a touchZoomRotate gesture moves the map while two fingers are on it, and not without them', () => {
    const map = new FakeMap();
    const fired: string[] = [];
    for (const type of ['movestart', 'move', 'zoom', 'moveend']) map.on(type, () => fired.push(type));

    expect(pinched(map)).toBe(false);
    touch(map, 'touchstart', 1);
    expect(pinched(map)).toBe(false);
    expect(fired).toEqual([]);

    touch(map, 'touchstart', 2);
    map.userMove({ zoom: 7, bearing: 10 }, { handler: 'touchZoomRotate', ended: false });
    expect([map.zoom, map.bearing]).toEqual([7, 10]);
    expect(map.touchZoomRotate.isActive()).toBe(true);
    map.userMove({ zoom: 8 });
    expect(map.zoom).toBe(8);
    expect(fired).toEqual(['movestart', 'move', 'zoom', 'move', 'zoom', 'moveend']);

    touch(map, 'touchend', 1);
    expect(pinched(map)).toBe(false);
    touch(map, 'touchstart', 2);
    touch(map, 'touchcancel', 2);
    expect(pinched(map)).toBe(false);
  });

  it('counts only the fingers on the canvas container', () => {
    const map = new FakeMap();
    const outside = document.createElement('div');
    const event = new Event('touchstart', { bubbles: true });
    Object.defineProperty(event, 'touches', { value: [{ target: map.getCanvas() }, { target: outside }] });
    map.getCanvas().dispatchEvent(event);

    expect(pinched(map)).toBe(false);
  });

  it('keeps the two fingers through a camera method, as maplibre-gl 6.20 does', () => {
    const map = new FakeMap();
    touch(map, 'touchstart', 2);

    map.jumpTo({ center: [1, 1] });
    map.easeTo({ zoom: 6 });
    map.stop();

    expect(pinched(map)).toBe(true);
  });

  it('with useCameraStopOf5, forgets them on every camera method, as maplibre-gl 5 does, until two fingers are put down again', () => {
    const map = new FakeMap();
    useCameraStopOf5(map);
    map.animateFlights = true;
    const methods: [string, () => void][] = [
      ['jumpTo', () => map.jumpTo({ center: [1, 1] })],
      ['setCenter', () => map.setCenter([2, 2])],
      ['easeTo', () => map.easeTo({ zoom: 6 })],
      ['flyTo', () => map.flyTo({ zoom: 6, duration: 1000 })],
      ['stop', () => map.stop()]
    ];

    for (const [name, method] of methods) {
      touch(map, 'touchstart', 2);
      expect(pinched(map), name).toBe(true);
      method();
      expect(pinched(map), name).toBe(false);
      touch(map, 'touchend', 0);
    }
    map.stop();

    touch(map, 'touchstart', 2);
    map.jumpTo({ center: [1, 1] });
    touch(map, 'touchstart', 3);
    expect(pinched(map)).toBe(true);
  });

  it('zooms with the drag of a finger put down soon after a one-finger tap, and near it, until it is lifted', () => {
    const map = new FakeMap();
    tap(map);
    now += 400;
    touch(map, 'touchstart', 1, [110, 120]);

    map.userMove({ zoom: 6 }, { handler: 'touchZoomRotate', ended: false });
    touch(map, 'touchmove', 1, [110, 220]);
    map.userMove({ zoom: 7 });
    expect(map.zoom).toBe(7);

    touch(map, 'touchend', 0, [110, 220]);
    expect(pinched(map)).toBe(false);
  });

  it('takes no finger after a touch that was no tap, or one too late or too far from the tap', () => {
    const cases: [string, (map: FakeMap) => void, [number, number]][] = [
      ['a touch held too long', (map) => {
        touch(map, 'touchstart', 1);
        now += 501;
        touch(map, 'touchend', 0);
      }, [100, 100]],
      ['a touch that moved', (map) => {
        touch(map, 'touchstart', 1);
        touch(map, 'touchmove', 1, [131, 100]);
        touch(map, 'touchend', 0, [131, 100]);
      }, [100, 100]],
      ['two fingers', (map) => {
        touch(map, 'touchstart', 2);
        touch(map, 'touchend', 0);
      }, [100, 100]],
      ['a tap, then a finger too late', (map) => {
        tap(map);
        now += 500;
      }, [100, 100]],
      ['a tap, then a finger too far', (map) => tap(map), [130, 100]]
    ];

    for (const [name, before, at] of cases) {
      const map = new FakeMap();
      before(map);
      touch(map, 'touchstart', 1, at);
      expect(pinched(map), name).toBe(false);
    }
  });

  it('keeps the tap through a camera method, as maplibre-gl 6.20 does, and forgets it with useCameraStopOf5, as maplibre-gl 5 does', () => {
    const majors: [number, (map: FakeMap) => void][] = [
      [6, () => {}],
      [5, useCameraStopOf5]
    ];
    for (const [major, asMajor] of majors) {
      const map = new FakeMap();
      asMajor(map);
      tap(map);
      map.jumpTo({ center: [1, 1] });
      now += 100;
      touch(map, 'touchstart', 1);

      expect(pinched(map), `maplibre-gl ${major}`).toBe(major === 6);
    }
  });

  it('forgets the tap on a touchcancel', () => {
    const map = new FakeMap();
    tap(map);
    touch(map, 'touchcancel', 0);
    touch(map, 'touchstart', 1);

    expect(pinched(map)).toBe(false);
  });
});

describe('FakeMap attribution', () => {
  afterEach(resetEnvironment);

  const attributions = (map: FakeMap) => map.getContainer().querySelectorAll('.maplibregl-ctrl-attrib');

  it('new Map(options) adds an AttributionControl in the bottom-right corner, not through the addControl spy', () => {
    const map = new MapLibreMap({ container: document.createElement('div') });

    expect(attributions(map)).toHaveLength(1);
    expect(map.controlPositions['bottom-right'].contains(attributions(map)[0])).toBe(true);
    expect(map.addControl).not.toHaveBeenCalled();
  });

  it('new Map(options) adds none for attributionControl: false', () => {
    const map = new MapLibreMap({ container: document.createElement('div'), attributionControl: false });

    expect(attributions(map)).toHaveLength(0);
  });

  it('an AttributionControl is added to the bottom-right corner and removed like any control', () => {
    const map = new FakeMap();
    const control = new AttributionControl({ compact: false });

    map.addControl(control);
    expect(attributions(map)).toHaveLength(1);
    expect(control.options).toEqual({ compact: false });
    expect(AttributionControl.instances).toEqual([control]);

    map.removeControl(control);
    expect(attributions(map)).toHaveLength(0);
  });
});

describe('FakeMap removal', () => {
  afterEach(resetEnvironment);

  it('drops its sources and layers and fires remove when the map is removed', () => {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: null });
    map.addLayer({ id: 'l', type: 'circle', source: 's' });
    const fired: string[] = [];
    map.on('remove', () => fired.push(`remove with ${map.getLayersOrder().length} layers`));

    map.remove();

    expect(fired).toEqual(['remove with 0 layers']);
    expect(map.getSource('s')).toBeUndefined();
    expect(map.getLayer('l')).toBeUndefined();
  });

  it('keeps its terrain, as MapLibre does, and setTerrain throws from the remove event on, the style being gone', () => {
    const map = new FakeMap();
    map.addSource('dem', { type: 'raster-dem', tiles: [] });
    const terrain = { source: 'dem', exaggeration: 1 };
    map.setTerrain(terrain);
    let thrown: unknown;
    map.on('remove', () => {
      try {
        map.setTerrain(null);
      } catch (error) {
        thrown = error;
      }
    });

    map.remove();

    expect(map.getTerrain()).toBe(terrain);
    expect(thrown).toEqual(new TypeError(REMOVED_STYLE));
    expect(() => map.setTerrain(null)).toThrow(REMOVED_STYLE);
  });
});

describe('FakeMap controls', () => {
  afterEach(resetEnvironment);

  /** A control of the application's own: an element, and a record of its calls. */
  function ownControl(name: string) {
    const element = document.createElement('div');
    element.className = `maplibregl-ctrl ${name}`;
    const calls: string[] = [];
    return {
      element,
      calls,
      onAdd: () => {
        calls.push('onAdd');
        return element;
      },
      onRemove: () => {
        calls.push('onRemove');
        element.remove();
      }
    };
  }
  const names = (corner: HTMLElement) => Array.from(corner.children, (child) => child.className.split(' ')[1]);

  it('appends to a top corner and prepends to a bottom corner, so the first control added stays nearest the corner', () => {
    const map = new FakeMap();
    for (const name of ['a', 'b']) map.addControl(ownControl(name), 'top-left');
    for (const name of ['c', 'd']) map.addControl(ownControl(name), 'bottom-left');

    expect(names(map.controlPositions['top-left'])).toEqual(['a', 'b']);
    expect(names(map.controlPositions['bottom-left'])).toEqual(['d', 'c']);
  });

  it("puts a control without a position in its default corner, or top-right; hasControl follows add and remove", () => {
    const map = new FakeMap();
    const scale = new ScaleControl();
    const own = ownControl('own');

    map.addControl(scale);
    map.addControl(own);

    expect(map.controlPositions['bottom-left'].contains(scale.element)).toBe(true);
    expect(map.controlPositions['top-right'].contains(own.element)).toBe(true);
    expect(map.hasControl(scale)).toBe(true);

    map.removeControl(scale);

    expect(map.hasControl(scale)).toBe(false);
    expect(scale.element.isConnected).toBe(false);
    expect(map.hasControl(own)).toBe(true);
  });

  it("remove() calls every control's onRemove and forgets them; MapLibre's own controls throw from a second onRemove", () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const map = new FakeMap(container);
    const own = ownControl('own');
    const scale = new ScaleControl();
    const fullscreen = new FullscreenControl();
    [own, scale, fullscreen].forEach((control) => map.addControl(control));

    map.remove();

    expect(own.calls).toEqual(['onAdd', 'onRemove']);
    expect(map.hasControl(own)).toBe(false);
    expect(container.querySelector('.maplibregl-control-container')).toBeNull();
    expect(() => map.removeControl(scale)).toThrow(REMOVED_TWICE);
    expect(() => map.removeControl(fullscreen)).not.toThrow();
  });

  it('ScaleControl draws from its options on add and on every move, setUnit draws again, and it stops listening when removed', () => {
    const map = new FakeMap();
    const scale = new ScaleControl({ unit: 'imperial' });

    map.addControl(scale);
    expect(scale.options).toEqual({ maxWidth: 100, unit: 'imperial' });
    expect(scale.element.dataset.unit).toBe('imperial');

    scale.options.maxWidth = 150;
    map.emit('move');
    expect(scale.element.style.width).toBe('150px');

    scale.setUnit('nautical');
    expect(scale.element.dataset.unit).toBe('nautical');

    map.removeControl(scale);
    expect(map.listenerCount('move')).toBe(0);
  });

  it('NavigationControl builds the buttons its options ask for', () => {
    const both = new NavigationControl();
    const compassOnly = new NavigationControl({ showZoom: false });

    expect(both.element.querySelectorAll('button')).toHaveLength(3);
    expect(compassOnly.options).toMatchObject({ showCompass: true, showZoom: false, visualizePitch: false });
    expect(compassOnly.element.querySelector('.maplibregl-ctrl-compass')).not.toBeNull();
    expect(compassOnly.element.querySelector('.maplibregl-ctrl-zoom-in')).toBeNull();
  });

  describe('GeolocateControl', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('copies its options over the defaults, undefined values too, as MapLibre does', () => {
      const control = new GeolocateControl({ trackUserLocation: true, showUserLocation: undefined });

      expect(control.options).toMatchObject({ trackUserLocation: true, showAccuracyCircle: true, fitBoundsOptions: { maxZoom: 15 } });
      expect(control.options.showUserLocation).toBeUndefined();
    });

    it('is set up a moment after it is added: trigger() does nothing before', async () => {
      const map = new FakeMap();
      const control = new GeolocateControl({ trackUserLocation: true });
      map.addControl(control);

      expect(control.button.disabled).toBe(true);
      expect(control.trigger()).toBe(false);

      await settle();
      expect(control.button.disabled).toBe(false);
      expect(control.trigger()).toBe(true);
    });

    it('stays disabled where the browser does not let the page locate the user', async () => {
      GeolocateControl.supported = false;
      const map = new FakeMap();
      const control = new GeolocateControl({});
      map.addControl(control);

      await settle();

      expect(control.button.disabled).toBe(true);
      expect(control.trigger()).toBe(false);
    });

    it("moves through MapLibre's tracking states and fires its events", async () => {
      const map = new FakeMap();
      const control = new GeolocateControl({ trackUserLocation: true });
      map.addControl(control);
      await settle();
      const fired: string[] = [];
      for (const type of ['trackuserlocationstart', 'trackuserlocationend', 'userlocationfocus', 'userlocationlostfocus', 'geolocate']) {
        control.on(type, () => fired.push(`${type} ${control._watchState}`));
      }

      control.trigger();
      control.locate({ latitude: 1, longitude: 2 });
      map.emit('movestart', { geolocateSource: true });
      map.emit('movestart', {});
      control.locate({ latitude: 1, longitude: 3 });
      control.trigger();
      control.trigger();

      expect(fired).toEqual([
        'trackuserlocationstart WAITING_ACTIVE',
        'geolocate ACTIVE_LOCK',
        'trackuserlocationend BACKGROUND',
        'userlocationlostfocus BACKGROUND',
        'geolocate BACKGROUND',
        'trackuserlocationstart ACTIVE_LOCK',
        'userlocationfocus ACTIVE_LOCK',
        'trackuserlocationend OFF'
      ]);
    });

    it("carries a browser's position and error as maplibre-gl 5 copies them, and neither as 6 does (#91)", async () => {
      const map = new FakeMap();
      const control = new GeolocateControl({});
      map.addControl(control);
      await settle();
      const events: any[] = [];
      control.on('geolocate', (event) => events.push(event));
      control.on('error', (event) => events.push(event));

      control.locate({ latitude: 1, longitude: 2 }, 5);
      control.fail(1, 'User denied Geolocation');
      GeolocateControl.eventData = 'Object.entries';
      control.locate({ latitude: 1, longitude: 2 }, 5);
      control.fail(1, 'User denied Geolocation');

      const [position5, error5, position6, error6] = events;
      expect([position5.type, position5.coords.latitude, position5.coords.longitude, position5.timestamp]).toEqual(['geolocate', 1, 2, 5]);
      expect(Object.keys(position5.coords)).toEqual([]);
      expect([error5.type, error5.code, error5.message]).toEqual(['error', 1, 'User denied Geolocation']);
      expect(position6).toEqual({ type: 'geolocate' });
      expect(error6).toEqual({ type: 'error' });
    });

    it('hands positions and errors to its private _onSuccess and _onError, and fires outofmaxbounds outside the max bounds', async () => {
      const map = new FakeMap();
      const control = new GeolocateControl({});
      map.addControl(control);
      await settle();
      const fired: string[] = [];
      for (const type of ['geolocate', 'outofmaxbounds', 'error']) control.on(type, () => fired.push(type));
      const onSuccess = vi.spyOn(control, '_onSuccess');
      const onError = vi.spyOn(control, '_onError');

      map.setMaxBounds([[0, 0], [10, 10]]);
      control.locate({ latitude: 1, longitude: 2 });
      control.locate({ latitude: 20, longitude: 2 });
      control.fail(2, 'Position unavailable');

      expect(fired).toEqual(['geolocate', 'outofmaxbounds', 'error']);
      expect(onSuccess).toHaveBeenCalledTimes(2);
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it('without privateCallbacks has no _onSuccess and _onError, and handles positions all the same', async () => {
      GeolocateControl.privateCallbacks = false;
      const map = new FakeMap();
      const control = new GeolocateControl({});
      map.addControl(control);
      await settle();
      const fired: string[] = [];
      control.on('geolocate', () => fired.push('geolocate'));

      control.locate({ latitude: 1, longitude: 2 });

      expect([control._onSuccess, control._onError]).toEqual([undefined, undefined]);
      expect(fired).toEqual(['geolocate']);
    });

    it('stops listening to the map when removed', async () => {
      const map = new FakeMap();
      const control = new GeolocateControl({ trackUserLocation: true });
      map.addControl(control);
      await settle();

      map.removeControl(control);

      expect(map.listenerKeys()).toEqual([]);
    });

    it('places the accuracy circle with the dot whatever showAccuracyCircle, and leaves it on the map when that is false, as MapLibre does', async () => {
      const map = new FakeMap();
      const withCircle = new GeolocateControl({ showAccuracyCircle: true });
      const withoutCircle = new GeolocateControl({ showAccuracyCircle: false });
      map.addControl(withCircle);
      map.addControl(withoutCircle);
      await settle();

      withCircle.locate({ latitude: 1, longitude: 2 });
      withoutCircle.locate({ latitude: 1, longitude: 2 });
      expect(withoutCircle._accuracyCircleMarker?.map).toBe(map);
      expect(withoutCircle._accuracyCircleMarker?.lngLat).toEqual([2, 1]);

      map.removeControl(withCircle);
      map.removeControl(withoutCircle);

      expect(withCircle._accuracyCircleMarker?.map).toBeUndefined();
      expect(withCircle._userLocationDotMarker?.map).toBeUndefined();
      expect(withoutCircle._userLocationDotMarker?.map).toBeUndefined();
      expect(withoutCircle._accuracyCircleMarker?.map).toBe(map);
    });

    it('creates no markers without showUserLocation', async () => {
      const map = new FakeMap();
      const control = new GeolocateControl({ showUserLocation: false });
      map.addControl(control);
      await settle();

      expect(control._userLocationDotMarker).toBeUndefined();
      expect(control._accuracyCircleMarker).toBeUndefined();
    });
  });
});

describe('FakeMap sources', () => {
  afterEach(resetEnvironment);

  function recordSourceData(map: FakeMap): any[] {
    const events: any[] = [];
    map.on('sourcedata', (e: any) => events.push({ ...e, present: !!map.getSource(e.sourceId) }));
    return events;
  }

  it('fires sourcedata when a source is added', () => {
    const map = new FakeMap();
    const events = recordSourceData(map);

    map.addSource('s', { type: 'geojson', data: null });

    expect(events).toEqual([
      {
        type: 'sourcedata',
        dataType: 'source',
        sourceDataType: 'metadata',
        sourceId: 's',
        isSourceLoaded: true,
        source: { type: 'geojson', data: null },
        present: true
      }
    ]);
  });

  it('reports the source as not loaded while tiles load', () => {
    const map = new FakeMap();
    const events = recordSourceData(map);
    map.setTilesLoading(true);

    map.addSource('s', { type: 'geojson', data: null });

    expect(events[0].isSourceLoaded).toBe(false);
  });

  it('says whether the tiles of a source have loaded (isSourceLoaded), and fires an error for a source not there, as maplibre-gl 5.24.1 and 6.20.0 do', () => {
    const map = new FakeMap();
    const errors: string[] = [];
    map.on('error', (e: { error: Error }) => errors.push(e.error.message));
    map.addSource('s', { type: 'geojson', data: null });

    expect(map.isSourceLoaded('s')).toBe(true);
    map.setTilesLoading(true);
    expect(map.isSourceLoaded('s')).toBe(false);
    // Its worker is another matter: the source's own loaded().
    expect(map.getSource('s').loaded()).toBe(true);

    expect(map.isSourceLoaded('missing')).toBeUndefined();
    expect(errors).toEqual(["There is no tile manager with ID 'missing'"]);
  });

  it('fires sourcedata, as MapLibre does, once a source has been removed', () => {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: null });
    const events = recordSourceData(map);

    map.removeSource('s');

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ sourceId: 's', sourceDataType: 'metadata', present: false });
  });

  it('fires no sourcedata when the removal is refused', () => {
    const map = new FakeMap();
    map.on('error', () => {});
    map.addSource('s', { type: 'geojson', data: null });
    map.addLayer({ id: 'l', type: 'circle', source: 's' });
    const events = recordSourceData(map);

    map.removeSource('s');

    expect(events).toEqual([]);
  });

  it('gives a geojson source setData, updateData and setClusterOptions', async () => {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: null, cluster: false });
    const source = map.getSource('s');
    const data = { type: 'FeatureCollection', features: [] };

    await source.setData(data);
    await source.setClusterOptions({ cluster: true, clusterRadius: 30 });

    expect(source.setData).toHaveBeenCalledWith(data);
    expect(source.updateData).toBeTypeOf('function');
    expect(source.setTiles).toBeUndefined();
    expect(source.data).toEqual(data);
    expect(map.getStyle()!.sources!.s).toEqual({ type: 'geojson', data, cluster: true, clusterRadius: 30 });
  });

  it.each(['vector', 'raster', 'raster-dem'])('gives a %s source setTiles and setUrl', (type) => {
    const map = new FakeMap();
    map.addSource('s', { type, url: 'a.json' });
    const source = map.getSource('s');

    expect(source.setUrl('b.json')).toBe(source);
    expect(source.setTiles(['https://t/{z}/{x}/{y}'])).toBe(source);

    expect(source.setData).toBeUndefined();
    expect(source.url).toBe('b.json');
    expect(map.getStyle()!.sources!.s).toEqual({ type, url: 'b.json', tiles: ['https://t/{z}/{x}/{y}'] });
  });

  it('gives an image source updateImage and setCoordinates', () => {
    const map = new FakeMap();
    const corners = [[0, 1], [1, 1], [1, 0], [0, 0]];
    const moved = [[0, 2], [2, 2], [2, 0], [0, 0]];
    map.addSource('s', { type: 'image', url: 'a.png', coordinates: corners });
    const source = map.getSource('s');

    expect(source.updateImage({ url: 'b.png' })).toBe(source);
    expect(map.getStyle()!.sources!.s).toEqual({ type: 'image', url: 'b.png', coordinates: corners });

    source.updateImage({ url: 'c.png', coordinates: moved });
    expect(map.getStyle()!.sources!.s).toEqual({ type: 'image', url: 'c.png', coordinates: moved });

    expect(source.setCoordinates(corners)).toBe(source);
    expect(source.coordinates).toEqual(corners);
    expect(source.setData).toBeUndefined();
  });

  it('gives a video source setCoordinates and playback controls', () => {
    const map = new FakeMap();
    const corners = [[0, 1], [1, 1], [1, 0], [0, 0]];
    map.addSource('s', { type: 'video', urls: ['a.mp4'], coordinates: corners });
    const source = map.getSource('s');

    source.setCoordinates([[0, 2], [2, 2], [2, 0], [0, 0]]);
    source.play();
    source.pause();
    source.seek(3);

    expect(source.setCoordinates).toHaveBeenCalledTimes(1);
    expect(source.play).toHaveBeenCalledTimes(1);
    expect(source.pause).toHaveBeenCalledTimes(1);
    expect(source.seek).toHaveBeenCalledWith(3);
    expect(source.getVideo()).toBeInstanceOf(HTMLVideoElement);
    expect(source.setTiles).toBeUndefined();
    expect(map.getStyle()!.sources!.s.coordinates).toEqual([[0, 2], [2, 2], [2, 0], [0, 0]]);
  });
});

// The geojson source's `updateData` changes its data as MapLibre changes
// the data it keeps (#137): checked against MapLibre's own functions, which
// the installed maplibre-gl ships (`src/source/geojson_source_diff.ts`).
describe('FakeMap geojson updateData', () => {
  afterEach(resetEnvironment);

  const point = (x: number) => ({ type: 'Point', coordinates: [x, 0] });
  const feature = (id: unknown, x: number, properties: Record<string, unknown> = {}) => ({
    type: 'Feature',
    ...(id === undefined ? {} : { id }),
    geometry: point(x),
    properties
  });
  const DATA = {
    type: 'FeatureCollection',
    features: [feature(1, 1, { a: 1, b: 2 }), feature('two', 2, { a: 1 }), feature(3, 3)]
  };

  it.each([
    ['removes, then adds, then updates', { remove: [3], add: [feature(4, 4)], update: [{ id: 'two', newGeometry: point(9) }] }],
    ['replaces a feature added with an id that is there', { add: [feature(1, 7, { c: 3 })] }],
    [
      'removes, adds and changes properties',
      { update: [{ id: 1, removeProperties: ['b'], addOrUpdateProperties: [{ key: 'a', value: 5 }, { key: 'z', value: null }] }] }
    ],
    ['removes all properties', { update: [{ id: 1, removeAllProperties: true }] }],
    ['ignores an update of an id that is not there, or one that changes nothing', { update: [{ id: 99, newGeometry: point(9) }, { id: 1 }] }],
    ['removes everything, then adds', { removeAll: true, add: [feature(5, 5)] }]
  ])("%s, as MapLibre's applySourceDiff does", async (_what, diff) => {
    const { applySourceDiff, toUpdateable } = await import('../node_modules/maplibre-gl/src/source/geojson_source_diff.ts');
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: DATA });
    const expected = toUpdateable(JSON.parse(JSON.stringify(DATA)))!;
    applySourceDiff(expected, JSON.parse(JSON.stringify(diff)));

    const source = map.getSource('s');
    await source.updateData(diff);

    expect(source.data).toEqual({ type: 'FeatureCollection', features: [...expected.values()] });
    expect(source.serialize().data).toEqual(source.data);
  });

  it('finds the features by the property promoteId names', () => {
    const map = new FakeMap();
    map.addSource('s', {
      type: 'geojson',
      promoteId: 'uuid',
      data: { type: 'FeatureCollection', features: [feature(undefined, 1, { uuid: 'a' }), feature(undefined, 2, { uuid: 'b' })] }
    });

    map.getSource('s').updateData({ remove: ['a'], update: [{ id: 'b', newGeometry: point(5) }] });

    expect(map.getSource('s').data.features).toEqual([feature(undefined, 5, { uuid: 'b' })]);
  });

  it("refuses data without an id on every feature, MapLibre's error, which it fires as an error event", () => {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: { type: 'FeatureCollection', features: [feature(undefined, 1)] } });

    expect(() => map.getSource('s').updateData({ remove: [1] })).toThrow(
      'GeoJSONSource "s": GeoJSON data is not compatible with updateData'
    );
  });

  it('is loaded unless the test says its worker is busy', () => {
    const map = new FakeMap();
    map.addSource('s', { type: 'geojson', data: DATA });
    const source = map.getSource('s');

    expect(source.loaded()).toBe(true);
    source.workerBusy = true;
    expect(source.loaded()).toBe(false);
  });

  /*
   * A worker that answers when the test says (`holdWorker`, `answerWorker`),
   * as maplibre-gl 6.20.0 takes its result (`GeoJSONSource._onWorkerUpdateResult`):
   * the source, idle again, fires `metadata`, then `content`, on which its
   * tiles are marked to reload, then a tile's event. What the tiles draw is
   * `drawn`: a write sent during the `metadata` event of the write before it
   * reaches the worker before that write's tiles are marked, and the map
   * keeps drawing the earlier write, as maplibre-gl 6.20.0 did in a browser.
   */
  describe('a worker that answers when the test says', () => {
    const at = (x: number) => ({ type: 'FeatureCollection', features: [feature(1, x)] });

    function holding() {
      const map = new FakeMap();
      map.addSource('s', { type: 'geojson', data: at(0) });
      map.holdWorker('s');
      const source = map.getSource('s');
      const events: [string, boolean][] = [];
      map.on('sourcedata', (e: any) => events.push([e.sourceDataType ?? (e.tile ? 'tile' : '-'), source.loaded()]));
      return { map, source, events };
    }

    it('without it, the map draws each write at once', () => {
      const map = new FakeMap();
      map.addSource('s', { type: 'geojson', data: at(0) });

      map.getSource('s').setData(at(3));

      expect(map.getSource('s').drawn).toEqual(at(3));
    });

    it('holds each write, busy, until answered: idle at metadata, then content, then a tile; the tiles draw it', () => {
      const { map, source, events } = holding();

      source.setData(at(1));
      expect(source.loaded()).toBe(false);
      expect(source.drawn).toEqual(at(0));

      map.answerWorker('s');

      expect(events).toEqual([['metadata', true], ['content', true], ['tile', true]]);
      expect(source.drawn).toEqual(at(1));
      expect(source.writtenInMetadata).toBe(0);
      expect(() => map.answerWorker('s')).toThrow('FakeMap: no write of "s" waits for its worker');
    });

    it('a write sent during metadata is held, and never drawn: the map keeps drawing the write before it', () => {
      const { map, source } = holding();
      source.setData(at(1));
      const once = (e: any) => {
        if (e.sourceDataType !== 'metadata') return;
        map.off('sourcedata', once);
        source.updateData({ update: [{ id: 1, newGeometry: { type: 'Point', coordinates: [2, 0] }, addOrUpdateProperties: [] }] });
      };
      map.on('sourcedata', once);

      map.answerWorker('s');
      expect(source.loaded()).toBe(false);
      map.answerWorker('s');

      expect(source.data).toEqual(at(2));
      expect(source.drawn).toEqual(at(1));
      expect(source.writtenInMetadata).toBe(1);
    });

    it('a write sent during content is drawn once answered', () => {
      const { map, source } = holding();
      source.setData(at(1));
      const once = (e: any) => {
        if (e.sourceDataType !== 'content') return;
        map.off('sourcedata', once);
        source.setData(at(2));
      };
      map.on('sourcedata', once);

      map.answerWorker('s');
      map.answerWorker('s');

      expect(source.drawn).toEqual(at(2));
      expect(source.writtenInMetadata).toBe(0);
    });
  });
});

// MapLibre keeps feature state with the source: in the `TileManager` the
// style creates for it when it is added (maplibre-gl 6.5.0
// `tile/tile_manager.ts`), which `Style.removeSource` deletes.
describe('FakeMap feature state', () => {
  afterEach(resetEnvironment);

  const POINTS = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };

  it('keeps the state of each feature, merging what is set, as MapLibre does', () => {
    const map = new FakeMap();
    map.addSource('s', POINTS);

    map.setFeatureState({ source: 's', id: 1 }, { selected: true });
    map.setFeatureState({ source: 's', id: 1 }, { hover: true });

    expect(map.getFeatureState({ source: 's', id: 1 })).toEqual({ selected: true, hover: true });
    expect(map.getFeatureState({ source: 's', id: 2 })).toEqual({});
  });

  it('keeps it through new data, and loses it with the source', () => {
    const map = new FakeMap();
    map.addSource('s', POINTS);
    map.setFeatureState({ source: 's', id: 1 }, { selected: true });

    map.getSource('s').setData({ type: 'FeatureCollection', features: [] });
    expect(map.getFeatureState({ source: 's', id: 1 })).toEqual({ selected: true });

    map.removeSource('s');
    map.addSource('s', POINTS);
    expect(map.getFeatureState({ source: 's', id: 1 })).toEqual({});
  });

  it('keeps it through a diff for a source the new style has unchanged, not through a rebuild', () => {
    const style = (sources: Record<string, unknown>): StyleSpec => ({ version: 8, sources, layers: [] });
    const map = new FakeMap(undefined, { loaded: false });
    map.finishStyleLoad(style({ kept: POINTS, dropped: POINTS }));
    map.setFeatureState({ source: 'kept', id: 1 }, { selected: true });
    map.setFeatureState({ source: 'dropped', id: 1 }, { selected: true });

    map.setStyle(style({ kept: POINTS }));
    expect(map.getFeatureState({ source: 'kept', id: 1 })).toEqual({ selected: true });

    map.setStyle(style({ kept: POINTS }), { diff: false });
    map.finishStyleLoad();
    expect(map.getFeatureState({ source: 'kept', id: 1 })).toEqual({});
  });

  it('refuses what MapLibre refuses, with its error events', () => {
    const map = new FakeMap();
    map.addSource('s', POINTS);
    map.addSource('tiles', { type: 'vector', url: 'tiles.json' });
    const errors: string[] = [];
    map.on('error', (e: any) => errors.push(e.error.message));

    map.setFeatureState({ source: 'missing', id: 1 }, { selected: true });
    map.setFeatureState({ source: 's', id: undefined as never }, { selected: true });
    map.setFeatureState({ source: 's', sourceLayer: 'points', id: 1 }, { selected: true });
    map.setFeatureState({ source: 'tiles', id: 1 }, { selected: true });
    expect(map.getFeatureState({ source: 'missing', id: 1 })).toBeUndefined();

    expect(errors).toEqual([
      "The source 'missing' does not exist in the map's style.",
      'The feature id parameter must be provided.',
      'GeoJSON sources cannot have a sourceLayer parameter.',
      'The sourceLayer parameter must be provided for vector source types.',
      "The source 'missing' does not exist in the map's style."
    ]);
  });

  // MapLibre keys the state by `String(id)` (`SourceFeatureState`), so a
  // number and its string are one feature.
  it('keys the state by the id as a string, as MapLibre does', () => {
    const map = new FakeMap();
    map.addSource('s', POINTS);

    map.setFeatureState({ source: 's', id: '21' }, { selected: true });
    map.setFeatureState({ source: 's', id: 21 }, { alert: true });

    expect(map.getFeatureState({ source: 's', id: 21 })).toEqual({ selected: true, alert: true });
    expect(map.getFeatureState({ source: 's', id: '21' })).toEqual({ selected: true, alert: true });
  });

  it('removes one key of a feature, all of a feature, or all of a source, as MapLibre does', () => {
    const map = new FakeMap();
    map.addSource('s', POINTS);
    map.addSource('t', POINTS);
    for (const id of [1, 2]) map.setFeatureState({ source: 's', id }, { selected: true, hover: true });
    map.setFeatureState({ source: 't', id: 1 }, { selected: true });

    map.removeFeatureState({ source: 's', id: 1 }, 'hover');
    expect(map.getFeatureState({ source: 's', id: 1 })).toEqual({ selected: true });

    map.removeFeatureState({ source: 's', id: '1' });
    expect(map.getFeatureState({ source: 's', id: 1 })).toEqual({});
    expect(map.getFeatureState({ source: 's', id: 2 })).toEqual({ selected: true, hover: true });

    map.removeFeatureState({ source: 's' });
    expect(map.getFeatureState({ source: 's', id: 2 })).toEqual({});
    expect(map.getFeatureState({ source: 't', id: 1 })).toEqual({ selected: true });
  });

  // maplibre-gl 5 (5.15.0 and 5.24.1, `SourceFeatureState.coalesceChanges`,
  // `src/source/source_state.ts`) deletes the removed key from the feature's
  // state object on the next frame, and throws there, on every frame after,
  // for a feature that has no state on that source: the map freezes. The
  // mock throws at the call, and records it, so that `resetMocks` fails the
  // test even when the library caught it.
  it('throws, as maplibre-gl 5 does on its next frames, for a key removed from a feature with no state on that source', () => {
    const map = new FakeMap();
    map.addSource('s', POINTS);
    map.setFeatureState({ source: 's', id: 1 }, { selected: true });

    expect(() => map.removeFeatureState({ source: 's', id: 2 }, 'selected')).toThrow(
      'Cannot convert undefined or null to object'
    );
    expect(() => resetMocks()).toThrow(/removeFeatureState.*"selected".*feature "2".*no state/);
    resetMocks();
  });

  it('keeps a feature whose state was removed, as MapLibre keeps its empty state: a key removed after does not throw', () => {
    const map = new FakeMap();
    map.addSource('s', POINTS);
    map.addSource('tiles', { type: 'vector', url: 'tiles.json' });
    map.setFeatureState({ source: 's', id: 1 }, { selected: true });
    map.setFeatureState({ source: 'tiles', sourceLayer: 'roads', id: 7 }, { selected: true });

    map.removeFeatureState({ source: 's', id: 1 });
    map.removeFeatureState({ source: 'tiles', sourceLayer: 'roads' });

    expect(() => map.removeFeatureState({ source: 's', id: 1 }, 'selected')).not.toThrow();
    expect(() => map.removeFeatureState({ source: 'tiles', sourceLayer: 'roads', id: 7 }, 'selected')).not.toThrow();
    // A source added again starts without any.
    map.removeSource('s');
    map.addSource('s', POINTS);
    expect(() => map.removeFeatureState({ source: 's', id: 1 }, 'selected')).toThrow();
    expect(() => resetMocks()).toThrow(/feature "1"/);
  });

  it('removes by source layer on a vector source, and refuses what MapLibre refuses, with its error events', () => {
    const map = new FakeMap();
    map.addSource('s', POINTS);
    map.addSource('tiles', { type: 'vector', url: 'tiles.json' });
    map.setFeatureState({ source: 'tiles', sourceLayer: 'roads', id: 1 }, { selected: true });
    map.setFeatureState({ source: 'tiles', sourceLayer: 'water', id: 1 }, { selected: true });
    const errors: string[] = [];
    map.on('error', (e: any) => errors.push(e.error.message));

    map.removeFeatureState({ source: 'tiles', sourceLayer: 'roads' });
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'roads', id: 1 })).toEqual({});
    expect(map.getFeatureState({ source: 'tiles', sourceLayer: 'water', id: 1 })).toEqual({ selected: true });

    map.removeFeatureState({ source: 'missing', id: 1 });
    map.removeFeatureState({ source: 'tiles', id: 1 });
    map.removeFeatureState({ source: 's' }, 'selected');
    expect(errors).toEqual([
      "The source 'missing' does not exist in the map's style.",
      'The sourceLayer parameter must be provided for vector source types.',
      'A feature id is required to remove its specific state property.'
    ]);
  });
});

// MapLibre answers the cluster methods of a GeoJSON source from its worker,
// with a promise (maplibre-gl 6.5.0 and 5.15.0
// `src/source/geojson_source.ts`): from @maplibre/geojson-vt's
// `ClusterTileIndex` (6.1.1 in 6.5.0; 5.24.1 clusters with it too), or
// from supercluster 8.0.1 in older 5 releases such as 5.15.0 (#178).
describe('FakeMap cluster methods (#178)', () => {
  afterEach(resetEnvironment);

  const feature = (id: unknown, lng: number, properties: Record<string, unknown> | null = {}) => ({
    type: 'Feature',
    ...(id === undefined ? {} : { id }),
    geometry: { type: 'Point', coordinates: [lng, 40.4, 650] },
    properties
  });
  const DATA = {
    type: 'FeatureCollection',
    features: [feature(1, -3.7, { code: 'A' }), feature('two', -3.6, { code: 'B' }), feature(3, -3.5, { code: 'C' })]
  };

  /** A map with the clustered source `s`, of `DATA`, and the cluster 101 of its three points; with `spec` over it. */
  function clustered(spec: Record<string, unknown> = {}, of5 = false): FakeMap {
    const map = new FakeMap();
    if (of5) useClustersOf5(map);
    map.addSource('s', { type: 'geojson', cluster: true, data: DATA, ...spec });
    map.defineCluster('s', 101, { position: [-3.6, 40.4], expansionZoom: 7, leaves: [0, 1, 2], children: [0, { cluster: 102 }] });
    map.defineCluster('s', 102, { position: [-3.55, 40.4], expansionZoom: 8, leaves: [1, 2] });
    return map;
  }

  /** What `promise` settles with: `['resolved', value]` or `['rejected', error]`. */
  const settled = (promise: Promise<unknown>) =>
    promise.then(
      (value) => ['resolved', value],
      (error) => ['rejected', error]
    );

  describe('querySourceFeatures (#194)', () => {
    it("gives the data's features, then each cluster, with its clusterProperties results under the four MapLibre gives", () => {
      const map = clustered();
      map.defineCluster('s', 103, { position: [-3.5, 40.4], expansionZoom: 9, leaves: [2], properties: { alarm: 1, point_count: 99 } });

      const features = map.querySourceFeatures('s');

      expect(features.slice(0, 3)).toEqual(DATA.features);
      expect(features.slice(3).map((f: any) => [f.id, f.properties, f.geometry.coordinates])).toEqual([
        [101, { cluster: true, cluster_id: 101, point_count: 3, point_count_abbreviated: 3 }, [-3.6, 40.4]],
        [102, { cluster: true, cluster_id: 102, point_count: 2, point_count_abbreviated: 2 }, [-3.55, 40.4]],
        [103, { alarm: 1, cluster: true, cluster_id: 103, point_count: 1, point_count_abbreviated: 1 }, [-3.5, 40.4]]
      ]);
    });

    it('gives a cluster once per tile that holds it, the data alone on a source that does not cluster, and none for a source not on the map', () => {
      const map = clustered();
      map.getSource('s').tileCopies = 2;

      expect(map.querySourceFeatures('s').filter((f: any) => f.properties.cluster_id === 101)).toHaveLength(2);
      map.getSource('s').setClusterOptions({ cluster: false });
      expect(map.querySourceFeatures('s')).toHaveLength(3);
      expect(map.querySourceFeatures('nowhere')).toEqual([]);
    });
  });

  describe('as maplibre-gl 6.5.0 answers them', () => {
    it('return promises', () => {
      const source = clustered().getSource('s');

      expect(source.getClusterExpansionZoom(101)).toBeInstanceOf(Promise);
      expect(source.getClusterLeaves(101, 10, 0)).toBeInstanceOf(Promise);
      expect(source.getClusterChildren(101)).toBeInstanceOf(Promise);
    });

    it('gives the expansion zoom of a cluster', async () => {
      await expect(clustered().getSource('s').getClusterExpansionZoom(101)).resolves.toBe(7);
    });

    it('gives the leaves remade from its index: Point geometry through its projection, the properties, the id as MapLibre takes it', async () => {
      const leaves = await clustered().getSource('s').getClusterLeaves(101, 10, 0);

      expect(leaves.map((leaf: any) => leaf.id)).toEqual([1, 'two', 3]);
      expect(leaves[0]).toEqual({
        type: 'Feature',
        id: 1,
        properties: { code: 'A' },
        // `unprojectX(projectX(lng))`, `unprojectY(projectY(lat))`, and no altitude.
        geometry: { type: 'Point', coordinates: [expect.closeTo(-3.7, 10), expect.closeTo(40.4, 10)] }
      });
      expect(leaves[0].geometry.coordinates).toHaveLength(2);
    });

    it('gives a leaf the promoteId property as its id, and with generateId its place in the data', async () => {
      const promoted = await clustered({ promoteId: 'code' }).getSource('s').getClusterLeaves(101, 10, 0);
      const numbered = await clustered({ generateId: true }).getSource('s').getClusterLeaves(101, 10, 0);

      expect(promoted.map((leaf: any) => leaf.id)).toEqual(['A', 'B', 'C']);
      expect(numbered.map((leaf: any) => leaf.id)).toEqual([0, 1, 2]);
    });

    it('takes limit and offset as `limit || 10` and `offset || 0`', async () => {
      const source = clustered().getSource('s');
      const ids = async (limit: number, offset: number) =>
        (await source.getClusterLeaves(101, limit, offset)).map((leaf: any) => leaf.id);

      expect(await ids(2, 0)).toEqual([1, 'two']);
      expect(await ids(2, 1)).toEqual(['two', 3]);
      expect(await ids(0, 0)).toEqual([1, 'two', 3]);
      expect(await ids(10, 5)).toEqual([]);
    });

    it('gives the children: points as leaves, clusters as cluster features', async () => {
      const children = await clustered().getSource('s').getClusterChildren(101);

      expect(children.map((child: any) => child.id)).toEqual([1, 102]);
      expect(children[1]).toEqual({
        type: 'Feature',
        id: 102,
        properties: { cluster: true, cluster_id: 102, point_count: 2, point_count_abbreviated: 2 },
        geometry: { type: 'Point', coordinates: [-3.55, 40.4] }
      });
    });

    it('for an id it has no cluster of: a zoom worked out from the id, and no leaves or children', async () => {
      const source = clustered().getSource('s');

      // `(clusterId - points.length) % 32`, with three points.
      await expect(source.getClusterExpansionZoom(40)).resolves.toBe(5);
      expect(await settled(source.getClusterLeaves(40, 10, 0))).toEqual([
        'rejected',
        new Error('No cluster with the specified id: 40')
      ]);
      expect(await settled(source.getClusterChildren(40))).toEqual([
        'rejected',
        new Error('No cluster with the specified id: 40')
      ]);
    });

    it('on a source that does not cluster: null', async () => {
      const map = new FakeMap();
      map.addSource('s', { type: 'geojson', data: DATA });
      const source = map.getSource('s');

      await expect(source.getClusterExpansionZoom(101)).resolves.toBeNull();
      await expect(source.getClusterLeaves(101, 10, 0)).resolves.toBeNull();
      await expect(source.getClusterChildren(101)).resolves.toBeNull();
    });
  });

  describe('as maplibre-gl 5.15.0 answers them (useClustersOf5)', () => {
    it('gives the leaves as the data has them, the id its own whatever promoteId says', async () => {
      const leaves = await clustered({ promoteId: 'code' }, true).getSource('s').getClusterLeaves(101, 2, 1);

      expect(leaves).toEqual([DATA.features[1], DATA.features[2]]);
      expect(leaves[0]).not.toBe(DATA.features[1]);
    });

    it('gives the expansion zoom of a cluster', async () => {
      await expect(clustered({}, true).getSource('s').getClusterExpansionZoom(101)).resolves.toBe(7);
    });

    it('for an id it has no cluster of: an error from each', async () => {
      const source = clustered({}, true).getSource('s');
      const error = new Error('No cluster with the specified id.');

      expect(await settled(source.getClusterExpansionZoom(40))).toEqual(['rejected', error]);
      expect(await settled(source.getClusterLeaves(40, 10, 0))).toEqual(['rejected', error]);
      expect(await settled(source.getClusterChildren(40))).toEqual(['rejected', error]);
    });

    it('on a source that does not cluster: a TypeError, its index having no cluster methods', async () => {
      const map = new FakeMap();
      useClustersOf5(map);
      map.addSource('s', { type: 'geojson', data: DATA });

      const [outcome, error] = await settled(map.getSource('s').getClusterLeaves(101, 10, 0));
      expect(outcome).toBe('rejected');
      expect(error).toBeInstanceOf(TypeError);
    });
  });

  describe('on both', () => {
    it.each([
      ['new data', (map: FakeMap) => map.getSource('s').setData(DATA)],
      ['part of the data', (map: FakeMap) => map.getSource('s').updateData({ remove: [3] })],
      ['new cluster options', (map: FakeMap) => map.getSource('s').setClusterOptions({ clusterRadius: 20 })]
    ])('%s clusters the points again: the clusters defined are gone', async (_what, change) => {
      const map = clustered();
      change(map);

      expect(await settled(map.getSource('s').getClusterLeaves(101, 10, 0))).toEqual([
        'rejected',
        new Error('No cluster with the specified id: 101')
      ]);
    });

    it('a source object no longer on the map asks the worker source of its id: the new one, or none', async () => {
      const map = clustered();
      const old = map.getSource('s');
      map.removeSource('s');

      const [outcome, error] = await settled(old.getClusterLeaves(101, 10, 0));
      expect(outcome).toBe('rejected');
      expect(error).toBeInstanceOf(TypeError);

      map.addSource('s', { type: 'geojson', cluster: true, data: DATA });
      map.defineCluster('s', 101, { position: [0, 0], expansionZoom: 3, leaves: [2] });
      expect((await old.getClusterLeaves(101, 10, 0)).map((leaf: any) => leaf.id)).toEqual([3]);
    });

    it('draws a cluster as a query reports it, its id its cluster_id, with or without promoteId', () => {
      for (const spec of [{}, { promoteId: 'code' }]) {
        const map = clustered(spec);
        map.addLayer({ id: 'l', type: 'circle', source: 's' });
        map.drawFeatures('l', [map.clusterFeature('s', 101)]);

        expect(map.queryRenderedFeatures([0, 0], { layers: ['l'] })).toEqual([
          {
            type: 'Feature',
            id: 101,
            properties: { cluster: true, cluster_id: 101, point_count: 3, point_count_abbreviated: 3 },
            geometry: { type: 'Point', coordinates: [-3.6, 40.4] }
          }
        ]);
        resetEnvironment();
      }
    });

    it('abbreviates a large point count as MapLibre does', () => {
      const map = new FakeMap();
      map.addSource('s', { type: 'geojson', cluster: true, data: DATA });
      const counts = [999, 1250, 12_600].map((count) => {
        map.defineCluster('s', count, { position: [0, 0], expansionZoom: 1, leaves: Array.from({ length: count }, () => 0) });
        return map.clusterFeature('s', count).properties.point_count_abbreviated;
      });

      expect(counts).toEqual([999, '1.3k', '13k']);
    });
  });
});

describe('Marker popups', () => {
  afterEach(resetEnvironment);

  it('give a popup without an offset option the default marker\'s offset, as MapLibre does (#35)', () => {
    const popup = new Popup({ closeButton: true });
    new Marker().setPopup(popup);

    expect(popup.options.offset).toEqual(MARKER_POPUP_OFFSET);
  });

  it('leave the offset of a popup created with one, even an undefined one', () => {
    const given = new Popup({ offset: 10 });
    const undefinedOffset = new Popup({ offset: undefined });
    new Marker().setPopup(given);
    new Marker().setPopup(undefinedOffset);

    expect(given.options.offset).toBe(10);
    expect(undefinedOffset.options.offset).toBeUndefined();
  });

  it('give a popup of a marker with its own element the marker\'s offset', () => {
    const popup = new Popup();
    new Marker({ element: document.createElement('div'), offset: [1, 2] }).setPopup(popup);

    expect(popup.options.offset).toEqual([1, 2]);
  });

  it('remove the popup a marker had when it gets another one, or none', () => {
    const marker = new Marker();
    const first = new Popup();
    marker.setPopup(first);
    marker.togglePopup();
    const second = new Popup();
    marker.setPopup(second);

    expect(first.isOpen()).toBe(false);
    expect(marker.getPopup()).toBe(second);

    marker.togglePopup();
    marker.setPopup(null);
    expect(second.isOpen()).toBe(false);
    expect(marker.getPopup()).toBeUndefined();
  });

  it('move with their marker, as `Marker.setLngLat` moves them in maplibre-gl 6.5.0 (#136)', () => {
    const marker = new Marker().setLngLat([1, 2]);
    const popup = new Popup();
    marker.setPopup(popup);

    marker.setLngLat([3, 4]);

    expect(popup.getLngLat()?.toArray()).toEqual([3, 4]);
  });
});

describe('Marker rotation, as maplibre-gl 6.5.0 keeps it (#136)', () => {
  afterEach(resetEnvironment);

  it('is the `rotation` option, or 0, and what setRotation gives, fractions included', () => {
    expect(new Marker().getRotation()).toBe(0);
    const marker = new Marker({ rotation: 15 });
    expect(marker.getRotation()).toBe(15);

    marker.setRotation(352.5);
    expect(marker.getRotation()).toBe(352.5);
    marker.setRotation(undefined);
    expect(marker.getRotation()).toBe(0);
  });
});

describe('Marker DOM, as maplibre-gl 6.5.0 builds it (#122)', () => {
  afterEach(resetEnvironment);

  it('is the element given as `element`, or one of its own', () => {
    const element = document.createElement('span');

    expect(new Marker({ element }).getElement()).toBe(element);
    expect(new Marker().getElement()).toBeInstanceOf(HTMLDivElement);
  });

  it('puts its element in the map\'s canvas container on addTo, and takes it out on remove', () => {
    const map = new FakeMap();
    const element = document.createElement('span');
    const marker = new Marker({ element }).setLngLat([1, 2]);
    expect(element.parentNode).toBeNull();

    marker.addTo(map);
    expect(element.parentNode).toBe(map.getCanvasContainer());

    marker.remove();
    expect(element.parentNode).toBeNull();
  });

  it('moves its element to the map it is added to next', () => {
    const first = new FakeMap();
    const second = new FakeMap();
    const marker = new Marker().addTo(first);

    marker.addTo(second);

    expect(marker.getElement().parentNode).toBe(second.getCanvasContainer());
    expect(first.getCanvasContainer().contains(marker.getElement())).toBe(false);
  });
});

describe('Popup', () => {
  afterEach(resetEnvironment);

  it('fires open when added to a map and close when removed from it, and only then', () => {
    const popup = new Popup().setLngLat([1, 2]).setHTML('Hi');
    const fired: string[] = [];
    popup.on('open', () => fired.push('open'));
    popup.on('close', () => fired.push('close'));

    popup.remove();
    popup.addTo(new FakeMap());
    popup.addTo(new FakeMap()); // an open popup is removed first
    popup.remove();
    popup.remove();

    expect(fired).toEqual(['open', 'close', 'open', 'close']);
    expect(popup.isOpen()).toBe(false);
  });

  it('throws positioning a popup with an anchor MapLibre has no offset for, such as "auto" (#37)', () => {
    const map = new FakeMap();
    const popup = new Popup({ anchor: 'auto' }).setHTML('Hi');
    const opened = vi.fn();
    popup.on('open', opened);

    // Not positioned yet: no location.
    popup.addTo(map);
    popup.remove();
    popup.setLngLat([1, 2]);

    expect(() => popup.addTo(map)).toThrow("Cannot read properties of undefined (reading 'x')");
    expect(popup.isOpen()).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(() => popup.setLngLat([3, 4])).toThrow(TypeError);
  });

  it('positions a popup without an anchor, or with one of MapLibre\'s', () => {
    const map = new FakeMap();
    for (const options of [{}, { anchor: undefined }, { anchor: 'bottom' }, { anchor: 'top-left' }]) {
      const popup = new Popup(options).setLngLat([1, 2]).setHTML('Hi');
      expect(() => popup.addTo(map).setLngLat([3, 4])).not.toThrow();
    }
  });

  it('keeps a copy of its options, which setMaxWidth and setOffset change', () => {
    const given = { maxWidth: '240px' };
    const popup = new Popup(given);

    popup.setMaxWidth('300px').setOffset([1, 2]);

    expect(popup.options).toEqual({ maxWidth: '300px', offset: [1, 2] });
    expect(given).toEqual({ maxWidth: '240px' });
  });

  it('opens a marker\'s popup at the marker', () => {
    const map = new FakeMap();
    const marker = new Marker().setLngLat([5, 6]).addTo(map);
    const popup = new Popup().setText('Hi');
    marker.setPopup(popup);

    marker.togglePopup();

    expect(popup.isOpen()).toBe(true);
    expect(popup.map).toBe(map);
    expect(popup.lngLat).toEqual([5, 6]);
  });

  describe('DOM, as maplibre-gl 6.5.0 builds it (#66)', () => {
    function shownMap(): FakeMap {
      const map = new FakeMap();
      document.body.appendChild(map.getContainer());
      return map;
    }
    const contentOf = (popup: Popup) => popup.getElement()?.querySelector('.maplibregl-popup-content');

    it('puts the node given to setDOMContent in its content element, before the close button', () => {
      const node = document.createElement('p');
      const popup = new Popup().setDOMContent(node);

      expect(node.parentElement!.className).toBe('maplibregl-popup-content');
      expect(node.isConnected).toBe(false);
      expect(node.nextElementSibling!.className).toBe('maplibregl-popup-close-button');
      expect(popup.getElement()).toBeUndefined();
    });

    it('builds its container in the map container only once it is on the map with a position', () => {
      const map = shownMap();
      const node = document.createElement('p');
      const popup = new Popup().setDOMContent(node);

      // On the map without a position: open, with nothing on the map (#65).
      popup.addTo(map);
      expect(popup.isOpen()).toBe(true);
      expect(popup.getElement()).toBeUndefined();
      expect(node.isConnected).toBe(false);

      popup.setLngLat([1, 2]);
      const container = popup.getElement()!;
      expect(container.classList.contains('maplibregl-popup')).toBe(true);
      expect(container.parentElement).toBe(map.getContainer());
      expect(contentOf(popup)!.firstChild).toBe(node);
      expect(node.isConnected).toBe(true);
    });

    it('takes its content element out of the document when removed, keeping the node in it, and puts it back when opened', () => {
      const map = shownMap();
      const node = document.createElement('p');
      const popup = new Popup().setLngLat([1, 2]).setDOMContent(node).addTo(map);
      const content = contentOf(popup)!;

      popup.remove();

      expect(popup.getElement()).toBeUndefined();
      expect(map.getContainer().querySelector('.maplibregl-popup')).toBeNull();
      expect(node.isConnected).toBe(false);
      expect(node.parentElement).toBe(content);

      popup.addTo(map);
      expect(contentOf(popup)).toBe(content);
      expect(node.isConnected).toBe(true);
    });

    it('replaces its content, close button included, on new content; setHTML and setText go through it', () => {
      const map = shownMap();
      const popup = new Popup().setLngLat([1, 2]).setHTML('<b>Hi</b>').addTo(map);
      const content = contentOf(popup)!;
      expect(content.innerHTML).toBe('<b>Hi</b><button class="maplibregl-popup-close-button" type="button">×</button>');

      popup.setText('Bye');
      expect(content.childNodes).toHaveLength(2);
      expect(content.firstChild!.textContent).toBe('Bye');
      expect(popup.text).toBe('Bye');
      expect(popup.html).toBeUndefined();

      const node = document.createElement('p');
      popup.setDOMContent(node);
      expect(Array.from(content.childNodes)).toEqual([node, content.querySelector('button')]);
    });

    it('has no close button with closeButton false; the button closes the popup', () => {
      const map = shownMap();
      const bare = new Popup({ closeButton: false }).setLngLat([1, 2]).setText('Hi').addTo(map);
      expect(contentOf(bare)!.querySelector('button')).toBeNull();

      const popup = new Popup().setLngLat([1, 2]).setText('Hi').addTo(map);
      const closed = vi.fn();
      popup.on('close', closed);
      contentOf(popup)!.querySelector('button')!.click();

      expect(popup.isOpen()).toBe(false);
      expect(closed).toHaveBeenCalledTimes(1);
    });

    it('closes when its map is removed', () => {
      const map = shownMap();
      const node = document.createElement('p');
      const popup = new Popup().setLngLat([1, 2]).setDOMContent(node).addTo(map);
      const closed = vi.fn();
      popup.on('close', closed);

      map.remove();

      expect(popup.isOpen()).toBe(false);
      expect(closed).toHaveBeenCalledTimes(1);
      expect(node.isConnected).toBe(false);
      expect(map.listenerCount('remove')).toBe(0);
    });

    it('moves the focus to its first focusable element as it opens and on new content, unless focusAfterOpen is false', () => {
      const map = shownMap();
      const field = document.createElement('input');
      document.body.appendChild(field);
      const content = () => {
        const node = document.createElement('div');
        node.innerHTML = '<a>no href</a><button disabled>off</button><button class="first">on</button>';
        return node;
      };

      field.focus();
      const quiet = new Popup({ focusAfterOpen: false }).setLngLat([1, 2]).setDOMContent(content()).addTo(map);
      quiet.setDOMContent(content());
      expect(document.activeElement).toBe(field);

      // Not on its map: nothing to focus.
      const popup = new Popup().setLngLat([3, 4]).setDOMContent(content());
      expect(document.activeElement).toBe(field);
      popup.addTo(map);
      expect(document.activeElement).toBe(popup.getElement()!.querySelector('.first'));

      field.focus();
      popup.setText('Hi');
      expect(document.activeElement).toBe(popup.getElement()!.querySelector('.maplibregl-popup-close-button'));
    });
  });
});
