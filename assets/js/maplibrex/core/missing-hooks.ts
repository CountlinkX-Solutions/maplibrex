/**
 * missing-hooks - say what to add when a component's hook is not registered
 *
 * `<.draw>` renders `phx-hook="DrawHook"`, which `MapHooks` does not hold: it
 * comes from `maplibrex/draw` (#121), which imports Terra Draw, so that an
 * application that does not draw never needs it. An application that renders
 * a `<.draw>` without adding `DrawHooks` gets no drawing, and LiveView logs
 * only `unknown hook found for "DrawHook"`, which does not say where the hook
 * comes from.
 *
 * LiveView also dispatches that error on `window`, as a
 * `phx:live-view:diagnostic` event whose `code` is `"hook.unknown"`, with the
 * element and the hook's name (phoenix_live_view 1.2.15). The bundle listens
 * for it and, for a hook of MaplibreX's that lives in another entry point,
 * logs what to add and where from. With a LiveView that dispatches no such
 * event, LiveView's own error is all there is.
 */

import { sharedState } from './shared-state';

/** The event LiveView dispatches its diagnostics as. */
const DIAGNOSTIC_EVENT = 'phx:live-view:diagnostic';

/** The hooks of MaplibreX's components that `MapHooks` does not hold: what to tell for each. */
const ELSEWHERE: Record<string, (el: Element | undefined) => string> = {
  DrawHook: (el) =>
    `[MaplibreX] <.draw id="${el?.id ?? ''}"> has no hook, so it draws nothing. Its hook, DrawHook, ` +
    'is not in MapHooks: it comes from "maplibrex/draw". In app.js, add ' +
    'import { DrawHooks } from "maplibrex/draw" and pass hooks: {...MapHooks, ...DrawHooks} ' +
    'to the LiveSocket, and install Terra Draw: ' +
    'npm install --prefix assets terra-draw terra-draw-maplibre-gl-adapter'
};

interface Diagnostic {
  code?: unknown;
  metadata?: { el?: unknown; hookName?: unknown };
}

/**
 * Whether the bundle listens already, and the elements it has told about:
 * LiveView may report one element more than once, the message goes out once.
 */
const state = sharedState('missingHooks', () => ({ listening: false, told: new WeakSet<Element>() }));

function explain(event: Event): void {
  const { code, metadata } = ((event as CustomEvent<Diagnostic | null>).detail ?? {}) as Diagnostic;
  if (code !== 'hook.unknown' || typeof metadata?.hookName !== 'string') return;

  const message = ELSEWHERE[metadata.hookName];
  if (!message) return;
  const el = metadata.el instanceof Element ? metadata.el : undefined;
  if (el && state.told.has(el)) return;
  if (el) state.told.add(el);
  console.error(message(el));
}

/**
 * Listen for LiveView's diagnostics of unknown hooks, once for the page,
 * however many copies of the bundle are on it (core/shared-state.ts).
 */
export function explainMissingHooks(): void {
  if (typeof window === 'undefined' || state.listening) return;
  state.listening = true;
  window.addEventListener(DIAGNOSTIC_EVENT, explain);
}
