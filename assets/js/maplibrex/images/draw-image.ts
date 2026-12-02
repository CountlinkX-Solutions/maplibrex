/**
 * Drawing an image at a given size, for `<.image>` with `width` and `height` (#123)
 *
 * An SVG has no pixel size of its own for `map.addImage`, and MapLibre's
 * loader decodes it only where it can use an `<img>` (no request headers
 * from `transformRequest`), at the size the file declares, if any. So an
 * image given a width and a height is loaded by the browser in an `<img>`
 * and drawn on a canvas of exactly that many pixels, whatever its format:
 * an SVG is rasterised there, a PNG scaled. The image is requested with
 * CORS (`crossOrigin = "anonymous"`), as MapLibre's loader requests images,
 * so that one from another origin can be read back from the canvas: the
 * server has to allow it, or the load fails.
 */

/** The pixels of the image at `url`, drawn at `width` by `height`; rejects with why it could not be. */
export async function drawImage(url: string, width: number, height: number): Promise<ImageData> {
  const image = new Image(width, height);
  image.crossOrigin = 'anonymous';
  image.src = url;
  try {
    await image.decode();
  } catch {
    // `decode()` says only that the image could not be decoded.
    throw new Error(`The browser could not load or decode the image at ${url}`);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No 2D canvas to draw the image on');
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}
