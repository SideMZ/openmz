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

/** Hit information returned by analytical ray-vs-shape intersection tests. */
export interface ShapeRaycastHit {
  readonly distance: number;
  readonly x: number;
  readonly y: number;
  readonly normalX: number;
  readonly normalY: number;
}

function raycastRect(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  maxDistance: number,
  rect: RectShape,
): ShapeRaycastHit | undefined {
  let tMin = 0;
  let tMax = maxDistance;
  let hitNormalX = 0;
  let hitNormalY = 0;

  if (Math.abs(dirX) <= EPSILON) {
    if (originX < rect.minX || originX > rect.maxX) {
      return undefined;
    }
  } else {
    const invDx = 1 / dirX;
    let t1 = (rect.minX - originX) * invDx;
    let t2 = (rect.maxX - originX) * invDx;
    let nx = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      nx = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitNormalX = nx;
      hitNormalY = 0;
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) {
      return undefined;
    }
  }

  if (Math.abs(dirY) <= EPSILON) {
    if (originY < rect.minY || originY > rect.maxY) {
      return undefined;
    }
  } else {
    const invDy = 1 / dirY;
    let t1 = (rect.minY - originY) * invDy;
    let t2 = (rect.maxY - originY) * invDy;
    let ny = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      ny = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitNormalX = 0;
      hitNormalY = ny;
    }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) {
      return undefined;
    }
  }

  if (tMin < 0 || tMin > maxDistance) {
    return undefined;
  }

  // Origin starts inside the rectangle: return distance 0 with opposite ray direction normal.
  if (hitNormalX === 0 && hitNormalY === 0) {
    hitNormalX = -dirX;
    hitNormalY = -dirY;
  }

  return {
    distance: tMin,
    x: originX + dirX * tMin,
    y: originY + dirY * tMin,
    normalX: hitNormalX,
    normalY: hitNormalY,
  };
}

function raycastCircle(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  maxDistance: number,
  circle: CircleShape,
): ShapeRaycastHit | undefined {
  const ocX = originX - circle.cx;
  const ocY = originY - circle.cy;
  const radiusSq = circle.radius * circle.radius;
  const c = ocX * ocX + ocY * ocY - radiusSq;

  // Origin starts inside or on the boundary of the circle.
  if (c <= 0) {
    const dist = Math.hypot(ocX, ocY);
    return {
      distance: 0,
      x: originX,
      y: originY,
      normalX: dist > EPSILON ? ocX / dist : -dirX,
      normalY: dist > EPSILON ? ocY / dist : -dirY,
    };
  }

  // Ray is pointing away from the circle center.
  const b = ocX * dirX + ocY * dirY;
  if (b > 0) {
    return undefined;
  }

  const disc = b * b - c;
  if (disc < 0) {
    return undefined;
  }

  const t = -b - Math.sqrt(disc);
  if (t < 0 || t > maxDistance) {
    return undefined;
  }

  const hitX = originX + dirX * t;
  const hitY = originY + dirY * t;
  const nx = (hitX - circle.cx) / circle.radius;
  const ny = (hitY - circle.cy) / circle.radius;
  return { distance: t, x: hitX, y: hitY, normalX: nx, normalY: ny };
}

/**
 * Intersect a ray starting at `(originX, originY)` along `(dirX, dirY)` up to `maxDistance`
 * against a `CollisionShape`. The direction vector does not need to be pre-normalized.
 */
export function raycastShape(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  maxDistance: number,
  shape: CollisionShape,
): ShapeRaycastHit | undefined {
  if (maxDistance < 0) {
    return undefined;
  }
  const len = Math.hypot(dirX, dirY);
  if (len <= EPSILON) {
    return undefined;
  }
  const ndx = dirX / len;
  const ndy = dirY / len;
  return shape.kind === 'rect'
    ? raycastRect(originX, originY, ndx, ndy, maxDistance, shape)
    : raycastCircle(originX, originY, ndx, ndy, maxDistance, shape);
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
