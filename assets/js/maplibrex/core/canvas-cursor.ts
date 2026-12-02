/**
 * canvas-cursor - the cursor the layers on a map show over its canvas
 *
 * A layer shows a cursor while the pointer is on its features (#114; see
 * ManagedLayer's `cursor`). The layers on one map share its canvas, and their
 * features can overlap, so no layer sets the canvas cursor itself: each one
 * claims it when the pointer enters its features and releases it when the
 * pointer leaves them, or when the layer stops showing a cursor (it is
 * removed, its cursor changes, its map goes).
 *
 * While layers hold a claim, the canvas shows the cursor of the one that
 * claimed last: the layer the pointer entered last. A layer that releases its
 * claim leaves the cursor of the others, and once none holds one the canvas
 * gets back the cursor it had before the first claim: the map's own cursor
 * (`''`, which the canvas takes from MapLibre's stylesheet), or one the
 * application set.
 *
 * Claims are kept by canvas: a map rendered again under the same id (#82)
 * has a new canvas, and starts with no claim.
 */

import { sharedState } from './shared-state';

/** The claims on one canvas, by owner, the latest last, and the cursor it had before the first. */
interface Claims {
  before: string;
  cursors: Map<object, string>;
}

/**
 * The claims on each canvas, and the canvas each owner holds a claim on: one
 * set for the page, whichever copy of this module claims (core/shared-state.ts),
 * as the layers of the `maplibrex` bundle and the drawing of `maplibrex/draw`
 * claim the same canvas (#121).
 */
const { claimsByCanvas, canvasOf } = sharedState('canvasCursor', () => ({
  claimsByCanvas: new WeakMap<HTMLElement, Claims>(),
  canvasOf: new WeakMap<object, HTMLElement>()
}));

/**
 * Show `cursor` over `canvas` for `owner`, as its latest claim: it replaces
 * any claim `owner` held, on this canvas or another.
 */
export function claimCursor(canvas: HTMLElement, owner: object, cursor: string): void {
  if (canvasOf.get(owner) !== canvas) releaseCursor(owner);

  let claims = claimsByCanvas.get(canvas);
  if (!claims) {
    claims = { before: canvas.style.cursor, cursors: new Map() };
    claimsByCanvas.set(canvas, claims);
  }
  claims.cursors.delete(owner);
  claims.cursors.set(owner, cursor);
  canvasOf.set(owner, canvas);
  canvas.style.cursor = cursor;
}

/**
 * Drop the claim of `owner`, if it holds one: its canvas shows the cursor of
 * the latest claim left, or, with none left, the cursor it had before the
 * first claim.
 */
export function releaseCursor(owner: object): void {
  const canvas = canvasOf.get(owner);
  if (!canvas) return;
  canvasOf.delete(owner);

  const claims = claimsByCanvas.get(canvas);
  if (!claims) return;
  claims.cursors.delete(owner);

  let latest: string | undefined;
  for (const cursor of claims.cursors.values()) latest = cursor;
  if (latest === undefined) {
    claimsByCanvas.delete(canvas);
    canvas.style.cursor = claims.before;
  } else {
    canvas.style.cursor = latest;
  }
}
