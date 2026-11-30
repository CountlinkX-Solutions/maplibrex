/**
 * Loading a flow layer's field image (field.ts) into its pixels
 *
 * The image is fetched (so a URL on another origin needs CORS) and decoded
 * with neither colour-space conversion nor premultiplied alpha
 * (`createImageBitmap`), since its channels are data, not colours: a colour
 * profile or gamma in the file would otherwise change the values. Its
 * pixels are then read through a 2D canvas, whose own premultiplied alpha
 * loses red and green only where alpha is under 255; a pixel with data has
 * alpha 255, and one without data alpha 0, whose red and green are not read.
 */

import type { FieldImage } from './field';

/** The pixels of the image at `url`; rejects with why it could not be loaded or decoded. */
export async function loadFieldImage(url: string): Promise<FieldImage> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob(), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none'
  });
  try {
    const { width, height } = bitmap;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No 2D canvas to read the image with');
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    return { width, height, pixels: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } finally {
    bitmap.close();
  }
}
