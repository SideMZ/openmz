import type { Node } from '../node/node.ts';
import { Node2D } from '../node/node-2d.ts';
import type { ResolvedRenderLayer } from '../node/node-2d.ts';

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

interface HostSpatialEntry extends WorldTransform {
  readonly node: Node2D;
  parent?: HostSpatialEntry;
  index: number;
  subtreeEnd: number;
  dirty: boolean;
  disconnectProp?: () => void;
}

interface HostNodeEntry {
  readonly node: Node;
  readonly disconnectAdded: () => void;
  readonly disconnectRemoved: () => void;
  epoch: number;
  spatial?: HostSpatialEntry;
}

interface HostConsumerSlot {
  dirtyAll: boolean;
  readonly dirtyEntries: Set<HostSpatialEntry>;
  bindNode(spatial: HostSpatialEntry): void;
  releaseNode(spatial: HostSpatialEntry): void;
  releaseAll(): void;
  matchesProperty(property: string): boolean;
}

const SPATIAL_PROPS = new Set<string>(['x', 'y', 'visible', 'renderLayer', 'zIndex', 'zAsRelative', 'ySort']);
const hostByRoot = new WeakMap<Node, SceneTree2DHost>();

/**
 * Shared spatial tree host for a root `Node`.
 * Maintains a single set of `childAdded`/`childRemoved`/`propertyChanged` listeners and computes
 * world transforms once per frame regardless of how many `SceneTree2D` consumers observe the tree.
 */
export class SceneTree2DHost {
  static forRoot(root: Node): SceneTree2DHost {
    let host = hostByRoot.get(root);
    if (!host) {
      host = new SceneTree2DHost(root);
      hostByRoot.set(root, host);
    }
    return host;
  }

  readonly #root: Node;
  readonly #entries = new Map<Node, HostNodeEntry>();
  readonly #transforms: Array<HostSpatialEntry> = [];
  readonly #consumers = new Set<HostConsumerSlot>();
  #epoch = 0;
  #treeChanged = true;
  #firstDirty = Infinity;
  #dirtyEnd = 0;

  private constructor(root: Node) {
    this.#root = root;
  }

  get transforms(): ReadonlyArray<HostSpatialEntry> {
    return this.#transforms;
  }

  attach(consumer: HostConsumerSlot): void {
    this.#consumers.add(consumer);
    for (const spatial of this.#transforms) {
      consumer.bindNode(spatial);
    }
    consumer.dirtyAll = true;
    consumer.dirtyEntries.clear();
  }

  detach(consumer: HostConsumerSlot): void {
    this.#consumers.delete(consumer);
    let releaseError: unknown;
    let hasError = false;
    try {
      consumer.releaseAll();
    } catch (error) {
      releaseError = error;
      hasError = true;
    }
    consumer.dirtyAll = false;
    consumer.dirtyEntries.clear();
    if (this.#consumers.size === 0) {
      this.#disposeEntries();
      if (hostByRoot.get(this.#root) === this) {
        hostByRoot.delete(this.#root);
      }
    }
    if (hasError) {
      throw releaseError;
    }
  }

  syncLayout(): void {
    if (this.#treeChanged) {
      this.#treeChanged = false;
      this.#epoch++;
      this.#transforms.length = 0;
      this.#firstDirty = Infinity;
      this.#dirtyEnd = 0;
      this.#visit(this.#root, undefined);
      this.#cleanupRemoved();
    }

    const start = this.#firstDirty;
    const end = this.#dirtyEnd;
    if (start >= end) {
      return;
    }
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
      if (i < changedEnd) {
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
        this.#markEntryDirtyForConsumers(transform);
      }
    }
  }

  #invalidate = (): void => {
    this.#treeChanged = true;
  };

  #markRangeDirty(start: number, end: number): void {
    this.#firstDirty = Math.min(this.#firstDirty, start);
    this.#dirtyEnd = Math.max(this.#dirtyEnd, end);
  }

  #markEntryDirtyForConsumers(spatial: HostSpatialEntry): void {
    for (const consumer of this.#consumers) {
      if (!consumer.dirtyAll) {
        consumer.dirtyEntries.add(spatial);
      }
    }
  }

  #markSubtreeDirtyForConsumer(spatial: HostSpatialEntry, consumer: HostConsumerSlot): void {
    if (consumer.dirtyAll) {
      return;
    }
    if (!this.#treeChanged) {
      for (let i = spatial.index; i < spatial.subtreeEnd; i++) {
        consumer.dirtyEntries.add(this.#transforms[i]);
      }
      return;
    }
    const visit = (node: Node): void => {
      const nodeEntry = this.#entries.get(node);
      if (nodeEntry?.spatial) {
        consumer.dirtyEntries.add(nodeEntry.spatial);
      }
      for (const child of node.children) {
        visit(child);
      }
    };
    visit(spatial.node);
  }

  #visit(node: Node, parent?: HostSpatialEntry): void {
    let entry = this.#entries.get(node);
    const isNewEntry = !entry;
    if (!entry) {
      entry = {
        node,
        disconnectAdded: node.childAdded.connect(this.#invalidate),
        disconnectRemoved: node.childRemoved.connect(this.#invalidate),
        epoch: this.#epoch,
      };
      this.#entries.set(node, entry);
    } else {
      entry.epoch = this.#epoch;
    }

    // oxlint-disable-next-line @nkzw/no-instanceof -- Logical groups inherit their nearest spatial ancestor.
    if (!(node instanceof Node2D)) {
      for (const child of node.children) {
        this.#visit(child, parent);
      }
      return;
    }

    const hadSpatial = entry.spatial !== undefined;
    const spatial: HostSpatialEntry = entry.spatial ?? {
      node,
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
    const parentChanged = hadSpatial && spatial.parent !== parent;
    const prevIndex = spatial.index;
    const nextIndex = this.#transforms.length;
    spatial.parent = parent;
    spatial.index = nextIndex;
    this.#transforms.push(spatial);

    if (!hadSpatial) {
      entry.spatial = spatial;
      for (const consumer of this.#consumers) {
        consumer.bindNode(spatial);
      }
      spatial.disconnectProp = node.propertyChanged.connect((property) => {
        if (SPATIAL_PROPS.has(property)) {
          spatial.dirty = true;
          this.#markRangeDirty(spatial.index, spatial.subtreeEnd);
          return;
        }
        for (const consumer of this.#consumers) {
          if (consumer.matchesProperty(property)) {
            this.#markSubtreeDirtyForConsumer(spatial, consumer);
          }
        }
      });
    }

    for (const child of node.children) {
      this.#visit(child, spatial);
    }
    spatial.subtreeEnd = this.#transforms.length;

    if (!hadSpatial || isNewEntry || parentChanged || spatial.dirty) {
      spatial.dirty = true;
      this.#markRangeDirty(spatial.index, spatial.subtreeEnd);
    } else if (prevIndex !== nextIndex) {
      spatial.treeOrder = nextIndex;
      this.#markEntryDirtyForConsumers(spatial);
    }
  }

  #cleanupRemoved(): void {
    const errors: Array<unknown> = [];
    for (const [node, entry] of this.#entries) {
      if (entry.epoch === this.#epoch) {
        continue;
      }
      this.#entries.delete(node);
      entry.disconnectAdded();
      entry.disconnectRemoved();
      if (entry.spatial) {
        entry.spatial.disconnectProp?.();
        for (const consumer of this.#consumers) {
          consumer.dirtyEntries.delete(entry.spatial);
          try {
            consumer.releaseNode(entry.spatial);
          } catch (error) {
            errors.push(error);
          }
        }
      }
    }
    if (errors.length === 1) {
      throw errors[0];
    }
    if (errors.length > 1) {
      throw new AggregateError(errors, 'Failed to release one or more removed SceneTree2D views.');
    }
  }

  #disposeEntries(): void {
    for (const entry of this.#entries.values()) {
      entry.disconnectAdded();
      entry.disconnectRemoved();
      entry.spatial?.disconnectProp?.();
    }
    this.#entries.clear();
    this.#transforms.length = 0;
    this.#treeChanged = true;
    this.#firstDirty = Infinity;
    this.#dirtyEnd = 0;
  }
}

/** Tracks world transforms for one consumer using the shared `SceneTree2DHost` for its root. */
export class SceneTree2D<T> {
  readonly #view: TreeView<T>;
  readonly #bindings = new Map<HostSpatialEntry, T>();
  readonly #slot: HostConsumerSlot;
  #host?: SceneTree2DHost;
  #root?: Node;

  constructor(view: TreeView<T>) {
    this.#view = view;
    this.#slot = {
      dirtyAll: false,
      dirtyEntries: new Set(),
      bindNode: (spatial) => {
        const bound = this.#view.bind(spatial.node);
        if (bound !== undefined) {
          this.#bindings.set(spatial, bound);
        }
      },
      releaseNode: (spatial) => {
        const bound = this.#bindings.get(spatial);
        if (bound !== undefined) {
          this.#bindings.delete(spatial);
          this.#view.release(bound);
        }
      },
      releaseAll: () => {
        const errors: Array<unknown> = [];
        for (const value of this.#bindings.values()) {
          try {
            this.#view.release(value);
          } catch (error) {
            errors.push(error);
          }
        }
        this.#bindings.clear();
        if (errors.length === 1) {
          throw errors[0];
        }
        if (errors.length > 1) {
          throw new AggregateError(errors, 'Failed to release one or more SceneTree2D views.');
        }
      },
      matchesProperty: (property) => this.#view.properties?.has(property) ?? false,
    };
  }

  forEach(visitor: (value: T) => void): void {
    if (!this.#host) {
      return;
    }
    for (const spatial of this.#host.transforms) {
      const value = this.#bindings.get(spatial);
      if (value !== undefined) {
        visitor(value);
      }
    }
  }

  sync(root: Node, refreshAll = false): void {
    let host = this.#host;
    if (this.#root !== root || !host) {
      if (host) {
        host.detach(this.#slot);
      }
      this.#root = root;
      host = SceneTree2DHost.forRoot(root);
      this.#host = host;
      host.attach(this.#slot);
    }
    host.syncLayout();

    const dirtyAll = this.#slot.dirtyAll;
    const dirtyEntries = this.#slot.dirtyEntries;
    this.#slot.dirtyAll = false;

    if (refreshAll || dirtyAll) {
      const changedEntries = !dirtyAll && dirtyEntries.size > 0 ? new Set(dirtyEntries) : undefined;
      dirtyEntries.clear();
      for (const spatial of host.transforms) {
        const value = this.#bindings.get(spatial);
        if (value === undefined) {
          continue;
        }
        const changed = dirtyAll || (changedEntries?.has(spatial) ?? false);
        this.#view.update(value, spatial, changed);
      }
      return;
    }

    if (dirtyEntries.size === 0) {
      return;
    }

    if (dirtyEntries.size === 1) {
      const [spatial] = dirtyEntries;
      dirtyEntries.clear();
      const value = this.#bindings.get(spatial);
      if (value !== undefined) {
        this.#view.update(value, spatial, true);
      }
      return;
    }

    const pending = [...dirtyEntries];
    dirtyEntries.clear();
    pending.sort((a, b) => a.index - b.index);
    for (const spatial of pending) {
      const value = this.#bindings.get(spatial);
      if (value !== undefined) {
        this.#view.update(value, spatial, true);
      }
    }
  }

  clear(): void {
    const host = this.#host;
    this.#host = undefined;
    this.#root = undefined;
    if (host) {
      host.detach(this.#slot);
    }
  }
}
