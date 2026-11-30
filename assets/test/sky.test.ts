/**
 * SkyHook keeps the map's sky, which MapLibre sets with `map.setSky()` as a
 * property of the style (#14), for as long as its component lives, with the
 * guarantees of the terrain component: it is set once its map registers
 * (#17) and the style can take it (#12), follows `updated()` in place, comes
 * back after a style change (#4), whichever way the map hook makes it, and
 * `destroyed()` takes off only its own sky (#46).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { MapHook, SkyHook } from '../js/maplibrex/hooks';
import { FakeMap, type StyleSpec } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, renderLiveView, resetEnvironment, withEvents } from './helpers';

/** What `<.sky map_id="map" sky_color="#199EF3" fog_color="#0000ff" />` renders as its sky. */
const SKY = {
  'sky-color': '#199EF3',
  'horizon-color': '#ffffff',
  'fog-color': '#0000ff',
  'fog-ground-blend': 0.5,
  'horizon-fog-blend': 0.8,
  'sky-horizon-blend': 0.8,
  'atmosphere-blend': 0.8
};
const STYLEDATA = { type: 'styledata', dataType: 'style' };
const BASEMAP: StyleSpec = {
  version: 8,
  sources: { base: { type: 'vector', url: 'base.json' } },
  layers: [{ id: 'water', type: 'fill', source: 'base', 'source-layer': 'water' }]
};
const DARK: StyleSpec = {
  version: 8,
  sources: { base: { type: 'vector', url: 'dark.json' } },
  layers: [{ id: 'water', type: 'fill', source: 'base', 'source-layer': 'water', paint: { 'fill-color': '#111' } }]
};
const DARK_URL = 'https://tiles.example.com/dark.json';

/** The `data-config` the sky component renders, with `changes` to its sky. */
function configFor(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'sky-map', mapId: 'map', sky: { ...SKY, ...changes } };
}

/** A registered map, already loaded unless `map` says otherwise. */
function register(map = new FakeMap()): FakeMap {
  MapManager.register('map', map as never);
  return map;
}

/** The names of the events the hook pushed, in order. */
function pushed(m: MountedHook): string[] {
  return m.hook.pushEvent.mock.calls.map(([name]: [string]) => name);
}

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('sky mounted before its map is registered (#17)', () => {
  it('is set once the map registers, and pushes sky:enabled', () => {
    const m = mountHook(SkyHook, configFor());
    expect(pushed(m)).toEqual([]);

    const map = register();

    expect(map.getSky()).toEqual(SKY);
    expect(m.hook.pushEvent.mock.calls).toEqual([['sky:enabled', {}]]);
    expect(error).not.toHaveBeenCalled();
  });

  it('destroyed before the map registers leaves nothing behind', () => {
    const m = mountHook(SkyHook, configFor());
    m.destroy();

    const map = register();

    expect(map.setSky).not.toHaveBeenCalled();
    expect(map.listenerKeys()).toEqual([]);
    expect(pushed(m)).toEqual([]);
  });
});

describe('sky is set as soon as the style can take it (#12)', () => {
  it('mounted after load while tiles are loading, it is set right away', () => {
    const map = register();
    map.setTilesLoading(true);

    const m = mountHook(SkyHook, configFor());

    expect(map.getSky()).toEqual(SKY);
    expect(pushed(m)).toEqual(['sky:enabled']);
  });

  it('mounted while the style document loads, it is set when the style arrives', () => {
    const map = register(new FakeMap(undefined, { loaded: false }));
    const m = mountHook(SkyHook, configFor());
    expect(map.setSky).not.toHaveBeenCalled();

    map.finishStyleLoad(BASEMAP);

    expect(map.getSky()).toEqual(SKY);
    expect(map.setSky).toHaveBeenCalledTimes(1);
    expect(pushed(m)).toEqual(['sky:enabled']);
  });
});

describe('updated() applies the new config', () => {
  it('sets the new sky in place: one setSky, nothing taken off first, no second sky:enabled', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());
    map.styleLog.length = 0;

    m.update(configFor({ 'sky-color': '#ff8800', 'atmosphere-blend': 0.3 }));

    expect(map.getSky()).toEqual({ ...SKY, 'sky-color': '#ff8800', 'atmosphere-blend': 0.3 });
    expect(map.styleLog).toEqual(['setSky']);
    expect(pushed(m)).toEqual(['sky:enabled']);
  });

  it('passes expressions to MapLibre as they are', () => {
    const map = register();
    const blend = ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0];
    const m = mountHook(SkyHook, configFor());

    m.update(configFor({ 'atmosphere-blend': blend }));

    expect(map.getSky()).toEqual({ ...SKY, 'atmosphere-blend': blend });
  });

  it('set after an update, it uses the latest config', () => {
    const map = register(new FakeMap(undefined, { loaded: false }));
    const m = mountHook(SkyHook, configFor());
    m.update(configFor({ 'sky-color': '#ff8800' }));

    map.finishStyleLoad(BASEMAP);

    expect(map.getSky()).toEqual({ ...SKY, 'sky-color': '#ff8800' });
    expect(map.setSky).toHaveBeenCalledTimes(1);
  });

  it('changes nothing on the map for an update that changes nothing', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());

    m.update(configFor());

    expect(map.setSky).toHaveBeenCalledTimes(1);
  });
});

describe('sky survives style changes (#4)', () => {
  it('is put back with its current config after a full rebuild, without pushing sky:enabled again', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());
    m.update(configFor({ 'sky-color': '#ff8800' }));

    map.setStyle(BASEMAP, { diff: false });
    map.finishStyleLoad();

    expect(map.getSky()).toEqual({ ...SKY, 'sky-color': '#ff8800' });
    expect(pushed(m)).toEqual(['sky:enabled']);
  });

  it('is put back after a style diff that drops it', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());

    map.setStyle(DARK);

    expect(map.getSky()).toEqual(SKY);
    expect(pushed(m)).toEqual(['sky:enabled']);
  });

  it('replaces the sky a new style brings with its own', () => {
    const map = register();
    mountHook(SkyHook, configFor());

    map.setStyle({ ...DARK, sky: { 'sky-color': '#000000' } });

    expect(map.getSky()).toEqual(SKY);
  });

  it('does nothing on the style events that follow its own setSky', () => {
    const map = register();
    mountHook(SkyHook, configFor());
    const listeners = map.listenerKeys();

    for (let i = 0; i < 3; i++) map.emit('styledata', STYLEDATA);

    expect(map.setSky).toHaveBeenCalledTimes(1);
    expect(map.listenerKeys()).toEqual(listeners);
  });
});

describe('a style change the map hook makes (#51)', () => {
  const mapConfig = (style: StyleSpec | string) => ({ id: 'map', center: [11.39, 47.27], zoom: 12, pitch: 70, style });

  /** The map hook showing BASEMAP, a sky on its map, and the style log emptied. */
  function scene(): { map: FakeMap; mapHook: MountedHook; sky: MountedHook } {
    const mapHook = mountHook(MapHook, mapConfig(BASEMAP));
    const map = MapManager.get('map') as unknown as FakeMap;
    const sky = mountHook(SkyHook, configFor());
    map.styleLog.length = 0;
    return { map, mapHook, sky };
  }

  it('a new style object: the sky is set again once the new style is in place, and nothing reaches the outgoing one', () => {
    const s = scene();

    s.mapHook.update(mapConfig(DARK));

    expect(s.map.styleLog).toEqual(['setStyle', 'ready', 'setSky']);
    expect(s.map.getLayer('water').paint).toEqual({ 'fill-color': '#111' });
    expect(s.map.getSky()).toEqual(SKY);
    expect(pushed(s.sky)).toEqual(['sky:enabled']);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('a new style URL: the sky stays while the style is fetched and is set again on it', () => {
    const s = scene();

    s.mapHook.update(mapConfig(DARK_URL));
    expect(s.map.getSky()).toEqual(SKY);
    s.map.respondToStyleRequest(DARK);

    expect(s.map.styleLog).toEqual(['setStyle', 'ready', 'setSky']);
    expect(s.map.getSky()).toEqual(SKY);
    expect(pushed(s.sky)).toEqual(['sky:enabled']);
  });

  it.each([
    ['the map hook first', true],
    ['the sky hook first', false]
  ])('a sky change in the same update, %s, is set once, on the new style', (_order, mapFirst) => {
    const s = scene();
    const orange = configFor({ 'sky-color': '#ff8800' });

    s.mapHook.el.dataset.config = JSON.stringify(mapConfig(DARK_URL));
    s.sky.el.dataset.config = JSON.stringify(withEvents(orange));
    if (mapFirst) s.mapHook.hook.updated();
    s.sky.hook.updated();
    if (!mapFirst) s.mapHook.hook.updated();
    expect(s.map.styleLog).toEqual(['setStyle']);
    s.map.respondToStyleRequest(DARK);

    expect(s.map.styleLog).toEqual(['setStyle', 'ready', 'setSky']);
    expect(s.map.getSky()).toEqual({ ...SKY, 'sky-color': '#ff8800' });
  });

  it('removed while the new style URL is fetched, it takes its sky off the outgoing style, which the new one does not bring back', () => {
    const s = scene();

    s.mapHook.update(mapConfig(DARK_URL));
    s.sky.destroy();
    s.map.respondToStyleRequest(DARK);

    expect(s.map.getSky()).toBeUndefined();
    expect(pushed(s.sky)).toEqual(['sky:enabled', 'sky:disabled']);
  });
});

describe('a MapLibre failure', () => {
  it('is logged, and not retried until the config changes', () => {
    const map = register();
    map.setSky.mockImplementationOnce(() => {
      throw new Error('sky refused');
    });

    const m = mountHook(SkyHook, configFor());
    map.emit('styledata', STYLEDATA);

    expect(error).toHaveBeenCalledWith(expect.stringContaining('sky'), expect.any(Error));
    expect(map.setSky).toHaveBeenCalledTimes(1);
    expect(pushed(m)).toEqual([]);

    m.update(configFor({ 'sky-color': '#ff8800' }));

    expect(map.getSky()).toEqual({ ...SKY, 'sky-color': '#ff8800' });
    expect(pushed(m)).toEqual(['sky:enabled']);
  });
});

describe('destroyed()', () => {
  it('takes its sky off, removes every listener and pushes sky:disabled', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());

    m.destroy();

    expect(map.getSky()).toBeUndefined();
    expect(map.listenerKeys()).toEqual([]);
    expect(pushed(m)).toEqual(['sky:enabled', 'sky:disabled']);
  });

  it('takes off the sky it set last, after an update', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());
    m.update(configFor({ 'sky-color': '#ff8800' }));

    m.destroy();

    expect(map.getSky()).toBeUndefined();
    expect(pushed(m)).toEqual(['sky:enabled', 'sky:disabled']);
  });

  it('leaves alone a sky that is no longer its own', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());
    const other = { 'sky-color': '#000000' };
    map.setSky(other);

    m.destroy();

    expect(map.getSky()).toBe(other);
    expect(pushed(m)).toEqual(['sky:enabled']);
  });

  it('leaves on a sky with its settings that was there before it mounted, and pushes nothing (#46)', () => {
    const map = register();
    const before = { ...SKY };
    map.setSky(before);
    const m = mountHook(SkyHook, configFor());

    m.destroy();

    expect(map.getSky()).toBe(before);
    expect(map.setSky).toHaveBeenCalledTimes(1);
    expect(pushed(m)).toEqual([]);
  });

  it('leaves on the sky with its settings that a style change brings in place of its own (#46)', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());

    map.setStyle({ ...BASEMAP, sky: SKY }, { diff: false });
    map.finishStyleLoad();
    m.destroy();

    expect(map.getSky()).toEqual(SKY);
    expect(pushed(m)).toEqual(['sky:enabled']);
  });

  it('removed while the map loads a style rebuilt from scratch, it is quiet and pushes sky:disabled once (#60)', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());
    // MapLibre refuses setSky until the new style has loaded, and the new
    // style brings its own sky, here none.
    map.setStyle(BASEMAP, { diff: false });

    m.destroy();

    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(pushed(m)).toEqual(['sky:enabled', 'sky:disabled']);
    map.finishStyleLoad();
    expect(map.getSky()).toBeUndefined();
    expect(map.listenerKeys()).toEqual([]);
  });

  it('destroyed after its map hook does not touch the removed map', () => {
    const map = register();
    const m = mountHook(SkyHook, configFor());
    MapManager.unregister('map');

    m.destroy();

    expect(map.setSky).toHaveBeenCalledTimes(1);
    expect(map.listenerKeys()).toEqual([]);
    expect(pushed(m)).toEqual(['sky:enabled']);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('sky in a LiveView', () => {
  // A data-config, as its component renders it with `events={:all}` (see withEvents).
  const attr = (config: Record<string, unknown>) => JSON.stringify(withEvents(config)).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const MAP = '<div id="m" phx-hook="MapHook" phx-update="ignore"></div>';
  const sky = (color: string) =>
    `<div id="sky-m" phx-hook="SkyHook" data-config="${attr({ mapId: 'm', sky: { ...SKY, 'sky-color': color } })}" style="display: none;"></div>`;
  const fakeMap = () => MapManager.get('m') as unknown as FakeMap;
  const skyPushes = (pushes: [string, unknown][]) => pushes.filter(([name]) => name.startsWith('sky:'));

  it('is set when rendered before its map, follows re-renders and goes with its element', () => {
    const lv = renderLiveView(sky('#199EF3') + MAP);
    const map = fakeMap();
    expect(map.getSky()).toEqual(SKY);

    lv.render(sky('#ff8800') + MAP);
    expect(map.getSky()).toEqual({ ...SKY, 'sky-color': '#ff8800' });

    lv.render(MAP);
    expect(map.getSky()).toBeUndefined();
    expect(skyPushes(lv.pushes)).toEqual([
      ['sky:enabled', {}],
      ['sky:disabled', {}]
    ]);
  });
});
