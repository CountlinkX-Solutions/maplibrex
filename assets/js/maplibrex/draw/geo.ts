/**
 * The geometry `<.draw>` works out circles with (#121), on the spheres
 * Terra Draw uses: Web Mercator, which it draws circles in, and the sphere
 * of 6371 km its `haversineDistanceKilometers` measures distances on.
 */

import type { Position } from 'geojson';

/** The radius of the sphere Terra Draw measures distances on, in metres. */
export const EARTH_RADIUS = 6371e3;

/** The radius of the sphere of Web Mercator (EPSG:3857), in metres. */
export const MERCATOR_RADIUS = 6378137;

/** The decimals Terra Draw keeps in coordinates (its adapters' default `coordinatePrecision`). */
export const COORDINATE_DECIMALS = 9;

export function toMercator([lng, lat]: Position): [number, number] {
  return [
    (MERCATOR_RADIUS * lng * Math.PI) / 180,
    MERCATOR_RADIUS * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
  ];
}

export function fromMercator(x: number, y: number): Position {
  return [
    ((x / MERCATOR_RADIUS) * 180) / Math.PI,
    ((2 * Math.atan(Math.exp(y / MERCATOR_RADIUS)) - Math.PI / 2) * 180) / Math.PI
  ];
}

/** The great-circle distance between two points, in metres. */
export function distance([lng1, lat1]: Position, [lng2, lat2]: Position): number {
  const radians = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * radians) / 2) ** 2 +
    Math.cos(lat1 * radians) * Math.cos(lat2 * radians) * Math.sin(((lng2 - lng1) * radians) / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** `value` rounded to `decimals` decimals. */
export function round(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}
