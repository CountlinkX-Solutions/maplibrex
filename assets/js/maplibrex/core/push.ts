/**
 * push - the one way the hooks send events to their LiveView
 *
 * Every hook pushes its events with `push(hook, event, payload)` instead of
 * calling `hook.pushEvent` itself, so that all of them:
 *
 * - push only the events their component asked for (#45). A component
 *   renders its `events` attribute into its `data-config`: a list of event
 *   names, `[]` unless given one, or `"all"` for `events={:all}`. Its hook
 *   pushes the events named in the list, or every event with `"all"`, and
 *   nothing otherwise: not for an empty list, nor for an element whose config
 *   has no `events` key, or one that is not JSON. The list is read from the
 *   element's current config, so a re-render that changes it applies to the
 *   next push.
 * - drop an event that cannot be delivered (#23). The events the hooks push
 *   are notifications: no hook waits for a reply. LiveView 1.1+ returns a
 *   promise from `pushEvent` that rejects when the view is disconnected, the
 *   push times out or the server rejects it; that rejection is caught. A
 *   `pushEvent` that throws (a hook whose view is gone) is caught too.
 * - say what became of the push (`PushOutcome`): whether it was sent and,
 *   when LiveView returned a promise for it, when the server's answer is in.
 *   The map's dispatcher uses that to tell its own camera, rendered back by
 *   the LiveView, from a camera the server sets (#49).
 *
 * `pushAnswer` sends what the application asked for with a push or command
 * of its own, such as the leaves of a cluster (#178): it asked by sending
 * it, so no `events` list filters the answer; it is delivered the same way.
 * Only core/layer-clusters.ts calls it (test/push-gate.test.ts).
 *
 * `pushNamed` is `push` for an event that only a list naming it asks for,
 * not `"all"`: an event a component gained after applications could ask it
 * for all of its events (#176).
 *
 * `request` is the other way out, for the pushes an application sends itself
 * through the exported `EventDispatcher`: one with a reply callback, or one to
 * a target. Those are not the component's events, so no `events` list filters
 * them; they are delivered the same way. No hook calls it
 * (test/push-gate.test.ts checks that only this file calls LiveView, and that
 * only the dispatcher uses `request`).
 */

import type { HookContext } from '../types';
import { logger } from './logger';

/** What `push` needs of a hook: its element, whose `data-config` lists the events to push, and `pushEvent`. */
export interface EventPusher {
  el?: HTMLElement;
  pushEvent: HookContext['pushEvent'];
}

/** The events a component asked for: every one it emits, or those in the set. */
type Requested = 'all' | ReadonlySet<string>;

const NONE: ReadonlySet<string> = new Set();

/** The `events` list last read from each element's config, kept with the config it came from. */
const filters = new WeakMap<HTMLElement, { config: string; events: Requested }>();

/** The events the component on `el` asked for; none when its config lists none. */
function requestedEvents(el: HTMLElement | undefined): Requested {
  const config = el?.dataset?.config;
  if (!el || config === undefined) return NONE;

  const cached = filters.get(el);
  if (cached?.config === config) return cached.events;

  let events: Requested = NONE;
  try {
    const list: unknown = JSON.parse(config)?.events;
    if (list === 'all') events = 'all';
    else if (Array.isArray(list)) events = new Set(list.map(String));
  } catch {
    // A config that is not JSON lists no events.
  }
  filters.set(el, { config, events });
  return events;
}

/** Whether the component on `hook.el` pushes `event`: its `events` list names it, or is `"all"`. */
export function wantsEvent(hook: EventPusher, event: string): boolean {
  const events = requestedEvents(hook.el);
  return events === 'all' || events.has(event);
}

/**
 * What `push` did: `false` when it sent nothing (the component did not ask
 * for the event, or `pushEvent` threw). Otherwise `true`, or, when
 * `pushEvent` returned a promise, a promise that resolves (and never rejects)
 * once that one settles: LiveView has the server's answer, and has patched in
 * the re-render that came with it, or the push failed. It resolves with the
 * server's reply, the map of a `{:reply, map, socket}`, which a hook may act
 * on (#131); with `undefined` when there is none or the push failed.
 */
export type PushOutcome = boolean | Promise<unknown>;

/**
 * Push `event` with `payload` from `hook`, if its component asked for it, and
 * drop it quietly if it cannot be delivered.
 */
export function push(hook: EventPusher, event: string, payload: Record<string, unknown>): PushOutcome {
  if (!wantsEvent(hook, event)) return false;
  return deliver(event, () => hook.pushEvent(event, payload));
}

/**
 * Push `event` with `payload` from `hook` only if its component's `events`
 * list names it: `"all"` (`events={:all}`) leaves it out. For an event a
 * component pushes since a release after applications could ask it for all
 * of its events, and which a LiveView written for `:all` then has no
 * `handle_event/3` clause for, such as `draw:started` (#176). Delivered, or
 * dropped, as `push`.
 */
export function pushNamed(hook: EventPusher, event: string, payload: Record<string, unknown>): PushOutcome {
  const events = requestedEvents(hook.el);
  if (events === 'all' || !events.has(event)) return false;
  return deliver(event, () => hook.pushEvent(event, payload));
}

/**
 * Push `event` with `payload` from `hook` whatever its component's `events`
 * list says: the answer to a push or command the application sent (see the
 * module comment). Dropped quietly, as any push, if it cannot be delivered.
 */
export function pushAnswer(hook: EventPusher, event: string, payload: Record<string, unknown>): PushOutcome {
  return deliver(event, () => hook.pushEvent(event, payload));
}

/**
 * Send a push an application asks for itself, through the exported
 * `EventDispatcher`: to the hook's LiveView, or to `target` (a selector, as
 * `pushEventTo` takes it), with `onReply` for the reply when given. It is not
 * filtered (see the module comment) and is dropped quietly, like any push, if
 * it cannot be delivered.
 */
export function request(
  hook: Pick<HookContext, 'pushEvent' | 'pushEventTo'>,
  event: string,
  payload: Record<string, unknown>,
  onReply?: () => void,
  target?: string
): PushOutcome {
  return deliver(event, () =>
    target === undefined ? hook.pushEvent(event, payload, onReply) : hook.pushEventTo(target, event, payload, onReply)
  );
}

/** Run `send`, a call to LiveView, and say what became of it; a throw or a rejection is logged and dropped. */
function deliver(event: string, send: () => unknown): PushOutcome {
  try {
    return settle(send(), event) ?? true;
  } catch (error) {
    logger.debug(`[MaplibreX] Could not push ${event}:`, error);
    return false;
  }
}

/**
 * Catch the rejection of `result`, if it is a promise: an event that could not
 * be delivered is dropped. Returns a promise that resolves once `result`
 * settles, with its value (the server's reply), or with `undefined` when it
 * rejected; `undefined` when `result` is not a promise.
 */
function settle(result: unknown, event: string): Promise<unknown> | undefined {
  if (result !== null && typeof result === 'object' && typeof (result as PromiseLike<unknown>).then === 'function') {
    return Promise.resolve(result as PromiseLike<unknown>).then(
      (reply: unknown) => reply,
      (error: unknown) => {
        logger.debug(`[MaplibreX] Could not push ${event}:`, error);
        return undefined;
      }
    );
  }
  return undefined;
}
