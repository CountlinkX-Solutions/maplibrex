/**
 * `<.attribution_control>` and the map's own attribution control (#58): a
 * map shows one attribution control. `<.map>` shows its own unless
 * `attribution_control={false}`; an `<.attribution_control>` on the map takes
 * its place for as long as it is there, whichever is rendered first, and the
 * map's own comes back when the last one goes (if the map's
 * `attribution_control` is still on). Of two components on one map, the one
 * mounted first is shown; the other waits for it to go.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MountedHook, mountHook, resetEnvironment } from './helpers';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { AttributionControlHook, MapHook } from '../js/maplibrex/hooks';
import { AttributionControl, type FakeMap } from './mocks/maplibre-gl';

const STYLE = { version: 8, sources: {}, layers: [] };

function mapConfig(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'map', center: [2.35, 48.85], zoom: 12, style: STYLE, interactive: true, attributionControl: true, ...extra };
}

function attributionConfig(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'attr', mapId: 'map', position: 'bottom-right', compact: true, customAttribution: null, ...extra };
}

const mountMap = (extra: Record<string, unknown> = {}) => mountHook(MapHook, mapConfig(extra));
const mountAttribution = (extra: Record<string, unknown> = {}) => mountHook(AttributionControlHook, attributionConfig(extra));

/** The attribution controls shown on map "map". */
function shown(): Element[] {
  const map = MapManager.get('map') as unknown as FakeMap | undefined;
  return map ? Array.from(map.getContainer().querySelectorAll('.maplibregl-ctrl-attrib')) : [];
}

/** The options of the attribution control shown on map "map", which must be the only one. */
function onlyShown(): Record<string, unknown> | undefined {
  const controls = shown();
  expect(controls, 'attribution controls on the map').toHaveLength(1);
  return AttributionControl.instances.find((control) => control.element === controls[0])?.options;
}

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('AttributionControlHook', () => {
  it('shows a MapLibre attribution control with the options and in the corner the component gives', () => {
    mountMap({ attributionControl: false });
    mountAttribution({ position: 'top-left', compact: false, customAttribution: '© Us' });

    const map = MapManager.get('map') as unknown as FakeMap;
    expect(onlyShown()).toEqual({ compact: false, customAttribution: '© Us' });
    expect(map.controlPositions['top-left'].querySelector('.maplibregl-ctrl-attrib')).not.toBeNull();
  });

  it('leaves custom_attribution out of the options when it is not given', () => {
    mountMap({ attributionControl: false });
    mountAttribution();

    expect(onlyShown()).toEqual({ compact: true });
  });
});

describe('one attribution control per map (#58)', () => {
  it('a component mounted after the map takes the place of the map\'s own', () => {
    mountMap();
    expect(onlyShown()).toEqual({});

    mountAttribution({ compact: false });

    expect(onlyShown()).toEqual({ compact: false });
  });

  it('a component mounted before the map keeps the map from showing its own', () => {
    mountAttribution({ compact: false });
    const map = mountMap();

    expect(onlyShown()).toEqual({ compact: false });
    expect(map.el).toBeDefined();
  });

  it("the map's own comes back when the component goes, if the map's attribution_control is on", () => {
    mountMap();
    const attribution = mountAttribution({ compact: false });

    attribution.destroy();

    expect(onlyShown()).toEqual({});
  });

  it('no attribution control is left when the component goes from a map with attribution_control={false}', () => {
    mountMap({ attributionControl: false });
    const attribution = mountAttribution();

    attribution.destroy();

    expect(shown()).toHaveLength(0);
  });

  it("the map's attribution_control turned on while a component is there still leaves one control: the component's", () => {
    const map = mountMap({ attributionControl: false });
    const attribution = mountAttribution({ compact: false });

    map.update(mapConfig({ attributionControl: true }));
    expect(onlyShown()).toEqual({ compact: false });

    attribution.destroy();
    expect(onlyShown()).toEqual({});
  });

  it("the map's attribution_control turned off while a component is there takes nothing away, nor brings it back later", () => {
    const map = mountMap();
    const attribution = mountAttribution({ compact: false });

    map.update(mapConfig({ attributionControl: false }));
    expect(onlyShown()).toEqual({ compact: false });

    attribution.destroy();
    expect(shown()).toHaveLength(0);
  });

  it('of two components, the first mounted is shown, and the second once the first goes; the console says why', () => {
    mountMap();
    const first: MountedHook = mountAttribution({ id: 'first', compact: false });
    mountAttribution({ id: 'second', customAttribution: '© Second' });

    expect(onlyShown()).toEqual({ compact: false });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('attribution control "second"'));

    first.destroy();
    expect(onlyShown()).toEqual({ compact: true, customAttribution: '© Second' });
  });

  it("a component's replaced control stays the only one", () => {
    mountMap();
    const attribution = mountAttribution();

    attribution.update(attributionConfig({ compact: false }));

    expect(onlyShown()).toEqual({ compact: false });
  });

  it('a map removed and rendered again with the same id shows the component, not its own', async () => {
    const map = mountMap();
    mountAttribution({ compact: false });

    map.destroy();
    await Promise.resolve();
    mountMap();

    expect(onlyShown()).toEqual({ compact: false });
  });
});
