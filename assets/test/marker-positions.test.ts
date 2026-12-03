/**
 * Where each marker is drawn, for the rest of the library (#136):
 * core/marker-positions.ts. MarkerHook publishes each marker it puts on a
 * map, by map id and marker id, and says each time it is drawn elsewhere,
 * so that other code, such as a camera that follows a marker (#139), can
 * ask where it is and listen for its moves. Internal: not in the bundle's
 * exports.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { markerPosition, onMarkerMove } from '../js/maplibrex/core/marker-positions';
import { MarkerHook } from '../js/maplibrex/hooks';
import { type FrameClock, stubReducedMotion, useFrameClock } from './frame-clock';
import { mountHook, registerMap, resetEnvironment } from './helpers';
import { type FakeMap, Marker } from './mocks/maplibre-gl';

const base = {
  id: 'truck',
  mapId: 'map',
  lngLat: [0, 0],
  color: '#3FB1CE',
  scale: 1,
  rotation: 0,
  draggable: false,
  pitchAlignment: 'auto',
  rotationAlignment: 'auto'
};
const moving = { ...base, transition: 1000 };

let map: FakeMap;
let clock: FrameClock;
const listening: (() => void)[] = [];

/** `onMarkerMove`, stopped after the test. */
function listen(mapId: string, markerId: string, listener: Parameters<typeof onMarkerMove>[2]): () => void {
  const stop = onMarkerMove(mapId, markerId, listener);
  listening.push(stop);
  return stop;
}

beforeEach(() => {
  clock = useFrameClock(0);
  stubReducedMotion(false);
  map = registerMap('map');
});

afterEach(() => {
  listening.splice(0).forEach((stop) => stop());
  resetEnvironment();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('markerPosition', () => {
  it('is where the marker is drawn on its map, and how it is turned', () => {
    mountHook(MarkerHook, { ...base, lngLat: [3, 4], rotation: 30 });

    expect(markerPosition('map', 'truck')).toEqual({ lngLat: [3, 4], rotation: 30 });
    expect(markerPosition('other', 'truck')).toBeUndefined();
    expect(markerPosition('map', 'bus')).toBeUndefined();
  });

  it('is nothing until the marker is on its map, and nothing once it has gone', () => {
    const m = mountHook(MarkerHook, { ...base, mapId: 'later' });
    expect(markerPosition('later', 'truck')).toBeUndefined();

    registerMap('later');
    expect(markerPosition('later', 'truck')).toEqual({ lngLat: [0, 0], rotation: 0 });

    m.destroy();
    expect(markerPosition('later', 'truck')).toBeUndefined();
  });

  it('is where a move has drawn the marker so far', () => {
    const m = mountHook(MarkerHook, moving);
    m.update({ ...moving, lngLat: [10, 0], rotation: 90 });
    clock.frame(500);

    const drawn = markerPosition('map', 'truck')!;
    expect(drawn.lngLat[0]).toBeCloseTo(5, 10);
    expect(drawn.rotation).toBeCloseTo(45, 10);
  });
});

describe('onMarkerMove', () => {
  it('hears each frame of a move, ending where the move ends', () => {
    const m = mountHook(MarkerHook, moving);
    const heard = vi.fn();
    listen('map', 'truck', heard);

    m.update({ ...moving, lngLat: [10, 0] });
    clock.frame(250);
    clock.frame(500);
    clock.frame(1000);

    expect(heard).toHaveBeenCalledTimes(3);
    expect(heard.mock.calls[0][0].lngLat[0]).toBeCloseTo(2.5, 10);
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [10, 0], rotation: 0 });
  });

  it('hears a jump, a rotation and a drag', () => {
    const m = mountHook(MarkerHook, { ...base, draggable: true });
    const heard = vi.fn();
    listen('map', 'truck', heard);

    m.update({ ...base, draggable: true, lngLat: [1, 1] });
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [1, 1], rotation: 0 });
    m.update({ ...base, draggable: true, lngLat: [1, 1], rotation: 45 });
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [1, 1], rotation: 45 });

    Marker.instances[0].pointerDown();
    map.emit('mousemove', { lngLat: [2, 2] });
    map.emit('mousemove', { lngLat: [3, 3] });
    map.emit('mouseup');
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [3, 3], rotation: 45 });
    expect(heard.mock.calls.filter(([drawn]) => drawn.lngLat[0] === 2)).not.toHaveLength(0);
  });

  it('says while the user drags the marker, and no more once the drag ends (#139)', () => {
    mountHook(MarkerHook, { ...base, draggable: true });
    const heard = vi.fn();
    listen('map', 'truck', heard);

    Marker.instances[0].pointerDown();
    map.emit('mousemove', { lngLat: [2, 2] });
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [2, 2], rotation: 0, dragged: true });
    expect(markerPosition('map', 'truck')).toEqual({ lngLat: [2, 2], rotation: 0, dragged: true });

    map.emit('mouseup');
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [2, 2], rotation: 0 });
  });

  it('says while a move with transition draws the marker, and no more from the last frame of the move (#185)', () => {
    const m = mountHook(MarkerHook, moving);
    const heard = vi.fn();
    listen('map', 'truck', heard);

    m.update({ ...moving, lngLat: [10, 0] });
    clock.frame(500);
    expect(heard).toHaveBeenLastCalledWith(expect.objectContaining({ moving: true }));
    expect(markerPosition('map', 'truck')).toMatchObject({ moving: true });

    clock.frame(1000);
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [10, 0], rotation: 0 });
    expect(markerPosition('map', 'truck')).toEqual({ lngLat: [10, 0], rotation: 0 });
  });

  it('does not say it moves once a drag stops the move (#185)', () => {
    const m = mountHook(MarkerHook, { ...moving, draggable: true });
    const heard = vi.fn();
    listen('map', 'truck', heard);
    m.update({ ...moving, draggable: true, lngLat: [10, 0] });
    clock.frame(500);

    Marker.instances[0].pointerDown();
    map.emit('mousemove', { lngLat: [2, 2] });
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [2, 2], rotation: 0, dragged: true });
  });

  it('hears nothing when only something else changes', () => {
    const m = mountHook(MarkerHook, base);
    const heard = vi.fn();
    listen('map', 'truck', heard);

    m.update({ ...base, offset: [1, 2], popup: { id: 'truck-popup', text: 'Truck 7' } });

    expect(heard).not.toHaveBeenCalled();
  });

  it('can listen before the marker is there: hears it come on its map, and go', () => {
    const heard = vi.fn();
    listen('later', 'truck', heard);

    const m = mountHook(MarkerHook, { ...base, mapId: 'later', lngLat: [5, 6] });
    expect(heard).not.toHaveBeenCalled();
    registerMap('later');
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [5, 6], rotation: 0 });

    m.destroy();
    expect(heard).toHaveBeenLastCalledWith(undefined);
  });

  it('follows the marker to a map rendered again under its id, and through a rebuild', () => {
    const m = mountHook(MarkerHook, moving);
    const heard = vi.fn();
    listen('map', 'truck', heard);

    m.update({ ...moving, anchor: 'bottom', lngLat: [4, 0] });
    clock.frame(1000);
    expect(Marker.instances).toHaveLength(2);
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [4, 0], rotation: 0 });

    MapManager.unregister('map', map as never);
    map.remove();
    expect(heard).toHaveBeenLastCalledWith(undefined);
    registerMap('map');
    expect(heard).toHaveBeenLastCalledWith({ lngLat: [4, 0], rotation: 0 });
  });

  it('stops hearing once the returned function is called', () => {
    const m = mountHook(MarkerHook, base);
    const heard = vi.fn();
    const stop = listen('map', 'truck', heard);

    stop();
    stop();
    m.update({ ...base, lngLat: [1, 1] });

    expect(heard).not.toHaveBeenCalled();
  });

  it('keeps calling the other listeners when one throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const m = mountHook(MarkerHook, base);
    listen('map', 'truck', () => {
      throw new Error('boom');
    });
    const heard = vi.fn();
    listen('map', 'truck', heard);

    m.update({ ...base, lngLat: [1, 1] });

    expect(heard).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalled();
  });
});
