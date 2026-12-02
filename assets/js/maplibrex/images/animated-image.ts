/**
 * AnimatedImage - a built-in animated image as MapLibre draws it, a
 * `StyleImageInterface` (#123)
 *
 * MapLibre calls an image's `render()` once before each frame that uses it
 * (a tile of a layer that names it is drawn), and takes its `data` when it
 * returns true (`ImageManager.dispatchRenderCallbacks`). This class draws
 * there the frame of the time in its animation's period, from the
 * animation's frames (images/animations.ts), the same for every animation.
 *
 * Continuous repaint. MapLibre's example calls `map.triggerRepaint()` from
 * `render()`. The image asks core/repaint.ts instead, the library's one
 * owner of `map.repaint`, which it shares with the animated custom layers
 * and the flow layers and which pauses repaint while the map hook changes
 * the style (#78): `render()` requests continuous repaint, once, and a
 * frame that does not call it ends the request (the map fires `render`
 * after each frame). So the map repaints while a layer draws the image,
 * and rests once none does: a layer removed, its features filtered out or
 * out of view. A frame drawn for any other reason that draws the image
 * again (a camera move, new data) calls `render()`, which asks again. The
 * library does nothing of its own for a hidden page: browsers run no
 * animation frames in a background tab, so MapLibre draws none there.
 *
 * Reduced motion (core/reduced-motion.ts). While the visitor asks for less
 * motion, `render()` draws the still frame once, returns false after that,
 * and asks for no repaint. A change of the setting, or new frames, asks
 * MapLibre for one frame (`triggerRepaint`), which draws the still frame
 * again, or starts the animation.
 *
 * The map. `onAdd` gives the image its map, again after each add (a style
 * rebuilt from scratch drops the image without `onRemove`, and it is added
 * again). `onRemove` ends the repaint; MapLibre also calls it when the WebGL
 * context is lost, before it adds the image back without `onAdd`, so the
 * map stays known and the next `render()` asks again. `leave()` is for a
 * removed map (#82), `dispose()` for the component gone: after it, the
 * image draws its still frame and asks for nothing.
 */

import type { Map, StyleImageInterface } from 'maplibre-gl';

import { followReducedMotion } from '../core/reduced-motion';
import { requestRepaint } from '../core/repaint';
import type { AnimationFrames } from './animations';

export class AnimatedImage implements StyleImageInterface {
  readonly width: number;
  readonly height: number;
  data: Uint8ClampedArray;
  private frames: AnimationFrames;
  /** The map the image was last added to. */
  private map?: Map;
  /** While the image asks for continuous repaint: the map asked, and the end of the request. */
  private repainting?: { map: Map; stop: (mapRemoved?: boolean) => void };
  /** `render()` was called since the last frame ended. */
  private drawn = false;
  /** The visitor asks for less motion. */
  private reduced = false;
  /** `data` holds the still frame of the current frames. */
  private still = false;
  private disposed = false;
  private readonly stopFollowingMotion: () => void;
  private readonly frameEnd = () => {
    if (!this.drawn) this.stopRepaint();
    this.drawn = false;
  };

  /**
   * @param frames what to draw; their size is the image's
   * @param isGone whether a map the image was added to has been removed, so that a request ends without touching it
   */
  constructor(
    frames: AnimationFrames,
    private readonly isGone: (map: Map) => boolean
  ) {
    this.frames = frames;
    this.width = frames.width;
    this.height = frames.height;
    this.data = new Uint8ClampedArray(frames.width * frames.height * 4);
    this.stopFollowingMotion = followReducedMotion((reduced) => this.motionChanged(reduced));
    // What MapLibre copies when the image is added: the still frame, until a frame draws it.
    frames.draw(this.data);
    this.still = true;
  }

  /** Draw `frames`, of the image's size, from the next frame on. */
  setFrames(frames: AnimationFrames): void {
    this.frames = frames;
    this.still = false;
    this.askForFrame();
  }

  onAdd(map: Map): void {
    if (this.disposed || this.map === map) return;
    this.detach();
    this.map = map;
    map.on('render', this.frameEnd);
  }

  onRemove(): void {
    this.stopRepaint();
  }

  render(): boolean {
    this.drawn = true;
    if (this.reduced || this.disposed) {
      if (this.still) return false;
      this.frames.draw(this.data);
      this.still = true;
      return true;
    }
    this.still = false;
    this.askRepaint();
    const period = this.frames.period;
    this.frames.draw(this.data, period > 0 ? (performance.now() % period) / period : 0);
    return true;
  }

  /** `map` was removed: forget it, ending the repaint asked of it without touching it. */
  leave(map: Map): void {
    if (this.map !== map) return;
    this.detach();
    this.map = undefined;
  }

  /** The component is gone: ask for nothing from now on. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopFollowingMotion();
    this.detach();
  }

  private detach(): void {
    this.map?.off('render', this.frameEnd);
    this.stopRepaint();
  }

  private askRepaint(): void {
    const map = this.map;
    if (this.repainting || !map || this.isGone(map)) return;
    this.repainting = { map, stop: requestRepaint(map) };
  }

  private stopRepaint(): void {
    const repainting = this.repainting;
    this.repainting = undefined;
    repainting?.stop(this.isGone(repainting.map));
  }

  /** Ask MapLibre for one frame, which calls `render()` if a layer draws the image. */
  private askForFrame(): void {
    const map = this.map;
    if (map && !this.isGone(map)) map.triggerRepaint();
  }

  private motionChanged(reduced: boolean): void {
    if (reduced === this.reduced) return;
    this.reduced = reduced;
    this.still = false;
    if (reduced) this.stopRepaint();
    this.askForFrame();
  }
}
