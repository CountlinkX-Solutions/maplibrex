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
 *
 * The bounds of a grid with points on the poles, or at 180°W, go half a
 * pixel past them (#111), which needs nothing of its own: south and north
 * only map latitudes to rows, and particles stay within Mercator's
 * latitudes (seed.ts).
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

/** The flow at a point: its eastward and northward components. */
export interface Flow {
  u: number;
  v: number;
}

/** The flow at a point as the layer reports it. */
export interface FlowReading extends Flow {
  /** `sqrt(u² + v²)`, in the field's units. */
  speed: number;
  /**
   * The direction the flow goes towards, in degrees clockwise from north
   * (0 north, 90 east): the oceanographic convention. Null where the flow is
   * still.
   */
  direction: number | null;
}

/**
 * The flow of `field` at `lng`, `lat`, as the particles see it: the
 * channels interpolated linearly between pixel centres, as the GPU samples
 * the texture (field.ts's pixels without data making a zero flow, wrapping
 * around in a field that wraps around, clamped to the edge otherwise).
 * Null outside the field, and where pixels without data weigh more than
 * half, as a particle is not drawn there.
 */
export function readField(field: FlowField, lng: number, lat: number): Flow | null {
  const [west, south, east, north] = field.bounds;
  const wraps = wrapsAround(field.bounds);
  const t = (north - lat) / (north - south);
  if (!(t >= 0 && t <= 1)) return null;

  let s: number;
  if (wraps) {
    s = (((lng - west) % 360) + 360) % 360 / 360;
  } else {
    const inField = [lng, lng + 360, lng - 360].find((candidate) => candidate >= west && candidate <= east);
    if (inField === undefined) return null;
    s = (inField - west) / (east - west);
  }

  const { width, height } = field;
  const x = s * width - 0.5;
  const y = t * height - 0.5;
  const [col, row] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - col, y - row];
  const column = (c: number) => (wraps ? ((c % width) + width) % width : Math.min(width - 1, Math.max(0, c)));
  const line = (r: number) => Math.min(height - 1, Math.max(0, r));
  const zero = [zeroByte(field.uRange), zeroByte(field.vRange)];

  // The channel `c` (0 red, 1 green, 3 alpha) at a pixel, as prepareField leaves it.
  const channel = (c: number, r: number, k: number): number => {
    const at = (line(r) * width + column(c)) * 4;
    const data = field.pixels[at + 3] >= DATA_ALPHA;
    if (k === 3) return data ? 255 : 0;
    return data ? field.pixels[at + k] : zero[k];
  };
  const sample = (k: number): number =>
    (1 - fx) * ((1 - fy) * channel(col, row, k) + fy * channel(col, row + 1, k)) +
    fx * ((1 - fy) * channel(col + 1, row, k) + fy * channel(col + 1, row + 1, k));

  if (sample(3) / 255 < 0.5) return null;
  const decode = ([min, max]: [number, number], byte: number) => min + ((max - min) * byte) / 255;
  return { u: decode(field.uRange, sample(0)), v: decode(field.vRange, sample(1)) };
}

/** The speed and direction of `flow`. */
export function flowReading({ u, v }: Flow): FlowReading {
  const speed = Math.hypot(u, v);
  const direction = speed === 0 ? null : (((Math.atan2(u, v) * 180) / Math.PI) % 360 + 360) % 360;
  return { u, v, speed, direction };
}
