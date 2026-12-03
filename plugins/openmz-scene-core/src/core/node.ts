import { createSignal } from './singal';
import type { Signal } from './singal';

export type NodeProperties<Exports extends object> = {
  [Key in keyof Exports]?: string;
};

export abstract class Node {
  abstract readonly type: string;
  exports = {};
  readonly id: string;
  parent?: Node;
  children: Array<Node> = [];
  readonly childAdded: Signal<[child: Node]> = createSignal();
  readonly childRemoved: Signal<[child: Node]> = createSignal();
  private inTree = false;
  private ready = false;

  properties: NodeProperties<this['exports']> = {};

  constructor(id: string) {
    this.id = id;
  }

  addSibling(node: Node): void {
    const parent = this.parent;
    if (!parent) {
      throw new Error('A root node cannot have siblings.');
    }
    parent.insertChild(node, parent.children.indexOf(this) + 1);
  }

  addChild<T extends Node>(child: T): T {
    this.insertChild(child, this.children.length);
    return child;
  }

  private insertChild(child: Node, index: number): void {
    if (child.parent) {
      throw new Error('Remove the node from its parent before adding it.');
    }
    for (let ancestor: Node | undefined = this; ancestor; ancestor = ancestor.parent) {
      if (ancestor === child) {
        throw new Error('A node cannot be added below itself.');
      }
    }
    this.children.splice(index, 0, child);
    child.parent = this;
    child.enterTree();
    this.childAdded.emit(child);
  }

  removeChild(node: Node): void {
    const index = this.children.indexOf(node);
    if (index < 0) {
      return;
    }
    this.children.splice(index, 1);
    node.parent = undefined;
    node.exitTree();
    this.childRemoved.emit(node);
  }

  getChild(id: string): Node | undefined {
    return this.children.find((child) => child.id === id);
  }

  private enterTree(): void {
    if (this.inTree) {
      return;
    }
    this.inTree = true;
    this.onEnterTree?.();
    for (const child of this.children) {
      child.enterTree();
    }
    if (this.inTree && !this.ready) {
      this.ready = true;
      this.onReady?.();
    }
  }

  private exitTree(): void {
    if (!this.inTree) {
      return;
    }
    this.inTree = false;
    for (const child of this.children) {
      child.exitTree();
    }
    this.onExitTree?.();
  }

  onEnterTree?(): void;
  onReady?(): void;
  onExitTree?(): void;
}

export interface NodeConstructor {
  readonly type: string;
  new(): Node;
}
