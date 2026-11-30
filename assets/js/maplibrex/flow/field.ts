/**
 * The vector field a flow layer follows: an image whose red channel holds
 * the eastward component of the flow (`u`) and whose green channel holds the
 * northward one (`v`)
 *
 * A channel byte `b` stands for `min + (max - min) * b / 255`, `[min, max]`
 * being the component's range (`uRange`, `vRange`). The image covers
 * `bounds`, `[west, south, east, north]` in degrees, the outer edges of its
 * pixels: its columns are evenly spaced in longitude from west to east, its
 * rows evenly spaced in latitude from north (the first row) to south (plate
 * carrée), and each pixel's value is the flow at its centre. Blue is not
 * read. A pixel whose alpha is under 128 has no data (land, in a field of
 * ocean currents): no particle goes there.
 *
 * A field 360 degrees wide (or wider) wraps around: its east edge meets its
 * west edge.
 */

/** `[west, south, east, north]`, in degrees. */
export type Bounds = [number, number, number, number];

/** An image's pixels: RGBA, row by row from the top, four bytes per pixel. */
export interface FieldImage {
  width: number;
  height: number;
  pixels: Uint8Array;
}

/** An image with what its pixels mean. */
export interface FlowField extends FieldImage {
  bounds: Bounds;
  uRange: [number, number];
  vRange: [number, number];
}

/** The alpha from which a pixel has data. */
export const DATA_ALPHA = 128;

/** Whether a field over `bounds` wraps around: it spans 360 degrees of longitude. */
export function wrapsAround(bounds: Bounds): boolean {
  return bounds[2] - bounds[0] >= 360;
}

/**
 * The pixels of `image` as the GPU reads them: those with data as they are,
 * made opaque; those without data with the bytes that stand for no flow
 * (`u` and `v` of 0, clamped to their ranges) and alpha 0. The GPU
 * interpolates between pixels, so next to a pixel without data the flow
 * slows down to nothing, as a current does at a coast, rather than towards
 * whatever a pixel without data held. `image` is left as it is.
 */
export function prepareField(image: FieldImage, uRange: [number, number], vRange: [number, number]): Uint8Array {
  const pixels = new Uint8Array(image.pixels);
  const zero = [zeroByte(uRange), zeroByte(vRange)];
  for (let at = 0; at < pixels.length; at += 4) {
    if (pixels[at + 3] >= DATA_ALPHA) {
      pixels[at + 3] = 255;
    } else {
      pixels[at] = zero[0];
      pixels[at + 1] = zero[1];
      pixels[at + 2] = 0;
      pixels[at + 3] = 0;
    }
  }
  return pixels;
}

/** The byte that stands for 0 in `[min, max]`, clamped to a byte. */
function zeroByte([min, max]: [number, number]): number {
  return Math.min(255, Math.max(0, Math.round((-min / (max - min)) * 255)));
}
