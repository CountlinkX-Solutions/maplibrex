/**
 * The colour ramp of a flow layer: the colour of a particle by the speed of
 * the flow where it is
 *
 * A ramp is a list of stops, `[speed, colour]`, sorted by speed: a speed
 * below the first stop takes its colour, one above the last stop the last
 * colour, and one between two stops a colour interpolated linearly between
 * theirs, channel by channel. Colours are hexadecimal: `#rgb`, `#rgba`,
 * `#rrggbb` or `#rrggbbaa`.
 *
 * The GPU reads it from a texture of `RAMP_SIZE` texels: texel `i` holds the
 * colour of the speed `min + (max - min) * i / (RAMP_SIZE - 1)`, `min` and
 * `max` being the first and last stops.
 */

/** A stop of a ramp: a speed and its colour. */
export type ColorStop = [number, string];

/** A ramp as the GPU reads it: the texels, RGBA, and the speeds of the first and last ones. */
export interface Ramp {
  pixels: Uint8Array;
  min: number;
  max: number;
}

export const RAMP_SIZE = 256;

type RGBA = [number, number, number, number];

const WHITE: RGBA = [255, 255, 255, 255];

/** The RGBA bytes of a hexadecimal colour, or undefined for anything else. */
export function parseHexColor(color: string): RGBA | undefined {
  const match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color);
  if (!match) return undefined;
  let digits = match[1];
  if (digits.length <= 4) digits = [...digits].map((digit) => digit + digit).join('');
  if (digits.length === 6) digits += 'ff';
  return [0, 2, 4, 6].map((at) => parseInt(digits.slice(at, at + 2), 16)) as RGBA;
}

/**
 * The texels of the ramp `stops` make. One stop is one colour, over a range
 * of 1; no stop at all is white. A colour that is not hexadecimal is white
 * (the component checks them).
 */
export function rampOf(stops: ColorStop[]): Ramp {
  const sorted = [...stops].sort((a, b) => a[0] - b[0]);
  const colors = sorted.map(([, color]) => parseHexColor(color) ?? WHITE);
  const min = sorted.length > 0 ? sorted[0][0] : 0;
  const last = sorted.length > 0 ? sorted[sorted.length - 1][0] : 0;
  const max = last > min ? last : min + 1;

  const pixels = new Uint8Array(RAMP_SIZE * 4);
  for (let i = 0; i < RAMP_SIZE; i++) {
    const value = min + ((max - min) * i) / (RAMP_SIZE - 1);
    pixels.set(colorAt(sorted, colors, value), i * 4);
  }
  return { pixels, min, max };
}

/** The colour of `value` on the ramp of the sorted `stops`, whose colours are `colors`. */
function colorAt(stops: ColorStop[], colors: RGBA[], value: number): RGBA {
  if (stops.length === 0) return WHITE;
  const above = stops.findIndex(([stop]) => stop >= value);
  if (above === -1) return colors[colors.length - 1];
  if (above === 0) return colors[0];

  const [from, to] = [stops[above - 1][0], stops[above][0]];
  const t = (value - from) / (to - from);
  return colors[above - 1].map((channel, c) => Math.round(channel + (colors[above][c] - channel) * t)) as RGBA;
}
