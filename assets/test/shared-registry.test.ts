/**
 * One registry of maps on the page (#115). The `maplibrex` bundle, whose
 * hooks register the maps, and `maplibrex/map-manager` are two built files,
 * each with its own copy of the registry's code: an application bundle that
 * imports both includes both copies, and so does Node. Both keep their maps
 * in the same registry, or `followMap` from one would never see a map
 * registered through the other.
 *
 * Only the built files are loaded here, as they ship from
 * priv/static/assets/js, and nothing from the TypeScript sources, which
 * would make the registry before either file loads. The bundle's
 * `maplibre-gl` import resolves to the mock, as in public-api.test.ts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { FakeMap } from './mocks/maplibre-gl';

type Api = Record<string, any>;

/** Both built files: `maplibrex/map-manager` loads first, the bundle after it. */
async function load(): Promise<{ subpath: Api; bundle: Api }> {
  const subpath = await import('../../priv/static/assets/js/map-manager.js');
  const bundle = await import('../../priv/static/assets/js/maplibrex.js');
  return { subpath, bundle };
}

/** A `followMap` attach that records each map it is given and each cleanup call. */
function recorder() {
  const attached: unknown[] = [];
  const detached: boolean[] = [];
  const attach = (map: unknown) => {
    attached.push(map);
    return (mapRemoved: boolean) => detached.push(mapRemoved);
  };
  return { attached, detached, attach };
}

/** What MapHook does when the element of `map` goes: unregister it, then remove it. */
function removeMap(api: Api, map: FakeMap): void {
  api.MapManager.unregister('map', map);
  map.remove();
}

afterEach(async () => {
  (await load()).bundle.MapManager.clear();
});

describe('maplibrex/map-manager and the maplibrex bundle', () => {
  it('followMap from maplibrex/map-manager follows the maps registered through the bundle, as its hooks register them', async () => {
    const { subpath, bundle } = await load();
    const { attached, detached, attach } = recorder();
    const stop = subpath.followMap('map', attach);

    const first = new FakeMap();
    bundle.MapManager.register('map', first);
    expect(attached).toEqual([first]);

    removeMap(bundle, first);
    const second = new FakeMap();
    bundle.MapManager.register('map', second);
    expect(attached).toEqual([first, second]);
    expect(detached).toEqual([true]);

    stop();
    expect(detached).toEqual([true, false]);
  });

  it('followMap from the bundle follows the maps registered through maplibrex/map-manager', async () => {
    const { subpath, bundle } = await load();
    const { attached, detached, attach } = recorder();
    const stop = bundle.followMap('map', attach);

    const first = new FakeMap();
    subpath.MapManager.register('map', first);
    removeMap(subpath, first);
    const second = new FakeMap();
    subpath.MapManager.register('map', second);
    stop();

    expect(attached).toEqual([first, second]);
    expect(detached).toEqual([true, false]);
  });

  it('answers from either for a map registered through the other', async () => {
    const { subpath, bundle } = await load();
    const ready: unknown[] = [];
    subpath.MapManager.whenReady('map', (map: unknown) => ready.push(map));

    const map = new FakeMap();
    bundle.MapManager.register('map', map);

    expect(ready).toEqual([map]);
    expect(subpath.useMap('map')).toBe(map);
    expect(subpath.requireMap('map')).toBe(map);
    expect(subpath.MapManager.get('map')).toBe(map);
    expect(subpath.MapManager.isRegistered('map', map)).toBe(true);

    bundle.MapManager.unregister('map', map);
    expect(subpath.useMap('map')).toBeUndefined();
    expect(subpath.MapManager.isRegistered('map', map)).toBe(false);
  });

  it('shares the registry with a copy loaded after the maps were registered', async () => {
    const { bundle } = await load();
    const map = new FakeMap();
    bundle.MapManager.register('map', map);

    // Another instance of the module, as a second bundle on the page would load it.
    const late = await import('../../priv/static/assets/js/map-manager.js?copy=late');
    expect(late.MapManager).not.toBe((await load()).subpath.MapManager);
    expect(late.useMap('map')).toBe(map);
  });
});
