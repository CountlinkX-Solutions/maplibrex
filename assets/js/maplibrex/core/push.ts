/**
 * push - the one way the hooks send events to their LiveView
 *
 * Every hook pushes its events with `push(hook, event, payload)` instead of
 * calling `hook.pushEvent` itself, so that all of them:
 *
 * - push only the events their component asked for (#45). A component
 *   rendered with an `events` list (an `events` key in its `data-config`)
 *   pushes only the events named in it; without one, it pushes every event,
 *   as before. The list is read from the element's current config, so a
 *   re-render that changes it applies to the next push.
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
 * `request` is the other way out, for the pushes an application sends itself
 * through the exported `EventDispatcher`: one with a reply callback, or one to
 * a target. Those are not the component's events, so no `events` list filters
 * them; they are delivered the same way. No hook calls it
 * (test/push-gate.test.ts checks that only this file calls LiveView, and that
 * only the dispatcher uses `request`).
 */

import type { HookContext } from '../types';
import { logger } from './logger';

/** What `push` needs of a hook: its element, whose `data-config` may list the events to push, and `pushEvent`. */
export interface EventPusher {
  el?: HTMLElement;
  pushEvent: HookContext['pushEvent'];
}

/** The `events` list last read from each element's config, kept with the config it came from. */
const filters = new WeakMap<HTMLElement, { config: string; events: Set<string> | null }>();

/** The events the component on `el` asked for, or `null` when it did not give a list. */
function requestedEvents(el: HTMLElement | undefined): Set<string> | null {
  const config = el?.dataset?.config;
  if (!el || config === undefined) return null;

  const cached = filters.get(el);
  if (cached?.config === config) return cached.events;

  let events: Set<string> | null = null;
  try {
    const list: unknown = JSON.parse(config)?.events;
    if (Array.isArray(list)) events = new Set(list.map(String));
  } catch {
    // A config that is not JSON lists no events: push everything.
  }
  filters.set(el, { config, events });
  return events;
}

/** Whether the component on `hook.el` pushes `event`: it gave no `events` list, or one naming it. */
export function wantsEvent(hook: EventPusher, event: string): boolean {
  const events = requestedEvents(hook.el);
  return events === null || events.has(event);
}

/**
 * What `push` did: `false` when it sent nothing (the component did not ask
 * for the event, or `pushEvent` threw). Otherwise `true`, or, when
 * `pushEvent` returned a promise, a promise that resolves (and never rejects)
 * once that one settles: LiveView has the server's answer, and has patched in
 * the re-render that came with it, or the push failed.
 */
export type PushOutcome = boolean | Promise<void>;

/**
 * Push `event` with `payload` from `hook`, if its component asked for it, and
 * drop it quietly if it cannot be delivered.
 */
export function push(hook: EventPusher, event: string, payload: Record<string, unknown>): PushOutcome {
  if (!wantsEvent(hook, event)) return false;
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
 * settles, either way, or `undefined` when `result` is not a promise.
 */
function settle(result: unknown, event: string): Promise<void> | undefined {
  if (result !== null && typeof result === 'object' && typeof (result as PromiseLike<unknown>).then === 'function') {
    return Promise.resolve(result as PromiseLike<unknown>).then(
      () => undefined,
      (error: unknown) => logger.debug(`[MaplibreX] Could not push ${event}:`, error)
    );
  }
  return undefined;
}
