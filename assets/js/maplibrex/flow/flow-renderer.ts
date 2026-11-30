/**
 * FlowRenderer - the MapLibre custom layer that moves particles along a
 * vector field and draws them with trails, coloured by speed (#86)
 *
 * WebGL 2 only. Each frame, in MapLibre's offscreen pass (`prerender`):
 *
 * 1. The particles move one step along the field, on the GPU: their states
 *    (shaders.ts) are in two buffers, and transform feedback reads one and
 *    writes the other, the other way round on the next frame. Transform
 *    feedback keeps the states as 32-bit floats, which WebGL 2 has without
 *    an extension (rendering into a float texture needs
 *    `EXT_color_buffer_float`), and precise enough at street zooms, where a
 *    state packed into 8-bit texture channels stops a particle moving.
 * 2. The trails are two textures the size of the drawing buffer: the last
 *    frame's trails are drawn, faded, into the other one, then the particles
 *    on top. When the camera has moved (or the canvas was resized) the old
 *    trails would smear across the map, so the new ones start clear.
 *
 * Then, in its place among the map's layers (`render`), the trails are laid
 * on the map at the layer's opacity, in the depth state MapLibre sets for
 * that place, so that an opaque layer above hides them.
 *
 * Speeds are on screen: a particle where the flow's speed is `s` (in the
 * field's units) moves `speedFactor * s` CSS pixels a second, at any zoom,
 * in Mercator's terms (on the globe, about that near the centre). Particles
 * start in the part of the field in view (seed.ts), evenly over the screen
 * on Mercator and over the sphere on a globe, and start again
 * elsewhere when they leave it, reach a place without data, or at random,
 * after 5 seconds on average, so that they do not all gather where the flow
 * converges. `trail` is how much of a trail is left after a sixtieth of a
 * second.
 *
 * The particles are drawn with the projection's own code (MapLibre's
 * `shaderData`, 5 and 6), by a program compiled once per projection, so the
 * layer draws on Mercator and on the globe. They are drawn on the world copy
 * nearest the map's centre, and between Mercator's latitudes, ±85.05°.
 *
 * GL state. MapLibre caches the GL state it sets, so the renderer touches
 * the context only in `prerender` and `render`, after which MapLibre marks
 * its cache dirty (`drawCustom`, maplibre-gl 5.24.0 and 6.5.0): its
 * resources are created there, and a new field or ramp is uploaded there.
 * It leaves none of its own framebuffers, vertex arrays or transform
 * feedback bound.
 *
 * Resources. As ParticleLayer (hooks/custom-layer-hook.ts): MapLibre does
 * not call `onRemove` when it rebuilds the style from scratch or removes the
 * map, so the renderer added again first releases those of its earlier add;
 * `release()` deletes them, unless the context is lost (they went with it),
 * and `forget()` drops them without a call, for a map that is gone.
 */

import type { CustomLayerInterface, Map as MapLibreMap } from 'maplibre-gl';
import type { ShaderProgram } from '../types/custom-webgl';

import { isEqual } from '../core/managed-item';
import { customWebGLManager } from '../utils/custom-webgl-manager';
import { type FlowField, prepareField, wrapsAround } from './field';
import { type ColorStop, RAMP_SIZE, rampOf } from './ramp';
import { type SeedRegion, mercatorY, seedRegion } from './seed';
import {
  COMPOSITE_FRAGMENT,
  DRAW_FRAGMENT,
  FADE_FRAGMENT,
  MERCATOR_PRELUDE,
  SCREEN_VERTEX,
  STATE_LOCATION,
  STATE_VARYING,
  UPDATE_FRAGMENT,
  UPDATE_VERTEX,
  drawVertex
} from './shaders';

/** What a flow layer draws, other than its field. */
export interface FlowSettings {
  /** How many particles. */
  particles: number;
  /** CSS pixels a second a particle moves per unit of speed. */
  speedFactor: number;
  /** How much of a trail is left after a sixtieth of a second, from 0 (no trail) to under 1. */
  trail: number;
  /** A particle's diameter, in CSS pixels. */
  particleSize: number;
  /** The opacity the trails are laid on the map with. */
  opacity: number;
  /** The colour of a particle by the speed where it is (ramp.ts). */
  colorRamp: ColorStop[];
}

type GL = WebGLRenderingContext | WebGL2RenderingContext;

/** What MapLibre 5 and 6 pass `prerender` and `render` that the renderer reads (`CustomRenderMethodInput`). */
interface RenderOptions {
  shaderData?: { variantName: string; vertexShaderPrelude: string; define: string };
  defaultProjectionData?: {
    mainMatrix: ArrayLike<number>;
    fallbackMatrix?: ArrayLike<number>;
    tileMercatorCoords?: ArrayLike<number>;
    clippingPlane?: ArrayLike<number>;
    projectionTransition?: number;
  };
}

/** Bytes of a particle's state: a vec4 of 32-bit floats. */
const STATE_BYTES = 16;
/** How long a particle lives on average, in seconds. */
const LIFETIME = 5;
/** The longest step, in seconds: after a pause, the particles go on rather than jump. */
const MAX_STEP = 0.1;
/** The size of MapLibre's world at zoom 0, in CSS pixels. */
const TILE_SIZE = 512;

/** The particles' states, in two buffers, each read by its own vertex array. */
interface Particles {
  count: number;
  buffers: [WebGLBuffer, WebGLBuffer];
  arrays: [WebGLVertexArrayObject, WebGLVertexArrayObject];
  /** The buffer the next step reads: the one the last step wrote. */
  read: 0 | 1;
}

/** The trails: two textures the size of the drawing buffer, each with its framebuffer. */
interface Trails {
  width: number;
  height: number;
  textures: [WebGLTexture, WebGLTexture];
  framebuffers: [WebGLFramebuffer, WebGLFramebuffer];
  /** The texture with the latest trails. */
  latest: 0 | 1;
  /** Nothing has been drawn into them yet. */
  empty: boolean;
}

/** What the renderer draws with, in the context it was added with. */
interface Resources {
  gl: WebGL2RenderingContext;
  update: ShaderProgram;
  fade: ShaderProgram;
  composite: ShaderProgram;
  /** The draw program of each projection drawn so far, by MapLibre's shader variant; null where it failed. */
  draws: Map<string, ShaderProgram | null>;
  feedback: WebGLTransformFeedback;
  field: WebGLTexture;
  /** The field the field texture holds. */
  fieldIn?: FlowField;
  ramp: WebGLTexture;
  /** The stops the ramp texture holds, and the speeds of its ends. */
  rampIn?: ColorStop[];
  rampRange: [number, number];
  particles?: Particles;
  trails?: Trails;
}

function isWebGL2(gl: GL): gl is WebGL2RenderingContext {
  return typeof (gl as WebGL2RenderingContext).createTransformFeedback === 'function';
}

/** Set float uniforms of `program` that it has: numbers, vectors of 2 to 4, and 4x4 matrices. */
function setFloats(gl: WebGL2RenderingContext, program: ShaderProgram, values: Record<string, number | ArrayLike<number> | undefined>): void {
  for (const [name, value] of Object.entries(values)) {
    const location = program.uniforms[name];
    if (!location || value === undefined) continue;
    if (typeof value === 'number') {
      gl.uniform1f(location, value);
    } else if (value.length === 16) {
      gl.uniformMatrix4fv(location, false, Float32Array.from(value));
    } else if (value.length === 4) {
      gl.uniform4fv(location, Array.from(value));
    } else if (value.length === 2) {
      gl.uniform2fv(location, Array.from(value));
    }
  }
}

/** Set an integer uniform (a sampler, a bool) of `program`, if it has it. */
function setInt(gl: WebGL2RenderingContext, program: ShaderProgram, name: string, value: number): void {
  const location = program.uniforms[name];
  if (location) gl.uniform1i(location, value);
}

/** Bind `texture` to texture unit 0. */
function bindTexture(gl: WebGL2RenderingContext, texture: WebGLTexture): void {
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
}

/** A new texture with `filter` and `wrap`, bound to unit 0. */
function newTexture(gl: WebGL2RenderingContext, filter: number, wrap: number): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error('Failed to create texture');
  bindTexture(gl, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return texture;
}

function deleteParticles(gl: WebGL2RenderingContext, particles: Particles): void {
  particles.arrays.forEach((array) => gl.deleteVertexArray(array));
  particles.buffers.forEach((buffer) => gl.deleteBuffer(buffer));
}

function deleteTrails(gl: WebGL2RenderingContext, trails: Trails): void {
  trails.framebuffers.forEach((framebuffer) => gl.deleteFramebuffer(framebuffer));
  trails.textures.forEach((texture) => gl.deleteTexture(texture));
}

export class FlowRenderer implements CustomLayerInterface {
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  private settings: FlowSettings;
  private field?: FlowField;
  private map?: MapLibreMap;
  private resources?: Resources;
  /** Setting up the resources failed (and was logged) since the last add: the renderer draws nothing. */
  private failed = false;
  /** When the last step was taken, from `performance.now()`. */
  private lastTime?: number;
  /** The projection and trails size of the last frame drawn: another one means the camera moved. */
  private lastCamera?: number[];
  /** This frame's `prerender` drew the trails, for `render` to lay on the map. */
  private drawn = false;

  /**
   * @param onAdded called with the map each time the renderer is added to one
   */
  constructor(
    readonly id: string,
    settings: FlowSettings,
    private readonly onAdded?: (map: MapLibreMap) => void
  ) {
    this.settings = settings;
  }

  /** Draw with `settings` from the next frame; the particles carry on, as many of them as there still are. */
  setSettings(settings: FlowSettings): void {
    this.settings = settings;
  }

  /** Follow `field` from the next frame, or draw nothing without one; the particles carry on where they are. */
  setField(field: FlowField | undefined): void {
    this.field = field;
  }

  onAdd(map: MapLibreMap, _gl: GL): void {
    // Those of an earlier add, when MapLibre dropped the layer without onRemove.
    this.release();
    this.map = map;
    this.failed = false;
    this.onAdded?.(map);
  }

  onRemove(): void {
    this.release();
    this.map = undefined;
  }

  prerender(gl: GL, options: RenderOptions): void {
    this.drawn = false;
    const field = this.field;
    const map = this.map;
    if (!field || !map) return;
    const resources = this.setUp(gl);
    if (!resources) return;

    try {
      this.upload(resources, field);
      const now = performance.now();
      const dt = this.lastTime === undefined ? 0 : Math.min(Math.max((now - this.lastTime) / 1000, 0), MAX_STEP);
      this.lastTime = now;

      const bounds = map.getBounds();
      const seed = seedRegion(
        { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() },
        field.bounds
      );
      const draw = this.drawProgram(resources, options);
      if (!seed || !draw) return;

      this.step(resources, field, seed, dt, map, (options.defaultProjectionData?.projectionTransition ?? 0) > 0.5);
      this.drawTrails(resources, draw, options, dt, map);
      this.drawn = true;
    } catch (error) {
      // Not again every frame: the renderer draws nothing until it is added again.
      console.error(`[MaplibreX] The flow layer "${this.id}" cannot draw:`, error);
      this.release();
      this.failed = true;
    } finally {
      const gl2 = resources.gl;
      gl2.bindFramebuffer(gl2.FRAMEBUFFER, null);
      gl2.bindVertexArray(null);
    }
  }

  render(_gl: GL, _options: RenderOptions): void {
    const resources = this.resources;
    const trails = resources?.trails;
    if (!this.drawn || !resources || !trails) return;
    const { gl, composite } = resources;

    // The depth state stays as MapLibre set it for the layer's place: an
    // opaque layer above, drawn first in MapLibre's opaque pass, hides the
    // trails under it, as `before_id` asks.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(composite.program);
    bindTexture(gl, trails.textures[trails.latest]);
    setInt(gl, composite, 'u_screen', 0);
    setFloats(gl, composite, { u_opacity: this.settings.opacity });
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Delete the renderer's resources, if it has them; it draws nothing from
   * then on, until its next frame sets them up again. Not in a lost context:
   * they went with it.
   */
  release(): void {
    const resources = this.resources;
    this.resources = undefined;
    this.drawn = false;
    this.lastTime = undefined;
    this.lastCamera = undefined;
    if (!resources || resources.gl.isContextLost()) return;

    const { gl } = resources;
    for (const program of [resources.update, resources.fade, resources.composite, ...resources.draws.values()]) {
      if (program) gl.deleteProgram(program.program);
    }
    gl.deleteTransformFeedback(resources.feedback);
    gl.deleteTexture(resources.field);
    gl.deleteTexture(resources.ramp);
    if (resources.particles) deleteParticles(gl, resources.particles);
    if (resources.trails) deleteTrails(gl, resources.trails);
  }

  /** Drop the resources without a call to the context: the map they were on is gone. */
  forget(): void {
    this.resources = undefined;
    this.drawn = false;
    this.lastTime = undefined;
    this.lastCamera = undefined;
  }

  /** The resources, set up on the first frame drawn since the renderer was added; undefined, logged once, when they cannot be. */
  private setUp(gl: GL): Resources | undefined {
    if (this.resources || this.failed) return this.resources;
    if (!isWebGL2(gl)) {
      this.failed = true;
      console.error(`[MaplibreX] The flow layer "${this.id}" needs WebGL 2, which this map does not have: it draws nothing.`);
      return undefined;
    }

    const programs: WebGLProgram[] = [];
    const program = (vertex: string, fragment: string, varyings?: string[]): ShaderProgram => {
      const linked = customWebGLManager.createProgram(gl, vertex, fragment, this.id, { transformFeedbackVaryings: varyings });
      programs.push(linked);
      return customWebGLManager.getLocations(gl, linked);
    };
    const textures: WebGLTexture[] = [];
    try {
      const update = program(UPDATE_VERTEX, UPDATE_FRAGMENT, [STATE_VARYING]);
      const fade = program(SCREEN_VERTEX, FADE_FRAGMENT);
      const composite = program(SCREEN_VERTEX, COMPOSITE_FRAGMENT);
      const feedback = gl.createTransformFeedback();
      if (!feedback) throw new Error('Failed to create transform feedback');
      textures.push(newTexture(gl, gl.LINEAR, gl.CLAMP_TO_EDGE), newTexture(gl, gl.LINEAR, gl.CLAMP_TO_EDGE));
      this.resources = { gl, update, fade, composite, draws: new Map(), feedback, field: textures[0], ramp: textures[1], rampRange: [0, 1] };
      return this.resources;
    } catch (error) {
      programs.forEach((linked) => gl.deleteProgram(linked));
      textures.forEach((texture) => gl.deleteTexture(texture));
      this.failed = true;
      console.error(`[MaplibreX] The flow layer "${this.id}" cannot set up its WebGL resources:`, error);
      return undefined;
    }
  }

  /** The draw program of the projection drawn, compiled with its prelude the first time; undefined, logged, when it cannot be. */
  private drawProgram(resources: Resources, options: RenderOptions): ShaderProgram | undefined {
    const shaderData = options.shaderData;
    const variant = shaderData?.variantName ?? 'mercator';
    if (resources.draws.has(variant)) return resources.draws.get(variant) ?? undefined;

    const { gl } = resources;
    try {
      const vertex = drawVertex(shaderData?.vertexShaderPrelude ?? MERCATOR_PRELUDE, shaderData?.define ?? '');
      const program = customWebGLManager.getLocations(gl, customWebGLManager.createProgram(gl, vertex, DRAW_FRAGMENT, this.id));
      resources.draws.set(variant, program);
      return program;
    } catch (error) {
      resources.draws.set(variant, null);
      console.error(`[MaplibreX] The flow layer "${this.id}" cannot draw on the "${variant}" projection:`, error);
      return undefined;
    }
  }

  /** Bring the GPU's ramp, field and particles in line with the settings and the field. */
  private upload(resources: Resources, field: FlowField): void {
    const { gl } = resources;
    const stops = this.settings.colorRamp;
    if (!resources.rampIn || !isEqual(resources.rampIn, stops)) {
      const ramp = rampOf(stops);
      bindTexture(gl, resources.ramp);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, RAMP_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, ramp.pixels);
      resources.rampIn = stops;
      resources.rampRange = [ramp.min, ramp.max];
    }

    if (resources.fieldIn !== field) {
      bindTexture(gl, resources.field);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapsAround(field.bounds) ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      const pixels = prepareField(field, field.uRange, field.vRange);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, field.width, field.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      resources.fieldIn = field;
    }

    if (resources.particles?.count !== this.settings.particles) this.resizeParticles(resources);
  }

  /** New particle buffers for the particle count, the states of the old ones copied in, as many as fit. */
  private resizeParticles(resources: Resources): void {
    const { gl } = resources;
    const count = this.settings.particles;
    const buffers = [gl.createBuffer(), gl.createBuffer()];
    const arrays = [gl.createVertexArray(), gl.createVertexArray()];
    if (!buffers.every(Boolean) || !arrays.every(Boolean)) throw new Error('Failed to create the particle buffers');

    buffers.forEach((buffer, i) => {
      // Zeros: no particle is anywhere yet, so each starts on the first step.
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, count * STATE_BYTES, gl.DYNAMIC_COPY);
      gl.bindVertexArray(arrays[i]);
      gl.enableVertexAttribArray(STATE_LOCATION);
      gl.vertexAttribPointer(STATE_LOCATION, 4, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    const old = resources.particles;
    if (old) {
      gl.bindBuffer(gl.COPY_READ_BUFFER, old.buffers[old.read]);
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, buffers[0]);
      gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, Math.min(old.count, count) * STATE_BYTES);
      gl.bindBuffer(gl.COPY_READ_BUFFER, null);
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
      deleteParticles(gl, old);
    }
    resources.particles = {
      count,
      buffers: buffers as [WebGLBuffer, WebGLBuffer],
      arrays: arrays as [WebGLVertexArrayObject, WebGLVertexArrayObject],
      read: 0
    };
  }

  /**
   * Move every particle one step of `dt` seconds along `field`, from one
   * buffer into the other. On a `sphere` (a globe, while it is drawn as
   * one), particles start evenly over its surface.
   */
  private step(resources: Resources, field: FlowField, seed: SeedRegion, dt: number, map: MapLibreMap, sphere: boolean): void {
    const { gl, update, feedback } = resources;
    const particles = resources.particles as Particles;

    gl.useProgram(update.program);
    bindTexture(gl, resources.field);
    setInt(gl, update, 'u_field', 0);
    setInt(gl, update, 'u_wrap', wrapsAround(field.bounds) ? 1 : 0);
    setInt(gl, update, 'u_sphere', sphere ? 1 : 0);
    setFloats(gl, update, {
      u_bounds: field.bounds,
      u_u_range: field.uRange,
      u_v_range: field.vRange,
      u_seed: [seed.west, seed.width, mercatorY(seed.north), mercatorY(seed.south)],
      u_step: (this.settings.speedFactor * dt) / (TILE_SIZE * 2 ** map.getZoom()),
      u_drop: Math.min(1, dt / LIFETIME)
    });
    const frame = update.uniforms.u_frame;
    if (frame) gl.uniform1ui(frame, Math.floor(Math.random() * 0xffffffff));

    gl.bindVertexArray(particles.arrays[particles.read]);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, particles.buffers[1 - particles.read]);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, particles.count);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.bindVertexArray(null);
    particles.read = particles.read === 0 ? 1 : 0;
  }

  /** Draw the last trails, faded, then the particles, into the other trails texture. */
  private drawTrails(resources: Resources, draw: ShaderProgram, options: RenderOptions, dt: number, map: MapLibreMap): void {
    const { gl } = resources;
    const particles = resources.particles as Particles;
    const trails = this.trails(resources);
    const projection = options.defaultProjectionData;

    const camera = [trails.width, trails.height, projection?.projectionTransition ?? 0, ...Array.from(projection?.mainMatrix ?? [])];
    const moved = !isEqual(camera, this.lastCamera);
    this.lastCamera = camera;
    const target = trails.latest === 0 ? 1 : 0;

    gl.bindFramebuffer(gl.FRAMEBUFFER, trails.framebuffers[target]);
    gl.viewport(0, 0, trails.width, trails.height);
    for (const capability of [gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE, gl.BLEND]) gl.disable(capability);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.settings.trail > 0 && !moved && !trails.empty) {
      const { fade } = resources;
      gl.useProgram(fade.program);
      bindTexture(gl, trails.textures[trails.latest]);
      setInt(gl, fade, 'u_screen', 0);
      setFloats(gl, fade, { u_fade: this.settings.trail ** (dt * 60) });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(draw.program);
    bindTexture(gl, resources.ramp);
    setInt(gl, draw, 'u_ramp', 0);
    setFloats(gl, draw, {
      u_projection_matrix: projection?.mainMatrix,
      u_projection_fallback_matrix: projection?.fallbackMatrix,
      u_projection_tile_mercator_coords: projection?.tileMercatorCoords,
      u_projection_clipping_plane: projection?.clippingPlane,
      u_projection_transition: projection?.projectionTransition,
      u_point_size: this.settings.particleSize * map.getPixelRatio(),
      u_center_x: (map.getCenter().lng + 180) / 360,
      u_speed_range: resources.rampRange
    });
    gl.bindVertexArray(particles.arrays[particles.read]);
    gl.drawArrays(gl.POINTS, 0, particles.count);
    gl.bindVertexArray(null);

    trails.latest = target;
    trails.empty = false;
  }

  /** The trails, made anew, empty, when the drawing buffer's size changed. */
  private trails(resources: Resources): Trails {
    const { gl } = resources;
    const [width, height] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    const current = resources.trails;
    if (current && current.width === width && current.height === height) return current;
    if (current) deleteTrails(gl, current);

    const make = (): [WebGLTexture, WebGLFramebuffer] => {
      const texture = newTexture(gl, gl.NEAREST, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const framebuffer = gl.createFramebuffer();
      if (!framebuffer) throw new Error('Failed to create framebuffer');
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return [texture, framebuffer];
    };
    const [first, second] = [make(), make()];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    resources.trails = { width, height, textures: [first[0], second[0]], framebuffers: [first[1], second[1]], latest: 0, empty: true };
    return resources.trails;
  }
}
