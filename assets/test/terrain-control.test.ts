/**
 * `<.terrain_control>` keeps the terrain it switches on with the same
 * machinery as `<.terrain>` (core/managed-terrain.ts) (#19):
 *
 * - `enabled={true}` at mount turns the terrain on once the style and the
 *   DEM source are there, instead of failing before the style has loaded;
 * - removing the control turns off the terrain it turned on;
 * - `terrain_control:toggled` is pushed for a click once the terrain is
 *   really on, or off; a change MapLibre refuses pushes
 *   `terrain_control:error` and no `toggled`;
 * - the terrain comes back after a basemap switch;
 * - with a `<.terrain>` on the same map, the control decides while it is
 *   there: `<.terrain>` stands by, and its terrain comes back when the
 *   control goes;
 * - a map removed before the control, as a live navigation removes it, is
 *   left alone: its style is gone, and MapLibre's `setTerrain` throws.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { TerrainControlHook, TerrainHook } from '../js/maplibrex/hooks';
import type { FakeMap } from './mocks/maplibre-gl';

const DEM = { type: 'raster-dem', tiles: ['https://dem.example.com/{z}/{x}/{y}.png'], tileSize: 256 };

function config(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'tc', mapId: 'map', position: 'top-right', terrainSourceId: 'dem', exaggeration: 1.5, enabled: false, ...extra };
}

const mountControl = (extra: Record<string, unknown> = {}) => mountHook(TerrainControlHook, config(extra));

/** The control's button on map "map". */
function button(map: FakeMap): HTMLButtonElement {
  return map.controlPositions['top-right'].querySelector('button.maplibregl-ctrl-terrain')!;
}

/** The events `m` pushed, in order, as [event, payload]. */
const pushes = (m: MountedHook) => m.hook.pushEvent.mock.calls.map(([event, payload]: [string, unknown]) => [event, payload]);

const TOGGLED_ON = ['terrain_control:toggled', { enabled: true, source_id: 'dem', exaggeration: 1.5 }];
const TOGGLED_OFF = ['terrain_control:toggled', { enabled: false, source_id: 'dem', exaggeration: 1.5 }];

let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('terrain_control switches the terrain on and off (#19)', () => {
  it('enabled={true} at mount turns the terrain on once the style and the source are there, without an error', () => {
    const map = registerMap('map', undefined, { loaded: false });
    const m = mountControl({ enabled: true });

    expect(map.getTerrain()).toBeNull();
    map.finishStyleLoad();
    map.addSource('dem', DEM);

    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(button(map).getAttribute('aria-pressed')).toBe('true');
    expect(pushes(m)).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });

  it('turns off the terrain it turned on when the control is removed', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    const m = mountControl({ enabled: true });
    expect(map.getTerrain()).not.toBeNull();

    m.destroy();

    expect(map.getTerrain()).toBeNull();
    expect(map.listenerKeys()).toEqual([]);
  });

  it('pushes toggled for a click once the terrain is really on, and for the next click once it is off', () => {
    const map = registerMap('map');
    const m = mountControl();

    button(map).click();
    expect(button(map).getAttribute('aria-pressed')).toBe('true');
    expect(pushes(m)).toEqual([]);

    map.addSource('dem', DEM);
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(pushes(m)).toEqual([TOGGLED_ON]);

    button(map).click();
    expect(map.getTerrain()).toBeNull();
    expect(pushes(m)).toEqual([TOGGLED_ON, TOGGLED_OFF]);
  });

  it('a click MapLibre refuses pushes the error and no toggled, and the button shows the terrain is off', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    const m = mountControl();
    map.setTerrain.mockImplementationOnce(() => {
      throw new Error('Terrain failed');
    });

    button(map).click();

    expect(pushes(m)).toEqual([['terrain_control:error', { error: 'Terrain failed' }]]);
    expect(button(map).getAttribute('aria-pressed')).toBe('false');
    expect(map.getTerrain()).toBeNull();
  });

  it('a new enabled switches the terrain, with no toggled: the server changed it', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    const m = mountControl();

    m.update(config({ enabled: true }));
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    m.update(config({ enabled: false }));

    expect(map.getTerrain()).toBeNull();
    expect(pushes(m)).toEqual([]);
  });

  it('a render that leaves enabled as it was keeps the state the user chose', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    const m = mountControl();

    button(map).click();
    m.update(config({ exaggeration: 1.5 }));

    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
  });

  it('a new exaggeration or source applies to the terrain while it is on', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    map.addSource('dem2', DEM);
    const m = mountControl({ enabled: true });

    m.update(config({ enabled: true, exaggeration: 2 }));
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 2 });

    m.update(config({ enabled: true, exaggeration: 2, terrainSourceId: 'dem2' }));
    expect(map.getTerrain()).toEqual({ source: 'dem2', exaggeration: 2 });
  });

  it('the terrain comes back on the new style after a basemap switch, and the button stays pressed', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    mountControl({ enabled: true });
    map.styleLog.length = 0;

    // The control takes its terrain off first, so MapLibre diffs the new style in (#78).
    changeStyle(map as never, { version: 8, sources: { dem: DEM }, layers: [] });

    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(map.styleLog).toEqual(['setTerrain null', 'setStyle', 'ready', 'setTerrain dem']);
    expect(button(map).getAttribute('aria-pressed')).toBe('true');
  });

  it('a new position moves the control and leaves the terrain on', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    const m = mountControl({ enabled: true });

    m.update(config({ enabled: true, position: 'bottom-left' }));

    expect(map.controlPositions['bottom-left'].querySelector('button.maplibregl-ctrl-terrain')).not.toBeNull();
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
  });
});

describe('terrain_control and <.terrain> on one map (#19)', () => {
  const terrainConfig = { id: 'terrain', mapId: 'map', sourceId: 'dem', exaggeration: 1 };

  it('while the control is there it decides; the terrain of <.terrain> comes back when it goes', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    mountHook(TerrainHook, terrainConfig);
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1 });

    const control = mountControl();
    expect(map.getTerrain()).toBeNull();

    button(map).click();
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    map.emit('styledata', { dataType: 'style' });
    map.emit('sourcedata', { sourceId: 'dem' });
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });

    button(map).click();
    expect(map.getTerrain()).toBeNull();

    control.destroy();
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1 });
  });

  it('a <.terrain> mounted after the control stands by', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    mountControl();

    mountHook(TerrainHook, terrainConfig);

    expect(map.getTerrain()).toBeNull();
  });
});

describe('terrain_control on a map removed before it, as a live navigation does', () => {
  const terrainConfig = { id: 'terrain', mapId: 'map', sourceId: 'dem', exaggeration: 1 };

  /** What MapHook.destroyed() does: remove the map, which fires `remove`, then unregister it. */
  function removeMap(map: FakeMap): void {
    map.setTerrain.mockClear();
    map.remove();
    MapManager.unregister('map');
  }

  it('leaves the removed map alone: no setTerrain, no warning, no event', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    const m = mountControl({ enabled: true });
    expect(map.getTerrain()).not.toBeNull();

    removeMap(map);
    m.destroy();

    expect(map.setTerrain).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(pushes(m)).toEqual([]);
  });

  it('with a <.terrain> standing by on the same map, neither touches the removed map', () => {
    const map = registerMap('map');
    map.addSource('dem', DEM);
    const terrain = mountHook(TerrainHook, terrainConfig);
    const control = mountControl({ enabled: true });
    expect(map.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });

    removeMap(map);
    control.destroy();
    terrain.destroy();

    expect(map.setTerrain).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(pushes(terrain)).toEqual([['terrain:enabled', { source_id: 'dem', exaggeration: 1 }]]);
  });

  it('comes back on the next map rendered with the same id, with its terrain', () => {
    const first = registerMap('map');
    first.addSource('dem', DEM);
    mountControl({ enabled: true });

    removeMap(first);
    const next = registerMap('map');
    next.addSource('dem', DEM);

    expect(next.getTerrain()).toEqual({ source: 'dem', exaggeration: 1.5 });
    expect(button(next).getAttribute('aria-pressed')).toBe('true');
    // The source not being on the new map yet is worth its warning.
    expect(vi.mocked(console.warn).mock.calls.map(([message]) => message)).not.toContain('[MaplibreX] Could not disable terrain:');
  });
});
