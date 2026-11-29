/**
 * curtain - the loading curtain of a `<.map curtain>` (#57)
 *
 * While a map draws for the first time, tiles arrive and are redrawn at one
 * level of detail after another. With `curtain`, the component renders an
 * opaque element over the map, inside the map element: `.maplibrex-curtain`,
 * with a loader and a status for assistive technology, and `aria-busy` on
 * the map element. It is there from the first paint, before any JavaScript
 * runs. MapLibre appends its canvas and controls to its container, which is
 * the map element, without touching what is already in it, so the curtain
 * stays its first child; the stylesheet stacks it above MapLibre's controls.
 * LiveView never patches inside the map element (`phx-update="ignore"`), nor
 * any of its attributes but the `data-*` ones, so from mount on the curtain
 * and `aria-busy` are this module's alone.
 *
 * The curtain lifts once, on the first of:
 *
 * - the map's first `idle`: its first render is complete, with the
 *   projection the config asks for already in place (core/map-projection.ts
 *   sets it once the style loads, before the first render);
 * - an `error` while the style has not loaded: the style could not be
 *   fetched, and the map will not render until a new one comes. An error
 *   about a tile or a source, or any error once the style has loaded,
 *   leaves it in place: the map still renders;
 * - the timeout, counted from mount: the map is not ready yet (a tile
 *   server that does not answer, a network that is gone) and the visitor
 *   sees it as it is.
 *
 * MapHook also lifts it at once when it cannot create the map at all.
 *
 * Lifting removes `aria-busy` from the map element and makes the curtain
 * `inert` at once (not focusable, no pointer events, out of the
 * accessibility tree), which the stylesheet fades out (`opacity: 0`). Once
 * that transition is over, the curtain gets `hidden`. Its length is read
 * from the curtain's computed style, so it is whatever the stylesheet, or
 * the application, makes it; with `prefers-reduced-motion: reduce`, or
 * without the library's stylesheet, there is none and the curtain is hidden
 * at once. `hidden` is honoured by the browser's own stylesheet, so a page
 * without the library's never keeps a lifted curtain on screen.
 *
 * The curtain is a first-render device: it never comes back, after a style
 * change or anything else. With an opening flight (core/initial-flight.ts),
 * MapHook holds the flight until the curtain is gone, so that the visitor
 * sees it from its start. A map removed before the curtain is gone drops
 * its timers and listeners.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';
import type { MapConfig } from '../types';
import { prefersReducedMotion } from './initial-flight';
import { logger } from './logger';
import { isStyleReady } from './style-ready';

/** The longest the curtain covers a map whose config gives no timeout, in milliseconds. */
export const CURTAIN_TIMEOUT = 8000;

/** The class of the curtain the component renders inside the map element. */
const CURTAIN_CLASS = 'maplibrex-curtain';

/** Milliseconds in each entry of a computed `transition-duration` or `transition-delay`. */
function times(list: string): number[] {
  return list.split(',').map((entry) => {
    const value = parseFloat(entry);
    if (!Number.isFinite(value)) return 0;
    return entry.trim().endsWith('ms') ? value : value * 1000;
  });
}

/** How long the transitions of `el` take, delays included, as its computed style gives them. */
function transitionTime(el: HTMLElement): number {
  try {
    const style = getComputedStyle(el);
    const durations = times(style.transitionDuration ?? '');
    const delays = times(style.transitionDelay ?? '');
    return Math.max(0, ...durations.map((duration, i) => duration + (delays[i % delays.length] ?? 0)));
  } catch {
    return 0;
  }
}

export class Curtain {
  private stage: 'covering' | 'lifting' | 'gone' = 'covering';
  private map?: MapLibreMap;
  private timer?: ReturnType<typeof setTimeout>;
  private fadeTimer?: ReturnType<typeof setTimeout>;
  private onGone?: () => void;

  private readonly onIdle = () => this.lift();
  private readonly onError = (event: object) => {
    const about = event as { sourceId?: unknown; tile?: unknown };
    if (about.sourceId !== undefined || about.tile !== undefined) return;
    if (this.map && !isStyleReady(this.map)) this.lift();
  };

  private constructor(
    private readonly mapEl: HTMLElement,
    private readonly el: HTMLElement,
    private readonly timeout: number
  ) {}

  /**
   * The curtain of the map element `mapEl`, when its config asks for one;
   * `undefined` without one. Call it when the map mounts, before creating
   * the map.
   */
  static find(mapEl: HTMLElement, config: MapConfig): Curtain | undefined {
    if (!config.curtain) return undefined;
    const el = Array.from(mapEl.children).find((child) => child.classList.contains(CURTAIN_CLASS));
    if (!(el instanceof HTMLElement)) {
      logger.warn(
        `[MaplibreX] Map "${config.id}" has no curtain: its config asks for one, but the map element holds no ` +
          `.${CURTAIN_CLASS}. Render the map with the <.map curtain> component.`
      );
      return undefined;
    }
    const timeout = config.curtain.timeout;
    return new Curtain(mapEl, el, typeof timeout === 'number' && timeout > 0 ? timeout : CURTAIN_TIMEOUT);
  }

  /**
   * Lift the curtain on the first idle of `map`, a style that cannot load or
   * the timeout, whichever comes first; `onGone` runs once it is hidden.
   */
  watch(map: MapLibreMap, onGone?: () => void): void {
    if (this.stage !== 'covering') return;
    this.map = map;
    this.onGone = onGone;
    map.on('idle', this.onIdle);
    map.on('error', this.onError);
    this.timer = setTimeout(() => this.lift(), this.timeout);
  }

  /** Take the curtain away: at once out of the way, hidden once it has faded. Once only. */
  lift(): void {
    if (this.stage !== 'covering') return;
    this.stage = 'lifting';
    this.unwatch();
    this.mapEl.removeAttribute('aria-busy');
    this.el.setAttribute('inert', '');

    const fade = prefersReducedMotion() ? 0 : transitionTime(this.el);
    if (fade > 0) {
      this.fadeTimer = setTimeout(() => this.hide(), fade);
    } else {
      this.hide();
    }
  }

  /** The map is going: no more timers or listeners, and no `onGone`. The DOM goes with the map. */
  destroy(): void {
    this.unwatch();
    clearTimeout(this.fadeTimer);
    this.fadeTimer = undefined;
    this.onGone = undefined;
    this.stage = 'gone';
  }

  private hide(): void {
    this.fadeTimer = undefined;
    this.stage = 'gone';
    this.el.hidden = true;
    const onGone = this.onGone;
    this.onGone = undefined;
    onGone?.();
  }

  private unwatch(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.map?.off('idle', this.onIdle);
    this.map?.off('error', this.onError);
  }
}
