/**
 * FlowLayerHook - the LiveView hook of `<.flow_layer>`: particles that follow
 * a vector field, such as wind or ocean currents (#86)
 *
 * The layer is a FlowRenderer (flow/flow-renderer.ts), a MapLibre custom
 * layer that a ManagedLayer (core/managed-layer.ts) keeps on the map as it
 * keeps `<.custom_layer>`'s: it is added once the map is registered and its
 * style accepts layers, in any template order; it goes under its `beforeId`
 * layer, or on top; it goes back to its place after each style change the
 * map hook makes, and onto a map rendered again under its map id (#82);
 * `destroyed()` removes it, once a style change in progress has settled.
 *
 * The field. The hook loads the config's `field` image (flow/field-image.ts)
 * and gives it to the renderer with the config's `bounds`, `uRange` and
 * `vRange`. While a new field loads, the one drawn stays; once it has
 * loaded it replaces it, with the ranges of the config then, and the
 * particles carry on from where they are. Only the last field asked for is
 * drawn: one that loads after another was asked for is dropped. New
 * `bounds` or ranges with the same `field` apply to the image the hook has,
 * without loading it again. The hook keeps the image's pixels, so a layer
 * added again (a style rebuilt from scratch, a map rendered again) draws
 * them again without loading them. A field that cannot be loaded is logged,
 * and pushed as `flow:error` when the component asks for it (core/push.ts);
 * the field drawn stays.
 *
 * Every other key of the config follows it after mount without a new layer
 * (#34): the settings (`particles`, `speedFactor`, `trail`, `particleSize`,
 * `opacity`, `colorRamp`) from the next frame, `beforeId` and the zoom range
 * in place, through the ManagedLayer (a zoom bound no longer given adds the
 * same layer again: MapLibre cannot clear one). `id` and `mapId` are read at
 * mount.
 *
 * Continuous repaint (core/repaint.ts). The particles move on every frame,
 * so the layer asks its map for continuous repaint while it is on the map,
 * has a field to draw and the map's zoom is in its zoom range (MapLibre
 * draws a layer from `minzoom` to under `maxzoom`), once however often it is
 * added again. It stops asking outside that range, when the component goes,
 * and on a map that was removed, which it leaves as it is.
 *
 * WebGL resources: see FlowRenderer. `destroyed()` releases them, unless
 * the map was removed: its WebGL context is lost with it.
 */

import type { Map } from 'maplibre-gl';
import type { HookContext, LiveViewHook } from '../types';

import { type DesiredLayer, ManagedLayer, isEqual } from '../core/managed-layer';
import { MapManager } from '../core/map-manager';
import { type EventPusher, push } from '../core/push';
import { requestRepaint } from '../core/repaint';
import type { Bounds, FieldImage } from '../flow/field';
import { loadFieldImage } from '../flow/field-image';
import { FlowRenderer, type FlowSettings } from '../flow/flow-renderer';
import type { ColorStop } from '../flow/ramp';

/** The `data-config` `<.flow_layer>` renders; keys whose assign is nil are left out. */
export interface FlowLayerConfig {
  id: string;
  mapId: string;
  field: string;
  bounds: Bounds;
  uRange: [number, number];
  vRange: [number, number];
  particles: number;
  speedFactor: number;
  trail: number;
  particleSize: number;
  opacity: number;
  colorRamp: ColorStop[];
  beforeId?: string;
  minZoom?: number;
  maxZoom?: number;
}

/** What a field image means, from the config. */
interface FieldSpec {
  url: string;
  bounds: Bounds;
  uRange: [number, number];
  vRange: [number, number];
}

function settingsOf(config: FlowLayerConfig): FlowSettings {
  const { particles, speedFactor, trail, particleSize, opacity, colorRamp } = config;
  return { particles, speedFactor, trail, particleSize, opacity, colorRamp };
}

function specOf(config: FlowLayerConfig): FieldSpec {
  return { url: config.field, bounds: config.bounds, uRange: config.uRange, vRange: config.vRange };
}

/** Whether MapLibre draws a layer of `config` at `zoom` (`StyleLayer.isHidden`). */
function inZoomRange(config: FlowLayerConfig, zoom: number): boolean {
  return !(config.minZoom != null && zoom < config.minZoom) && !(config.maxZoom != null && zoom >= config.maxZoom);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One `<.flow_layer>`: its config, its field and the FlowRenderer kept on the map. */
class FlowLayer {
  private config: FlowLayerConfig;
  private readonly renderer: FlowRenderer;
  private readonly managed: ManagedLayer;
  /** The map the layer was last added to. */
  private map?: Map;
  /** The last field image loaded, by its URL. */
  private loaded?: { url: string; image: FieldImage };
  /** The URL being loaded, if any. */
  private loading?: string;
  /** What the renderer draws: the spec of its field. */
  private shown?: FieldSpec;
  /** While the layer animates on a map: that map, and the end of its request for continuous repaint. */
  private repainting?: { map: Map; stop: (mapRemoved?: boolean) => void };
  /** The map's `zoom` listener, which follows the zoom range, and the map it is on. */
  private zoomListener?: { map: Map; listener: () => void };
  private destroyed = false;

  constructor(
    config: FlowLayerConfig,
    private readonly hook: EventPusher
  ) {
    this.config = config;
    this.renderer = new FlowRenderer(config.id, settingsOf(config), (map) => this.added(map));
    this.managed = new ManagedLayer(config.mapId, config.id, this.desired(config), {
      label: `flow layer "${config.id}"`
    });
    this.followField();
  }

  update(next: FlowLayerConfig): void {
    this.config = next;
    this.renderer.setSettings(settingsOf(next));
    this.managed.update(this.desired(next));
    this.followField();
    this.followRepaint();
  }

  destroy(): void {
    this.destroyed = true;
    this.managed.destroy();
    const map = this.map;
    const mapRemoved = !map || !this.isRegistered(map);
    this.detachZoomListener();
    this.repainting?.stop(mapRemoved);
    this.repainting = undefined;
    // Nothing to draw, so nothing set up again while a style change holds the removal back.
    this.renderer.setField(undefined);
    if (mapRemoved) {
      this.renderer.forget();
    } else {
      this.renderer.release();
    }
  }

  /** The layer the ManagedLayer keeps: always this renderer, so a new config never makes a new one. */
  private desired(config: FlowLayerConfig): DesiredLayer {
    return {
      spec: {
        type: 'custom',
        ...(config.minZoom != null ? { minzoom: config.minZoom } : {}),
        ...(config.maxZoom != null ? { maxzoom: config.maxZoom } : {})
      },
      beforeId: config.beforeId ?? undefined,
      custom: this.renderer
    };
  }

  /** Draw the config's field: the image the hook has, with the config's spec, or load it. */
  private followField(): void {
    const url = this.config.field;
    if (this.loaded?.url === url) {
      this.loading = undefined;
      this.show(this.loaded.image);
      return;
    }
    if (this.loading === url) return;

    this.loading = url;
    loadFieldImage(url).then(
      (image) => {
        if (this.destroyed || this.loading !== url) return;
        this.loading = undefined;
        this.loaded = { url, image };
        if (this.config.field === url) this.show(image);
      },
      (error) => {
        if (this.destroyed || this.loading !== url) return;
        this.loading = undefined;
        const id = this.config.id;
        console.error(`[MaplibreX] The flow layer "${id}" cannot load its field "${url}":`, error);
        push(this.hook, 'flow:error', { layer_id: id, layerId: id, field: url, error: errorMessage(error) });
      }
    );
  }

  /** Give the renderer `image` with the config's spec, unless it draws that already. */
  private show(image: FieldImage): void {
    const spec = specOf(this.config);
    if (isEqual(spec, this.shown)) return;
    this.shown = spec;
    this.renderer.setField({ ...image, bounds: spec.bounds, uRange: spec.uRange, vRange: spec.vRange });
    this.followRepaint();
  }

  /** The renderer is on `map` (again). */
  private added(map: Map): void {
    this.map = map;
    if (this.zoomListener?.map !== map) {
      this.detachZoomListener();
      const listener = () => this.followRepaint();
      map.on('zoom', listener);
      this.zoomListener = { map, listener };
    }
    this.followRepaint();
  }

  private detachZoomListener(): void {
    const attached = this.zoomListener;
    this.zoomListener = undefined;
    if (attached) attached.map.off('zoom', attached.listener);
  }

  /**
   * Ask for continuous repaint on the map while the layer draws a field there
   * within its zoom range, once however often it is added again, and stop
   * asking otherwise.
   */
  private followRepaint(): void {
    if (this.destroyed) return;
    const map = this.map;
    if (this.repainting && this.repainting.map !== map) {
      // A map rendered again under the same id: the one asked is gone.
      this.repainting.stop(true);
      this.repainting = undefined;
    }
    if (!map || !this.isRegistered(map)) return;

    const wanted = this.shown !== undefined && inZoomRange(this.config, map.getZoom());
    if (wanted && !this.repainting) {
      this.repainting = { map, stop: requestRepaint(map) };
    } else if (!wanted && this.repainting) {
      this.repainting.stop();
      this.repainting = undefined;
    }
  }

  /** Whether `map` is still the map registered under the layer's `mapId`: its hook unregisters it once removed. */
  private isRegistered(map: Map): boolean {
    return MapManager.has(this.config.mapId) && MapManager.get(this.config.mapId) === map;
  }
}

interface FlowLayerHookContext extends HookContext {
  _maplibrex_flow_layer?: FlowLayer;
}

function readConfig(el: HTMLElement): FlowLayerConfig | undefined {
  const config = el.dataset.config;
  return config ? JSON.parse(config) : undefined;
}

export const FlowLayerHook: LiveViewHook = {
  mounted(this: FlowLayerHookContext) {
    try {
      const config = readConfig(this.el);
      if (!config) {
        console.error('[MaplibreX] No config found on flow layer element');
        return;
      }
      this._maplibrex_flow_layer = new FlowLayer(config, this);
    } catch (error) {
      console.error('[MaplibreX] Error mounting flow layer:', error);
    }
  },

  updated(this: FlowLayerHookContext) {
    const layer = this._maplibrex_flow_layer;
    if (!layer) return;

    try {
      const config = readConfig(this.el);
      if (config) layer.update(config);
    } catch (error) {
      console.error('[MaplibreX] Error updating flow layer:', error);
    }
  },

  destroyed(this: FlowLayerHookContext) {
    const layer = this._maplibrex_flow_layer;
    if (!layer) return;
    this._maplibrex_flow_layer = undefined;

    try {
      layer.destroy();
    } catch (error) {
      console.error('[MaplibreX] Error destroying flow layer:', error);
    }
  }
};
