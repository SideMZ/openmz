import { Node, VISIBILITY_ACTIONS } from './node.ts';
import { Prop } from '../script/props.ts';

export const NODE_2D_RENDER_LAYERS = ['inherit', 'below', 'same', 'above'] as const;
export type Node2DRenderLayer = (typeof NODE_2D_RENDER_LAYERS)[number];
export type ResolvedRenderLayer = Exclude<Node2DRenderLayer, 'inherit'>;

export class Node2D extends Node.make({
  type: 'Node2D',
  exports: {
    x: Prop.int({ default: 0, group: 'Transform', unit: 'px' }),
    y: Prop.int({ default: 0, group: 'Transform', unit: 'px' }),
    visible: Prop.bool({ default: true, group: 'Transform' }),
    renderLayer: Prop.enum(NODE_2D_RENDER_LAYERS, { default: 'inherit', group: 'Ordering' }),
    zIndex: Prop.int({ min: -4096, max: 4096, default: 0, group: 'Ordering' }),
    zAsRelative: Prop.bool({ default: true, group: 'Ordering' }),
    ySort: Prop.bool({ default: false, group: 'Ordering' }),
  },
  actions: VISIBILITY_ACTIONS,
}) {
  get worldX(): number {
    let position = this.x;
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial ancestors contribute coordinates.
      if (ancestor instanceof Node2D) {
        position += ancestor.x;
      }
    }
    return position;
  }

  get worldY(): number {
    let position = this.y;
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial ancestors contribute coordinates.
      if (ancestor instanceof Node2D) {
        position += ancestor.y;
      }
    }
    return position;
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
