/**
 * core/repaint.ts: the library's one owner of `map.repaint` (#81, #78).
 *
 * `map.repaint` is one flag for the whole map. Animated custom layers ask
 * for it (`requestRepaint`), a style change pauses it (`pauseRepaint`), and
 * the module sets the flag from all of them, giving the map back what the
 * application had set once none of them holds it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { pauseRepaint, requestRepaint } from '../js/maplibrex/core/repaint';
import { FakeMap } from './mocks/maplibre-gl';
import { resetEnvironment } from './helpers';

afterEach(() => {
  resetEnvironment();
});

const asMap = (map: FakeMap) => map as never;

describe('requestRepaint()', () => {
  it('keeps the map repainting while at least one request holds it, and gives back what it had when the last one goes', () => {
    const map = new FakeMap();
    const first = requestRepaint(asMap(map));
    const second = requestRepaint(asMap(map));
    expect(map.repaint).toBe(true);

    first();
    expect(map.repaint).toBe(true);

    second();
    expect(map.repaint).toBe(false);
  });

  it('leaves a repaint the application turned on as it was', () => {
    const map = new FakeMap();
    map.repaint = true;

    const release = requestRepaint(asMap(map));
    release();

    expect(map.repaint).toBe(true);
  });

  it('gives back the value the application set while a request held the flag', () => {
    const map = new FakeMap();
    const first = requestRepaint(asMap(map));
    // The application turns it off, then a second layer asks for it.
    map.repaint = false;
    const second = requestRepaint(asMap(map));
    expect(map.repaint).toBe(true);

    first();
    second();

    expect(map.repaint).toBe(false);
  });

  it('a release is idempotent: a second call does not end another request', () => {
    const map = new FakeMap();
    const first = requestRepaint(asMap(map));
    requestRepaint(asMap(map));

    first();
    first();

    expect(map.repaint).toBe(true);
  });

  it('released for a removed map, it leaves the map as it is', () => {
    const map = new FakeMap();
    const release = requestRepaint(asMap(map));

    release(true);

    expect(map.repaint).toBe(true);
    // The request is gone all the same: a new one on the map ends with it.
    requestRepaint(asMap(map))();
    expect(map.repaint).toBe(true);
  });

  it('keeps each map apart', () => {
    const one = new FakeMap();
    const other = new FakeMap();
    requestRepaint(asMap(one));
    const release = requestRepaint(asMap(other));

    release();

    expect(one.repaint).toBe(true);
    expect(other.repaint).toBe(false);
  });
});

describe('pauseRepaint()', () => {
  it('holds repaint off over the requests, and turns it back on when it ends', () => {
    const map = new FakeMap();
    const release = requestRepaint(asMap(map));

    const resume = pauseRepaint(asMap(map));
    expect(map.repaint).toBe(false);
    // A request made during the pause waits for it to end.
    const later = requestRepaint(asMap(map));
    expect(map.repaint).toBe(false);

    resume();
    expect(map.repaint).toBe(true);
    release();
    later();
    expect(map.repaint).toBe(false);
  });

  it('holds the application’s own repaint off too, and gives it back', () => {
    const map = new FakeMap();
    map.repaint = true;

    const resume = pauseRepaint(asMap(map));
    expect(map.repaint).toBe(false);
    resume();

    expect(map.repaint).toBe(true);
  });

  it('lasts until the last pause ends, and a resume is idempotent', () => {
    const map = new FakeMap();
    requestRepaint(asMap(map));
    const first = pauseRepaint(asMap(map));
    const second = pauseRepaint(asMap(map));

    first();
    first();
    expect(map.repaint).toBe(false);

    second();
    expect(map.repaint).toBe(true);
  });

  it('ended for a removed map, it leaves the map as it is', () => {
    const map = new FakeMap();
    map.repaint = true;
    const resume = pauseRepaint(asMap(map));

    resume(true);

    expect(map.repaint).toBe(false);
  });

  it('with nothing held, leaves the map as the application had it', () => {
    const map = new FakeMap();
    pauseRepaint(asMap(map))();
    expect(map.repaint).toBe(false);
  });
});
