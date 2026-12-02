/**
 * The page's one animation frame loop (#136)
 *
 * What the library animates outside MapLibre's own render loop, such as a
 * marker moving to a new position, is drawn here: every callback runs on
 * the same `requestAnimationFrame` frame, rather than each asking for frames
 * of its own, and no frame is asked for while there is no callback.
 *
 * This is not core/repaint.ts. That module holds `map.repaint`, MapLibre's
 * flag that redraws the map on every frame, for what is drawn in the map's
 * canvas (an animated custom layer or image). A marker is a DOM element that
 * MapLibre positions with a CSS transform, and data given to a source
 * redraws the map by itself, so moving them needs no repaint of the map,
 * only a callback per frame.
 *
 * Callbacks get `performance.now()`: what moves on them computes where it
 * is from the time, not from a count of frames, so a tab that was hidden,
 * where the browser draws no frame, is right again on its first frame.
 */

type FrameCallback = (now: number) => void;

const callbacks = new Set<FrameCallback>();
let frame: number | undefined;
/** Whether the callbacks of a frame are running. */
let drawing = false;
/** What `whenFrameDrawn` holds for the end of the frame being drawn. */
const afterFrame = new Set<() => void>();

/**
 * Call `callback` with the time on every animation frame from the next one,
 * until the returned function is called. That function is idempotent, and
 * may be called from a callback.
 */
export function onEveryFrame(callback: FrameCallback): () => void {
  const entry: FrameCallback = (now) => callback(now);
  callbacks.add(entry);
  frame ??= requestAnimationFrame(tick);
  return () => {
    callbacks.delete(entry);
    if (callbacks.size === 0 && frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
  };
}

/**
 * Call `callback` once every callback of the frame being drawn has run, or
 * at once when no frame is being drawn. Asked for several times in a frame,
 * the same function runs once. What follows things that move on the loop,
 * such as the camera following a marker (#139), sees them all where this
 * frame draws them, and moves once per frame however many of them moved.
 */
export function whenFrameDrawn(callback: () => void): void {
  if (drawing) afterFrame.add(callback);
  else callback();
}

function tick(): void {
  frame = undefined;
  const now = performance.now();
  drawing = true;
  // A callback may stop itself or another one: those stopped are skipped.
  for (const callback of [...callbacks]) {
    if (!callbacks.has(callback)) continue;
    run(() => callback(now));
  }
  drawing = false;
  for (const callback of [...afterFrame]) {
    afterFrame.delete(callback);
    run(callback);
  }
  if (callbacks.size > 0) frame ??= requestAnimationFrame(tick);
}

function run(callback: () => void): void {
  try {
    callback();
  } catch (error) {
    console.error('[MaplibreX] Error in an animation frame:', error);
  }
}
