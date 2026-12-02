/**
 * ImageHook - the LiveView hook of `<.image>`: an image of the application's
 * on the map, under the component's id, for symbol layers to name in
 * `icon-image` (#123)
 *
 * A ManagedImage (core/managed-image.ts) keeps the image on the map: added
 * once the map is registered and its style takes it, in any template order,
 * back after each style change and on a map rendered again under its id,
 * and removed by `destroyed()`. `updated()` gives it the config's `url`,
 * `width`, `height`, `animation`, `sdf` and `pixelRatio`; `id` and `mapId`
 * are read at mount. An image that cannot be loaded is logged, and pushed
 * as `image:error` when the component asks for it (core/push.ts). An
 * `animation` is one of the built-in animated images
 * (images/animations.ts), drawn each frame.
 */

import type { HookContext, LiveViewHook } from '../types';

import { type AnimationSpec, type ImageSpec, ManagedImage } from '../core/managed-image';
import { push } from '../core/push';

/** The `data-config` `<.image>` renders: `url` (with `width` and `height` when given) or `animation`. */
export interface ImageConfig {
  id: string;
  mapId: string;
  url?: string;
  width?: number;
  height?: number;
  animation?: AnimationSpec;
  sdf?: boolean;
  pixelRatio?: number;
}

interface ImageHookContext extends HookContext {
  _maplibrex_image?: ManagedImage;
}

function readConfig(el: HTMLElement): ImageConfig | undefined {
  const config = el.dataset.config;
  return config ? JSON.parse(config) : undefined;
}

function specOf(config: ImageConfig): ImageSpec {
  const pixelRatio = config.pixelRatio;
  return {
    ...(config.url != null ? { url: config.url } : {}),
    ...(config.width != null && config.height != null ? { width: config.width, height: config.height } : {}),
    ...(config.animation != null ? { animation: config.animation } : {}),
    sdf: config.sdf === true,
    pixelRatio: typeof pixelRatio === 'number' && pixelRatio > 0 ? pixelRatio : 1
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const ImageHook: LiveViewHook = {
  mounted(this: ImageHookContext) {
    try {
      const config = readConfig(this.el);
      if (!config) {
        console.error('[MaplibreX] No config found on image element');
        return;
      }
      const id = config.id;
      this._maplibrex_image = new ManagedImage(config.mapId, id, specOf(config), {
        label: `image "${id}"`,
        onError: (url, error) => push(this, 'image:error', { image_id: id, url, error: errorMessage(error) })
      });
    } catch (error) {
      console.error('[MaplibreX] Error mounting image:', error);
    }
  },

  updated(this: ImageHookContext) {
    const image = this._maplibrex_image;
    if (!image) return;

    try {
      const config = readConfig(this.el);
      if (config) image.update(specOf(config));
    } catch (error) {
      console.error('[MaplibreX] Error updating image:', error);
    }
  },

  destroyed(this: ImageHookContext) {
    const image = this._maplibrex_image;
    if (!image) return;
    this._maplibrex_image = undefined;

    try {
      image.destroy();
    } catch (error) {
      console.error('[MaplibreX] Error destroying image:', error);
    }
  }
};
