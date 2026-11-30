import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapManager, followMap, requireMap, useMap } from '../js/maplibrex/core/map-manager';
import { FakeMap } from './mocks/maplibre-gl';
import { resetEnvironment } from './helpers';

function fakeMap(): never {
  return new FakeMap() as never;
}

describe('MapManager registry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvironment();
  });

  it('keeps registering, looking up and unregistering maps', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const map = fakeMap();

    MapManager.register('a', map);

    expect(MapManager.has('a')).toBe(true);
    expect(MapManager.get('a')).toBe(map);
    expect(useMap('a')).toBe(map);
    expect(requireMap('a')).toBe(map);
    expect(MapManager.getAll()).toEqual({ a: map });
    expect(MapManager.getAllIds()).toEqual(['a']);
    expect(MapManager.count()).toBe(1);

    expect(MapManager.unregister('a')).toBe(true);
    expect(MapManager.has('a')).toBe(false);
    expect(MapManager.get('a')).toBeUndefined();
    expect(() => requireMap('a')).toThrow('Map with id "a" not found');
  });

  // A lookup that finds nothing says so by returning undefined: code that
  // checks whether a map exists yet must not flood the console (#109).
  it('looks up a map that is not registered quietly, with get and useMap', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(MapManager.get('missing')).toBeUndefined();
    expect(useMap('missing')).toBeUndefined();

    MapManager.register('a', fakeMap());
    warn.mockClear();
    MapManager.unregister('a');
    expect(MapManager.get('a')).toBeUndefined();

    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('warns and throws, naming the id, when requireMap finds no map (#109)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(() => requireMap('missing')).toThrow(
      'Map with id "missing" not found. Make sure the map is mounted before accessing it.'
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0].join(' ')).toContain('Map with id "missing" not found');
  });

  it('unregisters a map given with its id only while it is the one registered (#82)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = fakeMap();
    const second = fakeMap();
    MapManager.register('a', first);
    // A map element LiveView replaced in one patch: the new one is mounted first.
    MapManager.register('a', second);
    warn.mockClear();

    expect(MapManager.unregister('a', first)).toBe(false);
    expect(MapManager.get('a')).toBe(second);
    expect(MapManager.unregister('a', second)).toBe(true);
    expect(MapManager.has('a')).toBe(false);
    // Already gone: nothing to say.
    expect(MapManager.unregister('a', second)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('followMap (#3, #82)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvironment();
  });

  /** Follow map id `a`, recording each attach and detach. */
  function follow(calls: string[], names: Map<unknown, string>) {
    return followMap('a', (map) => {
      calls.push(`attach ${names.get(map)}`);
      return (mapRemoved) => calls.push(`detach ${names.get(map)}${mapRemoved ? ' (removed)' : ''}`);
    });
  }

  it('follows a map unregistered and removed, then a new one under the id, as MapHook goes and comes', () => {
    const first = new FakeMap();
    const second = new FakeMap();
    const calls: string[] = [];
    MapManager.register('a', first as never);
    follow(calls, new Map<unknown, string>([[first, 'first'], [second, 'second']]));

    MapManager.unregister('a', first as never);
    first.remove();
    expect(calls).toEqual(['attach first', 'detach first (removed)']);

    MapManager.register('a', second as never);
    expect(calls).toEqual(['attach first', 'detach first (removed)', 'attach second']);
  });

  it('moves to the map registered in its place before its own map is removed, as in a one-patch replacement', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = new FakeMap();
    const second = new FakeMap();
    const calls: string[] = [];
    MapManager.register('a', first as never);
    follow(calls, new Map<unknown, string>([[first, 'first'], [second, 'second']]));

    MapManager.register('a', second as never);
    MapManager.unregister('a', first as never);
    first.remove();

    expect(calls).toEqual(['attach first', 'detach first (removed)', 'attach second']);
  });

  it('waits for the next map when its map is removed while still registered', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = new FakeMap();
    const second = new FakeMap();
    const calls: string[] = [];
    MapManager.register('a', first as never);
    follow(calls, new Map<unknown, string>([[first, 'first'], [second, 'second']]));

    first.remove();
    MapManager.unregister('a');
    MapManager.register('a', second as never);

    expect(calls).toEqual(['attach first', 'detach first (removed)', 'attach second']);
  });

  it('hears of the removal before the listeners its attach added to the map', () => {
    const map = new FakeMap();
    const calls: string[] = [];
    MapManager.register('a', map as never);
    followMap('a', (m) => {
      (m as unknown as FakeMap).on('remove', () => calls.push('own listener'));
      return () => calls.push('detach');
    });

    map.remove();

    expect(calls).toEqual(['detach', 'own listener']);
  });

  it('logs a detach that throws on removal, and the map’s other listeners and the next map still come', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = new FakeMap();
    const second = new FakeMap();
    const calls: string[] = [];
    MapManager.register('a', first as never);
    followMap('a', (map) => {
      calls.push(map === first ? 'attach first' : 'attach second');
      return () => {
        if (map === first) throw new Error('boom');
      };
    });
    first.on('remove', () => calls.push('other listener'));

    MapManager.unregister('a', first as never);
    first.remove();
    MapManager.register('a', second as never);

    expect(calls).toEqual(['attach first', 'other listener', 'attach second']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('"a"'), expect.any(Error));
  });

  it('detaches with `false` when stopped, takes its listener off the map and attaches no more', () => {
    const first = new FakeMap();
    const calls: string[] = [];
    MapManager.register('a', first as never);
    const stop = follow(calls, new Map<unknown, string>([[first, 'first']]));

    stop();
    stop();
    MapManager.unregister('a', first as never);
    first.remove();
    MapManager.register('a', fakeMap());

    expect(calls).toEqual(['attach first', 'detach first']);
    expect(first.listenerKeys()).toEqual([]);
  });
});

describe('MapManager.whenReady', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvironment();
  });

  it('calls back right away with a map that is already registered', () => {
    const map = fakeMap();
    MapManager.register('a', map);
    const callback = vi.fn();

    const cancel = MapManager.whenReady('a', callback);

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(map);
    expect(() => cancel()).not.toThrow();
  });

  it('waits for a map that is not registered yet, without warning (#17)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const callback = vi.fn();

    MapManager.whenReady('a', callback);
    expect(callback).not.toHaveBeenCalled();

    const map = fakeMap();
    MapManager.register('a', map);

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(map);
    expect(warn).not.toHaveBeenCalled();
  });

  it('calls a waiter once, even when the map id is registered again', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const callback = vi.fn();
    MapManager.whenReady('a', callback);

    MapManager.register('a', fakeMap());
    MapManager.unregister('a');
    MapManager.register('a', fakeMap());

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('calls only the waiters for the id that was registered, in the order they asked', () => {
    const calls: string[] = [];
    MapManager.whenReady('a', () => calls.push('a1'));
    MapManager.whenReady('b', () => calls.push('b'));
    MapManager.whenReady('a', () => calls.push('a2'));

    MapManager.register('a', fakeMap());

    expect(calls).toEqual(['a1', 'a2']);
  });

  it('never calls a cancelled waiter', () => {
    const callback = vi.fn();
    const cancel = MapManager.whenReady('a', callback);

    cancel();
    cancel();
    MapManager.register('a', fakeMap());

    expect(callback).not.toHaveBeenCalled();
  });

  it('cancels one waiter without affecting another registered with the same callback', () => {
    const callback = vi.fn();
    const cancelFirst = MapManager.whenReady('a', callback);
    MapManager.whenReady('a', callback);

    cancelFirst();
    MapManager.register('a', fakeMap());

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('does not call a waiter that another waiter cancels while the map is being registered', () => {
    const second = vi.fn();
    let cancelSecond = () => {};
    MapManager.whenReady('a', () => cancelSecond());
    cancelSecond = MapManager.whenReady('a', second);

    MapManager.register('a', fakeMap());

    expect(second).not.toHaveBeenCalled();
  });

  it('keeps a waiter pending through unrelated registrations and unregistrations', () => {
    const callback = vi.fn();
    MapManager.whenReady('a', callback);

    MapManager.register('b', fakeMap());
    MapManager.unregister('b');
    expect(callback).not.toHaveBeenCalled();

    const map = fakeMap();
    MapManager.register('a', map);
    expect(callback).toHaveBeenCalledWith(map);
  });

  it('makes a waiter added after unregister wait for the next map with that id', () => {
    MapManager.register('a', fakeMap());
    MapManager.unregister('a');
    const callback = vi.fn();

    MapManager.whenReady('a', callback);
    expect(callback).not.toHaveBeenCalled();

    const next = fakeMap();
    MapManager.register('a', next);
    expect(callback).toHaveBeenCalledWith(next);
  });

  it('discards on clear() the waiters a map being removed sets waiting, as a control following its map does (#3)', () => {
    const map = new FakeMap();
    MapManager.register('a', map as never);
    const callback = vi.fn();
    map.on('remove', () => MapManager.whenNextRegistered('a', callback));

    MapManager.clear();
    MapManager.register('a', fakeMap());

    expect(callback).not.toHaveBeenCalled();
  });

  it('discards pending waiters on clear(), so they never fire for a later map', () => {
    const callback = vi.fn();
    const cancel = MapManager.whenReady('a', callback);

    MapManager.clear();
    MapManager.register('a', fakeMap());

    expect(callback).not.toHaveBeenCalled();
    expect(() => cancel()).not.toThrow();
  });

  it('logs a waiter that throws and still calls the others', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = new Error('boom');
    const other = vi.fn();
    MapManager.whenReady('a', () => {
      throw boom;
    });
    MapManager.whenReady('a', other);

    expect(() => MapManager.register('a', fakeMap())).not.toThrow();

    expect(other).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith('[MaplibreX MapManager]', expect.stringContaining('"a"'), boom);
  });

  it('logs a callback that throws when the map is already registered', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    MapManager.register('a', fakeMap());

    expect(() =>
      MapManager.whenReady('a', () => {
        throw new Error('boom');
      })
    ).not.toThrow();

    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe('MapManager.whenNextRegistered', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetEnvironment();
  });

  it('waits for the next map registered under the id, even while one is registered', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    MapManager.register('a', fakeMap());
    const callback = vi.fn();

    MapManager.whenNextRegistered('a', callback);
    expect(callback).not.toHaveBeenCalled();

    MapManager.unregister('a');
    const next = fakeMap();
    MapManager.register('a', next);
    MapManager.register('a', fakeMap());

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(next);
  });

  it('does not call back once cancelled', () => {
    const callback = vi.fn();

    const cancel = MapManager.whenNextRegistered('a', callback);
    cancel();
    MapManager.register('a', fakeMap());

    expect(callback).not.toHaveBeenCalled();
  });
});
