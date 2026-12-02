/**
 * The pulse - the built-in animated image of `<.image animation={:pulse}>` (#123)
 *
 * MapLibre's "add an animated icon to the map" example: a dot of `color`
 * with a white rim, and a halo of the same colour that grows from the dot
 * to the edge of the image and fades out, once every `period`
 * milliseconds. The image is `size` CSS pixels on each side, drawn on
 * `size * pixelRatio` pixels. The dot's radius is 0.3 of the half side;
 * the halo's goes from there to the edge over a period, its opacity from 1
 * to 0; the rim is 3% of the side wide at the start of a period, 1% at its
 * end, centred on the dot's edge.
 *
 * It is drawn straight into the image's pixels, without a canvas, so that
 * the same code draws it in a browser and in a test: each pixel is the
 * halo, the dot and the rim laid over each other, each covering the pixel
 * by how far its centre lies inside the circle's edge (within half a pixel
 * either side), which smooths the edges. The pixels are RGBA without
 * premultiplied alpha, as `ImageData` holds them. The still frame, for
 * visitors who ask for less motion, is the frame half way through a period.
 */

import type { AnimationFrames } from './animations';

export interface PulseOptions {
  /** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. */
  color: string;
  /** CSS pixels on each side. */
  size: number;
  /** Milliseconds per pulse. */
  period: number;
}

/** What a colour that cannot be read is drawn in: MapLibre's default marker colour. */
const FALLBACK: [number, number, number, number] = [63, 177, 206, 255];

/** Where in a period the still frame is. */
const STILL_PHASE = 0.5;

/** `[red, green, blue, alpha]`, from 0 to 255, of a hexadecimal colour; `undefined` for anything else. */
export function parseHexColor(color: string): [number, number, number, number] | undefined {
  const match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color);
  if (!match) return undefined;
  let hex = match[1];
  if (hex.length <= 4) hex = [...hex].map((digit) => digit + digit).join('');
  if (hex.length === 6) hex += 'ff';
  return [0, 2, 4, 6].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number, number];
}

/** How much of a pixel whose centre is `distance` from the middle a circle of `radius` covers, from 0 to 1. */
function coverage(radius: number, distance: number): number {
  return Math.min(1, Math.max(0, radius - distance + 0.5));
}

/** The frames of a pulse of `options`, on `pixelRatio` pixels per CSS pixel. */
export function pulseFrames(options: PulseOptions, pixelRatio: number): AnimationFrames {
  const side = Math.max(1, Math.round(options.size * pixelRatio));
  const [red, green, blue, alpha] = parseHexColor(options.color) ?? FALLBACK;
  const opacity = alpha / 255;
  const half = side / 2;
  const dot = half * 0.3;

  return {
    width: side,
    height: side,
    period: options.period,
    draw(data: Uint8ClampedArray, phase?: number): void {
      const t = phase ?? STILL_PHASE;
      const halo = dot + half * 0.7 * t;
      const haloOpacity = opacity * (1 - t);
      const rim = side * (0.01 + 0.02 * (1 - t));

      for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
          const distance = Math.hypot(x + 0.5 - half, y + 0.5 - half);
          // The halo, then the dot over it, both in the colour; then the rim, in white.
          let a = haloOpacity * coverage(halo, distance);
          let r = red;
          let g = green;
          let b = blue;
          const dotAlpha = opacity * coverage(dot, distance);
          a = dotAlpha + a * (1 - dotAlpha);
          const rimAlpha = coverage(dot + rim / 2, distance) - coverage(dot - rim / 2, distance);
          if (rimAlpha > 0) {
            const under = a * (1 - rimAlpha);
            a = rimAlpha + under;
            r = (255 * rimAlpha + r * under) / a;
            g = (255 * rimAlpha + g * under) / a;
            b = (255 * rimAlpha + b * under) / a;
          }
          const i = (y * side + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = a * 255;
        }
      }
    }
  };
}
