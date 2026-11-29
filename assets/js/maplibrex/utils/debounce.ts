/** A debounced function, with `cancel()` to drop the call still waiting. */
export interface Debounced<T extends (...args: any[]) => void> {
  (...args: Parameters<T>): void;
  /** Drop the call still waiting, if any: it never happens. Later calls debounce as before. */
  cancel(): void;
}

/**
 * Debounce utility - delays function execution until after a wait period
 *
 * Useful for optimizing frequent events like map movements, zoom changes, etc.
 * Reduces the number of calls to expensive operations or server round-trips.
 *
 * @param func - The function to debounce
 * @param wait - The delay in milliseconds
 * @returns Debounced version of the function, with `cancel()` to drop the
 *   call still waiting (a hook calls it when it is destroyed, #67)
 */
export function debounce<T extends (...args: any[]) => void>(
  func: T,
  wait: number
): Debounced<T> {
  let timeout: ReturnType<typeof setTimeout> | null = null;

  const debounced = function(this: any, ...args: Parameters<T>) {
    const context = this;

    if (timeout !== null) {
      clearTimeout(timeout);
    }

    timeout = setTimeout(() => {
      timeout = null;
      func.apply(context, args);
    }, wait);
  } as Debounced<T>;

  debounced.cancel = () => {
    if (timeout !== null) {
      clearTimeout(timeout);
      timeout = null;
    }
  };

  return debounced;
}

/**
 * Throttle utility - ensures function is called at most once per wait period
 *
 * Unlike debounce, throttle guarantees the function is called regularly
 * during a continuous event stream.
 *
 * @param func - The function to throttle
 * @param wait - The minimum delay between calls in milliseconds
 * @returns Throttled version of the function
 */
export function throttle<T extends (...args: any[]) => void>(
  func: T,
  wait: number
): (...args: Parameters<T>) => void {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let lastArgs: Parameters<T> | null = null;

  return function(this: any, ...args: Parameters<T>) {
    const context = this;
    lastArgs = args;

    if (timeout === null) {
      func.apply(context, args);
      lastArgs = null;

      timeout = setTimeout(() => {
        timeout = null;
        if (lastArgs !== null) {
          func.apply(context, lastArgs);
          lastArgs = null;
        }
      }, wait);
    }
  };
}
