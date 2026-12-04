/**
 * The shapes `<.draw>` pushes to the LiveView (#121)
 *
 * A shape is the GeoJSON feature Terra Draw keeps for it, copied, without the
 * properties Terra Draw draws it with: whether it is selected or still being
 * drawn, the ids of its guide points, and so on. `mode` stays: it says what
 * the user drew (`"polygon"`, `"circle"`, `"line"`, ...), and Terra Draw needs
 * it to take the feature back. Other properties stay as they are.
 *
 * A circle is a polygon to Terra Draw, which notes its radius only while it
 * is drawn (`radiusKilometers`, left out here). Its shape carries its centre,
 * `center` as `[lng, lat]`, and its radius in metres, `radius`, worked out
 * from its geometry, so that they follow the circle once it is moved or
 * resized. Terra Draw draws a circle as points evenly spaced on a circle in
 * Web Mercator (`circleWebMercator`), so the mean of those points in Web
 * Mercator is its centre; the radius is the mean great-circle distance from
 * the centre to them, on the sphere Terra Draw measures with.
 */

import type { Feature, Polygon, Position } from 'geojson';

import { COORDINATE_DECIMALS, distance, fromMercator, round, toMercator } from './geo';

/** The properties Terra Draw keeps on a feature to draw it (its COMMON_PROPERTIES and SELECT_PROPERTIES, but `mode`). */
const DRAWING_PROPERTIES = [
  'selected',
  'midPoint',
  'selectionPoint',
  'selectionPointFeatureId',
  'currentlyDrawing',
  'edited',
  'closingPoint',
  'snappingPoint',
  'coordinatePoint',
  'coordinatePointFeatureId',
  'coordinatePointIds',
  'provisionalCoordinateCount',
  'committedCoordinateCount',
  'marker',
  'radiusKilometers'
];

/** A GeoJSON feature as `<.draw>` pushes it. */
export type Shape = Feature & { properties: Record<string, any> };

/**
 * Whether `feature`, as Terra Draw keeps it, is a shape the user is drawing
 * (#176): Terra Draw marks one `currentlyDrawing` from its first point until
 * it is finished. A shape drawn in one click (a point) and the guide points
 * (closing, snapping, selection points) have no such mark.
 */
export function isUnderWay(feature: { properties?: Record<string, unknown> | null }): boolean {
  return feature.properties?.currentlyDrawing === true;
}

/** The shape of `feature`, a feature Terra Draw keeps: see the module comment. */
export function shapeOf(feature: Feature): Shape {
  const shape = structuredClone(feature) as Shape;
  const properties: Record<string, any> = { ...(shape.properties ?? {}) };
  for (const key of DRAWING_PROPERTIES) delete properties[key];

  if (properties.mode === 'circle' && shape.geometry.type === 'Polygon') {
    const circle = circleOf((shape.geometry as Polygon).coordinates[0]);
    if (circle) Object.assign(properties, circle);
  }

  shape.properties = properties;
  return shape;
}

/** The centre and the radius of the circle Terra Draw drew as `ring`; undefined for fewer than 3 points. */
function circleOf(ring: Position[]): { center: Position; radius: number } | undefined {
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const points = closed ? ring.slice(0, -1) : ring;
  if (points.length < 3) return undefined;

  let sumX = 0;
  let sumY = 0;
  for (const point of points) {
    const [x, y] = toMercator(point);
    sumX += x;
    sumY += y;
  }
  const center = fromMercator(sumX / points.length, sumY / points.length).map((value) =>
    round(value, COORDINATE_DECIMALS)
  );

  const total = points.reduce((sum, point) => sum + distance(center, point), 0);
  return { center, radius: round(total / points.length, 2) };
}
