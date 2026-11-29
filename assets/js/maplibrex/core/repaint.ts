/**
 * Continuous repaint - the library's one owner of `map.repaint` (#81)
 *
 * `map.repaint` is one flag for the whole map: while it is true, MapLibre
 * draws a frame on every animation frame (`Map._render` asks for the next one
 * whenever `_repaint` is set, maplibre-gl 5.24.0 and 6.5.0). Several parts of
 * the library need it on, or off, for a while: every animated
 * `<.custom_layer>` (one with `u_time`) while it is on the map, and a style
 * change, which pauses continuous repaint until the new style is in place
 * (#78; see core/style-change.ts): frames drawn while a style rebuilt from
 * scratch loads show nothing, and with terrain on they throw in MapLibre's
 * render loop. Setting the flag directly, each would undo
 * the others: removing one animated layer stopped all of them. So they ask
 * this module, and it sets the flag from all of them:
 *
 * - off while at least one pause holds it (`pauseRepaint`);
 * - otherwise on while at least one request holds it (`requestRepaint`);
 * - otherwise what the application set: the value the flag had when the
 *   library first took it, or a value the application set since. Any value
 *   the module finds that is not the one it wrote last is the
 *   application's. (One the application sets to the very value the library
 *   holds cannot be told apart, and is not seen.)
 *
 * Once nothing holds it, the module gives the flag back and forgets the map.
 */

import type { Map } from 'maplibre-gl';

interface RepaintState {
  /** How many requests hold the flag on. */
  requests: number;
  /** How many pauses hold it off. */
  pauses: number;
  /** The application's own value, given back once nothing holds the flag. */
  own: boolean;
  /** The value the module wrote last. */
  written: boolean;
}

const states = new WeakMap<Map, RepaintState>();

/**
 * Keep `map` repainting continuously until the returned function is called,
 * unless a pause holds it off meanwhile. The returned function is
 * idempotent; with `mapRemoved` (the map was removed, as a live navigation
 * removes it) it ends the request and leaves the map as it is.
 */
export function requestRepaint(map: Map): (mapRemoved?: boolean) => void {
  return hold(map, 'requests');
}

/**
 * Hold continuous repaint on `map` off until the returned function is
 * called, over the requests and the application's own value, which it gets
 * back then. The returned function is idempotent; with `mapRemoved` it
 * ends the pause and leaves the map as it is.
 */
export function pauseRepaint(map: Map): (mapRemoved?: boolean) => void {
  return hold(map, 'pauses');
}

function hold(map: Map, kind: 'requests' | 'pauses'): (mapRemoved?: boolean) => void {
  let state = states.get(map);
  if (!state) {
    const own = map.repaint;
    state = { requests: 0, pauses: 0, own, written: own };
    states.set(map, state);
  }
  state[kind] += 1;
  apply(map, state);

  let released = false;
  return (mapRemoved = false) => {
    if (released) return;
    released = true;
    const current = states.get(map);
    if (!current) return;
    current[kind] -= 1;
    if (mapRemoved) {
      if (current.requests === 0 && current.pauses === 0) states.delete(map);
      return;
    }
    apply(map, current);
  };
}

/** Set the flag from everything that holds it, or give it back to the application. */
function apply(map: Map, state: RepaintState): void {
  // A value the module did not write is the application's.
  if (map.repaint !== state.written) state.own = map.repaint;
  const held = state.requests > 0 || state.pauses > 0;
  const wanted = state.pauses > 0 ? false : state.requests > 0 || state.own;
  if (map.repaint !== wanted) map.repaint = wanted;
  state.written = wanted;
  if (!held) states.delete(map);
}
