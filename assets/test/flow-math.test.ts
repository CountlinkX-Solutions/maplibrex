/**
 * The CPU side of the flow layer's engine (assets/js/maplibrex/flow): the
 * colour ramp it uploads, the field image as it goes to the GPU, and the
 * region new particles start in.
 */
import { describe, expect, it } from 'vitest';
import { RAMP_SIZE, parseHexColor, rampOf } from '../js/maplibrex/flow/ramp';
import { prepareField, wrapsAround } from '../js/maplibrex/flow/field';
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
