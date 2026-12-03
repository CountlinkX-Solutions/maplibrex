/**
 * The signatures of the public JavaScript API (#101; see public-api.ts), as
 * guides/javascript-api.md documents them. vitest has `tsc` check this file
 * (`typecheck` in vitest.config.ts, with test/tsconfig.json): a signature
 * that changes, or an export that goes, fails the test run.
 */
import type { Map } from 'maplibre-gl';
import { describe, expectTypeOf, it } from 'vitest';
import {
  type FeatureHoveredDetail,
  type MapAttach,
  type MapDetach,
  type MapReadyCallback,
  MapManager,
  followMap,
  requireMap,
  useMap
} from '../js/maplibrex';
import * as subpath from '../js/map-manager';
import type {
  MapAttach as SubpathMapAttach,
  MapDetach as SubpathMapDetach,
  MapReadyCallback as SubpathMapReadyCallback
} from '../js/map-manager';

/**
 * The signatures as the guide gives them: each line of its `typescript`
 * blocks is a line of this declaration, as it is here
 * (javascript-api-guide.test.ts checks that), and the tests below check
 * each one against the API.
 */
declare const documented: {
  whenReady(mapId: string, callback: (map: Map) => void): () => void;
  whenNextRegistered(mapId: string, callback: (map: Map) => void): () => void;
  get(mapId: string): Map | undefined;
  isRegistered(mapId: string, map: Map): boolean;
  useMap(mapId: string): Map | undefined;
  requireMap(mapId: string): Map;
  followMap(mapId: string, attach: (map: Map) => (mapRemoved: boolean) => void): () => void;
  register(mapId: string, map: Map): void;
  unregister(mapId: string, map?: Map): boolean;
  clear(): void;
};

describe('the public JavaScript API', () => {
  it('MapManager.whenReady(mapId, callback) returns a function that cancels the wait', () => {
    expectTypeOf(MapManager.whenReady).toEqualTypeOf(documented.whenReady);
  });

  it('MapManager.whenNextRegistered(mapId, callback) returns a function that cancels the wait', () => {
    expectTypeOf(MapManager.whenNextRegistered).toEqualTypeOf(documented.whenNextRegistered);
  });

  it('MapManager.get(mapId) returns the map or undefined', () => {
    expectTypeOf(MapManager.get).toEqualTypeOf(documented.get);
  });

  it('MapManager.isRegistered(mapId, map) returns a boolean', () => {
    expectTypeOf(MapManager.isRegistered).toEqualTypeOf(documented.isRegistered);
  });

  it('useMap(mapId) returns the map or undefined', () => {
    expectTypeOf(useMap).toEqualTypeOf(documented.useMap);
  });

  it('requireMap(mapId) returns the map', () => {
    expectTypeOf(requireMap).toEqualTypeOf(documented.requireMap);
  });

  it('followMap(mapId, attach) returns a function that stops following', () => {
    expectTypeOf(followMap).toEqualTypeOf(documented.followMap);
  });

  it('MapManager.register(mapId, map), for tests, returns nothing', () => {
    expectTypeOf(MapManager.register).toEqualTypeOf(documented.register);
  });

  it('MapManager.unregister(mapId, map?), for tests, returns whether it unregistered a map', () => {
    expectTypeOf(MapManager.unregister).toEqualTypeOf(documented.unregister);
  });

  it('MapManager.clear(), for tests, returns nothing', () => {
    expectTypeOf(MapManager.clear).toEqualTypeOf(documented.clear);
  });

  it('names the callback types', () => {
    expectTypeOf<MapReadyCallback>().toEqualTypeOf<(map: Map) => void>();
    expectTypeOf<MapAttach>().toEqualTypeOf<(map: Map) => (mapRemoved: boolean) => void>();
    expectTypeOf<MapDetach>().toEqualTypeOf<(mapRemoved: boolean) => void>();
  });

  it('names the detail of the maplibrex:feature_hovered event (#171)', () => {
    expectTypeOf<FeatureHoveredDetail>().toEqualTypeOf<{ layer_id: string; feature_id: string | number | null }>();
  });
});

describe('maplibrex/map-manager (#115)', () => {
  it('exports the registry, the functions and the callback types of the package entry', () => {
    expectTypeOf(subpath.MapManager).toEqualTypeOf(MapManager);
    expectTypeOf(subpath.useMap).toEqualTypeOf(useMap);
    expectTypeOf(subpath.requireMap).toEqualTypeOf(requireMap);
    expectTypeOf(subpath.followMap).toEqualTypeOf(followMap);
    expectTypeOf<SubpathMapReadyCallback>().toEqualTypeOf<MapReadyCallback>();
    expectTypeOf<SubpathMapAttach>().toEqualTypeOf<MapAttach>();
    expectTypeOf<SubpathMapDetach>().toEqualTypeOf<MapDetach>();
  });
});
