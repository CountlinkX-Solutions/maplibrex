/**
 * The features the LiveView gives `<.draw>` in `features` (#121)
 *
 * The hook holds each feature it is given as the shape Terra Draw draws, in
 * the form the events deliver shapes (draw/shapes.ts), so that a feature
 * exactly as an event delivered it is given back unchanged, and draws the
 * same shape in the same mode:
 *
 * - `properties.mode` names the mode; without it, the geometry does: a
 *   Polygon is a `"polygon"`, a LineString a `"line"`, a Point a `"point"`;
 * - a Point whose mode is `"circle"` is the circle of `properties.radius`
 *   metres around it, as geofences are often stored. It becomes the polygon
 *   Terra Draw draws a circle as: 64 points evenly spaced on a circle in Web
 *   Mercator (`circleWebMercator`), scaled so that their mean distance from
 *   the centre, which draw/shapes.ts reports as the radius, is the radius;
 * - coordinates keep the 9 decimals Terra Draw keeps.
 *
 * The component checks the features when it renders (an id, a Feature, a
 * geometry its mode can draw); `normalizeFeature` throws on one it cannot
 * draw, for markup written otherwise.
 *
 * Ids. Terra Draw takes UUIDs only, by default. The hook gives it an id
 * strategy that takes the LiveView's ids as well, integers or non-empty
 * strings such as database ids, which come back unchanged in the events,
 * and gives the shapes the user draws a new UUID each.
 */

import type { Feature, Geometry, Position } from 'geojson';

import { isEqual } from '../core/managed-item';
import { COORDINATE_DECIMALS, distance, EARTH_RADIUS, fromMercator, MERCATOR_RADIUS, round, toMercator } from './geo';
import { type Shape, shapeOf } from './shapes';

/** The points Terra Draw draws a circle with. */
const CIRCLE_STEPS = 64;

/** How far two circles' centres, in degrees, and radii, in metres, may be apart and still be the same circle. */
const CENTER_TOLERANCE = 1e-8;
const RADIUS_TOLERANCE = 0.01;

/** The mode a geometry is drawn in when its feature names none. */
const MODE_OF_GEOMETRY: Record<string, string> = { Polygon: 'polygon', LineString: 'line', Point: 'point' };

/**
 * The shape `feature` draws, as the hook holds it and the events deliver it;
 * see the module comment.
 *
 * @throws an Error for a feature it cannot draw
 */
export function normalizeFeature(feature: unknown): Shape {
  const given = feature as Feature;
  const type = given?.geometry?.type;
  if (given?.type !== 'Feature' || !type || !(type in MODE_OF_GEOMETRY)) {
    throw new Error('not a Feature with a Polygon, LineString or Point geometry');
  }

  const properties: Record<string, any> = { ...(given.properties ?? {}) };
  properties.mode ??= MODE_OF_GEOMETRY[type];
  const geometry = roundGeometry(given.geometry);

  if (properties.mode === 'circle' && geometry.type === 'Point') {
    const center = geometry.coordinates;
    const radius = Number(properties.radius);
    if (!(radius > 0)) throw new Error('a circle given as a Point needs a radius in metres');
    const circle = { type: 'Polygon' as const, coordinates: [circleRing(center, radius)] };
    return { type: 'Feature', id: given.id, geometry: circle, properties: { ...properties, center, radius } };
  }

  return shapeOf({ type: 'Feature', id: given.id, geometry, properties });
}

/**
 * Whether `a` and `b` are the same shape: the same geometry and properties,
 * or, for two circles, the same centre, radius and other properties.
 */
export function sameShape(a: Feature, b: Feature): boolean {
  const left = a.properties ?? {};
  const right = b.properties ?? {};
  if (left.mode === 'circle' && right.mode === 'circle' && isCircle(left) && isCircle(right)) {
    const { center: c1, radius: r1, ...rest1 } = left;
    const { center: c2, radius: r2, ...rest2 } = right;
    return (
      Math.abs(c1[0] - c2[0]) <= CENTER_TOLERANCE &&
      Math.abs(c1[1] - c2[1]) <= CENTER_TOLERANCE &&
      Math.abs(r1 - r2) <= RADIUS_TOLERANCE &&
      isEqual(rest1, rest2)
    );
  }
  return isEqual(a.geometry, b.geometry) && isEqual(left, right);
}

function isCircle(properties: Record<string, any>): boolean {
  return Array.isArray(properties.center) && typeof properties.radius === 'number';
}

/** Terra Draw's id strategy for a drawing: see the module comment. */
export const drawIds = {
  isValidId: (id: unknown): boolean => (typeof id === 'string' && id !== '') || Number.isSafeInteger(id),
  getId: (): string => uuid4()
};

/** A random (version 4) UUID, from `crypto.getRandomValues`, which pages served over plain HTTP have too. */
function uuid4(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** `geometry` with each coordinate rounded to the decimals Terra Draw keeps. */
function roundGeometry<G extends Geometry>(geometry: G): G {
  const roundAll = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(roundAll) : typeof value === 'number' ? round(value, COORDINATE_DECIMALS) : value;
  return { ...geometry, coordinates: roundAll((geometry as { coordinates: unknown }).coordinates) } as G;
}

/**
 * The closed ring of a circle of `radius` metres around `center`, as Terra
 * Draw draws it: see the module comment.
 */
function circleRing(center: Position, radius: number): Position[] {
  const [x, y] = toMercator(center);
  // The scale of Web Mercator at the centre, and the ratio of the two spheres:
  // then one step that brings the mean distance from the centre onto `radius`.
  let mercatorRadius = (radius / Math.cos((center[1] * Math.PI) / 180)) * (MERCATOR_RADIUS / EARTH_RADIUS);
  let ring = ringOf(x, y, mercatorRadius);
  mercatorRadius *= radius / meanDistance(center, ring);
  ring = ringOf(x, y, mercatorRadius);
  return [...ring, ring[0]];
}

function ringOf(x: number, y: number, mercatorRadius: number): Position[] {
  return Array.from({ length: CIRCLE_STEPS }, (_, i) => {
    const angle = (i * 2 * Math.PI) / CIRCLE_STEPS;
    return fromMercator(x + mercatorRadius * Math.cos(angle), y + mercatorRadius * Math.sin(angle)).map((value) =>
      round(value, COORDINATE_DECIMALS)
    );
  });
}

function meanDistance(center: Position, points: Position[]): number {
  return points.reduce((sum, point) => sum + distance(center, point), 0) / points.length;
}
