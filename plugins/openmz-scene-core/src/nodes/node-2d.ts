import { defineNode } from './define-node';
import { Node } from './node';
import { Prop } from './props';

export class Node2D extends defineNode({
  type: 'Node2D',
  extends: Node,
  exports: {
    x: Prop.int({ default: 0, group: 'Transform', unit: 'px' }),
    y: Prop.int({ default: 0, group: 'Transform', unit: 'px' }),
    visible: Prop.bool({ default: true, group: 'Transform' }),
  },
}) {
  get worldX(): number {
    return this.#worldCoordinate('x');
  }

  get worldY(): number {
    return this.#worldCoordinate('y');
  }

  get worldVisible(): boolean {
    if (!this.visible) {
      return false;
    }
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial ancestors affect visibility.
      if (ancestor instanceof Node2D && !ancestor.visible) {
        return false;
      }
    }
    return true;
  }

  #worldCoordinate(axis: 'x' | 'y'): number {
    let position = this[axis];
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial ancestors contribute coordinates.
      if (ancestor instanceof Node2D) {
        position += ancestor[axis];
      }
    }
    return position;
  }
}
