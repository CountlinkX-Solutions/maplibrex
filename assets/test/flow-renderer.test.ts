/**
 * FlowRenderer (assets/js/maplibrex/flow/flow-renderer.ts): the MapLibre
 * custom layer that moves particles along a vector field and draws them with
 * trails.
 *
 * The FakeMap's WebGL context (mocks/webgl.ts) runs no shader, so these
 * tests check what reaches the GPU: the programs, buffers and textures, the
 * uniforms each pass gets, the draws in each frame and what they read and
 * write, and that every resource goes when the layer goes. What the shaders
 * compute is checked in a real browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FlowRenderer, type FlowSettings } from '../js/maplibrex/flow/flow-renderer';
import { type FlowField, prepareField } from '../js/maplibrex/flow/field';
import { rampOf } from '../js/maplibrex/flow/ramp';
import { FakeMap } from './mocks/maplibre-gl';
import type { FakeDraw, FakeProgram, FakeWebGL } from './mocks/webgl';
import { registerMap, resetEnvironment } from './helpers';

const SETTINGS: FlowSettings = {
  particles: 1000,
  speedFactor: 4,
  trail: 0.9,
  particleSize: 2,
  opacity: 0.8,
  colorRamp: [
    [0, '#000000'],
    [10, '#ffffff']
  ]
};

/** A 2 by 1 field over the whole world: an eastward flow, then a pixel without data. */
const FIELD: FlowField = {
  width: 2,
  height: 1,
  pixels: new Uint8Array([255, 128, 0, 255, 9, 9, 9, 0]),
  bounds: [-180, -90, 180, 90],
  uRange: [-10, 10],
  vRange: [-10, 10]
};

let now: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  now = vi.spyOn(performance, 'now').mockReturnValue(0);
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

/** A map at zoom 3 over the Atlantic, with `renderer` on it. */
function mapWith(renderer: FlowRenderer): FakeMap {
  const map = registerMap('map');
  map.zoom = 3;
  map.center = [-30, 20];
  map.addLayer(renderer);
  return map;
}

/** Draw a frame at `ms`; the draws it made. */
function frame(map: FakeMap, ms: number): FakeDraw[] {
  now.mockReturnValue(ms);
  const from = map.gl.draws.length;
  map.renderFrame();
  return map.gl.draws.slice(from);
}

/** The live program that declares uniform `name`. */
function programWith(gl: FakeWebGL, name: string): FakeProgram {
  const found = gl.livePrograms().filter((program) => program.uniforms.includes(name));
  expect(found).toHaveLength(1);
  return found[0];
}

const isUpdate = (draw: FakeDraw) => draw.feedback !== null;
const isParticles = (draw: FakeDraw, gl: FakeWebGL) => draw.mode === gl.POINTS && !draw.discarded;
const has = (name: string) => (draw: FakeDraw) => draw.program?.uniforms.includes(name) ?? false;

describe('a FlowRenderer on a map', () => {
  it('draws nothing until it has a field', () => {
    const map = mapWith(new FlowRenderer('wind', SETTINGS));

    expect(frame(map, 0)).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });

  it('each frame moves the particles on the GPU, draws them into its trails, and lays the trails on the map', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    const gl = map.gl;

    const first = frame(map, 0);

    expect(first.map((draw) => draw.mode)).toEqual([gl.POINTS, gl.POINTS, gl.TRIANGLES]);
    const [update, particles, composite] = first;
    // The particles, 1000 of them, are moved by transform feedback from one buffer into the other.
    expect(update).toMatchObject({ count: 1000, discarded: true });
    expect(update.program?.varyings).toEqual(['v_state']);
    const [from, into] = [update.vertexArray?.attributes.get(0), update.feedback];
    expect(from).toBeDefined();
    expect(into).not.toBe(from);
    expect(from?.size).toBe(1000 * 16);
    // Then drawn as points, from the buffer just written, into a framebuffer of the canvas's size...
    expect(particles).toMatchObject({ count: 1000, discarded: false, feedback: null });
    expect(particles.vertexArray?.attributes.get(0)).toBe(into);
    expect(particles.framebuffer?.color).toMatchObject({ width: 1024, height: 512 });
    // ...whose texture is laid on the map.
    expect(composite).toMatchObject({ count: 3, framebuffer: null, texture: particles.framebuffer?.color });

    const second = frame(map, 16);

    // The other way round, and the trails drawn so far fade first.
    const [nextUpdate, fade, nextParticles, nextComposite] = second;
    expect(nextUpdate.vertexArray?.attributes.get(0)).toBe(into);
    expect(nextUpdate.feedback).toBe(from);
    expect(fade).toMatchObject({ mode: gl.TRIANGLES, texture: particles.framebuffer?.color });
    expect(fade.framebuffer).not.toBe(particles.framebuffer);
    expect(nextParticles.framebuffer).toBe(fade.framebuffer);
    expect(nextComposite.texture).toBe(fade.framebuffer?.color);
    expect(error).not.toHaveBeenCalled();
  });

  it('uploads the field with its pixels without data made a zero flow, and tells the GPU what they mean', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);

    const [update] = frame(map, 0);

    const texture = update.texture!;
    expect(texture).toMatchObject({ width: 2, height: 1 });
    expect(Array.from(texture.pixels as Uint8Array)).toEqual(Array.from(prepareField(FIELD, FIELD.uRange, FIELD.vRange)));
    expect(texture.parameters[map.gl.TEXTURE_WRAP_S]).toBe(map.gl.REPEAT);
    expect(texture.parameters[map.gl.TEXTURE_MIN_FILTER]).toBe(map.gl.LINEAR);
    expect(map.gl.valuesOf(update.program!)).toMatchObject({
      u_bounds: [-180, -90, 180, 90],
      u_u_range: [-10, 10],
      u_v_range: [-10, 10],
      u_wrap: 1
    });
  });

  it('a regional field does not wrap around', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField({ ...FIELD, bounds: [-60, 0, 0, 40] });

    const [update] = frame(map, 0);

    expect(update.texture?.parameters[map.gl.TEXTURE_WRAP_S]).toBe(map.gl.CLAMP_TO_EDGE);
    expect(map.gl.valuesOf(update.program!)).toMatchObject({ u_wrap: 0 });
  });

  it('takes bounds past the poles and 180°W, the edges of a grid with points there, as they are (#111)', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    map.zoom = 0;
    renderer.setField({ ...FIELD, bounds: [-180.5, -90.5, 179.5, 90.5] });

    const [update] = frame(map, 0);

    const values = map.gl.valuesOf(update.program!);
    expect(values).toMatchObject({ u_bounds: [-180.5, -90.5, 179.5, 90.5], u_wrap: 1 });
    expect(update.texture?.parameters[map.gl.TEXTURE_WRAP_S]).toBe(map.gl.REPEAT);
    // The seed's Mercator y: the whole world is in view, and its latitudes
    // stop where Mercator does, 0 at the top and 1 at the bottom, not past
    // the poles, where Mercator has no y.
    const [, , north, south] = values.u_seed as number[];
    expect(north).toBeCloseTo(0, 6);
    expect(south).toBeCloseTo(1, 6);
  });

  it('starts particles in the part of the field in view', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);

    const [update] = frame(map, 0);

    // The view (getBounds) with a tenth of its size around it; south and north as Mercator's y.
    const bounds = map.getBounds();
    const [west, east] = [bounds.getWest(), bounds.getEast()];
    const seed = map.gl.valuesOf(update.program!).u_seed as number[];
    expect(seed[0]).toBeCloseTo(west - (east - west) * 0.1, 4);
    expect(seed[1]).toBeCloseTo((east - west) * 1.2, 4);
    expect(seed[2]).toBeLessThan(seed[3]);
  });

  it('moves the particles speed_factor CSS pixels a second per unit of speed, at any zoom, and restarts some of them', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);

    const [update] = frame(map, 50);

    const values = map.gl.valuesOf(update.program!);
    // 0.05 s at 4 px/s per unit of speed, in Mercator units at zoom 3 (a world of 512 * 8 px).
    expect(values.u_step).toBeCloseTo((4 * 0.05) / (512 * 8), 12);
    // A particle lives 5 seconds on average.
    expect(values.u_drop).toBeCloseTo(0.05 / 5, 12);
    expect(typeof values.u_frame).toBe('number');
  });

  it('takes no step longer than a tenth of a second, after the map stopped drawing for a while', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);

    const [update] = frame(map, 60_000);

    expect(map.gl.valuesOf(update.program!).u_step).toBeCloseTo((4 * 0.1) / (512 * 8), 12);
  });

  it('fades its trails by `trail` every sixtieth of a second, and clears them instead after the camera moved', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);

    const fade = frame(map, 1000 / 30).find(has('u_fade'))!;
    expect(map.gl.valuesOf(fade.program!).u_fade).toBeCloseTo(0.9 ** 2, 6);

    map.center = [-29, 20];
    expect(frame(map, 2000 / 30).find(has('u_fade'))).toBeUndefined();
    expect(frame(map, 3000 / 30).find(has('u_fade'))).toBeDefined();
  });

  it('with no trail, it clears its trails every frame', () => {
    const renderer = new FlowRenderer('wind', { ...SETTINGS, trail: 0 });
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);

    expect(frame(map, 16).find(has('u_fade'))).toBeUndefined();
  });

  it('draws particles of particle_size CSS pixels, coloured by speed through the ramp, and lays them at opacity', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    map.pixelRatio = 2;
    renderer.setField(FIELD);

    const draws = frame(map, 0);

    const particles = draws.find((draw) => isParticles(draw, map.gl))!;
    expect(map.gl.valuesOf(particles.program!)).toMatchObject({ u_point_size: 4, u_speed_range: [0, 10] });
    expect(Array.from(particles.texture?.pixels as Uint8Array)).toEqual(Array.from(rampOf(SETTINGS.colorRamp).pixels));
    const composite = draws.find(has('u_opacity'))!;
    expect(map.gl.valuesOf(composite.program!)).toMatchObject({ u_opacity: 0.8 });
  });

  it('projects the particles with MapLibre’s projection, on the world copy nearest the centre', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);

    const particles = frame(map, 0).find((draw) => isParticles(draw, map.gl))!;

    const source = particles.program!.source(map.gl.VERTEX_SHADER);
    expect(source.startsWith('#version 300 es\n')).toBe(true);
    expect(source).toContain('vec4 projectTile(vec2 p)');
    const values = map.gl.valuesOf(particles.program!);
    expect(values.u_projection_matrix).toEqual(Array.from(map.customLayerOptions().defaultProjectionData.mainMatrix));
    expect(values.u_center_x).toBeCloseTo(150 / 360, 10);
  });

  it('on a globe, draws the particles with MapLibre’s globe projection code and uniforms', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    const mercator = frame(map, 0).find((draw) => isParticles(draw, map.gl))!.program;

    map.setProjection({ type: 'globe' });
    const globe = frame(map, 16).find((draw) => isParticles(draw, map.gl))!.program!;

    expect(globe).not.toBe(mercator);
    expect(globe.source(map.gl.VERTEX_SHADER)).toContain('#define GLOBE');
    expect(map.gl.valuesOf(globe)).toMatchObject({
      u_projection_transition: 1,
      u_projection_clipping_plane: [0, 0, 1, 0],
      u_projection_tile_mercator_coords: [0, 0, 1, 1]
    });
    // Back on Mercator, the program compiled for it draws again.
    map.setProjection({ type: 'mercator' });
    expect(frame(map, 32).find((draw) => isParticles(draw, map.gl))!.program).toBe(mercator);
  });

  it('starts particles evenly over the screen on Mercator, and evenly over the sphere on a globe', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    const update = (ms: number) => map.gl.valuesOf(frame(map, ms).find(isUpdate)!.program!);

    expect(update(0).u_sphere).toBe(0);
    map.setProjection({ type: 'globe' });
    expect(update(16).u_sphere).toBe(1);
  });

  it('draws no particle while none of the field is in view', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField({ ...FIELD, bounds: [100, -40, 160, 0] });

    expect(frame(map, 0)).toEqual([]);
    map.center = [130, -20];
    expect(frame(map, 16).filter(isUpdate)).toHaveLength(1);
  });

  it('lays its trails on the map in MapLibre’s depth state, so that an opaque layer above it hides them', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);

    const draws = frame(map, 0);

    expect(draws.find(has('u_opacity'))!.depthTest).toBe(true);
    expect(draws.filter((draw) => draw.framebuffer !== null).every((draw) => !draw.depthTest)).toBe(true);
  });

  it('leaves none of its framebuffers, vertex arrays or transform feedback bound, nor the rasterizer off', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);

    frame(map, 0);
    frame(map, 16);

    expect(map.gl.bindings()).toEqual({
      framebuffer: null,
      vertexArray: null,
      transformFeedback: null,
      feedbackActive: false,
      rasterizerDiscard: false
    });
  });

  it('makes new trails of the new size after the canvas is resized', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    const before = frame(map, 0).find((draw) => isParticles(draw, map.gl))!.framebuffer!.color!;

    map.gl.drawingBufferWidth = 800;
    map.gl.drawingBufferHeight = 600;
    const after = frame(map, 16);

    expect(after.find((draw) => isParticles(draw, map.gl))!.framebuffer!.color).toMatchObject({ width: 800, height: 600 });
    expect(after.find(has('u_fade'))).toBeUndefined();
    expect(map.gl.isDeleted(before)).toBe(true);
  });
});

describe('a FlowRenderer follows new settings and fields without new programs', () => {
  it('a new particle count keeps the particles it has, in new buffers', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    const [first] = frame(map, 0);
    const programs = map.gl.programs.length;
    const old = [first.vertexArray!.attributes.get(0)!, first.feedback!];

    renderer.setSettings({ ...SETTINGS, particles: 1500 });
    const [more] = frame(map, 16);

    // The state just written (the second buffer) is copied into the new one read next.
    expect(map.gl.copies).toEqual([{ from: old[1], to: more.vertexArray!.attributes.get(0), size: 1000 * 16 }]);
    expect(more.count).toBe(1500);
    expect(more.vertexArray!.attributes.get(0)!.size).toBe(1500 * 16);
    expect(more.feedback!.size).toBe(1500 * 16);
    expect(old.map((buffer) => map.gl.isDeleted(buffer))).toEqual([true, true]);
    expect(map.gl.programs).toHaveLength(programs);

    renderer.setSettings({ ...SETTINGS, particles: 200 });
    const [fewer] = frame(map, 32);
    expect(map.gl.copies[1].size).toBe(200 * 16);
    expect(fewer.count).toBe(200);
  });

  it('a new ramp, speed factor, size, trail and opacity apply from the next frame, with the same programs and textures', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);
    const programs = map.gl.programs.length;
    const textures = map.gl.textures.length;

    const colorRamp: [number, string][] = [
      [0, '#ff0000'],
      [20, '#0000ff']
    ];
    renderer.setSettings({ particles: 1000, speedFactor: 8, trail: 0.5, particleSize: 3, opacity: 0.4, colorRamp });
    const draws = frame(map, 50);

    const values = (name: string) => map.gl.valuesOf(draws.find(has(name))!.program!);
    expect(values('u_step').u_step).toBeCloseTo((8 * 0.05) / (512 * 8), 12);
    expect(values('u_fade').u_fade).toBeCloseTo(0.5 ** 3, 6);
    expect(values('u_point_size')).toMatchObject({ u_point_size: 3, u_speed_range: [0, 20] });
    expect(values('u_opacity').u_opacity).toBe(0.4);
    const ramp = draws.find(has('u_point_size'))!.texture!;
    expect(Array.from(ramp.pixels as Uint8Array)).toEqual(Array.from(rampOf(colorRamp).pixels));
    expect(ramp.uploads).toBe(2);
    expect(map.gl.programs).toHaveLength(programs);
    expect(map.gl.textures).toHaveLength(textures);
  });

  it('the same ramp again is not uploaded again', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);

    renderer.setSettings({ ...SETTINGS, colorRamp: SETTINGS.colorRamp.map(([value, color]) => [value, color]) });
    const ramp = frame(map, 16).find(has('u_point_size'))!.texture!;

    expect(ramp.uploads).toBe(1);
  });

  it('a new field goes into the same texture, and the particles carry on where they are', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    const [first] = frame(map, 0);
    const buffers = map.gl.buffers.length;

    const next: FlowField = { ...FIELD, pixels: new Uint8Array([0, 0, 0, 255, 255, 255, 0, 255]), uRange: [-20, 20] };
    renderer.setField(next);
    const [update] = frame(map, 16);

    expect(update.texture).toBe(first.texture);
    expect(update.texture).toMatchObject({ uploads: 2 });
    expect(Array.from(update.texture!.pixels as Uint8Array)).toEqual(Array.from(prepareField(next, next.uRange, next.vRange)));
    expect(map.gl.valuesOf(update.program!)).toMatchObject({ u_u_range: [-20, 20] });
    // The state the last frame wrote is read on: no new buffer, nothing reset.
    expect(update.vertexArray!.attributes.get(0)).toBe(first.feedback);
    expect(map.gl.buffers).toHaveLength(buffers);
    expect(map.gl.copies).toEqual([]);
  });

  it('without a field again, it draws nothing', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);

    renderer.setField(undefined);

    expect(frame(map, 16)).toEqual([]);
  });
});

describe('a FlowRenderer’s WebGL resources', () => {
  it('removed from the map, it deletes every program, buffer, texture, framebuffer, vertex array and transform feedback', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);
    map.setProjection({ type: 'globe' });
    frame(map, 16);
    expect(map.gl.livePrograms().length).toBeGreaterThan(0);

    map.removeLayer('wind');

    const gl = map.gl;
    expect([gl.livePrograms(), gl.liveBuffers(), gl.liveTextures(), gl.liveFramebuffers(), gl.liveVertexArrays(), gl.liveTransformFeedbacks()]).toEqual([
      [],
      [],
      [],
      [],
      [],
      []
    ]);
  });

  it('added again after MapLibre dropped it without onRemove, it deletes those of its earlier add, and draws again', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);
    const first = map.gl.livePrograms();

    // A style rebuilt from scratch drops custom layers without calling onRemove.
    map.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
    map.finishStyleLoad();
    map.addLayer(renderer);
    const draws = frame(map, 16);

    expect(first.every((program) => map.gl.isDeleted(program))).toBe(true);
    expect(draws.filter(isUpdate)).toHaveLength(1);
    // The field is uploaded again from what the renderer keeps of it.
    expect(draws.filter(isUpdate)[0].texture?.pixels).toBeDefined();
  });

  it('in a lost context, releasing makes no call', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);
    map.gl.loseContext();
    const calls = map.gl.calls.length;

    renderer.release();

    expect(map.gl.calls.slice(calls)).toEqual(['isContextLost']);
  });

  it('forget() drops them without a call: the map they were on is gone', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = mapWith(renderer);
    renderer.setField(FIELD);
    frame(map, 0);
    const calls = map.gl.calls.length;

    renderer.forget();
    renderer.release();

    expect(map.gl.calls.slice(calls)).toEqual([]);
  });

  it('on a WebGL 1 context, it logs once that it needs WebGL 2, and draws nothing', () => {
    const renderer = new FlowRenderer('wind', SETTINGS);
    const map = registerMap('map');
    map.gl.webgl1();
    map.addLayer(renderer);
    renderer.setField(FIELD);

    frame(map, 0);
    frame(map, 16);

    expect(map.gl.draws).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('flow layer "wind" needs WebGL 2'));
  });
});
