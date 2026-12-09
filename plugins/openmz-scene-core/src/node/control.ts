import { Node } from './node.ts';
import { Prop } from '../script/props.ts';
import { defineSignal } from '../signal/signal.ts';
import type { ReadonlySignal } from '../signal/signal.ts';

export const CONTROL_MOUSE_FILTERS = ['stop', 'pass', 'ignore'] as const;
export type ControlMouseFilter = (typeof CONTROL_MOUSE_FILTERS)[number];

export interface ControlRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export class Control extends Node.make({
  type: 'Control',
  extends: Node,
  exports: {
    anchorLeft: Prop.number({ min: 0, max: 1, default: 0, group: 'Anchor', step: 0.05 }),
    anchorTop: Prop.number({ min: 0, max: 1, default: 0, group: 'Anchor', step: 0.05 }),
    anchorRight: Prop.number({ min: 0, max: 1, default: 0, group: 'Anchor', step: 0.05 }),
    anchorBottom: Prop.number({ min: 0, max: 1, default: 0, group: 'Anchor', step: 0.05 }),
    offsetLeft: Prop.number({ default: 0, group: 'Offset', unit: 'px' }),
    offsetTop: Prop.number({ default: 0, group: 'Offset', unit: 'px' }),
    offsetRight: Prop.number({ default: 0, group: 'Offset', unit: 'px' }),
    offsetBottom: Prop.number({ default: 0, group: 'Offset', unit: 'px' }),
    minWidth: Prop.number({ min: 0, default: 0, group: 'Layout', unit: 'px' }),
    minHeight: Prop.number({ min: 0, default: 0, group: 'Layout', unit: 'px' }),
    visible: Prop.bool({ default: true, group: 'Display' }),
    opacity: Prop.number({ min: 0, max: 255, default: 255, group: 'Display', widget: 'slider', step: 1 }),
    zIndex: Prop.int({ min: -4096, max: 4096, default: 0, group: 'Display' }),
    clipContent: Prop.bool({ default: false, group: 'Display' }),
    mouseFilter: Prop.enum(CONTROL_MOUSE_FILTERS, { default: 'stop', group: 'Input' }),
    focusable: Prop.bool({ default: false, group: 'Focus' }),
    focusUp: Prop.string({ default: '', group: 'Focus' }),
    focusDown: Prop.string({ default: '', group: 'Focus' }),
    focusLeft: Prop.string({ default: '', group: 'Focus' }),
    focusRight: Prop.string({ default: '', group: 'Focus' }),
  },
  signals: {
    resized: defineSignal<[]>({ description: 'Emitted after the control rect changes.' }),
    focusEntered: defineSignal<[]>({ description: 'Emitted when the control gains keyboard/gamepad focus.' }),
    focusExited: defineSignal<[]>({ description: 'Emitted when the control loses keyboard/gamepad focus.' }),
    mouseEntered: defineSignal<[]>({ description: 'Emitted when the pointer enters the control bounds.' }),
    mouseExited: defineSignal<[]>({ description: 'Emitted when the pointer leaves the control bounds.' }),
  },
  actions: {
    show: {
      params: [],
      description: 'Set visible to true.',
      invoke(target) {
        target.visible = true;
      },
    },
    hide: {
      params: [],
      description: 'Set visible to false.',
      invoke(target) {
        target.visible = false;
      },
    },
    toggleVisible: {
      params: [],
      description: 'Toggle visible between true and false.',
      invoke(target) {
        target.visible = !target.visible;
      },
    },
  },
}) {
  get resized(): ReadonlySignal<[]> {
    const self: Control = this;
    return self.getSignal('resized');
  }

  get focusEntered(): ReadonlySignal<[]> {
    const self: Control = this;
    return self.getSignal('focusEntered');
  }

  get focusExited(): ReadonlySignal<[]> {
    const self: Control = this;
    return self.getSignal('focusExited');
  }

  get mouseEntered(): ReadonlySignal<[]> {
    const self: Control = this;
    return self.getSignal('mouseEntered');
  }

  get mouseExited(): ReadonlySignal<[]> {
    const self: Control = this;
    return self.getSignal('mouseExited');
  }

  get worldVisible(): boolean {
    if (!this.visible) {
      return false;
    }
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only Control ancestors affect UI visibility.
      if (ancestor instanceof Control && !ancestor.visible) {
        return false;
      }
    }
    return true;
  }

  get worldOpacity(): number {
    let opacity = this.opacity;
    if (opacity === 0) {
      return 0;
    }
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only Control ancestors modulate UI opacity.
      if (ancestor instanceof Control) {
        const ancestorOpacity = ancestor.opacity;
        if (ancestorOpacity === 0) {
          return 0;
        }
        if (ancestorOpacity !== 255) {
          opacity *= ancestorOpacity / 255;
        }
      }
    }
    return opacity;
  }

  computeLocalRect(parentWidth: number, parentHeight: number): ControlRect {
    const x = this.anchorLeft * parentWidth + this.offsetLeft;
    const y = this.anchorTop * parentHeight + this.offsetTop;
    const right = this.anchorRight * parentWidth + this.offsetRight;
    const bottom = this.anchorBottom * parentHeight + this.offsetBottom;
    return {
      x,
      y,
      width: Math.max(this.minWidth, right - x),
      height: Math.max(this.minHeight, bottom - y),
    };
  }
}
