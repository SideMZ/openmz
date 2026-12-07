import { closestPointOnSegment, createCircleShape, GEOMETRY_EPSILON } from './shapes.ts';
import type { CapsuleShape, CircleShape, CollisionShape, PolygonShape, RectShape, ShapeRaycastHit } from './shapes.ts';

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

  if (Math.abs(dirX) <= GEOMETRY_EPSILON) {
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

  if (Math.abs(dirY) <= GEOMETRY_EPSILON) {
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
      normalX: dist > GEOMETRY_EPSILON ? ocX / dist : -dirX,
      normalY: dist > GEOMETRY_EPSILON ? ocY / dist : -dirY,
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
  const nx = circle.radius > GEOMETRY_EPSILON ? (hitX - circle.cx) / circle.radius : -dirX;
  const ny = circle.radius > GEOMETRY_EPSILON ? (hitY - circle.cy) / circle.radius : -dirY;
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
      normalX: startDist > GEOMETRY_EPSILON ? startDx / startDist : -dirX,
      normalY: startDist > GEOMETRY_EPSILON ? startDy / startDist : -dirY,
    };
  }

  const sx = bx - ax;
  const sy = by - ay;
  const segLen = Math.hypot(sx, sy);
  if (segLen <= GEOMETRY_EPSILON) {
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
  if (qa > GEOMETRY_EPSILON && disc >= 0) {
    const t = (-qb - Math.sqrt(disc)) / qa;
    if (t >= 0 && t <= maxDistance) {
      const hitX = originX + dirX * t;
      const hitY = originY + dirY * t;
      const proj = (hitX - ax) * ux + (hitY - ay) * uy;
      if (proj >= 0 && proj <= segLen) {
        const cx = ax + ux * proj;
        const cy = ay + uy * proj;
        const nx = radius > GEOMETRY_EPSILON ? (hitX - cx) / radius : -dirX;
        const ny = radius > GEOMETRY_EPSILON ? (hitY - cy) / radius : -dirY;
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
    if (Math.abs(denom) <= GEOMETRY_EPSILON) {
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
  if (len <= GEOMETRY_EPSILON) {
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
