/**
 * Writes paced by MapLibre's renders (#181): core/render-pacing.ts, on a
 * FakeMap whose GeoJSON sources say when their worker is busy
 * (`workerBusy`) and whose tiles load while the test says so
 * (`setTilesLoading`).
 *
 * - After a write of a paced source, the next one waits for a render that
 *   saw the source settled: its worker done (`loaded()`) and its tiles
 *   loaded (`isSourceLoaded`). A render with either still going lets
 *   nothing go.
 * - What waited goes once MapLibre is done with that render, in a task of
 *   its own: not inside the `render` event, at whose end MapLibre fires
 *   `load` and `idle` if every source is loaded.
 * - One pacing for each map: a render lets writes go only when it saw
 *   every paced source that waits settled, and then lets all of them go in
 *   the same task, so that two moving layers cannot keep the map busy by
 *   turns.
 * - A source that waits only for a render asks the map for one, so that a
 *   move never stalls on a render nobody asks for.
 * - The map has a `render` listener while a source on it is paced, and
 *   none after the last one stops.
 * - The pacing of one source while it is wanted (`SourcePacing`, for a
 *   moving layer and a trail, #185): on the map the source was last put
 *   on, starting over with each source put there, given to the writer and
 *   taken back once no longer wanted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type PacedWrites, paceWrites, SourcePacing } from '../js/maplibrex/core/render-pacing';
import { FakeMap } from './mocks/maplibre-gl';

const EMPTY = { type: 'FeatureCollection', features: [] };

let map: FakeMap;

/** A FakeMap with the GeoJSON sources `ids`. */
function mapWith(...ids: string[]): FakeMap {
  const made = new FakeMap();
  for (const id of ids) made.addSource(id, { type: 'geojson', data: EMPTY });
  return made;
}

/** MapLibre renders `on`: `render`, and at its end the `load` and `idle` it fires when every source is loaded. */
const render = (on: FakeMap = map) => on.renderFrame();

/** The tasks that follow the render run: what it let go is written. */
const afterRender = () => vi.advanceTimersByTime(0);

const pace = (sourceId: string, release: () => void = vi.fn(), on: FakeMap = map) => paceWrites(on as never, sourceId, release);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  map = mapWith('a', 'b');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a paced source', () => {
  it('may be written at first, and after a write only once a render saw it settled, in a task after that render', () => {
    const release = vi.fn();
    const paced = pace('a', release);
    expect(paced.mayWrite()).toBe(true);

    paced.wrote();
    expect(paced.mayWrite()).toBe(false);

    let mayWriteThen: boolean | undefined;
    release.mockImplementation(() => (mayWriteThen = paced.mayWrite()));
    render();
    // Not inside the render: MapLibre checks for `load` and `idle` after its listeners.
    expect(release).not.toHaveBeenCalled();
    afterRender();
    expect(release).toHaveBeenCalledTimes(1);
    expect(mayWriteThen).toBe(true);
  });

  it('is let go by no render that saw its worker busy, or its tiles loading', () => {
    const release = vi.fn();
    const paced = pace('a', release);
    paced.wrote();

    map.getSource('a').workerBusy = true;
    render();
    afterRender();
    map.getSource('a').workerBusy = false;
    map.setTilesLoading(true);
    render();
    afterRender();
    expect(release).not.toHaveBeenCalled();
    expect(paced.mayWrite()).toBe(false);

    map.setTilesLoading(false);
    render();
    afterRender();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('is not let go again by later renders until it is written again', () => {
    const release = vi.fn();
    const paced = pace('a', release);
    paced.wrote();
    render();
    render();
    afterRender();
    render();
    afterRender();
    expect(release).toHaveBeenCalledTimes(1);

    paced.wrote();
    render();
    afterRender();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('written between a render and the task that follows it, waits for the next render', () => {
    const releaseA = vi.fn();
    const releaseB = vi.fn();
    const a = pace('a', releaseA);
    const b = pace('b', releaseB);
    a.wrote();
    render();

    b.wrote();
    afterRender();
    expect(releaseA).toHaveBeenCalledTimes(1);
    expect(releaseB).not.toHaveBeenCalled();
    expect(b.mayWrite()).toBe(false);
  });

  it('that is no longer on the map counts as settled, and MapLibre is not asked about it (it fires an error for an unknown source)', () => {
    const errors = vi.fn();
    map.on('error', errors);
    const release = vi.fn();
    const paced = pace('gone', release);
    paced.wrote();

    render();
    afterRender();
    expect(release).toHaveBeenCalledTimes(1);
    expect(map.isSourceLoaded).not.toHaveBeenCalledWith('gone');
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('the sources of one map', () => {
  it('are let go by a render only when it saw every one that waits settled, and then all in the same task', () => {
    const order: string[] = [];
    const a = pace('a', () => order.push('a'));
    const b = pace('b', () => order.push('b'));
    a.wrote();
    b.wrote();

    map.getSource('b').workerBusy = true;
    render();
    afterRender();
    expect(order).toEqual([]);
    expect(a.mayWrite()).toBe(false);

    map.getSource('b').workerBusy = false;
    render();
    expect(order).toEqual([]);
    afterRender();
    expect(order).toEqual(['a', 'b']);
  });

  it('do not hold one back while they wait for nothing, even busy', () => {
    const release = vi.fn();
    const a = pace('a', release);
    pace('b');
    a.wrote();
    map.getSource('b').workerBusy = true;

    render();
    afterRender();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('are paced apart from those of another map', () => {
    const other = mapWith('a');
    const here = vi.fn();
    const there = vi.fn();
    pace('a', here).wrote();
    pace('a', there, other).wrote();

    render(other);
    afterRender();
    expect(there).toHaveBeenCalledTimes(1);
    expect(here).not.toHaveBeenCalled();
  });

  it('are each let go, when one of them throws, and the error is logged', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const release = vi.fn();
    pace('a', () => {
      throw new Error('boom');
    }).wrote();
    pace('b', release).wrote();

    render();
    afterRender();
    expect(release).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('[MaplibreX]'), expect.any(Error));
  });
});

describe('a render nobody asks for', () => {
  it('is asked for when a source waits for nothing else, so that a move cannot stall', () => {
    const paced = pace('a');
    paced.wrote();
    map.triggerRepaint.mockClear();

    expect(paced.mayWrite()).toBe(false);
    expect(map.triggerRepaint).toHaveBeenCalledTimes(1);
  });

  it('is not asked for while a source that waits is busy or loading tiles: MapLibre renders once they are done', () => {
    const a = pace('a');
    const b = pace('b');
    a.wrote();
    b.wrote();
    map.getSource('b').workerBusy = true;
    map.triggerRepaint.mockClear();

    expect(a.mayWrite()).toBe(false);
    map.getSource('b').workerBusy = false;
    map.setTilesLoading(true);
    expect(a.mayWrite()).toBe(false);
    expect(map.triggerRepaint).not.toHaveBeenCalled();
  });

  it('is not asked for between a render that let the writes go and the task that writes them', () => {
    const paced = pace('a');
    paced.wrote();
    render();
    map.triggerRepaint.mockClear();

    expect(paced.mayWrite()).toBe(false);
    expect(map.triggerRepaint).not.toHaveBeenCalled();
  });
});

describe('the render listener', () => {
  it('is on the map while a source on it is paced, one for all of them, and gone with the last', () => {
    expect(map.listenerCount('render')).toBe(0);
    const a = pace('a');
    const b = pace('b');
    expect(map.listenerCount('render')).toBe(1);

    a.stop();
    expect(map.listenerCount('render')).toBe(1);
    b.stop();
    expect(map.listenerCount('render')).toBe(0);
  });

  it('lets nothing go for a source stopped between the render and its task', () => {
    const release = vi.fn();
    const paced = pace('a', release);
    paced.wrote();
    render();

    paced.stop();
    afterRender();
    expect(release).not.toHaveBeenCalled();
  });

  it('comes back for a source paced again on a map whose sources had all stopped', () => {
    pace('a').stop();
    const release = vi.fn();
    pace('a', release).wrote();

    expect(map.listenerCount('render')).toBe(1);
    render();
    afterRender();
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('the pacing of one source while it is wanted (#185)', () => {
  /** A writer that records the pacing it is given; `paced()` is the last. */
  function writerOf() {
    const pace = vi.fn((_paced: PacedWrites | undefined) => {});
    return { pace, paced: () => pace.mock.calls.at(-1)?.[0] };
  }

  it('paces the writer on the map the source was put on, only while wanted, and gives it none once no longer', () => {
    const writer = writerOf();
    const release = vi.fn();
    const pacing = new SourcePacing('a', writer, release);
    pacing.want(true);
    // Not on a map yet: nothing to pace by.
    expect(writer.paced()).toBeUndefined();

    pacing.added(map as never);
    const paced = writer.paced()!;
    expect(map.listenerCount('render')).toBe(1);
    paced.wrote();
    render();
    afterRender();
    expect(release).toHaveBeenCalledTimes(1);

    pacing.want(false);
    expect(writer.pace).toHaveBeenLastCalledWith(undefined);
    expect(map.listenerCount('render')).toBe(0);
  });

  it('paces nothing for a source put on the map while not wanted', () => {
    const writer = writerOf();
    const pacing = new SourcePacing('a', writer, vi.fn());
    pacing.added(map as never);

    expect(writer.paced()).toBeUndefined();
    expect(map.listenerCount('render')).toBe(0);
  });

  it('keeps its pacing while wanted again on the same map: a write waiting still waits', () => {
    const writer = writerOf();
    const pacing = new SourcePacing('a', writer, vi.fn());
    pacing.added(map as never);
    pacing.want(true);
    const paced = writer.paced()!;
    paced.wrote();

    pacing.want(true);
    expect(writer.paced()).toBe(paced);
    expect(paced.mayWrite()).toBe(false);
  });

  it('starts over with each source put on the map, the same map too: the new source holds none of the writes', () => {
    const writer = writerOf();
    const pacing = new SourcePacing('a', writer, vi.fn());
    pacing.want(true);
    pacing.added(map as never);
    const first = writer.paced()!;
    first.wrote();

    pacing.added(map as never);
    const second = writer.paced()!;
    expect(second).not.toBe(first);
    expect(second.mayWrite()).toBe(true);
    expect(map.listenerCount('render')).toBe(1);
  });

  it('follows the source to another map, and leaves the renders of the first', () => {
    const writer = writerOf();
    const pacing = new SourcePacing('a', writer, vi.fn());
    pacing.want(true);
    pacing.added(map as never);
    const other = mapWith('a');

    pacing.added(other as never);
    expect(map.listenerCount('render')).toBe(0);
    expect(other.listenerCount('render')).toBe(1);
  });

  it('stops on no map, and is not taken up again by being wanted', () => {
    const writer = writerOf();
    const pacing = new SourcePacing('a', writer, vi.fn());
    pacing.want(true);
    pacing.added(map as never);

    pacing.stop();
    expect(writer.pace).toHaveBeenLastCalledWith(undefined);
    expect(map.listenerCount('render')).toBe(0);
    pacing.want(true);
    expect(map.listenerCount('render')).toBe(0);
  });
});
