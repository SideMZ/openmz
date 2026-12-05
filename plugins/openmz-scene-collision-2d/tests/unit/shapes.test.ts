import { describe, expect, it } from 'vitest';
import {
  aabbIntersects,
  computeOverlap,
  createCircleShape,
  createRectShape,
  shapeBounds,
  translateShape,
} from '../../src/collision/shapes.ts';

describe('shapes', () => {
  it('computes AABB bounds and translates rect and circle shapes', () => {
    const rect = createRectShape(10, 20, 42, 44);
    expect(shapeBounds(rect)).toEqual({ minX: 10, minY: 20, maxX: 42, maxY: 44 });
    expect(translateShape(rect, 5, -3)).toEqual(createRectShape(15, 17, 47, 41));

    const circle = createCircleShape(30, 40, 12);
    expect(shapeBounds(circle)).toEqual({ minX: 18, minY: 28, maxX: 42, maxY: 52 });
    expect(translateShape(circle, -10, 4)).toEqual(createCircleShape(20, 44, 12));
  });

  it('checks AABB intersection strictly (touching edges do not overlap)', () => {
    const a = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
    expect(aabbIntersects(a, { minX: 10, minY: 0, maxX: 20, maxY: 10 })).toBe(false);
    expect(aabbIntersects(a, { minX: 9, minY: 0, maxX: 20, maxY: 10 })).toBe(true);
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
});
