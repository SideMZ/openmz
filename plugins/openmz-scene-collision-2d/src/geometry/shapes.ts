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

export const GEOMETRY_EPSILON = 1e-9;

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
    if (Math.abs(cross) <= GEOMETRY_EPSILON) {
      continue;
    }
    const nextSign = cross > 0 ? 1 : -1;
    if (sign === 0) {
      sign = nextSign;
    } else if (sign !== nextSign) {
      return false;
    }
  }
  return Math.abs(area2) > GEOMETRY_EPSILON;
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
    if (len <= GEOMETRY_EPSILON) {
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

export function rectToPolygon(rect: RectShape): PolygonShape {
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

export function closestPointOnSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): Point2D {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= GEOMETRY_EPSILON) {
    return { x: ax, y: ay };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return { x: ax + abx * t, y: ay + aby * t };
}
