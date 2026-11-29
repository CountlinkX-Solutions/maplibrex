/**
 * Style changes - managed items keep off the map while it changes its style (#51)
 *
 * MapLibre throws from its render loop ("Cannot read properties of undefined
 * (reading 'shaderPreludeCode')") when it draws a frame while the terrain is
 * on and the style is one it rebuilds from scratch that has not loaded yet:
 * `Painter.useProgram` reads the new style's projection, which only
 * `Style._load` sets. A style change takes that path whenever the terrain is
 * on (the diff's `setTerrain` operation always fails, see ManagedTerrain), and
 * a frame is pending whenever a layer, source or terrain change has just
 * reached the map: every one requests a frame, and a paint change keeps them
 * coming for its transition. So a style change and a component change in one
 * LiveView update throw, whichever comes first: a style URL is fetched before
 * MapLibre rebuilds, which leaves the change time to land on the outgoing
 * style.
 *
 * `changeStyle()` is how the map hook changes the style. Until that change has
 * settled, managed items (core/managed-item.ts) do not touch the map: the
 * changes they get wait (`afterStyleChange`), and are made once the new style
 * is in place, after the items are put back on it. A change has settled when:
 *
 * - a style object was diffed in at once (`setStyle` returns with the style
 *   ready);
 * - otherwise, on the first `style.load` or `styledata` after which the style
 *   accepts changes (a fetched URL diffed in, or a rebuilt style loaded;
 *   maplibre-gl 5.0.0 fires no `style.load` after a diff);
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
}

/** The style change in progress, or announced, on each map. */
const changes = new WeakMap<Map, StyleChange>();

/** Whether the map hook is about to change each map's style; see `announceStyleChanges`. */
const announcers = new WeakMap<Map, () => boolean>();

/** What follows each style change on each map, in the order it started to; see `followStyleChanges`. */
const followers = new WeakMap<Map, Set<() => void>>();

/**
 * Change the style of `map` to `style` with `map.setStyle(style)`, and hold
 * managed items back until the change has settled. The map's followers are
 * told once the change has begun, before it settles.
 */
export function changeStyle(map: Map, style: StyleSpecification | string): void {
  const change = changes.get(map) ?? { waiters: new Set<Waiter>(), begun: false };
  // A change still in progress gives way to this one, with its waiting items.
  change.stop?.();
  change.stop = undefined;
  change.begun = true;
  changes.set(map, change);

  try {
    map.setStyle(style);
  } catch (error) {
    settle(map, change);
    throw error;
  }

  // Still in progress, even when it is about to settle at once: see the module comment.
  tellFollowers(map);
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
  let following = followers.get(map);
  if (!following) {
    following = new Set();
    followers.set(map, following);
  }
  // A function of its own, so that one follower given twice is stopped once per call.
  const entry = () => follower();
  following.add(entry);
  const set = following;
  return () => {
    set.delete(entry);
  };
}

function tellFollowers(map: Map): void {
  // Iterated live: a follower stopped by an earlier one is skipped.
  for (const follower of followers.get(map) ?? []) {
    try {
      follower();
    } catch (error) {
      console.error('[MaplibreX] Error following a style change:', error);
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

/** Wait for `change` to settle; see the module comment. */
function watch(map: Map, change: StyleChange): void {
  const done = () => settle(map, change);
  const onStyle = () => {
    if (isStyleReady(map)) done();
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

/** `change` has settled: stop watching it and call every item waiting for it. */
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
}
