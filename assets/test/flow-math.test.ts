/**
 * The CPU side of the flow layer's engine (assets/js/maplibrex/flow): the
 * colour ramp it uploads, the field image as it goes to the GPU, and the
 * region new particles start in.
 */
import { describe, expect, it } from 'vitest';
import { RAMP_SIZE, parseHexColor, rampOf } from '../js/maplibrex/flow/ramp';
import { type Bounds, type FlowField, flowReading, prepareField, readField, wrapsAround } from '../js/maplibrex/flow/field';
import { MAX_LATITUDE, mercatorY, seedRegion } from '../js/maplibrex/flow/seed';

/** The RGBA of texel `i` of `pixels`. */
const texel = (pixels: Uint8Array, i: number) => Array.from(pixels.slice(i * 4, i * 4 + 4));

describe('parseHexColor()', () => {
  it.each([
    ['#f00', [255, 0, 0, 255]],
    ['#f008', [255, 0, 0, 136]],
    ['#3288BD', [50, 136, 189, 255]],
    ['#3288bd80', [50, 136, 189, 128]]
  ])('reads %s', (color, rgba) => {
    expect(parseHexColor(color)).toEqual(rgba);
  });

  it.each(['red', '#12', '#12345', 'rgb(1,2,3)', '#ggg'])('does not read %s', (color) => {
    expect(parseHexColor(color)).toBeUndefined();
  });
});

describe('rampOf()', () => {
  it('spans the stops: its range is the first and last values, interpolated linearly in between', () => {
    const ramp = rampOf([
      [0, '#000000'],
      [10, '#ff0000'],
      [30, '#ffffff']
    ]);

    expect(ramp).toMatchObject({ min: 0, max: 30 });
    expect(ramp.pixels).toHaveLength(RAMP_SIZE * 4);
    expect(texel(ramp.pixels, 0)).toEqual([0, 0, 0, 255]);
    expect(texel(ramp.pixels, RAMP_SIZE - 1)).toEqual([255, 255, 255, 255]);
    // Texel i holds the value min + (max - min) * i / 255: 10 falls at 85.
    expect(texel(ramp.pixels, 85)).toEqual([255, 0, 0, 255]);
    // Halfway from 10 to 30 (texel 170: value 20): halfway from red to white.
    expect(texel(ramp.pixels, 170)).toEqual([255, 128, 128, 255]);
  });

  it('sorts its stops by value', () => {
    const ramp = rampOf([
      [5, '#ffffff'],
      [1, '#000000']
    ]);

    expect(ramp).toMatchObject({ min: 1, max: 5 });
    expect(texel(ramp.pixels, 0)).toEqual([0, 0, 0, 255]);
  });

  it('one stop is one colour, over a range of 1', () => {
    const ramp = rampOf([[2, '#336699']]);

    expect(ramp).toMatchObject({ min: 2, max: 3 });
    expect(texel(ramp.pixels, 0)).toEqual([51, 102, 153, 255]);
    expect(texel(ramp.pixels, RAMP_SIZE - 1)).toEqual([51, 102, 153, 255]);
  });

  it('an empty ramp is white', () => {
    expect(texel(rampOf([]).pixels, 100)).toEqual([255, 255, 255, 255]);
  });
});

describe('prepareField()', () => {
  // Two pixels: one with data, one without (alpha 0).
  const image = { width: 2, height: 1, pixels: new Uint8Array([200, 10, 7, 255, 0, 0, 0, 0]) };

  it('keeps the red and green of a pixel with data, and makes it opaque', () => {
    const pixels = prepareField(image, [-10, 10], [-4, 4]);

    expect(texel(pixels, 0)).toEqual([200, 10, 7, 255]);
  });

  it('gives a pixel without data (alpha under 128) the bytes of a zero flow, and alpha 0', () => {
    // So the GPU's interpolation next to a pixel without data goes towards no flow.
    const pixels = prepareField(image, [-10, 10], [-2, 6]);

    // 0 is halfway from -10 to 10 (byte 128 when rounded), and a quarter from -2 to 6 (byte 64).
    expect(texel(pixels, 1)).toEqual([128, 64, 0, 0]);
  });

  it('clamps the bytes of a zero flow to a range that does not hold 0', () => {
    expect(texel(prepareField(image, [1, 2], [-3, -1]), 1)).toEqual([0, 255, 0, 0]);
  });

  it('leaves the image it was given as it is', () => {
    prepareField(image, [-10, 10], [-4, 4]);

    expect(Array.from(image.pixels)).toEqual([200, 10, 7, 255, 0, 0, 0, 0]);
  });
});

describe('wrapsAround()', () => {
  it.each([
    [[-180, -90, 180, 90], true],
    [[0, -80, 360, 80], true],
    [[-10, 30, 40, 60], false],
    [[120, -60, 300, 60], false]
  ])('%j: %s', (bounds, wraps) => {
    expect(wrapsAround(bounds as [number, number, number, number])).toBe(wraps);
  });
});

describe('mercatorY()', () => {
  it('is 0.5 at the equator, 0 and 1 at the latitudes Mercator ends at', () => {
    expect(mercatorY(0)).toBeCloseTo(0.5, 10);
    expect(mercatorY(MAX_LATITUDE)).toBeCloseTo(0, 6);
    expect(mercatorY(-MAX_LATITUDE)).toBeCloseTo(1, 6);
  });
});

describe('seedRegion()', () => {
  const WORLD: [number, number, number, number] = [-180, -90, 180, 90];
  const view = (west: number, south: number, east: number, north: number) => ({ west, south, east, north });

  it('is the view, with a tenth of its size around it, inside a field that wraps around', () => {
    expect(seedRegion(view(0, 0, 20, 10), WORLD)).toEqual({ west: -2, width: 24, south: -1, north: 11 });
  });

  it('keeps the longitudes of a view across the antimeridian as they are, in a field that wraps around', () => {
    expect(seedRegion(view(170, -10, 190, 10), WORLD)).toEqual({ west: 168, width: 24, south: -12, north: 12 });
  });

  it('is the whole width of a field that wraps around when the view is that wide', () => {
    expect(seedRegion(view(-200, -60, 200, 60), WORLD)).toMatchObject({ west: -180, width: 360 });
  });

  it('stops at the latitudes Mercator ends at', () => {
    expect(seedRegion(view(-180, -89, 180, 89), WORLD)).toMatchObject({ south: -MAX_LATITUDE, north: MAX_LATITUDE });
  });

  it('is the part of a regional field in view', () => {
    expect(seedRegion(view(0, 40, 20, 50), [10, 30, 40, 60])).toEqual({ west: 10, width: 12, south: 39, north: 51 });
  });

  it('finds a regional field across the antimeridian in a view on the other side of it', () => {
    // The field goes from 120°E to 60°W (300° east of Greenwich); the view is at 170°W to 150°W.
    expect(seedRegion(view(-170, 0, -150, 10), [120, -60, 300, 60])).toEqual({ west: 188, width: 24, south: -1, north: 11 });
  });

  it('is null for a view that holds no part of the field', () => {
    expect(seedRegion(view(50, 0, 60, 10), [10, 30, 40, 60])).toBeNull();
    expect(seedRegion(view(10, 0, 20, 10), [10, 30, 40, 60])).toBeNull();
  });
});

describe('readField()', () => {
  // 4 by 2 pixels over the world: each pixel 90° wide and 90° high, centres at
  // 135°W, 45°W, 45°E, 135°E and 45°N, 45°S. Ranges [-10, 10]: byte 0 is -10,
  // 255 is 10, and 51 is -6.
  const byte = (value: number) => Math.round(((value + 10) / 20) * 255);
  const pixel = (u: number, v: number, alpha = 255) => [byte(u), byte(v), 0, alpha];
  const field = (bounds: Bounds = [-180, -90, 180, 90]): FlowField => ({
    width: 4,
    height: 2,
    pixels: new Uint8Array([
      ...pixel(10, 0), ...pixel(0, 10), ...pixel(-10, 0), ...pixel(0, -10),
      ...pixel(2, 2), ...pixel(2, 2), ...pixel(6, 6, 0), ...pixel(-6, -6)
    ]),
    bounds,
    uRange: [-10, 10],
    vRange: [-10, 10]
  });
  const decoded = (value: number) => -10 + (20 * byte(value)) / 255;

  it('is the decoded value at a pixel centre', () => {
    expect(readField(field(), -135, 45)).toEqual({ u: 10, v: decoded(0) });
    expect(readField(field(), -45, 45)).toEqual({ u: decoded(0), v: 10 });
    expect(readField(field(), 135, -45)).toEqual({ u: decoded(-6), v: decoded(-6) });
  });

  it('interpolates linearly between pixel centres, as the GPU does', () => {
    const halfway = readField(field(), -90, 45)!;

    expect(halfway.u).toBeCloseTo((10 + decoded(0)) / 2, 10);
    expect(halfway.v).toBeCloseTo((decoded(0) + 10) / 2, 10);
  });

  it('wraps around the antimeridian in a field 360 degrees wide', () => {
    // 180°: halfway from the last column's centre (135°E) to the first's (135°W).
    const across = readField(field(), 180, 45)!;

    expect(across.u).toBeCloseTo((decoded(0) + 10) / 2, 10);
    expect(readField(field(), -180, 45)).toEqual(across);
    expect(readField(field(), 540, 45)).toEqual(across);
  });

  it('has no value at a pixel without data, nor where it weighs more than half, as the GPU sees it', () => {
    expect(readField(field(), 45, -45)).toBeNull();
    // 80°E: 61% of the pixel without data (centre 45°E), 39% of the next (135°E).
    expect(readField(field(), 80, -45)).toBeNull();
    expect(readField(field(), 100, -45)).not.toBeNull();
  });

  it('has no value outside the field', () => {
    const regional = field([-20, 0, 20, 10]);

    expect(readField(regional, 0, 5)).not.toBeNull();
    expect(readField(regional, 25, 5)).toBeNull();
    expect(readField(regional, 0, 11)).toBeNull();
    expect(readField(regional, 0, -1)).toBeNull();
  });

  it('finds a point of a regional field across the antimeridian on either side of it', () => {
    const pacific = field([120, -60, 300, 60]);

    expect(readField(pacific, -170, 0)).toEqual(readField(pacific, 190, 0));
    expect(readField(pacific, -170, 0)).not.toBeNull();
    expect(readField(pacific, 0, 0)).toBeNull();
  });
});

// A 1° global grid from a weather model, 360 by 181 points from 90°N to 90°S
// with its first column at 180°W: its pixels are centred on the poles and on
// 180°W, so its bounds, the outer edges of the pixels, go half a degree past
// them (#111). Red is the column halved and green the row, with ranges of
// [0, 255]: a byte decodes to itself.
describe('a 1° global grid with points on the poles and at 180°W (#111)', () => {
  const BOUNDS: Bounds = [-180.5, -90.5, 179.5, 90.5];
  const [width, height] = [360, 181];
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      pixels.set([Math.floor(col / 2), row, 0, 255], (row * width + col) * 4);
    }
  }
  const grid: FlowField = { width, height, pixels, bounds: BOUNDS, uRange: [0, 255], vRange: [0, 255] };
  const view = (west: number, south: number, east: number, north: number) => ({ west, south, east, north });

  it('wraps around', () => {
    expect(wrapsAround(BOUNDS)).toBe(true);
  });

  it('reads each point at its own longitude and latitude, the poles and 180°W included', () => {
    expect(readField(grid, -180, 90)).toEqual({ u: 0, v: 0 });
    expect(readField(grid, 180, 90)).toEqual({ u: 0, v: 0 });
    expect(readField(grid, 0, 0)).toEqual({ u: 90, v: 90 });
    expect(readField(grid, 179, -90)).toEqual({ u: 179, v: 180 });
  });

  it('interpolates across the antimeridian, between the last column (179°E) and the first (180°W)', () => {
    expect(readField(grid, 179.5, 10)).toEqual({ u: 179 / 2, v: 80 });
  });

  it('starts particles within Mercator, whose y is finite, however far the bounds go past the poles', () => {
    const seed = seedRegion(view(-200, -89.9, 200, 89.9), BOUNDS)!;

    expect(seed).toEqual({ west: -180.5, width: 360, south: -MAX_LATITUDE, north: MAX_LATITUDE });
    expect([mercatorY(seed.north), mercatorY(seed.south)].every(Number.isFinite)).toBe(true);
  });
});

describe('flowReading()', () => {
  it.each([
    [0, 10, 0],
    [10, 0, 90],
    [0, -10, 180],
    [-10, 0, 270],
    [5, 5, 45]
  ])('u %d, v %d goes towards %d degrees clockwise from north', (u, v, direction) => {
    const reading = flowReading({ u, v });

    expect(reading.speed).toBeCloseTo(Math.hypot(u, v), 10);
    expect(reading.direction).toBeCloseTo(direction, 10);
    expect(reading).toMatchObject({ u, v });
  });

  it('has no direction where the flow is still', () => {
    expect(flowReading({ u: 0, v: 0 })).toEqual({ u: 0, v: 0, speed: 0, direction: null });
  });
});
