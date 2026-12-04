/**
 * Style changes - managed items keep off the map while it changes its style (#51)
 *
 * MapLibre throws from its render loop ("Cannot read properties of undefined
 * (reading 'shaderPreludeCode')") when it draws a frame while the terrain is
 * on and the style is one it rebuilds from scratch that has not loaded yet:
 * `Painter.useProgram` reads the new style's projection, which only
 * `Style._load` sets. A style change takes that path whenever the terrain is
 * on (the diff's `setTerrain` operation always fails, see below), and
 * a frame is pending whenever a layer, source or terrain change has just
 * reached the map: every one requests a frame, and a paint change keeps them
 * coming for its transition. So a style change and a component change in one
 * LiveView update throw, whichever comes first: a style URL is fetched before
 * MapLibre rebuilds, which leaves the change time to land on the outgoing
 * style.
 *
 * Terrain and continuous repaint (#78). `Style.setState` diffs the new style
 * against `Style.serialize()`, which includes the map's terrain, and runs the
 * diff's `setTerrain` operation as `this.map.setTerrain.apply(this, ...)`:
 * `Map.setTerrain` then runs with the Style as `this` and throws on
 * `this.style._checkLoaded()` ("Cannot read properties of undefined (reading
 * '_checkLoaded')"), so MapLibre warns "Unable to perform style diff" and
 * rebuilds the style (maplibre-gl 5.24.0 `style/style.ts` 946-947, `ui/map.ts`
 * `_updateDiff`; 6.5.0 `style/style.ts` 922-923). A rebuilt style draws
 * nothing until it loads, and with continuous repaint on (`map.repaint`, which
 * an animated custom layer sets) MapLibre draws frames all through that
 * load. So before each change, what `beforeStyleChanges` registered runs
 * first: the terrain components take the terrain they set off the map
 * (core/managed-terrain.ts), the diff then has no terrain to change, and they
 * set it again once the change has settled. A style that declares a terrain
 * of its own still makes MapLibre rebuild. And while a change is in
 * progress, continuous repaint is paused (core/repaint.ts), until it settles.
 *
 * `changeStyle()` is how the map hook changes the style. Until that change has
 * settled, managed items (core/managed-item.ts) do not touch the map: the
 * changes they get wait (`afterStyleChange`), and are made once the new style
 * is in place, after the items are put back on it. A change has settled when:
 *
 * - a style object was diffed in at once (`setStyle` returns with the style
 *   ready);
 * - otherwise, on the first `style.load` or `styledata` after which the style
 *   accepts changes, once the style last asked for has reached the map (a
 *   fetched URL diffed in, or a rebuilt style loaded; maplibre-gl 5.0.0 fires
 *   no `style.load` after a diff). The outgoing style accepts changes while
 *   a URL is fetched, and fires `styledata` of its own, so readiness alone
 *   does not tell; see "Overlapping style changes" below;
 * - on an `error` event that is not about a source or a tile: the style URL
 *   could not be fetched, and the current style stays;
 * - after `STYLE_CHANGE_TIMEOUT` at the latest, as a fetched style that
 *   matches the current one fires no event at all. Items still wait for a
 *   style that accepts changes, as they always do.
 *
 * A new style change while one is in progress takes over its waiting items. A
 * map removed while a change is in progress drops them: there is nothing left
 * to put them on.
 *
 * Overlapping style changes (#78). `Map._diffStyle` aborts the style URL
 * request it holds when `setStyle` is called again, but the aborted
 * request's own handler then sets `_diffStyleRequest` to null, whatever
 * request it holds by then (maplibre-gl 5.24.0 `ui/map.ts` 2159-2185, 6.5.0
 * 2742-2768). So after changes in quick succession MapLibre may no longer
 * abort a request a later change replaced, and applies its response
 * whenever it arrives, also after the style last asked for. Each change
 * passes `setStyle` a `transformStyle`, which MapLibre calls with the
 * current style and the one it is about to take in, on the diff and the
 * rebuild paths (`style/style.ts` 867 and 471; 6.5.0 843 and 468). For the
 * last change asked for, it notes that its style has reached the map: only
 * then can the change settle, so the terrain, continuous repaint and every
 * follower wait for that style. For an earlier change, it gives MapLibre
 * back the current style, so the late style is not taken in: the map ends
 * on the style last asked for.
 *
 * LiveView runs the hooks' `updated()` in document order, after patching the
 * whole view: components rendered after the map element (its slot, as
 * `<.map>` renders it) are updated after the map hook, components rendered
 * before it are updated first, and components mounted in the same patch are
 * mounted before any hook is updated. So the map hook also announces a style
 * change it is about to make (`announceStyleChanges`): its element already
 * carries the new style. Items wait for an announced change as for one in
 * progress; if the map hook does not make it in that patch, they go ahead at
 * the end of the task.
 *
 * What has to follow every style change the map hook makes, whichever of
 * its paths makes it, follows it with `followStyleChanges`: the map's
 * projection goes back on each new style (#68), and a custom layer, which a
 * style diff does not see and leaves under the new style's layers, goes back
 * to its place (#27). Followers are told while the change is in progress,
 * also one the map diffs in at once, so that what they wait for with
 * `afterStyleChange` comes once it has settled, after the items the change
 * itself held back.
 */

import type { Map, StyleSpecification } from 'maplibre-gl';

import { pauseRepaint } from './repaint';
import { sharedState } from './shared-state';
import { isStyleReady } from './style-ready';

/** The longest a style change holds managed items back, in milliseconds. */
export const STYLE_CHANGE_TIMEOUT = 5000;

interface Waiter {
  callback: () => void;
}

interface StyleChange {
  /** Called once the change settles, in the order they started waiting. */
  waiters: Set<Waiter>;
  /** `changeStyle()` was called, not just announced. */
  begun: boolean;
  /** Stop watching for the change to settle. */
  stop?: () => void;
  /** Ends the pause of continuous repaint, once the change has begun (#78). */
  resume?: (mapRemoved?: boolean) => void;
  /** The style the last `changeStyle()` asked for has reached the map; see `takeStyle`. */
  arrived?: boolean;
}

interface StyleChangeState {
  /** How many `changeStyle()` calls each map has had: the number of the last one (see `takeStyle`). */
  asked: WeakMap<Map, number>;
  /** The style change in progress, or announced, on each map. */
  changes: WeakMap<Map, StyleChange>;
  /** Whether the map hook is about to change each map's style; see `announceStyleChanges`. */
  announcers: WeakMap<Map, () => boolean>;
  /** What follows each style change on each map, in the order it started to; see `followStyleChanges`. */
  followers: WeakMap<Map, Set<() => void>>;
  /** What runs before each style change on each map, in the order it started to; see `beforeStyleChanges`. */
  preparers: WeakMap<Map, Set<() => void>>;
}

/**
 * One for the page, whichever copy of this module changes the style or waits
 * for it (core/shared-state.ts): the map hook, in the `maplibrex` bundle,
 * changes it, and `maplibrex/draw` waits for it (#121).
 */
const { asked, changes, announcers, followers, preparers } = sharedState<StyleChangeState>('styleChange', () => ({
  asked: new WeakMap(),
  changes: new WeakMap(),
  announcers: new WeakMap(),
  followers: new WeakMap(),
  preparers: new WeakMap()
}));

/**
 * The style each map was last given, as it was given: a URL or a style
 * object, at its creation (`noteStyle`, by the map hook) or by
 * `changeStyle`. The layer switcher (#206) shows the base whose style this
 * is. This copy's own, not shared: only the map hook, in the `maplibrex`
 * bundle, gives a map its style.
 */
const given = new WeakMap<Map, StyleSpecification | string>();

/** Note that `map` was created with `style`. */
export function noteStyle(map: Map, style: StyleSpecification | string): void {
  given.set(map, style);
}

/** The style `map` was last given, by its creation or `changeStyle`, as given; undefined if none was noted. */
export function styleOf(map: Map): StyleSpecification | string | undefined {
  return given.get(map);
}

/**
 * Change the style of `map` to `style` with `map.setStyle(style)`, and hold
 * managed items back until the change has settled. What `beforeStyleChanges`
 * registered runs first, once the change is in progress; the map's
 * followers are told once it has begun, before it settles. Continuous
 * repaint is paused until it settles (#78).
 */
export function changeStyle(map: Map, style: StyleSpecification | string): void {
  const change = changes.get(map) ?? { waiters: new Set<Waiter>(), begun: false };
  // A change still in progress gives way to this one, with its waiting items.
  change.stop?.();
  change.stop = undefined;
  change.begun = true;
  changes.set(map, change);
  // One pause for the change and those that replace it, until the last settles.
  change.resume ??= pauseRepaint(map);
  const number = (asked.get(map) ?? 0) + 1;
  asked.set(map, number);
  change.arrived = false;
  given.set(map, style);
  tell(preparers, map, 'preparing for a style change');

  try {
    map.setStyle(style, { transformStyle: (previous, next) => takeStyle(map, change, number, previous, next) });
  } catch (error) {
    settle(map, change);
    throw error;
  }

  // Still in progress, even when it is about to settle at once: see the module comment.
  tell(followers, map, 'following a style change');
  // A style object is diffed in at once, unless MapLibre rebuilds the style.
  if (typeof style !== 'string' && isStyleReady(map)) {
    settle(map, change);
  } else {
    watch(map, change);
  }
}

/**
 * Call `follower` after each `changeStyle()` on `map`, once the change has
 * begun and before it settles, so that `afterStyleChange` waits for it. A
 * map has any number of followers, told in the order they started to
 * follow; one that throws is logged and does not stop the others. The
 * returned function stops `follower`.
 */
export function followStyleChanges(map: Map, follower: () => void): () => void {
  return register(followers, map, follower);
}

/**
 * Call `preparer` at the start of each `changeStyle()` on `map`, before
 * `map.setStyle`: the change is in progress by then, so that what it waits
 * for with `afterStyleChange` comes once the change has settled. For what
 * has to be off the map while MapLibre takes the new style in, the terrain
 * (#78). A map has any number of preparers, called in the order they were
 * registered; one that throws is logged and does not stop the others or
 * the change. The returned function stops `preparer`.
 */
export function beforeStyleChanges(map: Map, preparer: () => void): () => void {
  return register(preparers, map, preparer);
}

function register(registry: WeakMap<Map, Set<() => void>>, map: Map, callback: () => void): () => void {
  let registered = registry.get(map);
  if (!registered) {
    registered = new Set();
    registry.set(map, registered);
  }
  // A function of its own, so that one callback given twice is stopped once per call.
  const entry = () => callback();
  registered.add(entry);
  const set = registered;
  return () => {
    set.delete(entry);
  };
}

/** Call every callback `registry` holds for `map`; `doing` names them in the log of one that throws. */
function tell(registry: WeakMap<Map, Set<() => void>>, map: Map, doing: string): void {
  // Iterated live: a callback stopped by an earlier one is skipped.
  for (const callback of registry.get(map) ?? []) {
    try {
      callback();
    } catch (error) {
      console.error(`[MaplibreX] Error ${doing}:`, error);
    }
  }
}

/**
 * Let the map hook of `map` tell whether it is about to change the style:
 * `isComing` answers true while its element carries a style the hook has not
 * applied yet.
 */
export function announceStyleChanges(map: Map, isComing: () => boolean): void {
  announcers.set(map, isComing);
}

/** Whether a style change is in progress on `map`, or announced to an item that asked to wait for it. */
export function isStyleChanging(map: Map): boolean {
  return changes.has(map);
}

/**
 * If a style change is in progress on `map`, or, with `includeAnnounced`,
 * announced, call `callback` once it has settled (see the module comment) and
 * return a function that cancels that call. Otherwise return `undefined` and
 * never call it. A callback that throws is logged and does not stop the
 * others.
 */
export function afterStyleChange(map: Map, callback: () => void, includeAnnounced: boolean): (() => void) | undefined {
  let change = changes.get(map);
  if (!change) {
    if (!includeAnnounced || !announced(map)) return undefined;
    const pending: StyleChange = { waiters: new Set(), begun: false };
    changes.set(map, pending);
    // LiveView updates the map hook in the same task: if it has not changed
    // the style by the end of it, nothing is coming.
    queueMicrotask(() => {
      if (!pending.begun) settle(map, pending);
    });
    change = pending;
  }

  const waiter: Waiter = { callback };
  const waiters = change.waiters;
  waiters.add(waiter);
  return () => {
    waiters.delete(waiter);
  };
}

function announced(map: Map): boolean {
  try {
    return announcers.get(map)?.() ?? false;
  } catch {
    return false;
  }
}

/**
 * MapLibre's `transformStyle` for the `number`th `changeStyle()` on `map`,
 * called with the current style and `next`, the style it is about to take
 * in. For the last change asked for, note that its style has arrived, draw
 * a frame of the current style if MapLibre is about to diff (#94), and let
 * MapLibre take `next`. For an earlier one, which MapLibre may still apply
 * after the last (see the module comment), give it the current style:
 * diffed against itself, it changes nothing. Only a rebuild of a map that
 * had no style before passes no current style; it takes `next`.
 */
function takeStyle(
  map: Map,
  change: StyleChange,
  number: number,
  previous: StyleSpecification | undefined,
  next: StyleSpecification
): StyleSpecification {
  if (number !== asked.get(map)) return previous ?? next;
  change.arrived = true;
  // maplibre-gl throws once a diff brings back layers whose tile data came after the last frame and was
  // uploaded without opacities (#94): a frame of the current style, before the diff, places that data.
  if (isStyleReady(map)) {
    try {
      map.redraw();
    } catch (error) {
      console.error('[MaplibreX] Error drawing the current style before a style change:', error);
    }
  }
  return next;
}

/** Wait for `change` to settle; see the module comment. */
function watch(map: Map, change: StyleChange): void {
  const done = () => settle(map, change);
  const onStyle = () => {
    if (change.arrived && isStyleReady(map)) done();
  };
  const onError = (event: object) => {
    const about = event as { sourceId?: unknown; tile?: unknown };
    if (about.sourceId === undefined && about.tile === undefined) done();
  };
  // The map is gone, and the items with it.
  const onRemove = () => {
    if (changes.get(map) !== change) return;
    change.stop?.();
    changes.delete(map);
    change.waiters.clear();
    change.resume?.(true);
    change.resume = undefined;
  };
  const timer = setTimeout(done, STYLE_CHANGE_TIMEOUT);

  map.on('style.load', onStyle);
  map.on('styledata', onStyle);
  map.on('error', onError);
  map.on('remove', onRemove);
  change.stop = () => {
    clearTimeout(timer);
    map.off('style.load', onStyle);
    map.off('styledata', onStyle);
    map.off('error', onError);
    map.off('remove', onRemove);
  };
}

/**
 * `change` has settled: stop watching it, call every item waiting for it,
 * then give continuous repaint back.
 */
function settle(map: Map, change: StyleChange): void {
  if (changes.get(map) !== change) return;
  change.stop?.();
  change.stop = undefined;
  changes.delete(map);
  // Iterated live: a waiter cancelled by an earlier one is skipped.
  for (const waiter of change.waiters) {
    change.waiters.delete(waiter);
    try {
      waiter.callback();
    } catch (error) {
      console.error('[MaplibreX] Error applying a change held during a style change:', error);
    }
  }
  change.resume?.();
  change.resume = undefined;
}
