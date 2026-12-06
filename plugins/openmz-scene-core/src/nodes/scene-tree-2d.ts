import type { Node } from './node';
import { Node2D } from './node-2d';
import type { ResolvedRenderLayer } from './node-2d';

export interface WorldTransform {
  worldX: number;
  worldY: number;
  worldVisible: boolean;
  worldRenderLayer: ResolvedRenderLayer;
  worldZIndex: number;
  worldYSort: boolean;
  sortWorldY: number | undefined;
  treeOrder: number;
}

interface TreeView<T> {
  bind(node: Node2D): T | undefined;
  release(value: T): void;
  update(value: T, transform: Readonly<WorldTransform>, changed: boolean): void;
  properties?: ReadonlySet<string>;
}

interface Transform<T> extends WorldTransform {
  node: Node2D;
  value?: T;
  parent?: Transform<T>;
  index: number;
  subtreeEnd: number;
  dirty: boolean;
  disconnect?: () => void;
}

interface Binding<T> {
  disconnectAdded: () => void;
  disconnectRemoved: () => void;
  value?: T;
  transform?: Transform<T>;
}

/** Tracks world transforms for one consumer and the spatial ancestors of its bound nodes. */
export class SceneTree2D<T> {
  readonly #view: TreeView<T>;
  readonly #bindings = new Map<Node, Binding<T>>();
  readonly #transforms: Array<Transform<T>> = [];
  #root?: Node;
  #treeChanged = true;
  #firstDirty = Infinity;
  #dirtyEnd = 0;

  constructor(view: TreeView<T>) {
    this.#view = view;
  }

  forEach(visitor: (value: T) => void): void {
    for (const { value } of this.#transforms) {
      if (value !== undefined) {
        visitor(value);
      }
    }
  }

  sync(root: Node, refreshAll = false): void {
    if (this.#root !== root) {
      if (this.#root) {
        this.clear();
      }
      this.#root = root;
    }
    if (this.#treeChanged) {
      this.#treeChanged = false;
      const removed = new Map(this.#bindings);
      this.#transforms.length = 0;
      this.#visit(root, removed);
      this.#release(removed);
      this.#firstDirty = 0;
      this.#dirtyEnd = this.#transforms.length;
    }
    const start = refreshAll ? 0 : this.#firstDirty;
    const end = refreshAll ? this.#transforms.length : this.#dirtyEnd;
    this.#firstDirty = Infinity;
    this.#dirtyEnd = 0;
    // Each subtree occupies one contiguous range in preorder.
    let changedEnd = 0;
    for (let i = start; i < end; i++) {
      const transform = this.#transforms[i];
      if (transform.dirty) {
        changedEnd = Math.max(changedEnd, transform.subtreeEnd);
        transform.dirty = false;
      }
      const changed = i < changedEnd;
      if (changed) {
        const { node, parent } = transform;
        transform.worldX = (parent?.worldX ?? 0) + node.x;
        transform.worldY = (parent?.worldY ?? 0) + node.y;
        transform.worldVisible = (parent?.worldVisible ?? true) && node.visible;
        transform.worldRenderLayer =
          node.renderLayer === 'inherit' ? (parent?.worldRenderLayer ?? 'same') : node.renderLayer;
        transform.worldZIndex = node.zAsRelative ? (parent?.worldZIndex ?? 0) + node.zIndex : node.zIndex;
        if (parent?.node.ySort) {
          transform.sortWorldY = transform.worldY;
        } else if (parent?.sortWorldY !== undefined) {
          transform.sortWorldY = parent.sortWorldY;
        } else if (node.ySort) {
          transform.sortWorldY = transform.worldY;
        } else {
          transform.sortWorldY = undefined;
        }
        transform.worldYSort = transform.sortWorldY !== undefined;
        transform.treeOrder = i;
      }
      if ((changed || refreshAll) && transform.value !== undefined) {
        this.#view.update(transform.value, transform, changed);
      }
    }
  }

  #invalidate = (): void => {
    this.#treeChanged = true;
  };

  #visit(node: Node, removed: Map<Node, Binding<T>>, parent?: Transform<T>): void {
    removed.delete(node);
    let binding = this.#bindings.get(node);
    if (!binding) {
      binding = {
        disconnectAdded: node.childAdded.connect(this.#invalidate),
        disconnectRemoved: node.childRemoved.connect(this.#invalidate),
      };
      this.#bindings.set(node, binding);
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial nodes can bind a 2D view.
      if (node instanceof Node2D) {
        binding.value = this.#view.bind(node);
      }
    }
    // oxlint-disable-next-line @nkzw/no-instanceof -- Logical groups inherit their nearest spatial ancestor.
    if (!(node instanceof Node2D)) {
      for (const child of node.children) {
        this.#visit(child, removed, parent);
      }
      return;
    }
    const transform: Transform<T> = binding.transform ?? {
      node,
      value: binding.value,
      worldX: 0,
      worldY: 0,
      worldVisible: true,
      worldRenderLayer: 'same',
      worldZIndex: 0,
      worldYSort: false,
      sortWorldY: undefined,
      treeOrder: 0,
      index: 0,
      subtreeEnd: 0,
      dirty: true,
    };
    transform.parent = parent;
    transform.index = this.#transforms.length;
    transform.dirty = true;
    this.#transforms.push(transform);
    for (const child of node.children) {
      this.#visit(child, removed, transform);
    }
    transform.subtreeEnd = this.#transforms.length;
    if (transform.value === undefined && transform.subtreeEnd === transform.index + 1) {
      this.#transforms.pop();
      transform.disconnect?.();
      binding.transform = undefined;
      return;
    }
    binding.transform = transform;
    transform.disconnect ??= node.propertyChanged.connect((property) => {
      if (
        property === 'x' ||
        property === 'y' ||
        property === 'visible' ||
        property === 'renderLayer' ||
        property === 'zIndex' ||
        property === 'zAsRelative' ||
        property === 'ySort' ||
        this.#view.properties?.has(property)
      ) {
        transform.dirty = true;
        this.#firstDirty = Math.min(this.#firstDirty, transform.index);
        this.#dirtyEnd = Math.max(this.#dirtyEnd, transform.subtreeEnd);
      }
    });
  }

  #release(nodes: Map<Node, Binding<T>>): void {
    const errors: Array<unknown> = [];
    for (const [node, binding] of nodes) {
      this.#bindings.delete(node);
      binding.disconnectAdded();
      binding.disconnectRemoved();
      binding.transform?.disconnect?.();
      if (binding.value !== undefined) {
        try {
          this.#view.release(binding.value);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, 'Failed to release scene tree bindings.');
    }
  }

  clear(): void {
    this.#root = undefined;
    this.#transforms.length = 0;
    this.#treeChanged = true;
    this.#firstDirty = Infinity;
    this.#dirtyEnd = 0;
    this.#release(this.#bindings);
  }
}
