import { defineSignal, Node, Node2D, Prop } from '@openmz/plugin-scene-core';
import type { ReadonlySignal } from '@openmz/plugin-scene-core';
import type { TriggerBody } from '../world/triggers.ts';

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
  actions: {
    enable: {
      params: [],
      description: 'Enable this collision object (sets disabled = false).',
      invoke(target) {
        target.disabled = false;
      },
    },
    disable: {
      params: [],
      description: 'Disable this collision object (sets disabled = true).',
      invoke(target) {
        target.disabled = true;
      },
    },
    toggleDisabled: {
      params: [],
      description: 'Toggle the disabled state of this collision object.',
      invoke(target) {
        target.disabled = !target.disabled;
      },
    },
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
  signals: {
    bodyEntered: defineSignal<[body: TriggerBody]>({
      args: ['body'],
      description: 'Emitted when a body enters this trigger area.',
    }),
    bodyExited: defineSignal<[body: TriggerBody]>({
      args: ['body'],
      description: 'Emitted when a body exits this trigger area.',
    }),
  },
}) {
  override get isTrigger(): boolean {
    return true;
  }

  get bodyEntered(): ReadonlySignal<[body: TriggerBody]> {
    const self: TriggerArea2D = this;
    return self.getSignal('bodyEntered');
  }

  get bodyExited(): ReadonlySignal<[body: TriggerBody]> {
    const self: TriggerArea2D = this;
    return self.getSignal('bodyExited');
  }
}
