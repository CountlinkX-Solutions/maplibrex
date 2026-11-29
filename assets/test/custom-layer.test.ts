/**
 * `<.custom_layer>`: a MapLibre custom layer that draws particles with the
 * component's shaders, kept on the map by a ManagedLayer like the style
 * layer components.
 *
 * - After mount it follows its `data-config` (#34): new uniforms are drawn
 *   from the next frame, a new `beforeId` moves the layer, a new zoom range
 *   is set in place, new shaders or a new preset replace the layer in its
 *   place; `update_uniforms_<id>` pushes uniforms without a re-render.
 * - Its lifecycle is the style layers' one: added once the map and its
 *   style can take it (#17, #12), on top until a missing `beforeId` layer
 *   appears, removed with its program and buffer by `destroyed()`, and a
 *   map removed before it is left alone.
 *
 * FakeMap gives custom layers a FakeWebGL context (mocks/webgl.ts) and
 * draws them with `renderFrame()`, so the tests read what the layer's
 * program was given.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { CircleLayerHook, CustomLayerHook, MapHook, VectorTileSourceHook } from '../js/maplibrex/hooks';
import { FakeMap, type StyleSpec } from './mocks/maplibre-gl';
import type { FakeProgram } from './mocks/webgl';
import { type MountedHook, mountHook, registerMap, renderLiveView, resetEnvironment } from './helpers';

const ID = 'flow';
const VERTEX =
  'attribute vec2 a_position; uniform mat4 u_matrix; uniform float u_point_size; uniform float u_speed;\n' +
  'void main() { gl_Position = u_matrix * vec4(a_position, 0.0, 1.0); gl_PointSize = u_point_size; }';
const FRAGMENT =
  'precision mediump float; uniform vec3 u_color; uniform float u_opacity; uniform float u_time;\n' +
  'void main() { gl_FragColor = vec4(u_color, u_opacity); }';
const OTHER_FRAGMENT = 'precision mediump float; uniform vec3 u_color; void main() { gl_FragColor = vec4(u_color, 1.0); }';

/** The `data-config` the component renders, plus `extra`; keys whose assign is nil are left out. */
function configFor(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    mapId: 'map',
    type: 'particle_system',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { u_speed: 1, u_point_size: 3 },
    ...extra
  };
}

/** A map whose style has two layers, `land` and `labels` on top, registered once it has them. */
function mapWithBasemap(): FakeMap {
  const container = document.createElement('div');
  container.id = 'map';
  document.body.appendChild(container);
  const map = new FakeMap(container);
  addBasemap(map);
  MapManager.register('map', map as never);
  return map;
}

function addBasemap(map: FakeMap): void {
  map.addSource('base', { type: 'vector', url: 'base.json' });
  map.addLayer({ id: 'land', type: 'fill', source: 'base' });
  map.addLayer({ id: 'labels', type: 'symbol', source: 'base' });
}

/** The program the layer draws with: the only one not deleted. */
function liveProgram(map: FakeMap): FakeProgram {
  const live = map.gl.livePrograms();
  expect(live).toHaveLength(1);
  return live[0];
}

/** Draw a frame; the uniform values the layer's program then has. */
function drawnUniforms(map: FakeMap): Record<string, unknown> {
  map.renderFrame();
  return map.gl.valuesOf(liveProgram(map));
}

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('a custom layer follows its data-config after mount (#34)', () => {
  it('draws with re-rendered uniforms from the next frame, and leaves the layer as it is', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor());
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 1, u_point_size: 3 });
    map.styleLog.length = 0;

    m.update(configFor({ uniforms: { u_speed: 2, u_point_size: 3 } }));

    expect(map.triggerRepaint).toHaveBeenCalled();
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 2, u_point_size: 3 });
    expect(map.styleLog).toEqual([]);
    expect(map.gl.programs).toHaveLength(1);
  });

  it('moves the layer under a new beforeId, and back on top without one, the very layer', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor());
    const layer = map.getLayer(ID);
    expect(map.getLayersOrder()).toEqual(['land', 'labels', ID]);

    m.update(configFor({ beforeId: 'labels' }));
    expect(map.getLayersOrder()).toEqual(['land', ID, 'labels']);

    m.update(configFor());
    expect(map.getLayersOrder()).toEqual(['land', 'labels', ID]);
    expect(map.getLayer(ID)).toBe(layer);
    expect(map.gl.programs).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
  });

  it('is added with its zoom range, sets a new one in place, and is added again to clear a bound', () => {
    const map = mapWithBasemap();
    map.zoom = 5;
    const m = mountHook(CustomLayerHook, configFor({ minZoom: 6 }));
    expect(map.getLayer(ID)).toMatchObject({ minzoom: 6 });
    map.renderFrame();
    expect(map.gl.drawsOf(liveProgram(map))).toBe(0);

    m.update(configFor({ minZoom: 4, maxZoom: 12 }));
    expect(map.getLayer(ID)).toMatchObject({ minzoom: 4, maxzoom: 12 });
    expect(map.addLayer).toHaveBeenCalledTimes(3);
    map.renderFrame();
    expect(map.gl.drawsOf(liveProgram(map))).toBe(1);

    // MapLibre cannot clear a bound in place.
    const first = liveProgram(map);
    m.update(configFor({ maxZoom: 12 }));
    expect(map.getLayer(ID).minzoom).toBeUndefined();
    expect(map.getLayer(ID)).toMatchObject({ maxzoom: 12 });
    expect(map.getLayersOrder()).toEqual(['land', 'labels', ID]);
    expect(map.gl.isDeleted(first)).toBe(true);
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 1 });
    expect(error).not.toHaveBeenCalled();
  });

  it('replaces the layer in its place when its shaders change, and deletes the old program and buffer', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor({ beforeId: 'labels' }));
    const old = liveProgram(map);
    const [oldBuffer] = map.gl.buffers;

    m.update(configFor({ beforeId: 'labels', fragmentShader: OTHER_FRAGMENT, uniforms: { u_color: [1, 0, 0] } }));

    expect(map.getLayersOrder()).toEqual(['land', ID, 'labels']);
    expect(map.gl.isDeleted(old)).toBe(true);
    expect(map.gl.isDeleted(oldBuffer)).toBe(true);
    expect(map.gl.liveBuffers()).toHaveLength(1);
    expect(liveProgram(map).shaders.map((shader) => shader.source)).toEqual([VERTEX, OTHER_FRAGMENT]);
    expect(drawnUniforms(map)).toMatchObject({ u_color: [1, 0, 0] });
    expect(error).not.toHaveBeenCalled();
  });

  it('replaces the layer when it changes to a preset', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor());
    const old = liveProgram(map);

    m.update({ id: ID, mapId: 'map', type: 'particle_system', preset: 'ocean_currents', uniforms: { u_opacity: 0.5 } });

    expect(map.gl.isDeleted(old)).toBe(true);
    expect(liveProgram(map).uniforms).toEqual(expect.arrayContaining(['u_matrix', 'u_point_size', 'u_color', 'u_opacity']));
    expect(drawnUniforms(map)).toMatchObject({ u_opacity: 0.5 });
  });

  it('logs shaders it cannot use and keeps the layer it has', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor());
    const program = liveProgram(map);

    m.update({ id: ID, mapId: 'map', type: 'particle_system', preset: 'no_such_preset', uniforms: { u_speed: 2 } });

    expect(error).toHaveBeenCalledWith(expect.stringContaining('custom layer "flow"'), expect.any(Error));
    expect(liveProgram(map)).toBe(program);
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 2 });
  });

  it('changes nothing for a re-render that changes nothing', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor({ beforeId: 'labels', minZoom: 2 }));
    map.styleLog.length = 0;

    m.update(configFor({ beforeId: 'labels', minZoom: 2 }));

    expect(map.styleLog).toEqual([]);
    expect(map.triggerRepaint).not.toHaveBeenCalled();
    expect(map.gl.programs).toHaveLength(1);
  });

  it('merges the uniforms pushed with update_uniforms_<id> over its own, until its uniforms attribute changes', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor());

    m.pushFromServer(`update_uniforms_${ID}`, { uniforms: { u_speed: 4 } });
    expect(map.triggerRepaint).toHaveBeenCalled();
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 4, u_point_size: 3 });

    // A re-render that leaves `uniforms` as it was keeps the pushed ones.
    m.update(configFor({ beforeId: 'labels' }));
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 4, u_point_size: 3 });

    m.update(configFor({ beforeId: 'labels', uniforms: { u_speed: 2, u_point_size: 3 } }));
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 2, u_point_size: 3 });
  });

  it('ignores an update_uniforms_<id> push without uniforms, as it always has, and warns about uniforms that are not a map', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor());

    m.pushFromServer(`update_uniforms_${ID}`, {});
    m.pushFromServer(`update_uniforms_${ID}`, { uniforms: null });
    expect(warn).not.toHaveBeenCalled();
    m.pushFromServer(`update_uniforms_${ID}`, { uniforms: [1, 2] });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 1, u_point_size: 3 });
  });

  it('animates while its uniforms have u_time: the map repaints every frame and u_time is the time since mount', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor());
    expect(map.repaint).toBe(false);

    m.update(configFor({ uniforms: { u_speed: 1, u_time: 0 } }));
    expect(map.repaint).toBe(true);
    now.mockReturnValue(12_500);
    expect(drawnUniforms(map)).toMatchObject({ u_time: 2.5 });

    m.update(configFor({ uniforms: { u_speed: 1 } }));
    expect(map.repaint).toBe(false);
  });
});

describe('a custom layer is added once its map and style can take it', () => {
  it('rendered before its map, it is added once the map registers (#17)', () => {
    mountHook(CustomLayerHook, configFor());

    const map = mapWithBasemap();

    expect(map.getLayersOrder()).toEqual(['land', 'labels', ID]);
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 1 });
    expect(error).not.toHaveBeenCalled();
  });

  it('mounted while the style loads, it is added once the style has loaded (#12)', () => {
    const map = registerMap('map', undefined, { loaded: false });
    mountHook(CustomLayerHook, configFor());
    expect(map.getLayer(ID)).toBeUndefined();

    map.finishStyleLoad();

    expect(map.getLayer(ID)).toBeDefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('mounted while tiles load on a map that has loaded, it is added at once (#12)', () => {
    const map = mapWithBasemap();
    map.setTilesLoading(true);

    mountHook(CustomLayerHook, configFor());

    expect(map.getLayer(ID)).toBeDefined();
  });

  it('with a beforeId that is not on the map, it goes on top, with a warning, and under that layer once it appears', () => {
    const map = registerMap('map');
    mountHook(CustomLayerHook, configFor({ beforeId: 'labels' }));
    expect(map.getLayersOrder()).toEqual([ID]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Layer "labels" not found for the beforeId of custom layer "flow"'));

    addBasemap(map);
    map.emit('styledata', { type: 'styledata', dataType: 'style' });

    expect(map.getLayersOrder()).toEqual(['land', ID, 'labels']);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('destroyed()', () => {
  it('removes the layer, deletes its program and buffer, stops the animation and leaves no listener', () => {
    const map = mapWithBasemap();
    const listeners = map.listenerKeys();
    const m = mountHook(CustomLayerHook, configFor({ uniforms: { u_time: 0 } }));
    expect(map.repaint).toBe(true);

    m.destroy();

    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.gl.livePrograms()).toEqual([]);
    expect(map.gl.liveBuffers()).toEqual([]);
    expect(map.repaint).toBe(false);
    expect(map.listenerKeys()).toEqual(listeners);
    expect(error).not.toHaveBeenCalled();
  });

  it('destroyed before its map registers, it leaves nothing behind', () => {
    const m = mountHook(CustomLayerHook, configFor());
    m.destroy();

    const map = mapWithBasemap();

    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.gl.programs).toEqual([]);
  });

  it('destroyed after its map hook, it leaves the removed map as it is', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, configFor({ uniforms: { u_time: 0 } }));
    // The map hook's destroyed(): the map is removed, then unregistered.
    map.remove();
    MapManager.unregister('map');
    const calls = map.gl.calls.length;
    map.removeLayer.mockClear();
    map.repaint = true;

    m.destroy();

    expect(map.removeLayer).not.toHaveBeenCalled();
    expect(map.gl.calls.slice(calls)).toEqual([]);
    expect(map.repaint).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('a preset draws with its default uniforms (#80)', () => {
  const OCEAN_DEFAULTS = { u_color: [0.2, 0.6, 0.9], u_opacity: 0.8, u_point_size: 3 };
  const WIND_DEFAULTS = { u_color: [0.9, 0.9, 0.9], u_opacity: 0.6, u_point_size: 2 };
  const preset = (name: string, uniforms?: Record<string, unknown>) => ({
    id: ID,
    mapId: 'map',
    type: 'particle_system',
    preset: name,
    ...(uniforms ? { uniforms } : {})
  });

  it('a preset given no uniforms draws with the preset’s defaults', () => {
    const map = mapWithBasemap();
    mountHook(CustomLayerHook, preset('ocean_currents'));

    expect(drawnUniforms(map)).toEqual(expect.objectContaining(OCEAN_DEFAULTS));
  });

  it('the uniforms attribute overrides the defaults key by key', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, preset('ocean_currents', { u_opacity: 0.4 }));
    expect(drawnUniforms(map)).toEqual(expect.objectContaining({ ...OCEAN_DEFAULTS, u_opacity: 0.4 }));

    m.update(preset('ocean_currents', { u_point_size: 6 }));

    // The opacity given before is gone: the default is back under it.
    expect(drawnUniforms(map)).toEqual(expect.objectContaining({ ...OCEAN_DEFAULTS, u_point_size: 6 }));
  });

  it('a pushed uniform overrides a default too', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, preset('wind_flow', {}));

    m.pushFromServer(`update_uniforms_${ID}`, { uniforms: { u_color: [1, 0, 0] } });

    expect(drawnUniforms(map)).toEqual(expect.objectContaining({ ...WIND_DEFAULTS, u_color: [1, 0, 0] }));
  });

  it('a new preset draws with its own defaults', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, preset('ocean_currents'));

    m.update(preset('wind_flow'));

    expect(drawnUniforms(map)).toEqual(expect.objectContaining(WIND_DEFAULTS));
  });

  it('own shaders without a preset get no defaults', () => {
    const map = mapWithBasemap();
    mountHook(CustomLayerHook, configFor({ uniforms: { u_speed: 1 } }));

    expect(drawnUniforms(map)).toEqual({ u_matrix: expect.anything(), u_speed: 1 });
  });
});

describe('several animated custom layers on one map (#81)', () => {
  /** An animated layer `id`: its uniforms have `u_time`. */
  const animated = (id: string, uniforms: Record<string, unknown> = { u_time: 0, u_point_size: 3 }) => ({
    ...configFor({ uniforms }),
    id
  });

  it('the map keeps repainting while one of them is left, and stops when the last one goes', () => {
    const map = mapWithBasemap();
    const a = mountHook(CustomLayerHook, animated('a'));
    const b = mountHook(CustomLayerHook, animated('b'));
    expect(map.repaint).toBe(true);

    b.destroy();
    expect(map.repaint).toBe(true);

    a.destroy();
    expect(map.repaint).toBe(false);
  });

  it('one that stops animating leaves the others animating', () => {
    const map = mapWithBasemap();
    mountHook(CustomLayerHook, animated('a'));
    const b = mountHook(CustomLayerHook, animated('b'));

    b.update(animated('b', { u_point_size: 3 }));

    expect(map.repaint).toBe(true);
  });

  it('a repaint the application turned on stays on when the last animated layer goes', () => {
    const map = mapWithBasemap();
    map.repaint = true;
    const m = mountHook(CustomLayerHook, animated('a'));

    m.destroy();

    expect(map.repaint).toBe(true);
  });

  it('an animated layer added again after a style rebuild does not ask twice', () => {
    const map = mapWithBasemap();
    const m = mountHook(CustomLayerHook, animated('a'));
    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    map.finishStyleLoad();
    expect(map.getLayer('a')).toBeDefined();

    m.destroy();

    expect(map.repaint).toBe(false);
  });
});

describe('custom layers in a LiveView', () => {
  const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore"></div>';
  const custom = (config: Record<string, unknown>) =>
    `<div id="${ID}" phx-hook="CustomLayerHook" data-config="${attr(config)}" style="display:none;"></div>`;
  const fakeMap = () => MapManager.get('map') as unknown as FakeMap;

  it('follows re-rendered uniforms, beforeId and zoom range, and goes with its element (#34)', () => {
    const lv = renderLiveView(MAP + custom(configFor()));
    const map = fakeMap();
    addBasemap(map);
    map.emit('styledata', { type: 'styledata', dataType: 'style' });

    lv.render(MAP + custom(configFor({ uniforms: { u_speed: 2, u_point_size: 3 }, beforeId: 'labels', maxZoom: 9 })));

    expect(map.getLayersOrder()).toEqual(['land', ID, 'labels']);
    expect(map.getLayer(ID)).toMatchObject({ maxzoom: 9 });
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 2 });

    lv.render(MAP);

    expect(map.getLayer(ID)).toBeUndefined();
    expect(map.gl.livePrograms()).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('a custom layer after a style change (#27)', () => {
  // Both styles have `labels`; only LIGHT has `land`, only DARK has `water`.
  // Their `base` sources differ, so a diff removes every layer of LIGHT and
  // adds DARK's above what is left: MapLibre's diff does not see custom
  // layers, which stay where they were, under the whole new basemap.
  const LIGHT_URL = 'https://tiles.example.com/light.json';
  const DARK_URL = 'https://tiles.example.com/dark.json';
  const LIGHT: StyleSpec = {
    version: 8,
    sources: { base: { type: 'vector', url: 'light-tiles.json' } },
    layers: [
      { id: 'land', type: 'fill', source: 'base' },
      { id: 'labels', type: 'symbol', source: 'base' }
    ]
  };
  const DARK: StyleSpec = {
    version: 8,
    sources: { base: { type: 'vector', url: 'dark-tiles.json' } },
    layers: [
      { id: 'water', type: 'fill', source: 'base' },
      { id: 'labels', type: 'symbol', source: 'base' }
    ]
  };

  const mapConfig = (style: StyleSpec | string) => ({ id: 'map', center: [0, 0], zoom: 5, style });

  /** The real map hook showing `style`, and the map it made. */
  function mapShowing(style: StyleSpec | string): { mapHook: MountedHook; map: FakeMap } {
    const mapHook = mountHook(MapHook, mapConfig(style));
    return { mapHook, map: MapManager.get('map') as unknown as FakeMap };
  }

  /** The map hook gets a new `style`, as LiveView re-renders it. */
  function switchStyle(mapHook: MountedHook, style: StyleSpec | string): void {
    mapHook.update(mapConfig(style));
  }

  /** How many times the custom layer was moved. */
  const moves = (map: FakeMap) => map.moveLayer.mock.calls.filter(([id]: [string]) => id === ID).length;

  it('a style diffed in at once: the layer is back on top', () => {
    const { mapHook, map } = mapShowing(LIGHT);
    mountHook(CustomLayerHook, configFor());
    expect(map.getLayersOrder()).toEqual(['land', 'labels', ID]);

    switchStyle(mapHook, DARK);

    expect(map.getLayersOrder()).toEqual(['water', 'labels', ID]);
    // The very layer: moved, not added again.
    expect(map.gl.programs).toHaveLength(1);
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 1 });
    expect(error).not.toHaveBeenCalled();
  });

  it('a style URL fetched and diffed in: the layer stays in place while it is fetched, then is back on top', () => {
    const { mapHook, map } = mapShowing(LIGHT);
    mountHook(CustomLayerHook, configFor());

    switchStyle(mapHook, DARK_URL);
    expect(map.getLayersOrder()).toEqual(['land', 'labels', ID]);
    map.respondToStyleRequest(DARK);

    expect(map.getLayersOrder()).toEqual(['water', 'labels', ID]);
    expect(error).not.toHaveBeenCalled();
  });

  it('with a beforeId the new style has: the layer is back under it', () => {
    const { mapHook, map } = mapShowing(LIGHT);
    mountHook(CustomLayerHook, configFor({ beforeId: 'labels' }));
    expect(map.getLayersOrder()).toEqual(['land', ID, 'labels']);

    switchStyle(mapHook, DARK);

    expect(map.getLayersOrder()).toEqual(['water', ID, 'labels']);
  });

  it('with a beforeId the new style lacks: on top, with a warning, and under it again with a style that has it', () => {
    const { mapHook, map } = mapShowing(LIGHT);
    mountHook(CustomLayerHook, configFor({ beforeId: 'land' }));
    expect(map.getLayersOrder()).toEqual([ID, 'land', 'labels']);

    switchStyle(mapHook, DARK);
    expect(map.getLayersOrder()).toEqual(['water', 'labels', ID]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Layer "land" not found for the beforeId of custom layer "flow"'));

    switchStyle(mapHook, LIGHT);
    expect(map.getLayersOrder()).toEqual([ID, 'land', 'labels']);
    expect(error).not.toHaveBeenCalled();
  });

  it('a style rebuilt from scratch: the layer is added again on top, and its earlier program and buffer are deleted', () => {
    const { mapHook, map } = mapShowing(LIGHT);
    mountHook(CustomLayerHook, configFor());
    const [first] = map.gl.programs;
    // With terrain on, the diff fails and MapLibre rebuilds the style.
    map.addSource('dem', { type: 'raster-dem', tiles: ['https://dem.example.com/{z}/{x}/{y}.png'] });
    map.setTerrain({ source: 'dem' });

    switchStyle(mapHook, DARK);
    expect(map.getLayer(ID)).toBeUndefined();
    map.finishStyleLoad();

    expect(map.getLayersOrder()).toEqual(['water', 'labels', ID]);
    expect(map.gl.isDeleted(first)).toBe(true);
    expect(map.gl.liveBuffers()).toHaveLength(1);
    expect(drawnUniforms(map)).toMatchObject({ u_speed: 1 });
    expect(error).not.toHaveBeenCalled();
  });

  it('several style changes in a row: the layer is put back once, on the last style', () => {
    const { mapHook, map } = mapShowing(LIGHT);
    mountHook(CustomLayerHook, configFor());

    switchStyle(mapHook, DARK_URL);
    switchStyle(mapHook, LIGHT_URL);
    map.respondToStyleRequest(DARK);

    expect(map.getLayersOrder()).toEqual(['water', 'labels', ID]);
    expect(moves(map)).toBe(1);

    switchStyle(mapHook, LIGHT);
    switchStyle(mapHook, DARK);
    expect(map.getLayersOrder()).toEqual(['water', 'labels', ID]);
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    ['added before it', ['points', ID]],
    ['added after it', [ID, 'points']]
  ])('a circle layer %s keeps its place above the new basemap', (_when, order) => {
    const { mapHook, map } = mapShowing(LIGHT);
    const mountCircle = () => {
      mountHook(VectorTileSourceHook, { id: 'places', mapId: 'map', url: 'https://tiles.example.com/places.json' });
      mountHook(CircleLayerHook, { id: 'points', mapId: 'map', sourceId: 'places', sourceLayer: 'place', paint: {}, layout: {} });
    };
    for (const id of order) {
      if (id === ID) mountHook(CustomLayerHook, configFor());
      else mountCircle();
    }
    expect(map.getLayersOrder()).toEqual(['land', 'labels', ...order]);

    switchStyle(mapHook, DARK);
    expect(map.getLayersOrder()).toEqual(['water', 'labels', ...order]);

    switchStyle(mapHook, DARK_URL);
    map.respondToStyleRequest(LIGHT);
    expect(map.getLayersOrder()).toEqual(['land', 'labels', ...order]);
    expect(error).not.toHaveBeenCalled();
  });

  it('removed during a style change: the layer leaves the new style once it is in place, with its program', () => {
    const { mapHook, map } = mapShowing(LIGHT);
    const m = mountHook(CustomLayerHook, configFor());

    switchStyle(mapHook, DARK_URL);
    m.destroy();
    map.respondToStyleRequest(DARK);

    expect(map.getLayersOrder()).toEqual(['water', 'labels']);
    expect(map.gl.livePrograms()).toEqual([]);
    expect(map.gl.liveBuffers()).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });

  it('a map removed during a style change takes the layer with it, and the layer leaves it as it is', () => {
    const { mapHook, map } = mapShowing(LIGHT);
    const m = mountHook(CustomLayerHook, configFor());

    switchStyle(mapHook, DARK_URL);
    mapHook.destroy();
    const calls = map.gl.calls.length;
    map.moveLayer.mockClear();
    m.destroy();

    expect(map.removeLayer).not.toHaveBeenCalledWith(ID);
    expect(map.moveLayer).not.toHaveBeenCalled();
    expect(map.gl.calls.slice(calls)).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });

  describe('in a LiveView, which runs the hooks’ updated() in document order', () => {
    const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const mapElement = (style: StyleSpec | string) =>
      `<div id="map" phx-hook="MapHook" data-config="${attr(mapConfig(style))}" phx-update="ignore"></div>`;
    const layerElement = `<div id="${ID}" phx-hook="CustomLayerHook" data-config="${attr(configFor())}" style="display:none;"></div>`;

    it.each([
      // What <.map> renders: its slot right after the map element.
      ['after the map element', (style: StyleSpec | string) => mapElement(style) + layerElement],
      ['before the map element', (style: StyleSpec | string) => layerElement + mapElement(style)]
    ])('a custom layer rendered %s is back on top after a basemap switch', (_where, render) => {
      const lv = renderLiveView(render(LIGHT), { realMapHook: true });
      const map = MapManager.get('map') as unknown as FakeMap;
      expect(map.getLayersOrder()).toEqual(['land', 'labels', ID]);

      lv.render(render(DARK));
      expect(map.getLayersOrder()).toEqual(['water', 'labels', ID]);

      lv.render(render(LIGHT_URL));
      map.respondToStyleRequest(LIGHT);
      expect(map.getLayersOrder()).toEqual(['land', 'labels', ID]);
      expect(error).not.toHaveBeenCalled();
    });
  });
});
