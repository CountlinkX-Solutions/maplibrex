/**
 * DOM commands - what a component's JS helpers send its hook (#22)
 *
 * A helper such as `GeoJSONLayer.hide/1` or `Popup.open/2` returns
 * `Phoenix.LiveView.JS.dispatch("maplibrex:<command>", to: "#<id>", detail: ...)`:
 * LiveView fires that DOM event on the component's element, in the browser,
 * with no round trip to the server, and the component's hook acts on it. The
 * map's helpers (`fly_to/4`, `set_style/2`, ...) work the same way. Any
 * client code can dispatch the same events.
 */

import { logger } from './logger';

/** Acts on the `detail` of a command event (`{}` when it has none). */
export type CommandHandler = (detail: any) => void;

/**
 * The handler of a command event that applies its payload with `apply`: the
 * event's `detail` without what LiveView's `JS.dispatch` adds to it
 * (`exec_dispatch`, phoenix_live_view `assets/js/phoenix_live_view/js.js`),
 * `dispatcher`, the element that ran the command, and, for a dispatch with
 * `blocking: true`, `done`, which LiveView waits for before it applies its
 * pending patches: it is called once the command is applied. For a command
 * that refuses keys it does not take, as the server push of the same name
 * does (#170).
 */
export function dispatchedCommand(apply: (payload: unknown) => void): CommandHandler {
  return (detail) => {
    if (typeof detail !== 'object' || detail === null) {
      apply(detail);
      return;
    }
    const { dispatcher: _dispatcher, done, ...payload } = detail as Record<string, unknown>;
    try {
      apply(payload);
    } finally {
      if (typeof done === 'function') done();
    }
  };
}

/**
 * Call `handlers[type]` with the `detail` of each event of that type
 * dispatched to `el` itself. An event dispatched to an element inside `el`
 * that bubbles up to it is ignored: it was meant for that element. A
 * handler that throws is logged.
 *
 * @returns a function that removes the listeners
 */
export function listenForCommands(el: HTMLElement, handlers: Record<string, CommandHandler>): () => void {
  const listeners = Object.entries(handlers).map(([type, handle]): [string, EventListener] => [
    type,
    (event: Event) => {
      if (event.target !== el) return;
      try {
        handle((event as CustomEvent).detail ?? {});
      } catch (error) {
        console.error(`[MaplibreX] Error handling ${type} on "${el.id}":`, error);
      }
    }
  ]);

  for (const [type, listener] of listeners) el.addEventListener(type, listener);
  logger.debug(`[MaplibreX] "${el.id}" takes ${listeners.map(([type]) => type).join(', ')}`);

  return () => {
    for (const [type, listener] of listeners) el.removeEventListener(type, listener);
  };
}
