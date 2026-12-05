export interface AABB {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface RectShape {
  readonly kind: 'rect';
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface CircleShape {
  readonly kind: 'circle';
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

export type CollisionShape = RectShape | CircleShape;

/** Minimum translation vector that pushes shape A out of shape B. */
export interface OverlapResult {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
}

const EPSILON = 1e-9;

export function createRectShape(minX: number, minY: number, maxX: number, maxY: number): RectShape {
  return { kind: 'rect', minX, minY, maxX, maxY };
}

export function createCircleShape(cx: number, cy: number, radius: number): CircleShape {
  return { kind: 'circle', cx, cy, radius };
}

export function shapeBounds(shape: CollisionShape): AABB {
  if (shape.kind === 'rect') {
    return {
      minX: shape.minX,
      minY: shape.minY,
      maxX: shape.maxX,
      maxY: shape.maxY,
    };
  }
  return {
    minX: shape.cx - shape.radius,
    minY: shape.cy - shape.radius,
    maxX: shape.cx + shape.radius,
    maxY: shape.cy + shape.radius,
  };
}

export function aabbIntersects(a: AABB, b: AABB): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

export function expandAabb(bounds: AABB, padX: number, padY = padX): AABB {
  return {
    minX: bounds.minX - padX,
    minY: bounds.minY - padY,
    maxX: bounds.maxX + padX,
    maxY: bounds.maxY + padY,
  };
}

export function unionAabb(a: AABB, b: AABB): AABB {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

export function translateShape(shape: CollisionShape, dx: number, dy: number): CollisionShape {
  if (dx === 0 && dy === 0) {
    return shape;
  }
  if (shape.kind === 'rect') {
    return {
      kind: 'rect',
      minX: shape.minX + dx,
      minY: shape.minY + dy,
      maxX: shape.maxX + dx,
      maxY: shape.maxY + dy,
    };
  }
  return {
    kind: 'circle',
    cx: shape.cx + dx,
    cy: shape.cy + dy,
    radius: shape.radius,
  };
}

function overlapRectRect(a: RectShape, b: RectShape): OverlapResult | undefined {
  const overlapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  if (overlapX <= EPSILON) {
    return undefined;
  }
  const overlapY = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  if (overlapY <= EPSILON) {
    return undefined;
  }
  if (overlapX <= overlapY) {
    const aCenterX = (a.minX + a.maxX) * 0.5;
    const bCenterX = (b.minX + b.maxX) * 0.5;
    const sign = aCenterX < bCenterX ? -1 : 1;
    return { x: sign * overlapX, y: 0, depth: overlapX };
  }
  const aCenterY = (a.minY + a.maxY) * 0.5;
  const bCenterY = (b.minY + b.maxY) * 0.5;
  const sign = aCenterY < bCenterY ? -1 : 1;
  return { x: 0, y: sign * overlapY, depth: overlapY };
}

function overlapCircleCircle(a: CircleShape, b: CircleShape): OverlapResult | undefined {
  const dx = a.cx - b.cx;
  const dy = a.cy - b.cy;
  const minDist = a.radius + b.radius;
  const distSq = dx * dx + dy * dy;
  if (distSq >= minDist * minDist - EPSILON) {
    return undefined;
  }
  const dist = Math.sqrt(distSq);
  if (dist <= EPSILON) {
    return { x: minDist, y: 0, depth: minDist };
  }
  const depth = minDist - dist;
  return { x: (dx / dist) * depth, y: (dy / dist) * depth, depth };
}

function overlapCircleRect(circle: CircleShape, rect: RectShape): OverlapResult | undefined {
  const closestX = Math.max(rect.minX, Math.min(circle.cx, rect.maxX));
  const closestY = Math.max(rect.minY, Math.min(circle.cy, rect.maxY));
  const dx = circle.cx - closestX;
  const dy = circle.cy - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= circle.radius * circle.radius - EPSILON) {
    return undefined;
  }

  if (distSq > EPSILON) {
    const dist = Math.sqrt(distSq);
    const depth = circle.radius - dist;
    return { x: (dx / dist) * depth, y: (dy / dist) * depth, depth };
  }

  // Circle center lies inside or on the rectangle boundary: push out via nearest face.
  const left = circle.cx - rect.minX;
  const right = rect.maxX - circle.cx;
  const top = circle.cy - rect.minY;
  const bottom = rect.maxY - circle.cy;
  const minPen = Math.min(left, right, top, bottom);
  const depth = minPen + circle.radius;

  if (minPen === left) {
    return { x: -depth, y: 0, depth };
  }
  if (minPen === right) {
    return { x: depth, y: 0, depth };
  }
  if (minPen === top) {
    return { x: 0, y: -depth, depth };
  }
  return { x: 0, y: depth, depth };
}

/**
 * Compute the minimum translation vector (MTV) to push shape `a` out of shape `b`.
 * Returns `undefined` when the two shapes do not overlap.
 */
export function computeOverlap(a: CollisionShape, b: CollisionShape): OverlapResult | undefined {
  if (a.kind === 'rect') {
    if (b.kind === 'rect') {
      return overlapRectRect(a, b);
    }
    const reverse = overlapCircleRect(b, a);
    return reverse ? { x: -reverse.x, y: -reverse.y, depth: reverse.depth } : undefined;
  }
  if (b.kind === 'circle') {
    return overlapCircleCircle(a, b);
  }
  return overlapCircleRect(a, b);
}
