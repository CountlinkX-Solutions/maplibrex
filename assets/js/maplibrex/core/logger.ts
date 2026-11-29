/**
 * Debug-gated logging.
 *
 * MaplibreX is chatty during development — every hook reports its lifecycle —
 * but a library must not pollute a host application's console in production.
 * `logger.debug` is silent unless debugging is explicitly enabled; warnings and
 * errors always reach the console because they signal a real problem.
 *
 * Debugging is enabled, for the whole page, by either (#21):
 *   - `window.__MAPLIBREX_DEBUG__ = true` before the bundle loads, or
 *   - `debug={true}` on a `<.map>`: on while a map on the page asks for it
 *     (MapHook calls `requestDebug`), off again once none does.
 * `setDebug()` (also `MapManager.setDebug()`) overrides both, from then on.
 */

declare global {
  interface Window {
    __MAPLIBREX_DEBUG__?: boolean;
  }
}

/** Whether `window.__MAPLIBREX_DEBUG__` was true when the bundle loaded. */
const windowFlag: boolean = typeof window !== 'undefined' && window.__MAPLIBREX_DEBUG__ === true;

/** The maps asking for debug output (`debug` on a `<.map>`), by a token of each. */
const requesters = new Set<object>();

/** What `setDebug()` last set, which overrides the rest. */
let forced: boolean | undefined;

function debugEnabled(): boolean {
  return forced ?? (windowFlag || requesters.size > 0);
}

/**
 * Enable or disable debug output for the whole library, whatever the window
 * flag and the maps ask for.
 */
export function setDebug(enabled: boolean): void {
  forced = enabled;
}

/**
 * Whether debug output is currently enabled.
 */
export function isDebug(): boolean {
  return debugEnabled();
}

/**
 * Record whether `requester`, a map, asks for debug output. Output is on
 * while any map does; a map that does not leaves the others' request, and
 * the window flag, alone.
 */
export function requestDebug(requester: object, wanted: boolean): void {
  if (wanted) requesters.add(requester);
  else requesters.delete(requester);
}

/** Forget every map's request and any `setDebug()`. Useful in tests. */
export function resetDebug(): void {
  requesters.clear();
  forced = undefined;
}

export const logger = {
  /** Lifecycle and diagnostic output. Silent unless debugging is enabled. */
  debug(...args: unknown[]): void {
    if (debugEnabled()) {
      console.log(...args);
    }
  },

  /** Recoverable problems. Always logged. */
  warn(...args: unknown[]): void {
    console.warn(...args);
  },

  /** Failures. Always logged. */
  error(...args: unknown[]): void {
    console.error(...args);
  }
};
