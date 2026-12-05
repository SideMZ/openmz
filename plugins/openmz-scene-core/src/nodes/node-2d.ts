import { defineNode } from './define-node';
import { Node } from './node';
import { Prop } from './props';

const node2DInstances = new WeakSet<Node>();

function isNode2D(node: Node): node is Node2D {
  return node2DInstances.has(node);
}

export class Node2D extends defineNode({
  type: 'Node2D',
  extends: Node,
  exports: {
    x: Prop.int({ default: 0, group: 'Transform', unit: 'px' }),
    y: Prop.int({ default: 0, group: 'Transform', unit: 'px' }),
    visible: Prop.bool({ default: true, group: 'Transform' }),
  },
}) {
  constructor(id: string) {
    super(id);
    node2DInstances.add(this);
  }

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
      if (isNode2D(ancestor) && !ancestor.visible) {
        return false;
      }
    }
    return true;
  }

  #worldCoordinate(axis: 'x' | 'y'): number {
    let position = this[axis];
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      if (isNode2D(ancestor)) {
        position += ancestor[axis];
      }
    }
    return position;
  }
}
