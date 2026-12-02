/**
 * The pulse (images/pulse.ts), the built-in animated image of
 * `<.image animation={:pulse}>` (#123): MapLibre's "add an animated icon"
 * example, a dot with a white rim and a halo that grows and fades over each
 * period, drawn into the image's pixels without a canvas.
 */
import { describe, expect, it } from 'vitest';
import { ANIMATIONS } from '../js/maplibrex/images/animations';
import { parseHexColor, pulseFrames } from '../js/maplibrex/images/pulse';

const OPTIONS = { color: '#ef4444', size: 32, period: 1000 };

/** The RGBA bytes of pixel (`x`, `y`) of a `width`-wide image. */
function pixelAt(data: Uint8ClampedArray, width: number, x: number, y: number): number[] {
  const i = (y * width + x) * 4;
  return Array.from(data.slice(i, i + 4));
}

describe('parseHexColor', () => {
  it('reads #rgb, #rgba, #rrggbb and #rrggbbaa', () => {
    expect(parseHexColor('#ef4444')).toEqual([239, 68, 68, 255]);
    expect(parseHexColor('#F00')).toEqual([255, 0, 0, 255]);
    expect(parseHexColor('#f008')).toEqual([255, 0, 0, 136]);
    expect(parseHexColor('#ff000080')).toEqual([255, 0, 0, 128]);
  });

  it('reads nothing else', () => {
    for (const color of ['red', '#ff000', 'ef4444', '#gggggg', '']) expect(parseHexColor(color)).toBeUndefined();
  });
});

describe('the pulse', () => {
  it('is a square of its size times the pixel ratio, with the period given', () => {
    expect(pulseFrames(OPTIONS, 2)).toMatchObject({ width: 64, height: 64, period: 1000 });
    expect(pulseFrames({ ...OPTIONS, size: 25 }, 1.5)).toMatchObject({ width: 38, height: 38 });
  });

  it('draws a dot of its colour in the middle, and nothing in the corners', () => {
    const frames = pulseFrames(OPTIONS, 2);
    const data = new Uint8ClampedArray(64 * 64 * 4);

    frames.draw(data, 0);

    expect(pixelAt(data, 64, 31, 31)).toEqual([239, 68, 68, 255]);
    expect(pixelAt(data, 64, 0, 0)[3]).toBe(0);
    expect(pixelAt(data, 64, 63, 63)[3]).toBe(0);
  });

  it('rims the dot in white', () => {
    const frames = pulseFrames(OPTIONS, 2);
    const data = new Uint8ClampedArray(64 * 64 * 4);

    frames.draw(data, 0);

    // The dot's radius is 0.3 of the half side, 9.6 pixels: pixel 41 on row 31 is on the rim.
    const [red, green, blue, alpha] = pixelAt(data, 64, 41, 31);
    expect(Math.min(red, green, blue)).toBeGreaterThan(200);
    expect(alpha).toBe(255);
  });

  it('grows its halo from the dot to the edge over a period, fading it out as it goes', () => {
    const frames = pulseFrames(OPTIONS, 2);
    const data = new Uint8ClampedArray(64 * 64 * 4);
    // 19.5 pixels from the middle, about 0.61 of the half side.
    const halo = () => pixelAt(data, 64, 51, 31);

    frames.draw(data, 0.1);
    expect(halo()[3]).toBe(0);
    frames.draw(data, 0.5);
    expect(halo()).toEqual([239, 68, 68, expect.closeTo(128, 0)]);
    frames.draw(data, 0.8);
    expect(halo()[3]).toBeCloseTo(51, 0);
  });

  it('draws the same still frame every time, for visitors who ask for less motion', () => {
    const frames = pulseFrames(OPTIONS, 1);
    const first = new Uint8ClampedArray(32 * 32 * 4);
    const second = new Uint8ClampedArray(32 * 32 * 4).fill(9);

    frames.draw(first);
    frames.draw(second);

    expect(Array.from(second)).toEqual(Array.from(first));
    expect(pixelAt(first, 32, 15, 15)).toEqual([239, 68, 68, 255]);
  });
});

describe('the built-in animations', () => {
  it('are the pulse, and no other', () => {
    expect(Object.keys(ANIMATIONS)).toEqual(['pulse']);
    expect(ANIMATIONS.pulse(OPTIONS, 1)).toMatchObject({ width: 32, height: 32, period: 1000 });
  });
});
