/**
 * Control room - how much of its map a tall control can take (#177, #206)
 *
 * A control in a corner of the map grows away from it: down from a top
 * corner, up from a bottom one. MapLibre's corners do not stop it at the
 * edge of the map, whose element clips what passes it (`overflow: hidden`):
 * a long legend, or the open panel of a layer switcher under other controls
 * in a crowded corner, ran past the bottom of the map, and what was there
 * could be neither pointed at nor scrolled to. So those controls take no
 * more height than the room left in the map, measured on the screen, and
 * scroll inside: `roomIn` is the height from the control's top to the
 * bottom of the map's element (a top corner), or from the top of the map's
 * element to the control's bottom (a bottom corner), less the 10px MapLibre
 * leaves between a control and the edge.
 *
 * CSS alone cannot know that room: the height of the map, and of the
 * controls above in the corner, are not known from inside a control. It
 * changes when the map resizes and when a control of the same corner
 * changes size (another one added, a legend collapsed, a panel opened):
 * `followRoom` calls back for both, the second through a `ResizeObserver`
 * on the corner, where the browser has one, on the next frame, so that the
 * measure that follows does not change sizes inside the observer's own
 * notification.
 *
 * `reveal` scrolls a control's scrolling part the least that shows an
 * element of it, as the browser does for a focused element inside a
 * scroller, here done for the row of an entry focused from the keyboard.
 */

import type { Map } from 'maplibre-gl';

/** The space MapLibre leaves between a control and the edge of the map, in pixels. */
export const MAP_MARGIN = 10;

/**
 * The height `element`, a control or a part of one, can take inside
 * `container`, the map's element, growing up from a bottom corner
 * (`fromBottom`) or down from a top one; undefined while the map's element
 * is not laid out (no height), as in a tab not shown.
 */
export function roomIn(container: HTMLElement, element: HTMLElement, fromBottom: boolean): number | undefined {
  const map = container.getBoundingClientRect();
  if (map.height <= 0) return undefined;
  const box = element.getBoundingClientRect();
  const room = fromBottom ? box.bottom - map.top : map.bottom - box.top;
  return Math.floor(room - MAP_MARGIN);
}

/** Scroll `scroller` the least that brings `element`, inside it, into view. */
export function reveal(scroller: HTMLElement, element: Element): void {
  const view = scroller.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  if (box.top < view.top) {
    scroller.scrollTop -= view.top - box.top;
  } else if (box.bottom > view.bottom) {
    scroller.scrollTop += box.bottom - view.bottom;
  }
}

/**
 * Call `measure` when the room of `control`, the element of a control on
 * `map`, may have changed: when the map resizes, and on the next frame after
 * the control's corner changes size, or after this starts. Returns a
 * function that stops.
 */
export function followRoom(map: Map, control: HTMLElement, measure: () => void): () => void {
  let frame: number | undefined;
  const schedule = () => {
    if (frame !== undefined || typeof requestAnimationFrame === 'undefined') return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      measure();
    });
  };
  const onResize = () => measure();
  map.on('resize', onResize);

  const corner = control.parentElement;
  const observer = corner && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : undefined;
  if (corner) observer?.observe(corner);
  schedule();

  return () => {
    map.off('resize', onResize);
    observer?.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
}
