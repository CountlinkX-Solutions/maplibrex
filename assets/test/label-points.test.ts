/**
 * The label point of a polygon (#174): the pole of inaccessibility, the
 * point inside the polygon farthest from its outline, holes included, as
 * the `polylabel` algorithm finds it, worked out as the map draws the
 * polygon (Web Mercator), with a precision relative to the polygon's size
 * and a bounded cost; for a MultiPolygon, that of its largest polygon.
 *
 * And `LabelPoints`, which keeps one point for each Polygon or
 * MultiPolygon feature of a layer's data, and works a point out again only
 * for a feature whose geometry changed, when the features have ids.
 */
import { describe, expect, it } from 'vitest';
import { LabelPoints, labelPointOf, poleOfInaccessibility } from '../js/maplibrex/core/label-points';

type Position = [number, number];

const DEG = Math.PI / 180;
/** Web Mercator y of a latitude, in degrees, as the module works. */
const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2)) / DEG;

/** The distance from `[x, y]` to the segment `a`-`b`, in the plane. */
function segmentDistance([x, y]: Position, [ax, ay]: Position, [bx, by]: Position): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/** Whether `point` is inside the polygon `rings` (even-odd, holes excluded). */
function inside([x, y]: Position, rings: Position[][]): boolean {
  let within = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j];
      const [bx, by] = ring[i];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) within = !within;
    }
  }
  return within;
}

/** The distance from `point` to the outline of the polygon `rings`, holes included, in the plane. */
function toOutline(point: Position, rings: Position[][]): number {
  let least = Infinity;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) least = Math.min(least, segmentDistance(point, ring[i - 1], ring[i]));
  }
  return least;
}

/** An axis-aligned square ring, closed. */
const square = (x: number, y: number, side: number): Position[] => [
  [x, y],
  [x + side, y],
  [x + side, y + side],
  [x, y + side],
  [x, y]
];

/** A ring of `n` vertices around `[x, y]`, of radius `r`, closed. */
const circle = (x: number, y: number, r: number, n: number): Position[] => {
  const ring: Position[] = Array.from({ length: n }, (_, k) => [x + r * Math.cos((2 * Math.PI * k) / n), y + r * Math.sin((2 * Math.PI * k) / n)]);
  ring.push(ring[0]);
  return ring;
};

const polygon = (...rings: Position[][]) => ({ type: 'Polygon', coordinates: rings });

describe('labelPointOf: the pole of inaccessibility (#174)', () => {
  it('of a square near the equator: its centre', () => {
    const [x, y] = labelPointOf(polygon(square(0, 0, 0.01)))!;

    expect(x).toBeCloseTo(0.005, 4);
    expect(y).toBeCloseTo(0.005, 4);
  });

  it('of an L, whose centroid is outside it: a point inside, as far from the outline as can be', () => {
    // The two arms are 2 wide: the farthest a point can be from the outline is 1.
    const l: Position[] = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10], [0, 0]];
    const point = labelPointOf(polygon(l))!;

    expect(inside(point, [l])).toBe(true);
    expect(toOutline(point, [l])).toBeGreaterThan(0.98);
  });

  it('of a polygon with a hole: outside the hole, as far from both rings as can be', () => {
    // A ring 3 wide around a hole: the farthest a point can be from the outline is 1.5.
    const outer = square(0, 0, 10);
    const hole = square(3, 3, 4);
    const point = labelPointOf(polygon(outer, hole))!;

    expect(inside(point, [outer, hole])).toBe(true);
    expect(toOutline(point, [outer, hole])).toBeGreaterThan(1.47);
  });

  it('of a MultiPolygon: the pole of its largest polygon', () => {
    const small = square(0, 0, 1);
    const large = square(5, 0, 3);
    const point = labelPointOf({ type: 'MultiPolygon', coordinates: [[small], [large]] })!;

    expect(inside(point, [large])).toBe(true);
    expect(point[0]).toBeCloseTo(6.5, 2);
  });

  it('of a MultiPolygon: the largest counts its holes', () => {
    // 16 minus a hole of 12.25 is smaller than 9.
    const holed = [square(0, 0, 4), square(0.25, 0.25, 3.5)];
    const whole = [square(10, 0, 3)];
    const point = labelPointOf({ type: 'MultiPolygon', coordinates: [holed, whole] })!;

    expect(inside(point, whole)).toBe(true);
  });

  it('works as the map draws the polygon: far from the equator, on Web Mercator', () => {
    // Two rooms joined by a thin corridor, at 60 degrees north, where the map draws a degree of
    // latitude about twice as tall as one of longitude. In degrees, the left room (1 by 1) is the
    // roomier; as drawn, the right one (1.6 by 0.8, so about 1.6 by 1.6) is.
    const ring: Position[] = [[0, 60], [4.6, 60], [4.6, 60.8], [3, 60.8], [3, 60.05], [1, 60.05], [1, 61], [0, 61], [0, 60]];
    const point = labelPointOf(polygon(ring))!;
    const projected = ring.map(([x, y]) => [x, mercatorY(y)] as Position);

    expect(point[0]).toBeGreaterThan(3);
    expect(inside(point, [ring])).toBe(true);
    expect(toOutline([point[0], mercatorY(point[1])], [projected])).toBeGreaterThan(0.79);
  });

  it.each([
    ['a parcel of 20 metres', 0.0002],
    ['a country of 10 degrees', 10]
  ])('is as good for %s: the precision follows its size', (_what, side) => {
    // An L whose arms are a fifth of its side: its centroid is outside it, so the point is searched for.
    const l = ([[0, 0], [1, 0], [1, 0.2], [0.2, 0.2], [0.2, 1], [0, 1], [0, 0]] as Position[]).map(
      ([x, y]) => [-3 + x * side, 4 + y * side] as Position
    );
    const point = labelPointOf(polygon(l))!;
    const projected = l.map(([x, y]) => [x, mercatorY(y)] as Position);

    expect(inside(point, [l])).toBe(true);
    // Half the width of an arm is 0.1 of the side; the corner where they meet leaves a little more.
    expect(toOutline([point[0], mercatorY(point[1])], [projected])).toBeGreaterThan(0.11 * side);
  });

  it('keeps a long, thin polygon to a bounded number of cells, and finds a point inside', () => {
    const thin: Position[] = [[0, 0], [10, 0], [10, 0.001], [0, 0.001], [0, 0]];
    const { point, probes } = poleOfInaccessibility([thin]);

    expect(probes).toBeLessThanOrEqual(2000);
    expect(inside(point, [thin])).toBe(true);
    expect(toOutline(point, [thin])).toBeGreaterThan(0.00049);
  });

  it('bounds the cost of a polygon with many vertices: fewer cells, still a point well inside', () => {
    const ring = circle(0, 0, 1, 100_000);
    const { point, probes } = poleOfInaccessibility([ring]);

    expect(probes * ring.length).toBeLessThanOrEqual(2_000_000);
    expect(toOutline(point, [ring])).toBeGreaterThan(0.9);
  });

  it('gives none for another geometry, or a polygon it cannot read, and does not throw', () => {
    for (const geometry of [
      { type: 'Point', coordinates: [0, 0] },
      { type: 'LineString', coordinates: [[0, 0], [1, 1]] },
      { type: 'Polygon', coordinates: [] },
      { type: 'Polygon', coordinates: [[[0, 0], [1, 1]]] },
      { type: 'Polygon', coordinates: [[[0, 0], ['a', 1], [1, 0], [0, 0]]] },
      { type: 'Polygon' },
      { type: 'MultiPolygon', coordinates: [] },
      null,
      undefined,
      'Polygon'
    ]) {
      expect(labelPointOf(geometry)).toBeUndefined();
    }
  });

  it('gives a polygon with no area a point on it: the middle of its bounds', () => {
    expect(labelPointOf(polygon([[0, 0], [2, 0], [4, 0], [0, 0]]))).toEqual([2, 0]);
  });
});

describe('LabelPoints: a point for each polygon of the data (#174)', () => {
  const zone = (id: unknown, x: number, properties: Record<string, unknown> = { name: `zone ${id}` }) => ({
    type: 'Feature',
    ...(id === undefined ? {} : { id }),
    geometry: polygon(square(x, 0, 0.01)),
    properties
  });
  const collection = (features: unknown[]) => ({ type: 'FeatureCollection', features });

  /** LabelPoints that count the points they work out. */
  function counted() {
    const worked: unknown[] = [];
    const points = new LabelPoints((geometry) => {
      worked.push(geometry);
      return labelPointOf(geometry);
    });
    return { points, worked };
  }

  it('gives a Point feature for each Polygon or MultiPolygon, with its id and properties; none for the others', () => {
    const multi = { type: 'Feature', id: 'm', geometry: { type: 'MultiPolygon', coordinates: [[square(1, 0, 0.01)]] }, properties: { name: 'm' } };
    const road = { type: 'Feature', id: 'r', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: {} };
    const stop = { type: 'Feature', id: 's', geometry: { type: 'Point', coordinates: [0, 0] }, properties: {} };
    const { points, worked } = counted();

    const labels = points.of(collection([zone(1, 0), road, multi, stop, { type: 'Feature', id: 'n', geometry: null, properties: {} }]));

    expect(labels.type).toBe('FeatureCollection');
    expect(labels.features.map((label) => [label.id, label.geometry?.type, label.properties])).toEqual([
      [1, 'Point', { name: 'zone 1' }],
      ['m', 'Point', { name: 'm' }]
    ]);
    expect((labels.features[0].geometry as any).coordinates[0]).toBeCloseTo(0.005, 4);
    expect(worked).toHaveLength(2);
  });

  it('takes a single Feature as data, and gives none for anything else', () => {
    const { points } = counted();

    expect(points.of(zone(1, 0)).features).toHaveLength(1);
    expect(points.of('https://example.com/zones.geojson').features).toEqual([]);
    expect(points.of(polygon(square(0, 0, 1))).features).toEqual([]);
    expect(points.of(null).features).toEqual([]);
  });

  it('gives the same collection for the same data, working nothing out again', () => {
    const { points, worked } = counted();
    const data = collection([zone(1, 0), zone(2, 1)]);

    const first = points.of(data);
    expect(points.of(data)).toBe(first);
    expect(worked).toHaveLength(2);
  });

  it('with ids, works out again only the features whose geometry changed; others keep their label', () => {
    const { points, worked } = counted();
    const before = points.of(collection([zone(1, 0), zone(2, 1), zone(3, 2)]));
    worked.length = 0;

    // Parsed anew, as new data from the server is: 1 as it was, 2 moved, 3 renamed, 4 new.
    const after = points.of(collection([zone(1, 0), zone(2, 5), zone(3, 2, { name: 'renamed' }), zone(4, 3)]));

    expect(worked).toHaveLength(2);
    expect(after.features[0]).toBe(before.features[0]);
    expect((after.features[1].geometry as any).coordinates[0]).toBeCloseTo(5.005, 4);
    expect(after.features[2].properties).toEqual({ name: 'renamed' });
    expect(after.features[2].geometry).toEqual(before.features[2].geometry);
    expect(after.features.map((label) => label.id)).toEqual([1, 2, 3, 4]);
  });

  it('finds the features by the property promote_id names', () => {
    const { points, worked } = counted();
    points.of(collection([zone(undefined, 0, { code: 'A' }), zone(undefined, 1, { code: 'B' })]), 'code');
    worked.length = 0;

    const labels = points.of(collection([zone(undefined, 0, { code: 'A' }), zone(undefined, 7, { code: 'B' })]), 'code');

    expect(worked).toHaveLength(1);
    expect(labels.features.map((label) => label.properties)).toEqual([{ code: 'A' }, { code: 'B' }]);
    expect(labels.features.every((label) => !('id' in label))).toBe(true);
  });

  it('without an id on every feature, works every point out again', () => {
    const { points, worked } = counted();
    points.of(collection([zone(1, 0), zone(undefined, 1)]));
    worked.length = 0;

    points.of(collection([zone(1, 0), zone(undefined, 1)]));

    expect(worked).toHaveLength(2);
  });

  it('a new promote_id: every point worked out again', () => {
    const { points, worked } = counted();
    const data = collection([zone(1, 0, { code: 'A' }), zone(2, 1, { code: 'B' })]);
    points.of(data);
    worked.length = 0;

    points.of(data, 'code');

    expect(worked).toHaveLength(2);
  });
});

describe('the cost (#174)', () => {
  it('1,000 polygons of about 50 vertices each', () => {
    const data = {
      type: 'FeatureCollection',
      features: Array.from({ length: 1000 }, (_, n) => ({
        type: 'Feature',
        id: n,
        // Concave, so that the pole is not the centre: a star of 25 points.
        geometry: polygon(
          [...Array.from({ length: 50 }, (_, k) => {
            const r = k % 2 === 0 ? 0.01 : 0.004;
            const a = (2 * Math.PI * k) / 50;
            return [(n % 40) * 0.03 + r * Math.cos(a), Math.floor(n / 40) * 0.03 + r * Math.sin(a)] as Position;
          })].concat([[(n % 40) * 0.03 + 0.01, Math.floor(n / 40) * 0.03]])
        ),
        properties: {}
      }))
    };

    const started = performance.now();
    const labels = new LabelPoints().of(data);
    const elapsed = performance.now() - started;
    console.info(`[label points] 1,000 polygons of 51 vertices: ${elapsed.toFixed(1)} ms`);

    expect(labels.features).toHaveLength(1000);
  });
});
