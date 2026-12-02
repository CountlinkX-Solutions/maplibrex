/**
 * The built-in animated images of `<.image animation={...}>` (#123)
 *
 * Each animation is a function from the options the component renders (the
 * keys of its `animation` config other than `type`) and the pixel ratio to
 * the frames of an image: its size in pixels, its period, and `draw`, which
 * writes a frame into the image's pixels. images/animated-image.ts turns
 * those frames into a MapLibre `StyleImageInterface`, and does everything
 * else for every animation alike: the repaint, reduced motion, the map.
 * So a new built-in is a module like pulse.ts and one entry here, with its
 * attributes in `MaplibreX.Components.Image`; neither the hook nor
 * core/managed-image.ts changes. The table is internal: applications draw
 * animated images of their own with MapLibre's API.
 */

import { type PulseOptions, pulseFrames } from './pulse';

/** The frames of an animated image. */
export interface AnimationFrames {
  /** The image's size, in pixels. */
  width: number;
  height: number;
  /** How long one cycle of the animation lasts, in milliseconds. */
  period: number;
  /**
   * Draw into `data`, `width * height * 4` bytes of RGBA without
   * premultiplied alpha, the frame at `phase` of a cycle (0 at its start, up
   * to 1 at its end), or, without a phase, the still frame shown to visitors
   * who ask for less motion.
   */
  draw(data: Uint8ClampedArray, phase?: number): void;
}

/** The frames of an animation, from its options and the pixel ratio. */
export type Animation = (options: Record<string, unknown>, pixelRatio: number) => AnimationFrames;

/** The built-in animations, by the name the component renders as `type`. */
export const ANIMATIONS: Readonly<Record<string, Animation>> = {
  pulse: (options, pixelRatio) => pulseFrames(options as unknown as PulseOptions, pixelRatio)
};
