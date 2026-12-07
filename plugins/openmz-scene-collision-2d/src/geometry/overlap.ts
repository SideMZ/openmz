import { closestPointOnSegment, GEOMETRY_EPSILON, rectToPolygon } from './shapes.ts';
import type {
  CapsuleShape,
  CircleShape,
  CollisionShape,
  OverlapResult,
  Point2D,
  PolygonShape,
  RectShape,
} from './shapes.ts';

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

  if (a <= GEOMETRY_EPSILON && e <= GEOMETRY_EPSILON) {
    return { c1: { x: p1x, y: p1y }, c2: { x: p2x, y: p2y } };
  }
  if (a <= GEOMETRY_EPSILON) {
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1x * rx + d1y * ry;
    if (e <= GEOMETRY_EPSILON) {
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1x * d2x + d1y * d2y;
      const denom = a * e - b * b;
      if (denom > GEOMETRY_EPSILON) {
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
  if (overlapX <= GEOMETRY_EPSILON) {
    return undefined;
  }
  const overlapY = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  if (overlapY <= GEOMETRY_EPSILON) {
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
  if (distSq >= minDist * minDist - GEOMETRY_EPSILON) {
    return undefined;
  }
  const dist = Math.sqrt(distSq);
  if (dist <= GEOMETRY_EPSILON) {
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

  if (distSq >= circle.radius * circle.radius - GEOMETRY_EPSILON) {
    return undefined;
  }

  if (distSq > GEOMETRY_EPSILON) {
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
  if (distSq >= minDist * minDist - GEOMETRY_EPSILON) {
    return undefined;
  }
  const dist = Math.sqrt(distSq);
  if (dist <= GEOMETRY_EPSILON) {
    const sx = capsule.bx - capsule.ax;
    const sy = capsule.by - capsule.ay;
    const sLen = Math.hypot(sx, sy);
    const nx = sLen > GEOMETRY_EPSILON ? sy / sLen : 1;
    const ny = sLen > GEOMETRY_EPSILON ? -sx / sLen : 0;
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
  if (distSq >= minDist * minDist - GEOMETRY_EPSILON) {
    return undefined;
  }
  const dist = Math.sqrt(distSq);
  if (dist <= GEOMETRY_EPSILON) {
    const sx = b.bx - b.ax;
    const sy = b.by - b.ay;
    const sLen = Math.hypot(sx, sy);
    const nx = sLen > GEOMETRY_EPSILON ? sy / sLen : 1;
    const ny = sLen > GEOMETRY_EPSILON ? -sx / sLen : 0;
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
    if (sd >= circle.radius - GEOMETRY_EPSILON) {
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

  if (bestDistSq >= circle.radius * circle.radius - GEOMETRY_EPSILON) {
    return undefined;
  }
  const dist = Math.sqrt(bestDistSq);
  if (dist <= GEOMETRY_EPSILON) {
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
      if (overlap <= GEOMETRY_EPSILON) {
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
    if (overlap <= GEOMETRY_EPSILON) {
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
  if (sLen > GEOMETRY_EPSILON && !testAxis(sy / sLen, -sx / sLen)) {
    return undefined;
  }

  // 3. Endcap-to-vertex axes (exact Voronoi regions for rounded capsule endcaps).
  for (const v of polygon.vertices) {
    const ax = capsule.ax - v.x;
    const ay = capsule.ay - v.y;
    const aLen = Math.hypot(ax, ay);
    if (aLen > GEOMETRY_EPSILON && !testAxis(ax / aLen, ay / aLen)) {
      return undefined;
    }
    if (sLen > GEOMETRY_EPSILON) {
      const bx = capsule.bx - v.x;
      const by = capsule.by - v.y;
      const bLen = Math.hypot(bx, by);
      if (bLen > GEOMETRY_EPSILON && !testAxis(bx / bLen, by / bLen)) {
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
