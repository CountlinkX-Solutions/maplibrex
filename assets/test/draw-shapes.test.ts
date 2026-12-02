/**
 * The shapes `<.draw>` pushes to the LiveView (#121): each is the GeoJSON
 * feature Terra Draw keeps, without the properties Terra Draw uses to draw
 * it (whether it is selected, being drawn, and so on), and, for a circle,
 * with its centre and its radius in metres, which a geofence is often
 * stored as.
 */
import { describe, expect, it } from 'vitest';
import { shapeOf } from '../js/maplibrex/draw/shapes';

/** Web Mercator, as Terra Draw projects with it (EPSG:3857, on a sphere of radius 6378137 m). */
const R = 6378137;
const toMercator = ([lng, lat]: number[]) => [
  (R * lng * Math.PI) / 180,
  R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
];
const fromMercator = ([x, y]: number[]) => [
  ((x / R) * 180) / Math.PI,
  ((2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180) / Math.PI
];

/** The great-circle distance between two points, in metres, on Terra Draw's sphere of radius 6371 km. */
function distance([lng1, lat1]: number[], [lng2, lat2]: number[]): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * 6371e3 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * The ring Terra Draw's circle mode draws (`circleWebMercator`): 64 points
 * evenly spaced on a circle in Web Mercator, closed, whose radius on the map
 * is `metres` on the ground at its centre. Terra Draw scales the radius by
 * the ratio of Web Mercator distance to great-circle distance there
 * (`calculateWebMercatorDistortion`): 1 / cos(lat) between the two spheres.
 */
function circleRing(center: number[], metres: number): number[][] {
  const [x, y] = toMercator(center);
  const radius = (metres / Math.cos((center[1] * Math.PI) / 180)) * (R / 6371e3);
  const ring = Array.from({ length: 64 }, (_, i) => {
    const angle = (i * 2 * Math.PI) / 64;
    return fromMercator([x + radius * Math.cos(angle), y + radius * Math.sin(angle)]).map((v) => Number(v.toFixed(9)));
  });
  return [...ring, ring[0]];
}

const polygon = {
  type: 'Feature' as const,
  id: 'f3b1c2d4-0000-4000-8000-000000000001',
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [-3.71, 40.41],
        [-3.69, 40.41],
        [-3.69, 40.39],
        [-3.71, 40.41]
      ]
    ]
  },
  properties: { mode: 'polygon' }
};

describe('shapeOf', () => {
  it('keeps the feature, its id, geometry and mode', () => {
    expect(shapeOf(polygon)).toEqual(polygon);
  });

  it("leaves out the properties Terra Draw draws the shape with, and keeps the others", () => {
    const shape = shapeOf({
      ...polygon,
      properties: {
        mode: 'polygon',
        name: 'Depot',
        selected: true,
        currentlyDrawing: true,
        edited: true,
        coordinatePointIds: ['a', 'b'],
        provisionalCoordinateCount: 2,
        committedCoordinateCount: 3
      }
    });

    expect(shape.properties).toEqual({ mode: 'polygon', name: 'Depot' });
  });

  it('returns a copy: changing it leaves the feature Terra Draw keeps as it is', () => {
    const feature = structuredClone(polygon);
    const shape = shapeOf(feature);

    shape.geometry.coordinates[0][0][0] = 0;
    shape.properties.mode = 'point';

    expect(feature).toEqual(polygon);
  });

  describe('a circle', () => {
    const center = [-3.7038, 40.4168];
    const circle = (ring: number[][], properties: Record<string, unknown> = {}) => ({
      type: 'Feature' as const,
      id: 'f3b1c2d4-0000-4000-8000-000000000002',
      geometry: { type: 'Polygon' as const, coordinates: [ring] },
      properties: { mode: 'circle', radiusKilometers: 0.5, ...properties }
    });

    it('carries its centre as [lng, lat] and its radius in metres', () => {
      const { properties } = shapeOf(circle(circleRing(center, 500)));

      expect(properties.center[0]).toBeCloseTo(center[0], 8);
      expect(properties.center[1]).toBeCloseTo(center[1], 8);
      expect(properties.radius).toBeGreaterThan(499.5);
      expect(properties.radius).toBeLessThan(500.5);
    });

    it('gives the radius as the mean distance from the centre to the circle, whatever its size', () => {
      const ring = circleRing(center, 25_000);
      const { properties } = shapeOf(circle(ring));
      const distances = ring.slice(0, -1).map((point) => distance(properties.center, point));
      const mean = distances.reduce((sum, d) => sum + d, 0) / distances.length;

      expect(properties.radius).toBeCloseTo(mean, 1);
    });

    it('follows its geometry, not the radius Terra Draw noted when it was drawn: a circle resized since', () => {
      const { properties } = shapeOf(circle(circleRing(center, 1200), { radiusKilometers: 0.5 }));

      expect(properties.radius).toBeGreaterThan(1199);
      expect(properties.radius).toBeLessThan(1201);
      expect(properties).not.toHaveProperty('radiusKilometers');
    });

    it('rounds the centre to the precision of the coordinates (9 decimals) and the radius to the centimetre', () => {
      const { properties } = shapeOf(circle(circleRing(center, 500)));

      expect(properties.center.map((v: number) => Number(v.toFixed(9)))).toEqual(properties.center);
      expect(Number(properties.radius.toFixed(2))).toBe(properties.radius);
    });
  });

  it('gives no centre or radius to a polygon that is not a circle', () => {
    expect(shapeOf(polygon).properties).not.toHaveProperty('center');
    expect(shapeOf(polygon).properties).not.toHaveProperty('radius');
  });
});
