import { Node, Node2D, Prop } from '@openmz/plugin-scene-core';

const MAX_BITMASK = 2_147_483_647;

/**
 * Shared base node for 2D collision semantics (`SolidBody2D` and `TriggerArea2D`).
 * Holds collision layer, mask, and disabled state for all descendant `*Shape2D` nodes.
 */
export class CollisionObject2D extends Node.make({
  type: 'CollisionObject2D',
  extends: Node2D,
  exports: {
    layer: Prop.int({ min: 0, max: MAX_BITMASK, default: 1, group: 'Collision' }),
    mask: Prop.int({ min: 0, max: MAX_BITMASK, default: 1, group: 'Collision' }),
    disabled: Prop.bool({ default: false, group: 'Collision' }),
  },
}) {
  get isTrigger(): boolean {
    return false;
  }

  matchesMask(mask: number): boolean {
    return (this.layer & mask) !== 0;
  }

  matches(queryMask: number, queryLayer = MAX_BITMASK): boolean {
    return (this.layer & queryMask) !== 0 && (this.mask & queryLayer) !== 0;
  }
}

/** Solid obstacle container whose child `*Shape2D` nodes block movement and rays. */
export class SolidBody2D extends Node.make({
  type: 'SolidBody2D',
  extends: CollisionObject2D,
}) {}

/** Non-blocking sensor container whose child `*Shape2D` nodes emit unified enter/exit signals. */
export class TriggerArea2D extends Node.make({
  type: 'TriggerArea2D',
  extends: CollisionObject2D,
}) {
  override get isTrigger(): boolean {
    return true;
  }
}
