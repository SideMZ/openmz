import { Node, Node2D, Prop } from '@openmz/plugin-scene-core';
import { CollisionObject2D } from './collision-object.ts';
import {
  createCapsuleFromBox,
  createCapsuleShape,
  createCircleShape,
  createPolygonShape,
  createRectShape,
  createRotatedRectPolygon,
  isConvexPolygon,
  shapeBounds,
  unionAabb,
} from '../geometry/shapes.ts';
import type { AABB, CollisionShape, Point2D } from '../geometry/shapes.ts';

const ANGLE_EPSILON = 1e-9;

const Point2DProp = Prop.object({
  x: Prop.number({ default: 0 }),
  y: Prop.number({ default: 0 }),
});

function validateConvexPolygon(points: ReadonlyArray<Point2D>, propertyName: string, nodeType: string): void {
  if (!isConvexPolygon(points)) {
    throw new RangeError(
      `${nodeType}.${propertyName} must be a non-degenerate convex polygon with at least 3 vertices.`,
    );
  }
}

function validatePolyline(points: ReadonlyArray<Point2D>, propertyName: string, nodeType: string): void {
  if (points.length < 2) {
    throw new RangeError(`${nodeType}.${propertyName} must contain at least 2 vertices.`);
  }
}

/**
 * Shared base node for pure 2D geometric shape leaves (`RectShape2D`, `CircleShape2D`,
 * `CapsuleShape2D`, `PolygonShape2D`, `PolylineShape2D`).
 */
export class CollisionShapeNode2D extends Node.make({
  type: 'CollisionShapeNode2D',
  extends: Node2D,
}) {
  getWorldShapes(_worldX = this.worldX, _worldY = this.worldY): ReadonlyArray<CollisionShape> {
    return [];
  }

  getWorldBounds(worldX = this.worldX, worldY = this.worldY): AABB {
    const shapes = this.getWorldShapes(worldX, worldY);
    if (shapes.length === 0) {
      return { minX: worldX, minY: worldY, maxX: worldX, maxY: worldY };
    }
    let bounds = shapeBounds(shapes[0]);
    for (let i = 1; i < shapes.length; i++) {
      bounds = unionAabb(bounds, shapeBounds(shapes[i]));
    }
    return bounds;
  }

  findCollisionOwner(): CollisionObject2D | undefined {
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Resolve owning SolidBody2D or TriggerArea2D.
      if (ancestor instanceof CollisionObject2D) {
        return ancestor;
      }
    }
    return undefined;
  }
}

export class RectShape2D extends Node.make({
  type: 'RectShape2D',
  extends: CollisionShapeNode2D,
  exports: {
    width: Prop.int({ min: 1, default: 32, group: 'Shape', unit: 'px' }),
    height: Prop.int({ min: 1, default: 24, group: 'Shape', unit: 'px' }),
    anchorX: Prop.number({ min: 0, max: 1, default: 0.5, group: 'Shape', step: 0.1 }),
    anchorY: Prop.number({ min: 0, max: 1, default: 1, group: 'Shape', step: 0.1 }),
    angle: Prop.angle({ default: 0, group: 'Shape' }),
  },
}) {
  override getWorldShapes(worldX = this.worldX, worldY = this.worldY): ReadonlyArray<CollisionShape> {
    const minX = worldX - this.width * this.anchorX;
    const minY = worldY - this.height * this.anchorY;
    if (Math.abs(this.angle) <= ANGLE_EPSILON) {
      return [createRectShape(minX, minY, minX + this.width, minY + this.height)];
    }
    return [
      createRotatedRectPolygon(minX + this.width * 0.5, minY + this.height * 0.5, this.width, this.height, this.angle),
    ];
  }
}

export class CircleShape2D extends Node.make({
  type: 'CircleShape2D',
  extends: CollisionShapeNode2D,
  exports: {
    radius: Prop.int({ min: 1, default: 16, group: 'Shape', unit: 'px' }),
    anchorX: Prop.number({ min: 0, max: 1, default: 0.5, group: 'Shape', step: 0.1 }),
    anchorY: Prop.number({ min: 0, max: 1, default: 1, group: 'Shape', step: 0.1 }),
  },
}) {
  override getWorldShapes(worldX = this.worldX, worldY = this.worldY): ReadonlyArray<CollisionShape> {
    const cx = worldX + (0.5 - this.anchorX) * this.radius * 2;
    const cy = worldY + (0.5 - this.anchorY) * this.radius * 2;
    return [createCircleShape(cx, cy, this.radius)];
  }
}

export class CapsuleShape2D extends Node.make({
  type: 'CapsuleShape2D',
  extends: CollisionShapeNode2D,
  exports: {
    width: Prop.int({ min: 1, default: 32, group: 'Shape', unit: 'px' }),
    height: Prop.int({ min: 1, default: 16, group: 'Shape', unit: 'px' }),
    anchorX: Prop.number({ min: 0, max: 1, default: 0.5, group: 'Shape', step: 0.1 }),
    anchorY: Prop.number({ min: 0, max: 1, default: 1, group: 'Shape', step: 0.1 }),
    angle: Prop.angle({ default: 0, group: 'Shape' }),
  },
}) {
  override getWorldShapes(worldX = this.worldX, worldY = this.worldY): ReadonlyArray<CollisionShape> {
    const cx = worldX + (0.5 - this.anchorX) * this.width;
    const cy = worldY + (0.5 - this.anchorY) * this.height;
    return [createCapsuleFromBox(cx, cy, this.width, this.height, this.angle)];
  }
}

export class PolygonShape2D extends Node.make({
  type: 'PolygonShape2D',
  extends: CollisionShapeNode2D,
  exports: {
    points: Prop.array(Point2DProp, {
      default: [
        { x: -16, y: 0 },
        { x: 16, y: 0 },
        { x: 0, y: -24 },
      ],
      group: 'Shape',
      validate: validateConvexPolygon,
    }),
    angle: Prop.angle({ default: 0, group: 'Shape' }),
  },
}) {
  override getWorldShapes(worldX = this.worldX, worldY = this.worldY): ReadonlyArray<CollisionShape> {
    if (Math.abs(this.angle) <= ANGLE_EPSILON) {
      return [createPolygonShape(this.points.map((p) => ({ x: worldX + p.x, y: worldY + p.y })))];
    }
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);
    return [
      createPolygonShape(
        this.points.map((p) => ({
          x: worldX + p.x * cos - p.y * sin,
          y: worldY + p.x * sin + p.y * cos,
        })),
      ),
    ];
  }
}

export class PolylineShape2D extends Node.make({
  type: 'PolylineShape2D',
  extends: CollisionShapeNode2D,
  exports: {
    points: Prop.array(Point2DProp, {
      default: [
        { x: -16, y: 0 },
        { x: 16, y: 0 },
      ],
      group: 'Shape',
      validate: validatePolyline,
    }),
    closed: Prop.bool({ default: false, group: 'Shape' }),
    thickness: Prop.number({ min: 0, default: 2, group: 'Shape', unit: 'px' }),
  },
}) {
  override getWorldShapes(worldX = this.worldX, worldY = this.worldY): ReadonlyArray<CollisionShape> {
    const pts = this.points;
    const radius = this.thickness * 0.5;
    const segments: Array<CollisionShape> = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      segments.push(createCapsuleShape(worldX + a.x, worldY + a.y, worldX + b.x, worldY + b.y, radius));
    }
    if (this.closed && pts.length >= 3) {
      const last = pts.at(-1);
      const first = pts[0];
      if (last && first) {
        segments.push(createCapsuleShape(worldX + last.x, worldY + last.y, worldX + first.x, worldY + first.y, radius));
      }
    }
    return segments;
  }
}
