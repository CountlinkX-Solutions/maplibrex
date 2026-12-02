/**
 * The features the LiveView gives `<.draw>` in `features` (#121), as the
 * hook holds them (draw/features.ts):
 *
 * - each is the shape Terra Draw draws, in the form the events deliver it
 *   (draw/shapes.ts): a feature exactly as an event delivered it comes back
 *   unchanged, so giving it back draws the same shape in the same mode;
 * - `properties.mode` says the mode; without it, the geometry does: a
 *   Polygon is a polygon, a LineString a line, a Point a point;
 * - a Point whose mode is `"circle"`, with a `radius` in metres, is the
 *   circle around it, as geofences are often stored;
 * - coordinates are kept to the 9 decimals Terra Draw keeps.
 *
 * Two shapes are the same when their geometry and properties are; two
 * circles when their centre, radius and other properties are, whatever
 * points draw them.
 */
import { describe, expect, it } from 'vitest';
import { drawIds, normalizeFeature, sameShape } from '../js/maplibrex/draw/features';
import { shapeOf } from '../js/maplibrex/draw/shapes';

const triangle = [
  [-3.71, 40.41],
  [-3.69, 40.41],
  [-3.69, 40.39],
  [-3.71, 40.41]
];

describe('normalizeFeature', () => {
  it('keeps the id the LiveView gave, an integer or a string, the geometry and the properties', () => {
    const feature = {
      type: 'Feature',
      id: 42,
      geometry: { type: 'Polygon', coordinates: [triangle] },
      properties: { mode: 'polygon', name: 'Depot' }
    };

    expect(normalizeFeature(feature)).toEqual(feature);
    expect(normalizeFeature({ ...feature, id: 'fence-7' }).id).toBe('fence-7');
  });

  it.each([
    ['Polygon', [triangle], 'polygon'],
    ['LineString', triangle.slice(0, 3), 'line'],
    ['Point', [-3.7, 40.4], 'point']
  ])('takes the mode of a %s without one from its geometry', (type, coordinates, mode) => {
    const shape = normalizeFeature({ type: 'Feature', id: 1, geometry: { type, coordinates }, properties: {} });
    expect(shape.properties).toEqual({ mode });
  });

  it('takes a feature with no properties', () => {
    const shape = normalizeFeature({ type: 'Feature', id: 1, geometry: { type: 'Point', coordinates: [1, 2] } });
    expect(shape.properties).toEqual({ mode: 'point' });
  });

  it('keeps 9 decimals of each coordinate, as Terra Draw does', () => {
    const shape = normalizeFeature({
      type: 'Feature',
      id: 1,
      geometry: { type: 'Point', coordinates: [-3.703790012345678, 40.416775098765432] },
      properties: {}
    });
    expect(shape.geometry).toEqual({ type: 'Point', coordinates: [-3.703790012, 40.416775099] });
  });

  it("leaves out Terra Draw's own properties, as the events do", () => {
    const shape = normalizeFeature({
      type: 'Feature',
      id: 1,
      geometry: { type: 'Polygon', coordinates: [triangle] },
      properties: { mode: 'polygon', selected: true, currentlyDrawing: true }
    });
    expect(shape.properties).toEqual({ mode: 'polygon' });
  });

  describe('a circle given as its centre and radius', () => {
    const given = {
      type: 'Feature',
      id: 'depot',
      geometry: { type: 'Point', coordinates: [-3.7038, 40.4168] },
      properties: { mode: 'circle', radius: 500, name: 'Depot' }
    };

    it('is the polygon Terra Draw draws a circle as: 64 points around the centre, closed', () => {
      const shape = normalizeFeature(given);
      expect(shape.geometry.type).toBe('Polygon');
      const ring = (shape.geometry as { coordinates: number[][][] }).coordinates[0];
      expect(ring).toHaveLength(65);
      expect(ring[64]).toEqual(ring[0]);
      expect(shape.properties).toEqual({ mode: 'circle', center: [-3.7038, 40.4168], radius: 500, name: 'Depot' });
    });

    it('has the centre and the radius it was given, as an event would report them', () => {
      const shape = normalizeFeature(given);
      expect(shapeOf(shape).properties).toEqual(shape.properties);
    });

    it('is the same shape as the one an event delivered for it', () => {
      const delivered = shapeOf(normalizeFeature(given));
      expect(sameShape(normalizeFeature(given), normalizeFeature(delivered))).toBe(true);
    });
  });

  it('gives back a feature as an event delivered it, unchanged', () => {
    const circle = shapeOf(
      normalizeFeature({
        type: 'Feature',
        id: 'c',
        geometry: { type: 'Point', coordinates: [2.35, 48.85] },
        properties: { mode: 'circle', radius: 1200 }
      })
    );
    expect(normalizeFeature(circle)).toEqual(circle);
  });
});

describe('sameShape', () => {
  const polygon = normalizeFeature({
    type: 'Feature',
    id: 1,
    geometry: { type: 'Polygon', coordinates: [triangle] },
    properties: { mode: 'polygon', name: 'Depot' }
  });

  it('is true for the same geometry and properties, whatever the order of their keys', () => {
    const reordered = { properties: { name: 'Depot', mode: 'polygon' }, geometry: polygon.geometry, id: 1, type: 'Feature' };
    expect(sameShape(polygon, reordered as never)).toBe(true);
  });

  it('is false for another geometry, another property or another mode', () => {
    const moved = structuredClone(polygon);
    (moved.geometry as { coordinates: number[][][] }).coordinates[0][1] = [-3.68, 40.41];
    expect(sameShape(polygon, moved)).toBe(false);
    expect(sameShape(polygon, { ...polygon, properties: { mode: 'polygon', name: 'Yard' } })).toBe(false);
    expect(sameShape(polygon, { ...polygon, properties: { mode: 'rectangle', name: 'Depot' } })).toBe(false);
  });

  it('compares two circles by their centre, radius and properties, not by the points that draw them', () => {
    const circle = normalizeFeature({
      type: 'Feature',
      id: 'c',
      geometry: { type: 'Point', coordinates: [2.35, 48.85] },
      properties: { mode: 'circle', radius: 1200 }
    });
    const redrawn = structuredClone(circle);
    (redrawn.geometry as { coordinates: number[][][] }).coordinates[0][3][0] += 1e-6;

    expect(sameShape(circle, redrawn)).toBe(true);
    expect(sameShape(circle, { ...circle, properties: { ...circle.properties, radius: 1300 } })).toBe(false);
  });
});

describe('drawIds, the ids Terra Draw takes', () => {
  it("takes the LiveView's ids: integers and non-empty strings", () => {
    for (const id of [42, 0, -7, 'fence-7', '6c1f1f43-8e2f-4c1e-9c3b-3a0f4b2d9e51']) {
      expect(drawIds.isValidId(id), String(id)).toBe(true);
    }
  });

  it('refuses anything else', () => {
    for (const id of ['', 1.5, NaN, null, undefined, {}]) {
      expect(drawIds.isValidId(id as never), String(id)).toBe(false);
    }
  });

  it('gives the shapes the user draws a new UUID each', () => {
    const [a, b] = [drawIds.getId(), drawIds.getId()];
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(b).not.toBe(a);
  });
});
