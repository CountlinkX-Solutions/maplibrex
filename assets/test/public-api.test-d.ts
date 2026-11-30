/**
 * The signatures of the public JavaScript API (#101; see public-api.ts), as
 * guides/javascript-api.md documents them. vitest has `tsc` check this file
 * (`typecheck` in vitest.config.ts, with test/tsconfig.json): a signature
 * that changes, or an export that goes, fails the test run.
 */
import type { Map } from 'maplibre-gl';
import { describe, expectTypeOf, it } from 'vitest';
import {
  type MapAttach,
  type MapDetach,
  type MapReadyCallback,
  MapManager,
  followMap,
  requireMap,
  useMap
} from '../js/maplibrex';

describe('the public JavaScript API', () => {
  it('MapManager.whenReady(mapId, callback) returns a function that cancels the wait', () => {
    expectTypeOf(MapManager.whenReady).toEqualTypeOf<(mapId: string, callback: (map: Map) => void) => () => void>();
  });

  it('MapManager.whenNextRegistered(mapId, callback) returns a function that cancels the wait', () => {
    expectTypeOf(MapManager.whenNextRegistered).toEqualTypeOf<
      (mapId: string, callback: (map: Map) => void) => () => void
    >();
  });

  it('MapManager.get(mapId) returns the map or undefined', () => {
    expectTypeOf(MapManager.get).toEqualTypeOf<(mapId: string) => Map | undefined>();
  });

  it('MapManager.isRegistered(mapId, map) returns a boolean', () => {
    expectTypeOf(MapManager.isRegistered).toEqualTypeOf<(mapId: string, map: Map) => boolean>();
  });

  it('useMap(mapId) returns the map or undefined', () => {
    expectTypeOf(useMap).toEqualTypeOf<(mapId: string) => Map | undefined>();
  });

  it('requireMap(mapId) returns the map', () => {
    expectTypeOf(requireMap).toEqualTypeOf<(mapId: string) => Map>();
  });

  it('followMap(mapId, attach) returns a function that stops following', () => {
    expectTypeOf(followMap).toEqualTypeOf<
      (mapId: string, attach: (map: Map) => (mapRemoved: boolean) => void) => () => void
    >();
  });

  it('names the callback types', () => {
    expectTypeOf<MapReadyCallback>().toEqualTypeOf<(map: Map) => void>();
    expectTypeOf<MapAttach>().toEqualTypeOf<(map: Map) => (mapRemoved: boolean) => void>();
    expectTypeOf<MapDetach>().toEqualTypeOf<(mapRemoved: boolean) => void>();
  });
});
