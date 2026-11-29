/**
 * CustomLayerHook - the LiveView hook of `<.custom_layer>`, a WebGL layer
 * that draws particles with the component's shaders, its own or a preset's
 *
 * The layer is a MapLibre custom layer (`ParticleLayer`, below) that a
 * ManagedLayer (core/managed-layer.ts) keeps on the map, as it keeps the
 * layers of the style layer components: it is added once the map is
 * registered and its style accepts layers, in any template order (#17,
 * #12); it goes under its `beforeId` layer, or on top, and on top until a
 * missing `beforeId` layer appears; it goes back to that place after each
 * style change the map hook makes, which a style diff would leave it under
 * the new basemap for (#27); `destroyed()` removes it, once a style change
 * in progress has settled (#51), and leaves a map removed before it as it
 * is.
 *
 * It follows its `data-config` after mount (#34):
 * - new `uniforms` are drawn from the next frame; the layer stays as it is;
 * - a new `beforeId` moves the layer, and a new `minZoom` or `maxZoom` sets
 *   its zoom range in place (a bound no longer given adds the layer again:
 *   MapLibre cannot clear one);
 * - new shaders (`vertexShader`, `fragmentShader`) or a new `preset` make a
 *   new layer, which replaces the old one in its place. Shaders it cannot
 *   use are logged, and the layer stays as it is;
 * - a config that changes nothing changes nothing.
 * `id` and `mapId` are read at mount.
 *
 * `update_uniforms_<id>`, an event the server pushes, sets uniforms without
 * a re-render: they are merged over the current ones and kept until the
 * `uniforms` attribute changes.
 *
 * A layer drawn with a preset's shaders draws with that preset's
 * `defaultUniforms` (shaders/particle-system.ts) where its uniforms do not
 * set them: the `uniforms` attribute and the pushed ones override them key
 * by key (#80).
 *
 * With `u_time` in its uniforms the layer animates: `u_time` is the time
 * since mount, in seconds, whatever value it is given, and the layer asks
 * for continuous repaint (core/repaint.ts), so the map renders every frame
 * while at least one animated layer is on it, and goes back to the
 * `map.repaint` the application had when the last one stops (#81).
 *
 * WebGL resources. A ParticleLayer compiles its program and fills its buffer
 * in `onAdd`, and deletes them in `onRemove`. MapLibre calls neither when it
 * rebuilds the style from scratch or removes the map (`Style._remove` calls
 * no `onRemove`, maplibre-gl 5.24.0 and 6.5.0), so a ParticleLayer added
 * again first deletes those of its earlier add, a replaced one deletes its
 * own, and `destroyed()` deletes them, unless the map was removed: its
 * WebGL context is lost with it.
 */

import type { CustomLayerInterface, Map } from 'maplibre-gl';
import type { HookContext, LiveViewHook } from '../types';
import type { CustomLayerConfig, ShaderProgram } from '../types/custom-webgl';

import { logger } from '../core/logger';
import { type DesiredLayer, ManagedLayer, isEqual } from '../core/managed-layer';
import { MapManager } from '../core/map-manager';
import { requestRepaint } from '../core/repaint';
import { PARTICLE_SYSTEM_PRESETS } from '../shaders/particle-system';
import { customWebGLManager } from '../utils/custom-webgl-manager';

type Uniforms = Record<string, unknown>;
type GL = WebGLRenderingContext | WebGL2RenderingContext;

/** How many particles a layer draws. */
const PARTICLE_COUNT = 1000;

interface Shaders {
  vertex: string;
  fragment: string;
}

/** The config keys a layer's shaders come from: a change to one makes a new layer. */
function shaderKeys(config: CustomLayerConfig): unknown[] {
  return [config.preset, config.vertexShader, config.fragmentShader];
}

interface Preset {
  vertexShader: string;
  fragmentShader: string;
  defaultUniforms: Uniforms;
}

/** The preset `config` names, if it is one of the known ones. */
function presetOf(config: CustomLayerConfig): Preset | undefined {
  const presets: Record<string, Preset> = PARTICLE_SYSTEM_PRESETS;
  return config.preset && Object.hasOwn(presets, config.preset) ? presets[config.preset] : undefined;
}

/** The shaders `config` asks for: its own, and its preset's for those it does not give. */
function shadersOf(config: CustomLayerConfig): Shaders {
  const preset = presetOf(config);
  const vertex = config.vertexShader || preset?.vertexShader;
  const fragment = config.fragmentShader || preset?.fragmentShader;
  if (!vertex || !fragment) throw new Error('Vertex and fragment shaders are required');
  return { vertex, fragment };
}

/** The uniforms a layer of `config` draws with where its own do not set them: its preset's defaults (#80). */
function defaultUniformsOf(config: CustomLayerConfig): Uniforms {
  return { ...presetOf(config)?.defaultUniforms };
}

/** Whether `uniforms` animate the layer. */
function animated(uniforms: Uniforms): boolean {
  return Object.hasOwn(uniforms, 'u_time');
}

/**
 * Random particle positions in MapLibre's mercator coordinates, [0, 1] on
 * both axes, which custom layers draw in: x = (lng + 180) / 360 and
 * y = (180 - 180 / π · ln(tan(π/4 + lat · π/360))) / 360, for latitudes
 * between -85 and 85.
 */
function particlePositions(): Float32Array {
  const positions = new Float32Array(PARTICLE_COUNT * 2);
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const lng = Math.random() * 360 - 180;
    const lat = Math.random() * 170 - 85;
    const mercatorY = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
    positions[i * 2] = (lng + 180) / 360;
    positions[i * 2 + 1] = (180 - (mercatorY * 180) / Math.PI) / 360;
  }
  return positions;
}

/** What a ParticleLayer draws with, in the WebGL context it was added with. */
interface Resources {
  gl: GL;
  program: ShaderProgram;
  buffer: WebGLBuffer;
}

/** The custom layer MapLibre draws: particles at random positions, with `shaders`. */
class ParticleLayer implements CustomLayerInterface {
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  private resources?: Resources;

  /**
   * @param defaults the uniforms drawn where `frame` does not set them: the
   *   defaults of the preset the shaders come from (#80)
   * @param frame the uniforms to draw the next frame with
   * @param onAdded called with the map each time the layer is added to it
   */
  constructor(
    readonly id: string,
    private readonly shaders: Shaders,
    private readonly defaults: Uniforms,
    private readonly frame: () => Uniforms,
    private readonly onAdded: (map: Map) => void
  ) {}

  onAdd(map: Map, gl: GL): void {
    // Those of an earlier add, when MapLibre dropped the layer without onRemove.
    this.release();
    let program: ShaderProgram | undefined;
    try {
      program = customWebGLManager.getLocations(
        gl,
        customWebGLManager.createProgram(gl, this.shaders.vertex, this.shaders.fragment, this.id)
      );
      this.resources = { gl, program, buffer: customWebGLManager.createBuffer(gl, particlePositions()) };
      logger.debug(`[MaplibreX] Custom layer "${this.id}" initialised its WebGL resources`);
    } catch (error) {
      if (program) gl.deleteProgram(program.program);
      console.error(`[MaplibreX] Custom layer "${this.id}" cannot set up its WebGL program:`, error);
    }
    this.onAdded(map);
  }

  render(gl: GL, matrixOrArgs: any): void {
    const resources = this.resources;
    if (!resources) return;
    const { program, buffer } = resources;

    // Support both MapLibre APIs:
    // - Old (< 3.x): render(gl, matrix) where matrix is Float32Array directly
    // - New (>= 3.x): render(gl, args) where args.defaultProjectionData.mainMatrix holds it
    let matrix: Float32Array | number[] | null = null;
    if (matrixOrArgs instanceof Float32Array || Array.isArray(matrixOrArgs)) {
      matrix = matrixOrArgs;
    } else {
      matrix = matrixOrArgs?.defaultProjectionData?.mainMatrix ?? null;
    }

    if (!matrix || matrix.length !== 16) {
      return;
    }

    // ── Save GL state (MapLibre v5 uses WebGL2 + VAOs — must save/restore VAO binding) ──
    const gl2 = gl as WebGL2RenderingContext;
    const prevVAO = gl2.getParameter(gl2.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const prevBlend = gl.isEnabled(gl.BLEND);

    // Unbind VAO so our vertex attribute calls don't corrupt MapLibre's VAO state
    gl2.bindVertexArray(null);

    // ── Render ──
    gl.useProgram(program.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    if (program.uniforms.u_matrix) {
      gl.uniformMatrix4fv(program.uniforms.u_matrix, false, matrix);
    }

    customWebGLManager.setUniforms(gl, program, { ...this.defaults, ...this.frame() });

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    if (program.attributes.a_position !== undefined) {
      gl.enableVertexAttribArray(program.attributes.a_position);
      gl.vertexAttribPointer(program.attributes.a_position, 2, gl.FLOAT, false, 0, 0);
    }

    gl.drawArrays(gl.POINTS, 0, PARTICLE_COUNT);

    // ── Restore GL state ──
    gl.useProgram(prevProgram);
    if (!prevBlend) gl.disable(gl.BLEND);
    if (program.attributes.a_position !== undefined) {
      gl.disableVertexAttribArray(program.attributes.a_position);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    // Restore MapLibre's VAO
    gl2.bindVertexArray(prevVAO);
  }

  onRemove(): void {
    this.release();
  }

  /**
   * Delete the program and buffer, if the layer has them; it draws nothing
   * from then on, until it is added again. Not in a lost context: they went
   * with it.
   */
  release(): void {
    const resources = this.resources;
    this.resources = undefined;
    if (!resources || resources.gl.isContextLost()) return;
    resources.gl.deleteProgram(resources.program.program);
    resources.gl.deleteBuffer(resources.buffer);
  }

  /** Drop the program and buffer without a call to the context: the map they were on is gone. */
  forget(): void {
    this.resources = undefined;
  }
}

/** One `<.custom_layer>`: its config, its uniforms and the ParticleLayer kept on the map. */
class CustomLayer {
  private config: CustomLayerConfig;
  /** The uniforms drawn: the `uniforms` attribute, with those pushed since it last changed merged over it. */
  private uniforms: Uniforms;
  /** When the layer mounted, in seconds: `u_time` counts from then. */
  private readonly startTime = performance.now() / 1000;
  /** The layer drawn with the config's shaders; undefined while they cannot be used. */
  private layer?: ParticleLayer;
  /** Keeps `layer` on the map, from the first layer that can be drawn. */
  private managed?: ManagedLayer;
  /** The map the layer was last added to. */
  private map?: Map;
  /** While the layer animates on a map: that map, and the end of its request for continuous repaint (#81). */
  private repainting?: { map: Map; stop: (mapRemoved?: boolean) => void };

  constructor(config: CustomLayerConfig) {
    this.config = config;
    this.uniforms = { ...(config.uniforms ?? {}) };
    this.layer = this.newLayer(config);
    this.place();
  }

  update(next: CustomLayerConfig): void {
    const previous = this.config;
    this.config = next;
    if (!isEqual(next.uniforms, previous.uniforms)) this.setUniforms({ ...(next.uniforms ?? {}) });

    if (!isEqual(shaderKeys(next), shaderKeys(previous))) {
      const layer = this.newLayer(next);
      if (layer) {
        const replaced = this.layer;
        this.layer = layer;
        this.place();
        // Once the ManagedLayer has taken it off the map, or right away if
        // it waits for a style change to settle, or the map dropped it.
        replaced?.release();
        return;
      }
    }
    this.place();
  }

  /** Merge `uniforms`, pushed by the server, over the current ones. */
  push(uniforms: unknown): void {
    // A push without uniforms has always been ignored.
    if (uniforms == null) return;
    if (typeof uniforms !== 'object' || Array.isArray(uniforms)) {
      console.warn(`[MaplibreX] update_uniforms_${this.config.id} needs a map of uniforms, got:`, uniforms);
      return;
    }
    this.setUniforms({ ...this.uniforms, ...(uniforms as Uniforms) });
  }

  destroy(): void {
    this.managed?.destroy();
    const map = this.map;
    const mapRemoved = !map || !this.isRegistered(map);
    this.repainting?.stop(mapRemoved);
    this.repainting = undefined;
    if (mapRemoved) {
      this.layer?.forget();
    } else {
      this.layer?.release();
    }
  }

  /** A layer with the shaders of `config`, or undefined, logged, when they cannot be used. */
  private newLayer(config: CustomLayerConfig): ParticleLayer | undefined {
    try {
      return new ParticleLayer(
        config.id,
        shadersOf(config),
        defaultUniformsOf(config),
        () => this.frameUniforms(),
        (map) => this.added(map)
      );
    } catch (error) {
      console.error(`[MaplibreX] Cannot use the shaders of custom layer "${config.id}":`, error);
      return undefined;
    }
  }

  /** Keep the current layer on the map, where the config puts it. */
  private place(): void {
    if (!this.layer) return;
    const config = this.config;
    const desired: DesiredLayer = {
      spec: {
        type: 'custom',
        ...(config.minZoom != null ? { minzoom: config.minZoom } : {}),
        ...(config.maxZoom != null ? { maxzoom: config.maxZoom } : {})
      },
      beforeId: config.beforeId ?? undefined,
      custom: this.layer
    };
    if (this.managed) {
      this.managed.update(desired);
    } else {
      this.managed = new ManagedLayer(config.mapId, config.id, desired, { label: `custom layer "${config.id}"` });
    }
  }

  private setUniforms(uniforms: Uniforms): void {
    this.uniforms = uniforms;
    const map = this.map;
    if (!map || !this.isRegistered(map)) return;
    this.followAnimation(map);
    map.triggerRepaint();
  }

  /** The current layer is on `map` (again). */
  private added(map: Map): void {
    this.map = map;
    this.followAnimation(map);
  }

  /**
   * Ask for continuous repaint on `map` while the uniforms animate the layer,
   * once however often the layer is added again, and stop asking when they
   * no longer do (#81).
   */
  private followAnimation(map: Map): void {
    if (this.repainting && this.repainting.map !== map) {
      // A map rendered again under the same id: the one asked is gone.
      this.repainting.stop(true);
      this.repainting = undefined;
    }
    if (animated(this.uniforms) && !this.repainting) {
      this.repainting = { map, stop: requestRepaint(map) };
    } else if (!animated(this.uniforms) && this.repainting) {
      this.repainting.stop();
      this.repainting = undefined;
    }
  }

  /** The uniforms for the next frame: `u_time`, when given, is the time since mount. */
  private frameUniforms(): Uniforms {
    if (!animated(this.uniforms)) return this.uniforms;
    return { ...this.uniforms, u_time: performance.now() / 1000 - this.startTime };
  }

  /** Whether `map` is still the map registered under the layer's `mapId`: its hook unregisters it once removed. */
  private isRegistered(map: Map): boolean {
    return MapManager.has(this.config.mapId) && MapManager.get(this.config.mapId) === map;
  }
}

interface CustomLayerHookContext extends HookContext {
  _maplibrex_custom_layer?: CustomLayer;
}

function readConfig(el: HTMLElement): CustomLayerConfig | undefined {
  const config = el.dataset.config;
  return config ? JSON.parse(config) : undefined;
}

export const CustomLayerHook: LiveViewHook = {
  mounted(this: CustomLayerHookContext) {
    try {
      const config = readConfig(this.el);
      if (!config) {
        console.error('[MaplibreX] No config found on custom layer element');
        return;
      }
      const layer = new CustomLayer(config);
      this._maplibrex_custom_layer = layer;
      this.handleEvent(`update_uniforms_${config.id}`, (payload: any) => layer.push(payload?.uniforms));
    } catch (error) {
      console.error('[MaplibreX] Error mounting custom layer:', error);
    }
  },

  updated(this: CustomLayerHookContext) {
    const layer = this._maplibrex_custom_layer;
    if (!layer) return;

    try {
      const config = readConfig(this.el);
      if (config) layer.update(config);
    } catch (error) {
      console.error('[MaplibreX] Error updating custom layer:', error);
    }
  },

  destroyed(this: CustomLayerHookContext) {
    const layer = this._maplibrex_custom_layer;
    if (!layer) return;
    this._maplibrex_custom_layer = undefined;

    try {
      layer.destroy();
    } catch (error) {
      console.error('[MaplibreX] Error destroying custom layer:', error);
    }
  }
};
