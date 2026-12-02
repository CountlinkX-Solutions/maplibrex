/**
 * Reduced motion, followed while the page is open (#123)
 *
 * `prefersReducedMotion()` (core/initial-flight.ts) reads the setting once,
 * for what happens once, such as the opening flight. What moves for as long
 * as it is on the page, such as an animated image, follows the setting
 * instead: a visitor can change it while the page is open, and the
 * `(prefers-reduced-motion: reduce)` media query reports the change.
 */

/**
 * Call `listener` with whether the visitor asks for less motion now, and
 * again each time that changes, until the returned function is called. A
 * browser without `matchMedia` never asks: `listener` gets false, once.
 */
export function followReducedMotion(listener: (reduced: boolean) => void): () => void {
  let query: MediaQueryList | undefined;
  try {
    query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
  } catch {
    query = undefined;
  }
  listener(query?.matches ?? false);
  if (!query) return () => {};

  const changed = (event: { matches: boolean }) => listener(event.matches);
  query.addEventListener('change', changed);
  const followed = query;
  return () => followed.removeEventListener('change', changed);
}
