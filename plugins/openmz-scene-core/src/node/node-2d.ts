import { Node, VISIBILITY_ACTIONS } from './node.ts';
import { composeNodeTransform, createTransform2D } from './transform-2d.ts';
import type { Point2D, Transform2D } from './transform-2d.ts';
import { Prop } from '../script/props.ts';

export const NODE_2D_RENDER_LAYERS = ['inherit', 'below', 'same', 'above'] as const;
export type Node2DRenderLayer = (typeof NODE_2D_RENDER_LAYERS)[number];
export type ResolvedRenderLayer = Exclude<Node2DRenderLayer, 'inherit'>;

export class Node2D extends Node.make({
  type: 'Node2D',
  exports: {
    x: Prop.number({ default: 0, group: 'Transform', unit: 'px' }),
    y: Prop.number({ default: 0, group: 'Transform', unit: 'px' }),
    rotation: Prop.angle({ default: 0, group: 'Transform', unit: 'rad' }),
    scaleX: Prop.number({ default: 1, group: 'Transform', step: 0.1 }),
    scaleY: Prop.number({ default: 1, group: 'Transform', step: 0.1 }),
    visible: Prop.bool({ default: true, group: 'Transform' }),
    renderLayer: Prop.enum(NODE_2D_RENDER_LAYERS, { default: 'inherit', group: 'Ordering' }),
    zIndex: Prop.int({ min: -4096, max: 4096, default: 0, group: 'Ordering' }),
    zAsRelative: Prop.bool({ default: true, group: 'Ordering' }),
    ySort: Prop.bool({ default: false, group: 'Ordering' }),
  },
  actions: VISIBILITY_ACTIONS,
}) {
  #spatialChain(): Array<Node2D> {
    const chain: Array<Node2D> = [this];
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Logical groups preserve the nearest spatial ancestor.
      if (ancestor instanceof Node2D) {
        chain.push(ancestor);
      }
    }
    return chain;
  }

  get localTransform(): Transform2D {
    return composeNodeTransform(createTransform2D(), undefined, this);
  }

  get worldTransform(): Transform2D {
    const transform = createTransform2D();
    const chain = this.#spatialChain();
    for (let i = chain.length - 1; i >= 0; i--) {
      composeNodeTransform(transform, transform, chain[i]);
    }
    return transform;
  }

  get worldX(): number {
    return this.worldTransform.tx;
  }

  get worldY(): number {
    return this.worldTransform.ty;
  }

  toGlobal(point: Point2D): Point2D {
    const { a, b, c, d, tx, ty } = this.worldTransform;
    return { x: a * point.x + c * point.y + tx, y: b * point.x + d * point.y + ty };
  }

  toLocal(point: Point2D): Point2D {
    let { x, y } = point;
    const chain = this.#spatialChain();
    for (let i = chain.length - 1; i >= 0; i--) {
      const node = chain[i];
      const { rotation, scaleX, scaleY } = node;
      // A zero axis makes the entire transform singular, even when rotation obscures it in the product.
      if (scaleX === 0 || scaleY === 0) {
        throw new RangeError(`Cannot invert transform for "${this.id}": "${node.id}" has zero scale.`);
      }
      const dx = x - node.x;
      const dy = y - node.y;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      x = (cos * dx + sin * dy) / scaleX;
      y = (cos * dy - sin * dx) / scaleY;
    }
    return { x, y };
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

  get worldRenderLayer(): ResolvedRenderLayer {
    if (this.renderLayer !== 'inherit') {
      return this.renderLayer;
    }
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial ancestors define render layers.
      if (ancestor instanceof Node2D && ancestor.renderLayer !== 'inherit') {
        return ancestor.renderLayer;
      }
    }
    return 'same';
  }

  get worldZIndex(): number {
    let total = this.zIndex;
    if (!this.zAsRelative) {
      return total;
    }
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial ancestors contribute zIndex.
      if (ancestor instanceof Node2D) {
        total += ancestor.zIndex;
        if (!ancestor.zAsRelative) {
          break;
        }
      }
    }
    return total;
  }

  get worldYSort(): boolean {
    if (this.ySort) {
      return true;
    }
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial ancestors participate in Y-sorting.
      if (ancestor instanceof Node2D && ancestor.ySort) {
        return true;
      }
    }
    return false;
  }
}
