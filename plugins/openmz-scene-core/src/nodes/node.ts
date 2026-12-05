import { defineNode } from './define-node';
import type { NodeExports } from './props';
import { createSignal } from './signal';

export interface NodeConstructor<T extends Node = Node, Exports extends NodeExports = NodeExports> {
  readonly prototype: T;
  readonly type: string;
  readonly exports: Exports;
  new (id: string): T;
}

const propertyEmitters = new WeakMap<Node, (property: string) => void>();

export function emitNodePropertyChanged(node: Node, property: string): void {
  propertyEmitters.get(node)?.(property);
}

function validateNodeId(id: string): string {
  if (typeof id !== 'string' || id.length === 0 || id.includes('/') || id === '.' || id === '..') {
    throw new TypeError('Node id must be a non-empty string without "/", "." or "..".');
  }
  return id;
}

function createChildEvent() {
  const { connect, emit } = createSignal<[child: Node]>();
  return { signal: Object.freeze({ connect }), emit };
}

function createPropertyEvent() {
  const { connect, emit } = createSignal<[property: string]>();
  return { signal: Object.freeze({ connect }), emit };
}

const readonlyChildren: ProxyHandler<Array<Node>> = {
  set: () => false,
  deleteProperty: () => false,
  defineProperty: () => false,
  setPrototypeOf: () => false,
  preventExtensions: () => false,
};

type TreeChange = { notify: () => void; sync: () => void };
let pendingChanges: Array<TreeChange> | undefined;

// Deliver nested edits to all subscribers in order before running lifecycle hooks.
function publishChange(change: TreeChange): void {
  if (pendingChanges) {
    pendingChanges.push(change);
    return;
  }
  const changes = [change];
  pendingChanges = changes;
  try {
    for (const entry of changes) {
      entry.notify();
    }
  } finally {
    pendingChanges = undefined;
    for (const entry of changes) {
      entry.sync();
    }
  }
}

export class Node {
  static readonly make = defineNode;
  static readonly type: string = 'Node';
  static readonly exports: Readonly<Record<never, never>> = Object.freeze({});
  readonly type: string;
  readonly id: string;

  #parent?: Node;
  #children: Array<Node> = [];
  #childrenView = new Proxy(this.#children, readonlyChildren);
  #added = createChildEvent();
  #removed = createChildEvent();
  #propertyChanged = createPropertyEvent();
  #activeRoot = false;
  #inTree = false;
  #ready = false;

  constructor(id: string) {
    this.type = new.target.type;
    this.id = validateNodeId(id);
    propertyEmitters.set(this, this.#propertyChanged.emit);
  }

  get parent(): Node | undefined {
    return this.#parent;
  }

  get children(): ReadonlyArray<Node> {
    return this.#childrenView;
  }

  get childAdded() {
    return this.#added.signal;
  }

  get childRemoved() {
    return this.#removed.signal;
  }

  get propertyChanged() {
    return this.#propertyChanged.signal;
  }

  /** Activate this root and its subtree; detaching a child never turns it into an active root. */
  activateTree(): void {
    this.#setRootActive(true);
  }

  deactivateTree(): void {
    this.#setRootActive(false);
  }

  #setRootActive(active: boolean): void {
    if (this.#parent) {
      throw new Error('Only a root node can activate or deactivate its tree.');
    }
    this.#activeRoot = active;
    this.#syncTree();
  }

  addSibling(node: Node): void {
    const parent = this.#parent;
    if (!parent) {
      throw new Error('A root node cannot have siblings.');
    }
    parent.#insertChild(node, parent.#children.indexOf(this) + 1);
  }

  addChild<T extends Node>(child: T): T {
    this.#insertChild(child, this.#children.length);
    return child;
  }

  #insertChild(child: Node, index: number): void {
    if (child.#parent) {
      throw new Error('Remove the node from its parent before adding it.');
    }
    if (child.#activeRoot) {
      throw new Error('Deactivate the root before adding it as a child.');
    }
    for (let ancestor: Node | undefined = this; ancestor; ancestor = ancestor.#parent) {
      if (ancestor === child) {
        throw new Error('A node cannot be added below itself.');
      }
    }
    if (this.getChild(child.id)) {
      throw new Error(`Duplicate sibling node id "${child.id}" under "${this.id}".`);
    }
    this.#children.splice(index, 0, child);
    child.#parent = this;
    publishChange({ notify: () => this.#added.emit(child), sync: () => child.#syncTree() });
  }

  removeChild(child: Node): void {
    if (child.#parent !== this) {
      return;
    }
    this.#children.splice(this.#children.indexOf(child), 1);
    child.#parent = undefined;
    publishChange({ notify: () => this.#removed.emit(child), sync: () => child.#syncTree() });
  }

  getChild(id: string): Node | undefined {
    return this.#children.find((child) => child.id === id);
  }

  getNode(path: string): Node | undefined {
    if (typeof path !== 'string' || path.length === 0) {
      return undefined;
    }
    let current: Node | undefined = this;
    for (const segment of path.split('/')) {
      if (!current || segment.length === 0) {
        return undefined;
      }
      if (segment === '.') {
        continue;
      }
      current = segment === '..' ? current.#parent : current.getChild(segment);
    }
    return current;
  }

  #syncTree(): void {
    const active = this.#parent ? this.#parent.#inTree : this.#activeRoot;
    if (this.#inTree === active) {
      return;
    }
    this.#inTree = active;
    if (active) {
      this.onEnterTree?.();
    }
    // A hook may remove itself or a sibling. Visit the other original children exactly once.
    for (const child of this.#children.slice()) {
      child.#syncTree();
    }
    if (this.#inTree !== active) {
      return;
    }
    if (!active) {
      this.onExitTree?.();
    } else if (!this.#ready) {
      this.#ready = true;
      this.onReady?.();
    }
  }

  onEnterTree?(): void;
  onReady?(): void;
  onExitTree?(): void;
}
