export interface Point2D {
  readonly x: number;
  readonly y: number;
}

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

export interface CapsuleShape {
  readonly kind: 'capsule';
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly radius: number;
}

/** Convex 2D polygon normalized to positive signed area in screen space (`+Y` down) with outward unit edge normals. */
export interface PolygonShape {
  readonly kind: 'polygon';
  readonly vertices: ReadonlyArray<Point2D>;
  readonly normals: ReadonlyArray<Point2D>;
}

export type CollisionShape = RectShape | CircleShape | CapsuleShape | PolygonShape;

/** Minimum translation vector that pushes shape A out of shape B. */
export interface OverlapResult {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
}

/** Hit information returned by analytical ray-vs-shape intersection tests. */
export interface ShapeRaycastHit {
  readonly distance: number;
  readonly x: number;
  readonly y: number;
  readonly normalX: number;
  readonly normalY: number;
}

const EPSILON = 1e-9;

export function createRectShape(minX: number, minY: number, maxX: number, maxY: number): RectShape {
  return { kind: 'rect', minX, minY, maxX, maxY };
}

export function createCircleShape(cx: number, cy: number, radius: number): CircleShape {
  return { kind: 'circle', cx, cy, radius };
}

export function createCapsuleShape(ax: number, ay: number, bx: number, by: number, radius: number): CapsuleShape {
  return { kind: 'capsule', ax, ay, bx, by, radius: Math.max(0, radius) };
}

/**
 * Create a capsule inscribed in a `width × height` box centered at `(cx, cy)` and rotated by `angle` radians.
 * Horizontal when `width >= height`, vertical when `height > width`.
 */
export function createCapsuleFromBox(cx: number, cy: number, width: number, height: number, angle = 0): CapsuleShape {
  const radius = Math.min(width, height) * 0.5;
  const halfLen = Math.max(0, Math.max(width, height) * 0.5 - radius);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Base axis is (1, 0) for horizontal capsules and (0, 1) for vertical capsules.
  const ux = width >= height ? cos : -sin;
  const uy = width >= height ? sin : cos;
  return {
    kind: 'capsule',
    ax: cx - ux * halfLen,
    ay: cy - uy * halfLen,
    bx: cx + ux * halfLen,
    by: cy + uy * halfLen,
    radius,
  };
}

/**
 * Check whether a vertex list forms a non-degenerate convex polygon (at least 3 vertices, consistent turn sign).
 */
export function isConvexPolygon(vertices: ReadonlyArray<Point2D>): boolean {
  const n = vertices.length;
  if (n < 3) {
    return false;
  }
  let sign = 0;
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const c = vertices[(i + 2) % n];
    area2 += a.x * b.y - b.x * a.y;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) <= EPSILON) {
      continue;
    }
    const nextSign = cross > 0 ? 1 : -1;
    if (sign === 0) {
      sign = nextSign;
    } else if (sign !== nextSign) {
      return false;
    }
  }
  return Math.abs(area2) > EPSILON;
}

/**
 * Build a convex `PolygonShape` with normalized winding (`area2 > 0` in `+Y`-down space)
 * and precomputed outward unit edge normals.
 */
export function createPolygonShape(rawVertices: ReadonlyArray<Point2D>): PolygonShape {
  const n = rawVertices.length;
  if (n < 3) {
    throw new RangeError(`PolygonShape requires at least 3 vertices, received ${n}.`);
  }
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = rawVertices[i];
    const b = rawVertices[(i + 1) % n];
    area2 += a.x * b.y - b.x * a.y;
  }
  const vertices: Array<Point2D> =
    area2 < 0
      ? [...rawVertices].reverse().map((p) => ({ x: p.x, y: p.y }))
      : rawVertices.map((p) => ({ x: p.x, y: p.y }));

  const normals: Array<Point2D> = [];
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len = Math.hypot(ex, ey);
    if (len <= EPSILON) {
      normals.push({ x: 0, y: 0 });
    } else {
      // For area2 > 0 in +Y-down coordinates, (ey, -ex) points outward.
      normals.push({ x: ey / len, y: -ex / len });
    }
  }
  return { kind: 'polygon', vertices, normals };
}

/** Create a 4-vertex rotated rectangle `PolygonShape` centered at `(cx, cy)`. */
export function createRotatedRectPolygon(
  cx: number,
  cy: number,
  width: number,
  height: number,
  angle: number,
): PolygonShape {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners: ReadonlyArray<readonly [number, number]> = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  return createPolygonShape(
    corners.map(([lx, ly]) => ({
      x: cx + lx * cos - ly * sin,
      y: cy + lx * sin + ly * cos,
    })),
  );
}

function rectToPolygon(rect: RectShape): PolygonShape {
  return {
    kind: 'polygon',
    vertices: [
      { x: rect.minX, y: rect.minY },
      { x: rect.maxX, y: rect.minY },
      { x: rect.maxX, y: rect.maxY },
      { x: rect.minX, y: rect.maxY },
    ],
    normals: [
      { x: 0, y: -1 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: -1, y: 0 },
    ],
  };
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
  if (shape.kind === 'circle') {
    return {
      minX: shape.cx - shape.radius,
      minY: shape.cy - shape.radius,
      maxX: shape.cx + shape.radius,
      maxY: shape.cy + shape.radius,
    };
  }
  if (shape.kind === 'capsule') {
    return {
      minX: Math.min(shape.ax, shape.bx) - shape.radius,
      minY: Math.min(shape.ay, shape.by) - shape.radius,
      maxX: Math.max(shape.ax, shape.bx) + shape.radius,
      maxY: Math.max(shape.ay, shape.by) + shape.radius,
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const v of shape.vertices) {
    if (v.x < minX) {
      minX = v.x;
    }
    if (v.y < minY) {
      minY = v.y;
    }
    if (v.x > maxX) {
      maxX = v.x;
    }
    if (v.y > maxY) {
      maxY = v.y;
    }
  }
  return { minX, minY, maxX, maxY };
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
  if (shape.kind === 'circle') {
    return {
      kind: 'circle',
      cx: shape.cx + dx,
      cy: shape.cy + dy,
      radius: shape.radius,
    };
  }
  if (shape.kind === 'capsule') {
    return {
      kind: 'capsule',
      ax: shape.ax + dx,
      ay: shape.ay + dy,
      bx: shape.bx + dx,
      by: shape.by + dy,
      radius: shape.radius,
    };
  }
  return {
    kind: 'polygon',
    vertices: shape.vertices.map((v) => ({ x: v.x + dx, y: v.y + dy })),
    normals: shape.normals,
  };
}

function closestPointOnSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): Point2D {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= EPSILON) {
    return { x: ax, y: ay };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return { x: ax + abx * t, y: ay + aby * t };
}

function closestPointsBetweenSegments(
  p1x: number,
  p1y: number,
  q1x: number,
  q1y: number,
  p2x: number,
  p2y: number,
  q2x: number,
  q2y: number,
) {
  const d1x = q1x - p1x;
  const d1y = q1y - p1y;
  const d2x = q2x - p2x;
  const d2y = q2y - p2y;
  const rx = p1x - p2x;
  const ry = p1y - p2y;

  const a = d1x * d1x + d1y * d1y;
  const e = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;

  let s = 0;
  let t = 0;

  if (a <= EPSILON && e <= EPSILON) {
    return { c1: { x: p1x, y: p1y }, c2: { x: p2x, y: p2y } };
  }
  if (a <= EPSILON) {
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1x * rx + d1y * ry;
    if (e <= EPSILON) {
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1x * d2x + d1y * d2y;
      const denom = a * e - b * b;
      if (denom > EPSILON) {
        s = Math.max(0, Math.min(1, (b * f - c * e) / denom));
      } else {
        s = 0;
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }

  return {
    c1: { x: p1x + d1x * s, y: p1y + d1y * s },
    c2: { x: p2x + d2x * t, y: p2y + d2y * t },
  };
}

function polygonCentroid(polygon: PolygonShape): Point2D {
  let sx = 0;
  let sy = 0;
  for (const v of polygon.vertices) {
    sx += v.x;
    sy += v.y;
  }
  const inv = 1 / polygon.vertices.length;
  return { x: sx * inv, y: sy * inv };
}

function projectPolygon(polygon: PolygonShape, nx: number, ny: number) {
  let min = Infinity;
  let max = -Infinity;
  for (const v of polygon.vertices) {
    const p = v.x * nx + v.y * ny;
    if (p < min) {
      min = p;
    }
    if (p > max) {
      max = p;
    }
  }
  return { min, max };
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

function overlapCircleCapsule(circle: CircleShape, capsule: CapsuleShape): OverlapResult | undefined {
  const closest = closestPointOnSegment(circle.cx, circle.cy, capsule.ax, capsule.ay, capsule.bx, capsule.by);
  const dx = circle.cx - closest.x;
  const dy = circle.cy - closest.y;
  const minDist = circle.radius + capsule.radius;
  const distSq = dx * dx + dy * dy;
  if (distSq >= minDist * minDist - EPSILON) {
    return undefined;
  }
  const dist = Math.sqrt(distSq);
  if (dist <= EPSILON) {
    const sx = capsule.bx - capsule.ax;
    const sy = capsule.by - capsule.ay;
    const sLen = Math.hypot(sx, sy);
    const nx = sLen > EPSILON ? sy / sLen : 1;
    const ny = sLen > EPSILON ? -sx / sLen : 0;
    return { x: nx * minDist, y: ny * minDist, depth: minDist };
  }
  const depth = minDist - dist;
  return { x: (dx / dist) * depth, y: (dy / dist) * depth, depth };
}

function overlapCapsuleCapsule(a: CapsuleShape, b: CapsuleShape): OverlapResult | undefined {
  const { c1, c2 } = closestPointsBetweenSegments(a.ax, a.ay, a.bx, a.by, b.ax, b.ay, b.bx, b.by);
  const dx = c1.x - c2.x;
  const dy = c1.y - c2.y;
  const minDist = a.radius + b.radius;
  const distSq = dx * dx + dy * dy;
  if (distSq >= minDist * minDist - EPSILON) {
    return undefined;
  }
  const dist = Math.sqrt(distSq);
  if (dist <= EPSILON) {
    const sx = b.bx - b.ax;
    const sy = b.by - b.ay;
    const sLen = Math.hypot(sx, sy);
    const nx = sLen > EPSILON ? sy / sLen : 1;
    const ny = sLen > EPSILON ? -sx / sLen : 0;
    return { x: nx * minDist, y: ny * minDist, depth: minDist };
  }
  const depth = minDist - dist;
  return { x: (dx / dist) * depth, y: (dy / dist) * depth, depth };
}

function overlapCirclePolygon(circle: CircleShape, polygon: PolygonShape): OverlapResult | undefined {
  const { vertices, normals } = polygon;
  const n = vertices.length;
  let maxSignedDist = -Infinity;
  let nearestNormal = normals[0];

  for (let i = 0; i < n; i++) {
    const v = vertices[i];
    const normal = normals[i];
    const sd = (circle.cx - v.x) * normal.x + (circle.cy - v.y) * normal.y;
    if (sd >= circle.radius - EPSILON) {
      return undefined;
    }
    if (sd > maxSignedDist) {
      maxSignedDist = sd;
      nearestNormal = normal;
    }
  }

  // Circle center lies inside or on the polygon boundary.
  if (maxSignedDist <= 0) {
    const depth = circle.radius - maxSignedDist;
    return { x: nearestNormal.x * depth, y: nearestNormal.y * depth, depth };
  }

  // Circle center is outside: find the closest point on the polygon perimeter.
  let bestDistSq = Infinity;
  let bestDx = 0;
  let bestDy = 0;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const q = closestPointOnSegment(circle.cx, circle.cy, a.x, a.y, b.x, b.y);
    const dx = circle.cx - q.x;
    const dy = circle.cy - q.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestDx = dx;
      bestDy = dy;
    }
  }

  if (bestDistSq >= circle.radius * circle.radius - EPSILON) {
    return undefined;
  }
  const dist = Math.sqrt(bestDistSq);
  if (dist <= EPSILON) {
    const depth = circle.radius;
    return { x: nearestNormal.x * depth, y: nearestNormal.y * depth, depth };
  }
  const depth = circle.radius - dist;
  return { x: (bestDx / dist) * depth, y: (bestDy / dist) * depth, depth };
}

function overlapPolygonPolygon(a: PolygonShape, b: PolygonShape): OverlapResult | undefined {
  let minOverlap = Infinity;
  let bestNx = 0;
  let bestNy = 0;

  const testAxes = (normals: ReadonlyArray<Point2D>): boolean => {
    for (const normal of normals) {
      if (normal.x === 0 && normal.y === 0) {
        continue;
      }
      const projA = projectPolygon(a, normal.x, normal.y);
      const projB = projectPolygon(b, normal.x, normal.y);
      const overlap = Math.min(projA.max, projB.max) - Math.max(projA.min, projB.min);
      if (overlap <= EPSILON) {
        return false;
      }
      if (overlap < minOverlap) {
        minOverlap = overlap;
        bestNx = normal.x;
        bestNy = normal.y;
      }
    }
    return true;
  };

  if (!testAxes(a.normals) || !testAxes(b.normals)) {
    return undefined;
  }

  const centerA = polygonCentroid(a);
  const centerB = polygonCentroid(b);
  if ((centerA.x - centerB.x) * bestNx + (centerA.y - centerB.y) * bestNy < 0) {
    bestNx = -bestNx;
    bestNy = -bestNy;
  }
  return { x: bestNx * minOverlap, y: bestNy * minOverlap, depth: minOverlap };
}

function overlapCapsulePolygon(capsule: CapsuleShape, polygon: PolygonShape): OverlapResult | undefined {
  let minOverlap = Infinity;
  let bestNx = 0;
  let bestNy = 0;

  const testAxis = (nx: number, ny: number): boolean => {
    const pA = capsule.ax * nx + capsule.ay * ny;
    const pB = capsule.bx * nx + capsule.by * ny;
    const capMin = Math.min(pA, pB) - capsule.radius;
    const capMax = Math.max(pA, pB) + capsule.radius;
    const poly = projectPolygon(polygon, nx, ny);
    const overlap = Math.min(capMax, poly.max) - Math.max(capMin, poly.min);
    if (overlap <= EPSILON) {
      return false;
    }
    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestNx = nx;
      bestNy = ny;
    }
    return true;
  };

  // 1. Polygon edge normals.
  for (const normal of polygon.normals) {
    if (normal.x === 0 && normal.y === 0) {
      continue;
    }
    if (!testAxis(normal.x, normal.y)) {
      return undefined;
    }
  }

  // 2. Capsule segment perpendicular normal.
  const sx = capsule.bx - capsule.ax;
  const sy = capsule.by - capsule.ay;
  const sLen = Math.hypot(sx, sy);
  if (sLen > EPSILON && !testAxis(sy / sLen, -sx / sLen)) {
    return undefined;
  }

  // 3. Endcap-to-vertex axes (exact Voronoi regions for rounded capsule endcaps).
  for (const v of polygon.vertices) {
    const ax = capsule.ax - v.x;
    const ay = capsule.ay - v.y;
    const aLen = Math.hypot(ax, ay);
    if (aLen > EPSILON && !testAxis(ax / aLen, ay / aLen)) {
      return undefined;
    }
    if (sLen > EPSILON) {
      const bx = capsule.bx - v.x;
      const by = capsule.by - v.y;
      const bLen = Math.hypot(bx, by);
      if (bLen > EPSILON && !testAxis(bx / bLen, by / bLen)) {
        return undefined;
      }
    }
  }

  const capMidX = (capsule.ax + capsule.bx) * 0.5;
  const capMidY = (capsule.ay + capsule.by) * 0.5;
  const polyCenter = polygonCentroid(polygon);
  if ((capMidX - polyCenter.x) * bestNx + (capMidY - polyCenter.y) * bestNy < 0) {
    bestNx = -bestNx;
    bestNy = -bestNy;
  }
  return { x: bestNx * minOverlap, y: bestNy * minOverlap, depth: minOverlap };
}

function negateOverlap(res: OverlapResult | undefined): OverlapResult | undefined {
  return res ? { x: -res.x, y: -res.y, depth: res.depth } : undefined;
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
  const nx = circle.radius > EPSILON ? (hitX - circle.cx) / circle.radius : -dirX;
  const ny = circle.radius > EPSILON ? (hitY - circle.cy) / circle.radius : -dirY;
  return { distance: t, x: hitX, y: hitY, normalX: nx, normalY: ny };
}

function raycastCapsule(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  maxDistance: number,
  capsule: CapsuleShape,
): ShapeRaycastHit | undefined {
  const { ax, ay, bx, by, radius } = capsule;
  const closest = closestPointOnSegment(originX, originY, ax, ay, bx, by);
  const startDx = originX - closest.x;
  const startDy = originY - closest.y;
  const startDistSq = startDx * startDx + startDy * startDy;
  if (startDistSq <= radius * radius) {
    const startDist = Math.sqrt(startDistSq);
    return {
      distance: 0,
      x: originX,
      y: originY,
      normalX: startDist > EPSILON ? startDx / startDist : -dirX,
      normalY: startDist > EPSILON ? startDy / startDist : -dirY,
    };
  }

  const sx = bx - ax;
  const sy = by - ay;
  const segLen = Math.hypot(sx, sy);
  if (segLen <= EPSILON) {
    return raycastCircle(originX, originY, dirX, dirY, maxDistance, createCircleShape(ax, ay, radius));
  }

  const ux = sx / segLen;
  const uy = sy / segLen;
  let best: ShapeRaycastHit | undefined;

  // 1. Cylindrical body between endpoints A and B.
  const ocX = originX - ax;
  const ocY = originY - ay;
  const ocDotU = ocX * ux + ocY * uy;
  const dDotU = dirX * ux + dirY * uy;
  const ocPerpX = ocX - ux * ocDotU;
  const ocPerpY = ocY - uy * ocDotU;
  const dPerpX = dirX - ux * dDotU;
  const dPerpY = dirY - uy * dDotU;

  const qa = dPerpX * dPerpX + dPerpY * dPerpY;
  const qb = ocPerpX * dPerpX + ocPerpY * dPerpY;
  const qc = ocPerpX * ocPerpX + ocPerpY * ocPerpY - radius * radius;
  const disc = qb * qb - qa * qc;
  if (qa > EPSILON && disc >= 0) {
    const t = (-qb - Math.sqrt(disc)) / qa;
    if (t >= 0 && t <= maxDistance) {
      const hitX = originX + dirX * t;
      const hitY = originY + dirY * t;
      const proj = (hitX - ax) * ux + (hitY - ay) * uy;
      if (proj >= 0 && proj <= segLen) {
        const cx = ax + ux * proj;
        const cy = ay + uy * proj;
        const nx = radius > EPSILON ? (hitX - cx) / radius : -dirX;
        const ny = radius > EPSILON ? (hitY - cy) / radius : -dirY;
        best = { distance: t, x: hitX, y: hitY, normalX: nx, normalY: ny };
      }
    }
  }

  // 2. Circular endcaps at A and B.
  const limit = best ? best.distance : maxDistance;
  const hitA = raycastCircle(originX, originY, dirX, dirY, limit, createCircleShape(ax, ay, radius));
  if (hitA && (!best || hitA.distance < best.distance)) {
    best = hitA;
  }
  const hitB = raycastCircle(
    originX,
    originY,
    dirX,
    dirY,
    best ? best.distance : maxDistance,
    createCircleShape(bx, by, radius),
  );
  if (hitB && (!best || hitB.distance < best.distance)) {
    best = hitB;
  }

  return best;
}

function raycastPolygon(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  maxDistance: number,
  polygon: PolygonShape,
): ShapeRaycastHit | undefined {
  let tEnter = 0;
  let tExit = maxDistance;
  let enterNx = 0;
  let enterNy = 0;

  const { vertices, normals } = polygon;
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i];
    const n = normals[i];
    if (n.x === 0 && n.y === 0) {
      continue;
    }
    const denom = dirX * n.x + dirY * n.y;
    const dist = (originX - v.x) * n.x + (originY - v.y) * n.y;
    if (Math.abs(denom) <= EPSILON) {
      if (dist > 0) {
        return undefined;
      }
      continue;
    }
    const t = -dist / denom;
    if (denom < 0) {
      if (t > tEnter) {
        tEnter = t;
        enterNx = n.x;
        enterNy = n.y;
      }
    } else if (t < tExit) {
      tExit = t;
    }
    if (tEnter > tExit) {
      return undefined;
    }
  }

  if (tEnter < 0 || tEnter > maxDistance) {
    return undefined;
  }

  if (enterNx === 0 && enterNy === 0) {
    enterNx = -dirX;
    enterNy = -dirY;
  }

  return {
    distance: tEnter,
    x: originX + dirX * tEnter,
    y: originY + dirY * tEnter,
    normalX: enterNx,
    normalY: enterNy,
  };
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
  if (shape.kind === 'rect') {
    return raycastRect(originX, originY, ndx, ndy, maxDistance, shape);
  }
  if (shape.kind === 'circle') {
    return raycastCircle(originX, originY, ndx, ndy, maxDistance, shape);
  }
  if (shape.kind === 'capsule') {
    return raycastCapsule(originX, originY, ndx, ndy, maxDistance, shape);
  }
  return raycastPolygon(originX, originY, ndx, ndy, maxDistance, shape);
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
    if (b.kind === 'circle') {
      return negateOverlap(overlapCircleRect(b, a));
    }
    if (b.kind === 'capsule') {
      return negateOverlap(overlapCapsulePolygon(b, rectToPolygon(a)));
    }
    return overlapPolygonPolygon(rectToPolygon(a), b);
  }
  if (a.kind === 'circle') {
    if (b.kind === 'circle') {
      return overlapCircleCircle(a, b);
    }
    if (b.kind === 'rect') {
      return overlapCircleRect(a, b);
    }
    if (b.kind === 'capsule') {
      return overlapCircleCapsule(a, b);
    }
    return overlapCirclePolygon(a, b);
  }
  if (a.kind === 'capsule') {
    if (b.kind === 'circle') {
      return negateOverlap(overlapCircleCapsule(b, a));
    }
    if (b.kind === 'capsule') {
      return overlapCapsuleCapsule(a, b);
    }
    if (b.kind === 'rect') {
      return overlapCapsulePolygon(a, rectToPolygon(b));
    }
    return overlapCapsulePolygon(a, b);
  }
  // a.kind === 'polygon'
  if (b.kind === 'circle') {
    return negateOverlap(overlapCirclePolygon(b, a));
  }
  if (b.kind === 'capsule') {
    return negateOverlap(overlapCapsulePolygon(b, a));
  }
  if (b.kind === 'rect') {
    return overlapPolygonPolygon(a, rectToPolygon(b));
  }
  return overlapPolygonPolygon(a, b);
}
