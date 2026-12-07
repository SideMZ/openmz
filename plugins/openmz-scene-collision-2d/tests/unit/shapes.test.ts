import { describe, expect, it } from 'vitest';
import { computeOverlap } from '../../src/geometry/overlap.ts';
import { raycastShape } from '../../src/geometry/raycast.ts';
import {
  aabbIntersects,
  createCapsuleFromBox,
  createCapsuleShape,
  createCircleShape,
  createPolygonShape,
  createRectShape,
  isConvexPolygon,
  shapeBounds,
  translateShape,
} from '../../src/geometry/shapes.ts';

describe('shapes', () => {
  it('computes AABB bounds and translates rect, circle, capsule, and polygon shapes', () => {
    const rect = createRectShape(10, 20, 42, 44);
    expect(shapeBounds(rect)).toEqual({ minX: 10, minY: 20, maxX: 42, maxY: 44 });
    expect(translateShape(rect, 5, -3)).toEqual(createRectShape(15, 17, 47, 41));

    const circle = createCircleShape(30, 40, 12);
    expect(shapeBounds(circle)).toEqual({ minX: 18, minY: 28, maxX: 42, maxY: 52 });
    expect(translateShape(circle, -10, 4)).toEqual(createCircleShape(20, 44, 12));

    const capsule = createCapsuleFromBox(50, 50, 40, 20);
    expect(shapeBounds(capsule)).toEqual({ minX: 30, minY: 40, maxX: 70, maxY: 60 });
    expect(shapeBounds(translateShape(capsule, 10, -5))).toEqual({ minX: 40, minY: 35, maxX: 80, maxY: 55 });

    const poly = createPolygonShape([
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 15, y: 20 },
    ]);
    expect(shapeBounds(poly)).toEqual({ minX: 0, minY: 0, maxX: 30, maxY: 20 });
    expect(shapeBounds(translateShape(poly, 5, 10))).toEqual({ minX: 5, minY: 10, maxX: 35, maxY: 30 });
  });

  it('checks AABB intersection strictly (touching edges do not overlap)', () => {
    const a = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    expect(aabbIntersects(a, { minX: 10, minY: 0, maxX: 20, maxY: 10 })).toBe(false);
    expect(aabbIntersects(a, { minX: 9, minY: 0, maxX: 20, maxY: 10 })).toBe(true);
  });

  it('validates convex vs concave polygons', () => {
    expect(
      isConvexPolygon([
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 20 },
        { x: 0, y: 20 },
      ]),
    ).toBe(true);
    expect(
      isConvexPolygon([
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 10, y: 5 },
        { x: 20, y: 20 },
        { x: 0, y: 20 },
      ]),
    ).toBe(false);
  });

  it('computes minimum translation vector for rect-rect overlaps', () => {
    const a = createRectShape(0, 0, 20, 20);
    const b = createRectShape(16, 2, 36, 22);
    const overlap = computeOverlap(a, b);
    expect(overlap).toEqual({ x: -4, y: 0, depth: 4 });
    if (!overlap) {
      throw new Error('Expected rect-rect overlap');
    }

    const separated = translateShape(a, overlap.x, overlap.y);
    expect(computeOverlap(separated, b)).toBeUndefined();
  });

  it('computes minimum translation vector for circle-circle overlaps', () => {
    const a = createCircleShape(0, 0, 10);
    const b = createCircleShape(15, 0, 10);
    const overlap = computeOverlap(a, b);
    expect(overlap).toBeDefined();
    if (!overlap) {
      throw new Error('Expected circle-circle overlap');
    }
    expect(overlap.x).toBeCloseTo(-5, 6);
    expect(overlap.y).toBeCloseTo(0, 6);
    expect(overlap.depth).toBeCloseTo(5, 6);

    const concentric = computeOverlap(createCircleShape(5, 5, 8), createCircleShape(5, 5, 8));
    expect(concentric).toEqual({ x: 16, y: 0, depth: 16 });
  });

  it('computes minimum translation vector for circle-rect and rect-circle overlaps', () => {
    const circle = createCircleShape(25, 10, 10);
    const rect = createRectShape(0, 0, 20, 20);
    const overlap = computeOverlap(circle, rect);
    expect(overlap).toBeDefined();
    if (!overlap) {
      throw new Error('Expected circle-rect overlap');
    }
    expect(overlap.x).toBeCloseTo(5, 6);
    expect(overlap.y).toBeCloseTo(0, 6);

    const reverse = computeOverlap(rect, circle);
    expect(reverse).toBeDefined();
    if (!reverse) {
      throw new Error('Expected rect-circle overlap');
    }
    expect(reverse.x).toBeCloseTo(-5, 6);
    expect(reverse.y).toBeCloseTo(0, 6);

    // Circle center inside the rectangle should still push out cleanly.
    const inside = computeOverlap(createCircleShape(2, 10, 6), rect);
    expect(inside).toBeDefined();
    if (!inside) {
      throw new Error('Expected center-inside circle-rect overlap');
    }
    expect(inside.x).toBeCloseTo(-8, 6);
    expect(inside.y).toBeCloseTo(0, 6);
  });

  it('computes minimum translation vectors for capsule and convex polygon pairs', () => {
    const cap = createCapsuleShape(20, 20, 60, 20, 10);
    const circle = createCircleShape(40, 36, 10);
    const cc = computeOverlap(circle, cap);
    expect(cc).toBeDefined();
    if (!cc) {
      throw new Error('Expected circle-capsule overlap');
    }
    expect(cc.x).toBeCloseTo(0, 5);
    expect(cc.y).toBeCloseTo(4, 5);
    expect(computeOverlap(translateShape(circle, cc.x, cc.y), cap)).toBeUndefined();

    // Capsule vs rect
    const wall = createRectShape(65, 0, 85, 50);
    const cr = computeOverlap(cap, wall);
    expect(cr).toBeDefined();
    if (!cr) {
      throw new Error('Expected capsule-rect overlap');
    }
    expect(cr.x).toBeCloseTo(-5, 5);
    expect(computeOverlap(translateShape(cap, cr.x, cr.y), wall)).toBeUndefined();

    // Circle vs sloped triangle polygon
    const slope = createPolygonShape([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 40 },
    ]);
    const ball = createCircleShape(18, 22, 10);
    const cp = computeOverlap(ball, slope);
    expect(cp).toBeDefined();
    if (!cp) {
      throw new Error('Expected circle-polygon overlap');
    }
    expect(cp.x).toBeLessThan(0);
    expect(cp.y).toBeGreaterThan(0);
    expect(computeOverlap(translateShape(ball, cp.x, cp.y), slope)).toBeUndefined();

    // Polygon vs polygon (SAT)
    const diamond = createPolygonShape([
      { x: 35, y: 10 },
      { x: 55, y: 20 },
      { x: 35, y: 30 },
      { x: 25, y: 20 },
    ]);
    const pp = computeOverlap(diamond, slope);
    expect(pp).toBeDefined();
    if (!pp) {
      throw new Error('Expected polygon-polygon overlap');
    }
    expect(computeOverlap(translateShape(diamond, pp.x, pp.y), slope)).toBeUndefined();
  });

  it('computes analytical raycast hits against rects, circles, capsules, and polygons', () => {
    const rect = createRectShape(50, 20, 90, 60);
    const hitRect = raycastShape(10, 40, 2, 0, 100, rect);
    expect(hitRect).toBeDefined();
    expect(hitRect?.distance).toBeCloseTo(40, 5);
    expect(hitRect?.x).toBeCloseTo(50, 5);
    expect(hitRect?.y).toBeCloseTo(40, 5);
    expect(hitRect?.normalX).toBeCloseTo(-1, 5);
    expect(hitRect?.normalY).toBeCloseTo(0, 5);

    expect(raycastShape(10, 40, 1, 0, 30, rect)).toBeUndefined();
    expect(raycastShape(10, 40, -1, 0, 100, rect)).toBeUndefined();

    // Origin inside rect returns distance 0.
    const insideRect = raycastShape(60, 40, 1, 0, 50, rect);
    expect(insideRect?.distance).toBe(0);

    const circle = createCircleShape(100, 40, 15);
    const hitCircle = raycastShape(20, 40, 1, 0, 200, circle);
    expect(hitCircle).toBeDefined();
    expect(hitCircle?.distance).toBeCloseTo(65, 5);
    expect(hitCircle?.x).toBeCloseTo(85, 5);
    expect(hitCircle?.normalX).toBeCloseTo(-1, 5);
    expect(hitCircle?.normalY).toBeCloseTo(0, 5);

    // Origin inside circle returns distance 0.
    const insideCircle = raycastShape(100, 40, 0, 1, 50, circle);
    expect(insideCircle?.distance).toBe(0);

    // Capsule body hit & endcap hit.
    const capsule = createCapsuleShape(50, 80, 110, 80, 10);
    const hitCapBody = raycastShape(80, 20, 0, 1, 100, capsule);
    expect(hitCapBody?.distance).toBeCloseTo(50, 5);
    expect(hitCapBody?.normalY).toBeCloseTo(-1, 5);

    const hitCapEnd = raycastShape(10, 80, 1, 0, 100, capsule);
    expect(hitCapEnd?.distance).toBeCloseTo(30, 5);
    expect(hitCapEnd?.normalX).toBeCloseTo(-1, 5);

    // Convex polygon hit.
    const triangle = createPolygonShape([
      { x: 60, y: 0 },
      { x: 100, y: 40 },
      { x: 60, y: 80 },
    ]);
    const hitPoly = raycastShape(10, 40, 1, 0, 100, triangle);
    expect(hitPoly?.distance).toBeCloseTo(50, 5);
    expect(hitPoly?.normalX).toBeCloseTo(-1, 5);
    expect(hitPoly?.normalY).toBeCloseTo(0, 5);
  });
});
