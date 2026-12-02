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

/** The radius of the sphere Terra Draw measures distances on, in metres (its `haversineDistanceKilometers`). */
const EARTH_RADIUS = 6371e3;

/** The radius of the sphere of Web Mercator (EPSG:3857), in metres. */
const MERCATOR_RADIUS = 6378137;

/** The decimals Terra Draw keeps in coordinates (its adapters' default `coordinatePrecision`). */
const COORDINATE_DECIMALS = 9;

/** A GeoJSON feature as `<.draw>` pushes it. */
export type Shape = Feature & { properties: Record<string, any> };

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

function toMercator([lng, lat]: Position): [number, number] {
  return [
    (MERCATOR_RADIUS * lng * Math.PI) / 180,
    MERCATOR_RADIUS * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
  ];
}

function fromMercator(x: number, y: number): Position {
  return [
    ((x / MERCATOR_RADIUS) * 180) / Math.PI,
    ((2 * Math.atan(Math.exp(y / MERCATOR_RADIUS)) - Math.PI / 2) * 180) / Math.PI
  ];
}

/** The great-circle distance between two points, in metres. */
function distance([lng1, lat1]: Position, [lng2, lat2]: Position): number {
  const radians = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * radians) / 2) ** 2 +
    Math.cos(lat1 * radians) * Math.cos(lat2 * radians) * Math.sin(((lng2 - lng1) * radians) / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function round(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}
