/**
 * Writes paced by MapLibre's renders (#181)
 *
 * MapLibre fires `load`, and `idle`, at the end of a render after which
 * every source is loaded (`Map._render`, right after its `render` event, in
 * maplibre-gl 5.24.1 and 6.20.0). A GeoJSON source is not loaded while its
 * worker works on data it was given (the source's `loaded()`), nor while
 * tiles of it load (`map.isSourceLoaded`). A layer that moves its points
 * (core/point-transitions.ts) used to write its source on the page's frame
 * loop (core/frame-loop.ts), whose callback runs before MapLibre's render
 * in the same frame, as soon as the source was done with the last write:
 * every render then ended with the source busy, and while points moved the
 * map neither loaded nor went idle.
 *
 * So a source the library animates is written right after a render instead
 * of before one. Once written, it waits for a render at whose end it was
 * settled, its worker done and its tiles loaded, and what waited then goes
 * in a task of its own (`setTimeout`), once MapLibre is done with that
 * render and has fired its `load` or `idle`: written from the `render`
 * listener itself, the source would be busy again before MapLibre looks.
 * Writing right after a render leaves the worker the time until the next
 * one, so that a hundred moving points still advance on every frame.
 *
 * One pacing for each map. A render lets the writes go only when it saw
 * every paced source of the map that waits settled, and then lets all of
 * them go in the same task: sources written after renders of their own
 * could keep the map busy by turns.
 *
 * A render nobody asks for. A write makes MapLibre render once its worker
 * is done with it, and that render lets the next write go. So that a move
 * never waits for a render nothing asks for, a source asked to write while
 * a render is all its pacing waits for (every source that waits settled)
 * asks the map for one: `triggerRepaint`, which MapLibre turns into one
 * render on the next frame however often it is called.
 *
 * MapLibre's public API only: the `render` event, `getSource`, a source's
 * `loaded()`, `isSourceLoaded` and `triggerRepaint`. A source no longer on
 * the map, as during a style change, holds nothing to wait for: it counts as
 * settled, and `isSourceLoaded`, which fires an error for a source that is
 * not there, is not asked about it.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';

/** The writes of one source, paced by the renders of its map. */
export interface PacedWrites {
  /**
   * Whether a write may go now: not after one, until a render that let it
   * go. When not, and a render is all that is missing, the map is asked for
   * one.
   */
  mayWrite(): boolean;
  /** A write went to the source: the next waits for a render that sees it settled. */
  wrote(): void;
  /** Pace the source no more. Idempotent. */
  stop(): void;
}

interface Paced {
  readonly sourceId: string;
  readonly release: () => void;
  /** Written since the last render that let it go. */
  waiting: boolean;
}

/** The paced sources of one map, and the one `render` listener for all of them. */
class MapPacing {
  private readonly paced = new Set<Paced>();
  /** What a render let go, until the task after it writes it. */
  private letGo?: Paced[];

  constructor(private readonly map: MapLibreMap) {}

  add(paced: Paced): void {
    if (this.paced.size === 0) this.map.on('render', this.rendered);
    this.paced.add(paced);
  }

  delete(paced: Paced): void {
    if (!this.paced.delete(paced) || this.paced.size > 0) return;
    this.map.off('render', this.rendered);
    if (pacings.get(this.map) === this) pacings.delete(this.map);
  }

  /** Ask the map for a render, if one would let the writes go. */
  askForRender(): void {
    if (!this.letGo && this.settledWaiting()) this.map.triggerRepaint();
  }

  /** The sources that wait, if every one of them is settled now. */
  private settledWaiting(): Paced[] | undefined {
    const waiting = [...this.paced].filter((paced) => paced.waiting);
    return waiting.length > 0 && waiting.every(({ sourceId }) => this.settled(sourceId)) ? waiting : undefined;
  }

  private settled(sourceId: string): boolean {
    const source = this.map.getSource(sourceId);
    return !source || (source.loaded() && this.map.isSourceLoaded(sourceId));
  }

  private readonly rendered = (): void => {
    if (this.letGo) return;
    this.letGo = this.settledWaiting();
    if (this.letGo) setTimeout(() => this.release(), 0);
  };

  /** Let go what the render saw settled: those still paced and waiting, all of them. */
  private release(): void {
    const letGo = (this.letGo ?? []).filter((paced) => paced.waiting && this.paced.has(paced));
    this.letGo = undefined;
    for (const paced of letGo) paced.waiting = false;
    for (const { sourceId, release } of letGo) {
      try {
        release();
      } catch (error) {
        console.error(`[MaplibreX] Error writing source "${sourceId}" after a render:`, error);
      }
    }
  }
}

const pacings = new WeakMap<MapLibreMap, MapPacing>();

/**
 * Pace the writes of the source `sourceId` by the renders of `map`: once
 * a render lets what waits go, `release` is called to write it.
 */
export function paceWrites(map: MapLibreMap, sourceId: string, release: () => void): PacedWrites {
  let pacing = pacings.get(map);
  if (!pacing) {
    pacing = new MapPacing(map);
    pacings.set(map, pacing);
  }
  const own = pacing;
  const paced: Paced = { sourceId, release, waiting: false };
  own.add(paced);
  return {
    mayWrite: () => {
      if (!paced.waiting) return true;
      own.askForRender();
      return false;
    },
    wrote: () => {
      paced.waiting = true;
    },
    stop: () => own.delete(paced)
  };
}
