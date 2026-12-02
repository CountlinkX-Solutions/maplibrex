/**
 * ManagedImage - one image kept on a map, under its name, for as long as its
 * component lives (#123)
 *
 * `<.image>` puts an image of the application's on the map
 * (`map.addImage(id, ...)`) for symbol layers to name in `icon-image`. Like
 * ManagedLayer and ManagedSource, on the same ManagedItem base, it waits for
 * its map and for a style that takes changes, holds back while the map hook
 * changes the style (#51), comes back after a style change that drops it,
 * which `styledata` reports, and onto a map rendered again under its map id
 * (#82).
 *
 * Its pixels. An image from a URL is loaded once per URL, with the first
 * map it has: by MapLibre's loader (`map.loadImage`, which goes through the
 * map's `transformRequest`), or, given a width and a height, drawn by the
 * browser at that size times its pixel ratio (images/draw-image.ts), which
 * an SVG needs. The class keeps the pixels, so a style rebuilt from scratch
 * and a map rendered again get them without a new load. While a new URL
 * loads, the image on the map stays as it is; a URL that loads after
 * another was asked for is dropped. A load that fails is logged once and
 * given to `onError`; the image on the map stays, and the URL is not tried
 * again until it is asked for again after another.
 *
 * Missing images. Until its pixels are in, one transparent pixel holds the
 * image's name on the map, put there as soon as the style takes it. A layer
 * that names the image then finds it whenever its tiles ask for it (their
 * workers ask while they lay symbols out, after the layer is added), so
 * MapLibre never finds it missing and logs nothing. Answering MapLibre's
 * `styleimagemissing` would not do that: maplibre-gl 6 warns that the image
 * "could not be loaded" after firing the event, whatever its listeners did
 * (`ImageManager._getImagesForIds`, 6.5.0), and its
 * `setMissingStyleImageResolver` takes one resolver per map, which is the
 * application's. So the class does not listen to it, and leaves it, and the
 * resolver, to the application, for the names no component registers. Once
 * the pixels are in they replace the placeholder (a removal and an add,
 * their size differing), and MapLibre reloads the tiles that asked for the
 * image (`Style._afterImageUpdated`), which then show it. An image whose
 * load failed stays transparent, so the error logged is the one message.
 *
 * After a style change. A style diffed in keeps the images (MapLibre keeps
 * its image manager); a style rebuilt from scratch has none of them, and the
 * image is added again once the change has settled, in the same task as the
 * layers the change held back. Tiles ask for images from their workers, in
 * a later task, so the image is there before any layer that names it is
 * drawn, whichever of them the template renders first.
 *
 * Changes. `update()` takes a new specification. Pixels of the same size,
 * with the same `sdf` and `pixelRatio`, go in place (`updateImage`, then a
 * repaint, which MapLibre does not ask for); anything else removes the
 * image and adds it again. A new `sdf` or `pixelRatio` applies to the
 * pixels the class has, unless they are drawn at a size, which the pixel
 * ratio changes: those are drawn again first.
 *
 * MapLibre fires `styledata` from inside `addImage` and `removeImage`
 * (`Style._afterImageUpdated`, 5.x and 6.x), before they return. The class
 * makes its changes while managed items ignore map events (`whilePaused`):
 * otherwise this very image would reconcile in the middle of its own add,
 * before it has claimed what it added, and take it for an image of the
 * style's. Its wait for a style that takes changes (`waitForStyle`) listens
 * to `styledata` too, outside that pause: an image mounted while the style
 * loads, and added by its `styledata` listener first, would see it go off
 * inside `addImage`; the class ignores a reconcile while it changes its
 * image (`changing`).
 *
 * Animated images. An `animation` instead of a URL is one of the built-in
 * animations (images/animations.ts), drawn each frame by an AnimatedImage
 * (images/animated-image.ts), which MapLibre takes as a
 * `StyleImageInterface` and which asks for continuous repaint while a layer
 * draws it. It has nothing to load: it is on the map, with its first frame,
 * as soon as the style takes it. New options of the same size go to the
 * same image, which draws them from the next frame; a new size (or pixel
 * ratio, or another animation) makes a new image, which replaces it. An
 * animated image is never changed in place with `updateImage`, nor put in
 * place of one: it is removed and added. The image the class no longer
 * needs is disposed of, and draws its still frame until it is replaced.
 *
 * An image with its name already on the map, from the style's sprite or
 * other code, is taken over (#46; see ManagedItem): pixels of its size and
 * options go in place, any other change is skipped with a warning, and
 * `destroy()` leaves it on the map. `destroy()` removes the image the class
 * added, once a style change in progress has settled.
 */

import type { Map, StyleImageMetadata } from 'maplibre-gl';

import { AnimatedImage } from '../images/animated-image';
import { ANIMATIONS } from '../images/animations';
import { drawImage } from '../images/draw-image';
import { logger } from './logger';
import { ManagedItem, isEqual, whilePaused } from './managed-item';
import { isStyleReady } from './style-ready';

/** A built-in animated image: its name in `ANIMATIONS`, and its options. */
export interface AnimationSpec {
  type: string;
  [option: string]: unknown;
}

/** The image a component wants on the map: from a URL, or a built-in animation. */
export interface ImageSpec {
  url?: string;
  /** The size to draw the image at in the browser, before `pixelRatio`: both or neither. */
  width?: number;
  height?: number;
  animation?: AnimationSpec;
  sdf: boolean;
  pixelRatio: number;
}

export interface ManagedImageOptions {
  /** Names the image in console messages, e.g. `image "truck"`. */
  label?: string;
  /** Called once for each load that fails, with its URL and why. */
  onError?: (url: string, error: unknown) => void;
}

/** Pixels `addImage` and `updateImage` take, or an animated image `addImage` takes. */
type Pixels = HTMLImageElement | ImageBitmap | ImageData | { width: number; height: number; data: Uint8Array } | AnimatedImage;

/** What the image on the map was last given, by an add or an update. */
interface Applied {
  pixels: Pixels;
  sdf: boolean;
  pixelRatio: number;
}

/** What holds the image's name until its pixels are in: one transparent pixel. */
const PLACEHOLDER: Pixels = { width: 1, height: 1, data: new Uint8Array(4) };

/** The size, in pixels, `spec` is drawn at in the browser; none for MapLibre's loader. */
function drawSize(spec: ImageSpec): { width: number; height: number } | undefined {
  if (!spec.width || !spec.height) return undefined;
  const pixels = (length: number) => Math.max(1, Math.round(length * spec.pixelRatio));
  return { width: pixels(spec.width), height: pixels(spec.height) };
}

/** What a load of `spec` loads: its URL, and the size it is drawn at, if any; empty without a URL. */
function loadKey(spec: ImageSpec): string {
  const url = spec.url ?? '';
  const size = drawSize(spec);
  return size ? `${size.width}x${size.height} ${url}` : url;
}

/** The options of an animation: its spec without `type`. */
function optionsOf({ type: _type, ...options }: AnimationSpec): Record<string, unknown> {
  return options;
}

function sameApplied(a: Applied | undefined, b: Applied): boolean {
  return a !== undefined && a.pixels === b.pixels && a.sdf === b.sdf && a.pixelRatio === b.pixelRatio;
}

export class ManagedImage extends ManagedItem {
  private desired: ImageSpec;
  private applied?: Applied;
  /** The pixels of the last load that was not dropped, by its load key. */
  private loaded?: { key: string; pixels: Pixels };
  /** The load key being loaded, if any. */
  private loading?: string;
  /** The load key whose load failed, until another is asked for. */
  private failed?: string;
  /** MapLibre refused the last add; the next attempt waits for a new specification. */
  private refused = false;
  /** The class is adding, replacing or removing its image: see the module comment. */
  private changing = false;
  /** The animated image of the desired animation, with the frames it draws, by their options and pixel ratio. */
  private animated?: { key: string; image: AnimatedImage };
  private readonly label: string;

  /** Start keeping image `id` on map `mapId`, from `spec`. */
  constructor(
    mapId: string,
    id: string,
    spec: ImageSpec,
    private readonly options: ManagedImageOptions = {}
  ) {
    super(mapId, id, ['styledata']);
    this.desired = spec;
    this.label = options.label ?? `image "${id}"`;
    this.animate();
    this.start();
  }

  /**
   * Make `spec` the image's desired specification: loaded if it needs other
   * pixels, and applied to the image on the map once they are in, or now
   * when it needs none. While the map hook changes the style, the change
   * waits until the new style is in place (#51).
   */
  update(spec: ImageSpec): void {
    if (this.destroyed || isEqual(this.desired, spec)) return;
    if (loadKey(spec) !== loadKey(this.desired)) this.failed = undefined;
    this.desired = spec;
    this.refused = false;
    this.animate();
    this.load();
    this.whenStyleSettles(() => this.sync());
  }

  /**
   * Stop keeping the image: drop the load in progress, and remove the image
   * if this class added it, once a style change of the map hook has settled.
   * Idempotent.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.loading = undefined;
    this.animated?.image.dispose();
    this.stopWatching();
    const map = this.map;
    if (!map) return;
    this.whenStyleSettles(() => this.removeFrom(map));
    logger.debug(`[MaplibreX] ${this.label} destroyed`);
  }

  protected attach(map: Map): void {
    super.attach(map);
    this.load();
  }

  /** The map was removed (#82): what was on it went with it. */
  protected mapRemoved(map: Map): void {
    this.animated?.image.leave(map);
    this.applied = undefined;
    this.refused = false;
  }

  protected reconcile(): void {
    const map = this.map;
    if (!map || this.destroyed || this.changing) return;

    try {
      const image = map.getImage(this.id);
      if (image) {
        if (!this.owns(image)) this.tookOver('Image', this.label);
        return;
      }
      if (this.refused) return;
      if (!isStyleReady(map)) {
        this.waitForStyle(map);
        return;
      }
      this.add(map);
    } catch (error) {
      this.refused = true;
      this.fail('adding', error);
    }
  }

  private add(map: Map): void {
    const wanted = this.wanted();
    if (!wanted) return;
    const options: Partial<StyleImageMetadata> = { sdf: wanted.sdf, pixelRatio: wanted.pixelRatio };
    this.change(map, () => map.addImage(this.id, wanted.pixels, options));
    const image = map.getImage(this.id);
    if (!image) {
      this.refused = true;
      return;
    }
    this.claim(image);
    this.applied = wanted;
    logger.debug(`[MaplibreX] ${this.label} added to map "${this.mapId}"`);
  }

  /**
   * What the image is to be given now: the animated image of the desired
   * animation, or the pixels loaded for the desired URL, with the desired
   * options. Until those pixels are in, what the image on the map was given
   * stays; an image added meanwhile gets the pixels the class has, or the
   * placeholder. Nothing for an animation the library does not have.
   */
  private wanted(): Applied | undefined {
    if (this.desired.animation) {
      const image = this.animated?.image;
      return image && { pixels: image, sdf: this.desired.sdf, pixelRatio: this.desired.pixelRatio };
    }
    const current = this.loaded?.key === loadKey(this.desired) ? this.loaded.pixels : undefined;
    if (!current && this.applied) return this.applied;
    const pixels = current ?? this.loaded?.pixels ?? PLACEHOLDER;
    return { pixels, sdf: this.desired.sdf, pixelRatio: this.desired.pixelRatio };
  }

  /** Bring the image on the map to what it is to be given, or add it. */
  private sync(): void {
    const map = this.map;
    if (!map || this.destroyed) return;
    const image = map.getImage(this.id);
    if (!image) {
      this.reconcile();
      return;
    }
    const owned = this.owns(image);
    const wanted = this.wanted();
    if (!wanted || (owned ? sameApplied(this.applied, wanted) : wanted.pixels === PLACEHOLDER)) return;

    try {
      // An image drawn by its own `render()` is never changed in place, nor put in place of another.
      const inPlace =
        !(wanted.pixels instanceof AnimatedImage) &&
        !image.userImage?.render &&
        image.data.width === wanted.pixels.width &&
        image.data.height === wanted.pixels.height &&
        Boolean(image.sdf) === wanted.sdf &&
        (image.pixelRatio ?? 1) === wanted.pixelRatio;
      if (inPlace) {
        map.updateImage(this.id, wanted.pixels);
        map.triggerRepaint();
        if (owned) this.applied = wanted;
      } else if (owned) {
        this.change(map, () => {
          map.removeImage(this.id);
          this.add(map);
        });
      } else {
        // Replacing it would remove an image the component did not add (#46).
        this.skipReplacement('Image', this.label);
      }
    } catch (error) {
      this.fail('updating', error);
    }
  }

  /**
   * Make `animated` the animated image of the desired animation: the same
   * one, with new frames, for new options of the same size; a new one
   * otherwise. One the class no longer needs is disposed of.
   */
  private animate(): void {
    const animation = this.desired.animation;
    const previous = this.animated;
    if (!animation) {
      previous?.image.dispose();
      this.animated = undefined;
      return;
    }
    const make = ANIMATIONS[animation.type];
    if (!make) {
      previous?.image.dispose();
      this.animated = undefined;
      const known = Object.keys(ANIMATIONS).map((name) => `"${name}"`).join(', ');
      logger.error(`[MaplibreX] ${this.label} asks for the animation "${animation.type}", which MaplibreX does not have: it has ${known}.`);
      return;
    }
    const key = JSON.stringify([animation, this.desired.pixelRatio]);
    if (previous?.key === key) return;
    const frames = make(optionsOf(animation), this.desired.pixelRatio);
    if (previous && previous.image.width === frames.width && previous.image.height === frames.height) {
      previous.image.setFrames(frames);
      this.animated = { key, image: previous.image };
      return;
    }
    previous?.image.dispose();
    this.animated = { key, image: new AnimatedImage(frames, (map) => !this.isRegistered(map)) };
  }

  /** Load the pixels of the desired specification, unless the class has them or is loading them. */
  private load(): void {
    const map = this.map;
    if (!map || this.destroyed) return;
    const spec = this.desired;
    const url = spec.url;
    const key = loadKey(spec);
    // What loads for an earlier specification is dropped.
    if (!url || this.loaded?.key === key || this.failed === key) {
      this.loading = undefined;
      return;
    }
    if (this.loading === key) return;
    this.loading = key;

    const size = drawSize(spec);
    let pending: Promise<Pixels>;
    try {
      pending = size ? drawImage(url, size.width, size.height) : map.loadImage(url).then((response) => response.data);
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending.then(
      (pixels) => {
        if (this.loading !== key) return;
        this.loading = undefined;
        this.loaded = { key, pixels };
        this.whenStyleSettles(() => this.sync());
      },
      (error: unknown) => {
        if (this.loading !== key) return;
        this.loading = undefined;
        this.failed = key;
        logger.error(`[MaplibreX] The image "${this.id}" on map "${this.mapId}" cannot be loaded from "${url}":`, error);
        this.options.onError?.(url, error);
      }
    );
  }

  /** Remove the image from `map` if this class added it and the map is still there. */
  private removeFrom(map: Map): void {
    // A map removed by its own hook has no style left to remove from.
    if (this.isRegistered(map) && this.owns(map.getImage(this.id))) whilePaused(map, () => map.removeImage(this.id));
  }

  /** Make `edit`, a change to the image on `map`, without reacting to the map events it fires. */
  private change(map: Map, edit: () => void): void {
    const outer = this.changing;
    this.changing = true;
    try {
      whilePaused(map, edit);
    } finally {
      this.changing = outer;
    }
  }

  private fail(action: string, error: unknown): void {
    logger.error(`[MaplibreX] Error ${action} ${this.label}:`, error);
  }
}
