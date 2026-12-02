/**
 * images/draw-image.ts: an image given a width and a height (an SVG) is
 * loaded by the browser and drawn on a canvas of exactly that size (#123).
 * jsdom decodes no image and has no 2D canvas, so both are stubbed here;
 * the real drawing is checked in a browser.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawImage } from '../js/maplibrex/images/draw-image';

/** The `<img>` elements created, with what they were given. */
const images: FakeImage[] = [];
let decoding: () => Promise<void> = () => Promise.resolve();

class FakeImage {
  crossOrigin: string | null = null;
  src = '';
  constructor(
    public width?: number,
    public height?: number
  ) {
    images.push(this);
  }
  decode(): Promise<void> {
    return decoding();
  }
}

function stubCanvas() {
  const context = {
    drawImage: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, width: number, height: number) => ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4)
    }))
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  return context;
}

afterEach(() => {
  images.length = 0;
  decoding = () => Promise.resolve();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('drawImage', () => {
  it('loads the image with CORS and draws it at exactly the size asked for', async () => {
    vi.stubGlobal('Image', FakeImage);
    const context = stubCanvas();

    const pixels = await drawImage('/icons/truck.svg', 48, 32);

    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({ src: '/icons/truck.svg', crossOrigin: 'anonymous' });
    expect(context.drawImage).toHaveBeenCalledWith(images[0], 0, 0, 48, 32);
    expect(pixels).toMatchObject({ width: 48, height: 32 });
    expect(pixels.data).toHaveLength(48 * 32 * 4);
  });

  it('rejects with the URL when the browser cannot load or decode the image', async () => {
    vi.stubGlobal('Image', FakeImage);
    stubCanvas();
    decoding = () => Promise.reject(new DOMException('The source image cannot be decoded.', 'EncodingError'));

    await expect(drawImage('/icons/missing.svg', 24, 24)).rejects.toThrow('/icons/missing.svg');
  });

  it('rejects when there is no 2D canvas to draw on', async () => {
    vi.stubGlobal('Image', FakeImage);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

    await expect(drawImage('/icons/truck.svg', 24, 24)).rejects.toThrow('No 2D canvas');
  });
});
