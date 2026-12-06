import { Node, Node2D, Prop } from '@openmz/plugin-scene-core';
import { createCircleShape, createRectShape, shapeBounds } from './shapes.ts';
import type { AABB, CollisionShape } from './shapes.ts';

export type ColliderShapeKind = 'rect' | 'circle';

const MAX_BITMASK = 2_147_483_647;

export class Collider2D extends Node.make({
  type: 'Collider2D',
  extends: Node2D,
  exports: {
    shape: Prop.enum(['rect', 'circle'], { default: 'rect', group: 'Collision' }),
    width: Prop.int({ min: 1, default: 32, group: 'Collision', unit: 'px' }),
    height: Prop.int({ min: 1, default: 24, group: 'Collision', unit: 'px' }),
    radius: Prop.int({ min: 1, default: 16, group: 'Collision', unit: 'px' }),
    anchorX: Prop.number({ min: 0, max: 1, default: 0.5, group: 'Collision', step: 0.1 }),
    anchorY: Prop.number({ min: 0, max: 1, default: 1, group: 'Collision', step: 0.1 }),
    layer: Prop.int({ min: 0, max: MAX_BITMASK, default: 1, group: 'Collision' }),
    mask: Prop.int({ min: 0, max: MAX_BITMASK, default: 1, group: 'Collision' }),
    disabled: Prop.bool({ default: false, group: 'Collision' }),
    isTrigger: Prop.bool({ default: false, group: 'Collision' }),
  },
}) {
  getWorldShape(worldX = this.worldX, worldY = this.worldY): CollisionShape {
    if (this.shape === 'circle') {
      const cx = worldX + (0.5 - this.anchorX) * this.radius * 2;
      const cy = worldY + (0.5 - this.anchorY) * this.radius * 2;
      return createCircleShape(cx, cy, this.radius);
    }
    const minX = worldX - this.width * this.anchorX;
    const minY = worldY - this.height * this.anchorY;
    return createRectShape(minX, minY, minX + this.width, minY + this.height);
  }

  getWorldBounds(worldX = this.worldX, worldY = this.worldY): AABB {
    return shapeBounds(this.getWorldShape(worldX, worldY));
  }

  matchesMask(mask: number): boolean {
    return (this.layer & mask) !== 0;
  }

  matches(queryMask: number, queryLayer = MAX_BITMASK): boolean {
    return (this.layer & queryMask) !== 0 && (this.mask & queryLayer) !== 0;
  }
}
