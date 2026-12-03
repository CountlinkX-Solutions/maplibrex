import { vi } from 'vitest';

/**
 * A clock and animation frames the test drives (#136): `performance.now()`
 * reads `now`, and `requestAnimationFrame` queues its callback until the
 * test draws a frame. Time can pass without a frame, as in a hidden tab,
 * where the browser draws none. `vi.unstubAllGlobals()` and
 * `vi.restoreAllMocks()` put the real ones back.
 */
export interface FrameClock {
  /** The time `performance.now()` reads, in milliseconds. */
  readonly now: number;
  /** How many frames were asked for and not drawn yet. */
  pending(): number;
  /** How many times `requestAnimationFrame` was called. */
  requests(): number;
  /** Let time pass to `at` without drawing a frame. */
  wait(at: number): void;
  /** Move the clock to `at` and draw a frame: the callbacks asked for until now run. */
  frame(at: number): void;
  /** Draw frames every `step` milliseconds from the clock's time up to `at` (and at `at`). */
  framesUntil(at: number, step?: number): void;
}

export function useFrameClock(start = 0): FrameClock {
  let now = start;
  let nextId = 1;
  let requested = 0;
  const queue = new Map<number, FrameRequestCallback>();

  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      requested += 1;
      const id = nextId++;
      queue.set(id, callback);
      return id;
    })
  );
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id: number) => {
      queue.delete(id);
    })
  );

  const clock: FrameClock = {
    get now() {
      return now;
    },
    pending: () => queue.size,
    requests: () => requested,
    wait(at) {
      now = at;
    },
    frame(at) {
      now = at;
      const callbacks = [...queue.values()];
      queue.clear();
      callbacks.forEach((callback) => callback(now));
    },
    framesUntil(at, step = 16) {
      while (now + step < at) clock.frame(now + step);
      clock.frame(at);
    }
  };
  return clock;
}

/**
 * MapLibre renders `map`, then the task that follows the render runs: the
 * one in which a layer that moves its points writes its source (#181).
 * Needs `setTimeout` faked (`vi.useFakeTimers`).
 */
export function renderMap(map: { renderFrame(): void }): void {
  map.renderFrame();
  vi.advanceTimersByTime(0);
}

/** `matchMedia('(prefers-reduced-motion: reduce)')`, answering `reduced`, which `set` changes as the browser would. */
export function stubReducedMotion(reduced: boolean) {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const query = {
    matches: reduced,
    media: '(prefers-reduced-motion: reduce)',
    addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener)
  };
  vi.stubGlobal('matchMedia', vi.fn(() => query));
  return {
    listeners,
    set(value: boolean) {
      query.matches = value;
      listeners.forEach((listener) => listener({ matches: value }));
    }
  };
}
