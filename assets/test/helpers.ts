import { vi } from 'vitest';
import { Socket } from 'phoenix';
import { LiveSocket } from 'phoenix_live_view';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { Attribution } from '../js/maplibrex/core/attribution';
import { resetDebug } from '../js/maplibrex/core/logger';
import { stopAllMoves } from '../js/maplibrex/core/movement';
import { forgetFeatureStateRecords } from '../js/maplibrex/core/feature-state-table';
import { forgetLayerVisibility } from '../js/maplibrex/core/layer-visibility';
import { MapHooks } from '../js/maplibrex';
import { FakeMap, type FakeMapOptions, resetMocks } from './mocks/maplibre-gl';

type HookEventHandler = (payload: any) => void;

export interface MountedHook {
  /** The hook context: the hook definition's own methods run with this as `this`. */
  hook: any;
  el: HTMLElement;
  /** Server-pushed event handlers registered through `handleEvent`. */
  serverHandlers: Map<string, HookEventHandler[]>;
  /** Simulate `push_event` from the server. */
  pushFromServer(event: string, payload: any): void;
  /**
   * Re-render the element with a new config, as LiveView patches it: run
   * `beforeUpdate()`, give the element its new `data-config` and let
   * `patch` change what is inside it, then run `updated()`.
   */
  update(config: Record<string, unknown>, patch?: (el: HTMLElement) => void): void;
  destroy(): void;
}

/**
 * Register a fresh FakeMap under `id` and return it. Its container is
 * `container`, or a new element with that id in the document. Pass
 * `{ loaded: false }` for a map whose style is still loading.
 */
export function registerMap(id = 'map', container?: HTMLElement, options?: FakeMapOptions): FakeMap {
  if (!container) {
    container = document.createElement('div');
    container.id = id;
    document.body.appendChild(container);
  }
  const map = new FakeMap(container, options);
  MapManager.register(id, map as never);
  return map;
}

export interface LiveViewHarness {
  /** Apply a server re-render: LiveView patches the view to `html`. */
  render(html: string): void;
  /**
   * Apply a re-render of the LiveComponent given as `component` only: a
   * diff with nothing but that component, which LiveView patches on its own,
   * with the component's element as the root of the patch.
   */
  renderComponent(html: string): void;
  /** Rejoin after a lost connection: the server's new first render, `html`, patched over the page. */
  rejoin(html: string): void;
  /**
   * The events LiveView's own bindings pushed (`phx-click`, `phx-submit`,
   * `phx-change`, ...), with `bindings: true`: [type, event, value, cid].
   */
  events: [string, string, unknown, number | undefined][];
  /** Every event a hook pushed to the server (`pushEvent`), in order, as [event, payload]. */
  pushes: [string, unknown][];
  /** Deliver the server's answers to the pushes so far, in order (see `server`). */
  answer(): void;
  /**
   * Run `encoded`, a `Phoenix.LiveView.JS` command as it is rendered into a
   * `phx-click` (its ops as JSON), from `el`, through LiveView's own JS
   * command runner (`liveSocket.execJS`), as a click on `el` would.
   */
  execJS(el: Element, encoded: string): void;
}

export interface LiveViewOptions {
  /** `false`: the view is not connected and rejects every push. */
  connected?: boolean;
  /** Mount the real MapHook, which builds its map from the element's `data-config`, instead of the stub. */
  realMapHook?: boolean;
  /**
   * The LiveView's `handle_event/3` and re-render: given each pushed event
   * and its payload, the HTML it renders in answer, or `undefined` when
   * nothing changed. The answers wait for `answer()`; each is applied the way
   * LiveView applies a push's reply: the re-render is patched in, then the
   * promise `pushEvent` returned resolves.
   */
  server?: (event: string, payload: any) => string | undefined;
  /** More hooks, by name, next to MaplibreX's. */
  hooks?: Record<string, object>;
  /**
   * Bind LiveView's page-wide event handling (clicks, forms, keys), as
   * connecting the LiveSocket does, and record what the bindings push in
   * `events` instead of sending it. `resetEnvironment` removes the
   * listeners.
   */
  bindings?: boolean;
  /**
   * A LiveComponent (cid 1) rendered after `html`: its root element, with
   * everything in it. `renderComponent` re-renders it alone.
   */
  component?: string;
}

/**
 * The page-wide listeners LiveSockets bound with `bindings`, which
 * `resetEnvironment` removes: left on `window`, they would act for the next
 * test's view, which they find through its root element.
 */
const boundListeners: [string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined][] = [];

/** `liveSocket.bindTopLevelEvents()`, recording the listeners it adds to `window`. */
function bindPageEvents(liveSocket: LiveSocket): void {
  const add = window.addEventListener;
  window.addEventListener = function (this: Window, type: string, listener: any, options?: any) {
    boundListeners.push([type, listener, options]);
    return add.call(this, type, listener, options);
  } as typeof window.addEventListener;
  try {
    (liveSocket as any).bindTopLevelEvents();
  } finally {
    window.addEventListener = add;
  }
}

/**
 * Renders `html` in a real LiveView: the LiveSocket and View of the
 * phoenix_live_view client in deps/, never connected. LiveView itself mounts,
 * updates and destroys the hooks, and `render()` goes through its DOM patch
 * (morphdom), which matches elements by id anywhere in the view. The whole
 * view is a single dynamic, so every render patches all of it.
 *
 * `MapHook` is replaced by a stub that registers a FakeMap on its element,
 * the way the real hook creates a MapLibre map in it, unless `realMapHook`
 * is set. A hook's `pushEvent` is recorded in `pushes` instead of going to a
 * server, and answered at once with no re-render, unless `server` answers
 * it. With `connected: false` the unconnected view rejects every push, as
 * LiveView does while the socket is down, and `pushes` stays empty.
 */
export function renderLiveView(
  html: string,
  { connected = true, realMapHook = false, server, hooks: extraHooks = {}, bindings = false, component }: LiveViewOptions = {}
): LiveViewHarness {
  const root = document.createElement('div');
  root.id = 'phx-test';
  root.setAttribute('data-phx-session', 'test');
  root.setAttribute('data-phx-static', '');
  document.body.appendChild(root);

  const FakeMapHook = {
    mounted(this: { el: HTMLElement; map?: FakeMap }) {
      this.map = registerMap(this.el.id, this.el);
    },
    // As MapHook does: the map goes with its element, unregistered first, and
    // only if it is still the one registered under its id: an element that
    // replaced this one in the same patch was mounted first (#82).
    destroyed(this: { el: HTMLElement; map?: FakeMap }) {
      const map = this.map;
      if (!map) return;
      MapManager.unregister(this.el.id, map as never);
      map.remove();
    }
  };
  const hooks = { ...(realMapHook ? MapHooks : { ...MapHooks, MapHook: FakeMapHook }), ...extraHooks };
  const liveSocket = new LiveSocket('/live', Socket, { hooks });
  // What joining over the socket would do: create the root view, then apply
  // the server's first render.
  const view = (liveSocket as any).newRootView(root);
  const pushes: [string, unknown][] = [];
  const answers: (() => void)[] = [];
  if (connected) {
    view.pushHookEvent = (_el: unknown, _target: unknown, event: string, payload: unknown) => {
      pushes.push([event, payload]);
      if (!server) return Promise.resolve({ reply: undefined, ref: 0 });

      const next = server(event, payload);
      return new Promise((resolve) => {
        answers.push(() => {
          if (next !== undefined) view.update({ 0: next }, []);
          resolve({ reply: undefined, ref: 0 });
        });
      });
    };
  }
  const events: LiveViewHarness['events'] = [];
  if (bindings) {
    bindPageEvents(liveSocket);
    view.isConnected = () => true;
    // What a binding sends the server, answered at once with no re-render.
    view.pushWithReply = (_refs: unknown, _event: string, payload: { type: string; event: string; value: unknown; cid?: number }) => {
      events.push([payload.type, payload.event, payload.value, payload.cid]);
      return Promise.resolve({ type: 'ok', resp: {}, reply: null, ref: null });
    };
  }
  const rendered = (body: string) =>
    component === undefined
      ? { s: ['', ''], 0: body }
      : { s: ['', '', ''], 0: body, 1: 1, c: { 1: { s: ['', ''], 0: component, r: 1 } } };
  view.onJoin({ rendered: rendered(html), liveview_version: liveSocket.version() });

  return {
    render(next) {
      view.update({ 0: next }, []);
    },
    renderComponent(next) {
      view.update({ c: { 1: { 0: next } } }, []);
    },
    rejoin(next) {
      // A rejoin collects the view's forms for recovery with `CSS.escape`, which jsdom lacks.
      const css = ((globalThis as any).CSS ??= {});
      css.escape ??= (value: string) => value.replace(/[^\w-]/g, (char) => `\\${char}`);
      view.onJoin({ rendered: rendered(next), liveview_version: liveSocket.version() });
    },
    events,
    pushes,
    answer() {
      answers.splice(0).forEach((send) => send());
    },
    execJS(el, encoded) {
      liveSocket.execJS(el, encoded);
    }
  };
}

export interface MountOptions {
  /**
   * The hook's `pushEvent`, instead of the default spy. A plain function, not
   * a spy: a spy settles the promise it returns, so a rejected one would never
   * go unhandled. LiveView 1.1+ returns a promise that rejects when the push
   * fails.
   */
  pushEvent?: (event: string, payload: unknown) => unknown;
  /** Attributes the element carries when `mounted()` runs, as the server rendered them. */
  attributes?: Record<string, string>;
}

/**
 * `config` as its component renders it with `events={:all}`, unless it has an
 * `events` key of its own: a hook pushes only the events its component asks
 * for (#45), and most tests watch every push. `events: undefined` renders no
 * `events` key at all, as hand-written markup might.
 */
export function withEvents(config: Record<string, unknown>): Record<string, unknown> {
  return 'events' in config ? config : { ...config, events: 'all' };
}

/**
 * Mount a hook object the way LiveView would: `this.el` carries the JSON
 * config in `data-config` (with `events: 'all'` unless it names its own, see
 * `withEvents`), and `pushEvent` / `handleEvent` are spies. `innerHTML` is
 * rendered inside the element before `mounted()` runs.
 */
export function mountHook(
  definition: any,
  config: Record<string, unknown>,
  innerHTML = '',
  options: MountOptions = {}
): MountedHook {
  const el = document.createElement('div');
  el.id = String(config.id);
  el.dataset.config = JSON.stringify(withEvents(config));
  for (const [name, value] of Object.entries(options.attributes ?? {})) el.setAttribute(name, value);
  el.innerHTML = innerHTML;
  document.body.appendChild(el);

  const serverHandlers = new Map<string, HookEventHandler[]>();
  const hook: any = Object.create(definition);
  hook.el = el;
  hook.pushEvent = options.pushEvent ?? vi.fn();
  hook.pushEventTo = vi.fn();
  hook.handleEvent = vi.fn((event: string, handler: HookEventHandler) => {
    serverHandlers.set(event, [...(serverHandlers.get(event) ?? []), handler]);
  });

  hook.mounted();

  return {
    hook,
    el,
    serverHandlers,
    pushFromServer(event, payload) {
      (serverHandlers.get(event) ?? []).forEach((h) => h(payload));
    },
    update(next, patch) {
      hook.beforeUpdate?.();
      el.dataset.config = JSON.stringify(withEvents(next));
      patch?.(el);
      hook.updated?.();
    },
    destroy() {
      hook.destroyed?.();
      el.remove();
    }
  };
}

/**
 * MapLibre's AJAXError: what a request that failed rejects with, and the
 * `error` of the map's error event for it (#167, #180).
 */
export class AJAXError extends Error {
  constructor(
    public status: number,
    public statusText: string,
    public url: string
  ) {
    super(`AJAXError: ${statusText} (${status}): ${url}`);
  }
}

/** Clean slate between tests. */
export function resetEnvironment(): void {
  boundListeners.splice(0).forEach(([type, listener, options]) => window.removeEventListener(type, listener, options));
  // A marker still moving would keep the page's frame loop asking for frames (#136).
  stopAllMoves();
  // The feature state records follow maps through the registry (#170).
  forgetFeatureStateRecords();
  // The visibility the user chose is kept by map id (#177).
  forgetLayerVisibility();
  MapManager.clear();
  Attribution.clear();
  resetDebug();
  resetMocks();
  document.body.innerHTML = '';
}
