import { addNodeInternalObserver, getNodeChildrenInternal, removeNodeInternalObserver } from '../node/node.ts';
import type { Node, NodeInternalObserver } from '../node/node.ts';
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
  trackOrder?: boolean;
}

interface HostSpatialEntry extends WorldTransform {
  readonly node: Node2D;
  parent?: HostSpatialEntry;
  index: number;
  subtreeEnd: number;
}

interface HostNodeEntry {
  readonly node: Node;
  epoch: number;
  spatial?: HostSpatialEntry;
}

interface HostConsumerSlot {
  readonly trackOrder: boolean;
  dirtyAll: boolean;
  dirtyEntries: Set<HostSpatialEntry>;
  dirtySubtrees: Set<HostSpatialEntry>;
  markDirty(spatial: HostSpatialEntry): void;
  bindNode(spatial: HostSpatialEntry): void;
  releaseNode(spatial: HostSpatialEntry): void;
  releaseAll(): void;
  matchesProperty(property: string): boolean;
}

function compareSpatialIndex(a: HostSpatialEntry, b: HostSpatialEntry): number {
  return a.index - b.index;
}

function drainSortedSpatials(source: Set<HostSpatialEntry>, target: Array<HostSpatialEntry>): Array<HostSpatialEntry> {
  target.length = 0;
  for (const entry of source) {
    target.push(entry);
  }
  source.clear();
  target.sort(compareSpatialIndex);
  return target;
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
  readonly #observer: NodeInternalObserver;
  #epoch = 0;
  #layoutRevision = 0;
  #treeChanged = true;
  #changedRootChild?: Node;
  readonly #dirtySubtrees = new Set<HostSpatialEntry>();
  #scratchSubtrees: Array<HostSpatialEntry> = [];

  private constructor(root: Node) {
    this.#root = root;
    this.#observer = {
      onChildrenChanged: (node, child) => {
        if (node === this.#root) {
          this.#changedRootChild = this.#treeChanged ? undefined : child;
        } else {
          this.#changedRootChild = undefined;
        }
        this.#treeChanged = true;
      },
      onPropertyChanged: (node, property) => {
        const spatial = this.#entries.get(node)?.spatial;
        if (!spatial) {
          return;
        }
        if (SPATIAL_PROPS.has(property)) {
          this.#dirtySubtrees.add(spatial);
          return;
        }
        for (const consumer of this.#consumers) {
          if (!consumer.dirtyAll && consumer.matchesProperty(property)) {
            consumer.dirtySubtrees.add(spatial);
          }
        }
      },
    };
  }

  get transforms(): ReadonlyArray<HostSpatialEntry> {
    return this.#transforms;
  }

  get layoutRevision(): number {
    return this.#layoutRevision;
  }

  attach(consumer: HostConsumerSlot): void {
    this.#consumers.add(consumer);
    for (const spatial of this.#transforms) {
      consumer.bindNode(spatial);
    }
    consumer.dirtyAll = true;
    consumer.dirtyEntries.clear();
    consumer.dirtySubtrees.clear();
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
    consumer.dirtySubtrees.clear();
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
      const child = this.#changedRootChild;
      this.#changedRootChild = undefined;
      if (!child || !this.#syncTail(child)) {
        this.#epoch++;
        this.#transforms.length = 0;
        this.#visit(this.#root, undefined);
        this.#cleanupRemoved();
        this.#layoutRevision++;
      }
    }

    if (this.#dirtySubtrees.size === 1) {
      const [single] = this.#dirtySubtrees;
      this.#dirtySubtrees.clear();
      this.#updateSpatialRange(single.index, single.subtreeEnd);
    } else if (this.#dirtySubtrees.size > 1) {
      const pending = drainSortedSpatials(this.#dirtySubtrees, this.#scratchSubtrees);
      this.#scratchSubtrees = [];
      try {
        // Preorder ranges are either disjoint or nested. An updated ancestor covers its descendants.
        let updatedEnd = 0;
        for (let i = 0; i < pending.length; i++) {
          const { index, subtreeEnd } = pending[i];
          if (index < updatedEnd) {
            continue;
          }
          updatedEnd = subtreeEnd;
          this.#updateSpatialRange(index, subtreeEnd);
        }
      } finally {
        pending.length = 0;
        this.#scratchSubtrees = pending;
      }
    }

    for (const consumer of this.#consumers) {
      if (consumer.dirtySubtrees.size === 0) {
        continue;
      }
      if (consumer.dirtyAll) {
        consumer.dirtySubtrees.clear();
        continue;
      }
      const transforms = this.#transforms;
      if (consumer.dirtySubtrees.size === 1) {
        const [single] = consumer.dirtySubtrees;
        consumer.dirtySubtrees.clear();
        for (let i = single.index; i < single.subtreeEnd; i++) {
          consumer.markDirty(transforms[i]);
        }
        continue;
      }
      const pending = drainSortedSpatials(consumer.dirtySubtrees, this.#scratchSubtrees);
      this.#scratchSubtrees = [];
      try {
        let updatedEnd = 0;
        for (let i = 0; i < pending.length; i++) {
          const { index, subtreeEnd } = pending[i];
          if (index < updatedEnd) {
            continue;
          }
          updatedEnd = subtreeEnd;
          for (let j = index; j < subtreeEnd; j++) {
            consumer.markDirty(transforms[j]);
          }
        }
      } finally {
        pending.length = 0;
        this.#scratchSubtrees = pending;
      }
    }
  }

  #updateSpatialRange(start: number, end: number): void {
    const transforms = this.#transforms;
    for (let i = start; i < end; i++) {
      const transform = transforms[i];
      const { node, parent } = transform;
      const renderLayer = node.renderLayer;
      transform.worldX = (parent?.worldX ?? 0) + node.x;
      transform.worldY = (parent?.worldY ?? 0) + node.y;
      transform.worldVisible = (parent?.worldVisible ?? true) && node.visible;
      transform.worldRenderLayer = renderLayer === 'inherit' ? (parent?.worldRenderLayer ?? 'same') : renderLayer;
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

  #invalidate(): void {
    this.#changedRootChild = undefined;
    this.#treeChanged = true;
  }

  #syncTail(child: Node): boolean {
    const entry = this.#entries.get(child);
    const rootSpatial = this.#entries.get(this.#root)?.spatial;
    const children = getNodeChildrenInternal(this.#root);
    const lastIndex = children.length - 1;
    let removedEntry: HostNodeEntry | undefined;
    if (!entry && child.parent === this.#root && children[lastIndex] === child) {
      this.#visit(child, rootSpatial);
    } else if (
      entry?.spatial &&
      !child.parent &&
      getNodeChildrenInternal(child).length === 0 &&
      entry.spatial.index === this.#transforms.length - 1
    ) {
      this.#transforms.pop();
      entry.epoch = -1;
      removedEntry = entry;
    } else {
      return false;
    }
    if (rootSpatial) {
      rootSpatial.subtreeEnd = this.#transforms.length;
    }
    if (removedEntry) {
      this.#cleanupRemoved([removedEntry]);
    }
    return true;
  }

  #markEntryDirtyForConsumers(spatial: HostSpatialEntry): void {
    for (const consumer of this.#consumers) {
      consumer.markDirty(spatial);
    }
  }

  #markOrderDirtyForConsumers(spatial: HostSpatialEntry): void {
    for (const consumer of this.#consumers) {
      if (consumer.trackOrder) {
        consumer.markDirty(spatial);
      }
    }
  }

  #visit(node: Node, parent?: HostSpatialEntry): void {
    let entry = this.#entries.get(node);
    if (!entry) {
      addNodeInternalObserver(node, this.#observer);
      entry = {
        node,
        epoch: this.#epoch,
      };
      this.#entries.set(node, entry);
    } else {
      entry.epoch = this.#epoch;
    }

    // oxlint-disable-next-line @nkzw/no-instanceof -- Logical groups inherit their nearest spatial ancestor.
    if (!(node instanceof Node2D)) {
      for (const child of getNodeChildrenInternal(node)) {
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
    }

    for (const child of getNodeChildrenInternal(node)) {
      this.#visit(child, spatial);
    }
    spatial.subtreeEnd = this.#transforms.length;

    if (!hadSpatial || parentChanged) {
      this.#dirtySubtrees.add(spatial);
    } else if (prevIndex !== nextIndex) {
      spatial.treeOrder = nextIndex;
      this.#markOrderDirtyForConsumers(spatial);
    }
  }

  #cleanupRemoved(entries: Iterable<HostNodeEntry> = this.#entries.values()): void {
    let errors: Array<unknown> | undefined;
    for (const entry of entries) {
      if (entry.epoch === this.#epoch) {
        continue;
      }
      this.#entries.delete(entry.node);
      removeNodeInternalObserver(entry.node, this.#observer);
      if (entry.spatial) {
        this.#dirtySubtrees.delete(entry.spatial);
        for (const consumer of this.#consumers) {
          consumer.dirtyEntries.delete(entry.spatial);
          consumer.dirtySubtrees.delete(entry.spatial);
          try {
            consumer.releaseNode(entry.spatial);
          } catch (error) {
            (errors ??= []).push(error);
          }
        }
      }
    }
    if (errors) {
      if (errors.length === 1) {
        throw errors[0];
      }
      throw new AggregateError(errors, 'Failed to release one or more removed SceneTree2D views.');
    }
  }

  #disposeEntries(): void {
    for (const entry of this.#entries.values()) {
      removeNodeInternalObserver(entry.node, this.#observer);
    }
    this.#entries.clear();
    this.#transforms.length = 0;
    this.#layoutRevision++;
    this.#invalidate();
    this.#dirtySubtrees.clear();
  }
}

/** Tracks world transforms for one consumer using the shared `SceneTree2DHost` for its root. */
export class SceneTree2D<T> {
  readonly #view: TreeView<T>;
  readonly #bindings = new Map<HostSpatialEntry, T>();
  readonly #boundSpatials: Array<HostSpatialEntry> = [];
  readonly #boundValues: Array<T> = [];
  readonly #slot: HostConsumerSlot;
  #swapDirtyEntries = new Set<HostSpatialEntry>();
  #scratchDirtyEntries: Array<HostSpatialEntry> = [];
  #host?: SceneTree2DHost;
  #bindFailure?: { error: unknown };
  #root?: Node;
  #orderedRevision = -1;
  #bindingsDirty = true;

  constructor(view: TreeView<T>) {
    this.#view = view;
    this.#slot = {
      trackOrder: view.trackOrder ?? true,
      dirtyAll: false,
      dirtyEntries: new Set(),
      dirtySubtrees: new Set(),
      markDirty: (spatial) => {
        if (!this.#slot.dirtyAll && this.#bindings.has(spatial)) {
          this.#slot.dirtyEntries.add(spatial);
        }
      },
      bindNode: (spatial) => {
        if (this.#bindFailure) {
          return;
        }
        try {
          const bound = this.#view.bind(spatial.node);
          if (bound !== undefined) {
            this.#bindings.set(spatial, bound);
            this.#bindingsDirty = true;
          }
        } catch (error) {
          // Other consumers still need the host to finish visiting the tree.
          this.#bindFailure = { error };
        }
      },
      releaseNode: (spatial) => {
        const bound = this.#bindings.get(spatial);
        if (bound !== undefined) {
          this.#bindings.delete(spatial);
          this.#bindingsDirty = true;
          this.#view.release(bound);
        }
      },
      releaseAll: () => {
        this.#bindFailure = undefined;
        let errors: Array<unknown> | undefined;
        for (const value of this.#bindings.values()) {
          try {
            this.#view.release(value);
          } catch (error) {
            (errors ??= []).push(error);
          }
        }
        this.#bindings.clear();
        this.#boundSpatials.length = 0;
        this.#boundValues.length = 0;
        this.#bindingsDirty = true;
        this.#orderedRevision = -1;
        if (errors) {
          if (errors.length === 1) {
            throw errors[0];
          }
          throw new AggregateError(errors, 'Failed to release one or more SceneTree2D views.');
        }
      },
      matchesProperty: (property) => this.#view.properties?.has(property) ?? false,
    };
  }

  #syncOrderedBindings(host: SceneTree2DHost): void {
    if (!this.#bindingsDirty && this.#orderedRevision === host.layoutRevision) {
      return;
    }
    this.#orderedRevision = host.layoutRevision;
    this.#bindingsDirty = false;
    this.#boundSpatials.length = 0;
    this.#boundValues.length = 0;
    if (this.#bindings.size === 0) {
      return;
    }
    for (const spatial of host.transforms) {
      const value = this.#bindings.get(spatial);
      if (value !== undefined) {
        this.#boundSpatials.push(spatial);
        this.#boundValues.push(value);
      }
    }
  }

  forEach(visitor: (value: T) => void): void {
    if (!this.#host) {
      return;
    }
    this.#syncOrderedBindings(this.#host);
    for (let i = 0; i < this.#boundValues.length; i++) {
      visitor(this.#boundValues[i]);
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
    if (this.#bindFailure) {
      const { error } = this.#bindFailure;
      this.clear();
      throw error;
    }

    const dirtyAll = this.#slot.dirtyAll;
    const dirtyEntries = this.#slot.dirtyEntries;
    this.#slot.dirtyAll = false;

    if (refreshAll || dirtyAll) {
      this.#syncOrderedBindings(host);
      const spatials = this.#boundSpatials;
      const values = this.#boundValues;
      if (!dirtyAll && dirtyEntries.size > 0) {
        const changedEntries = dirtyEntries;
        this.#slot.dirtyEntries = this.#swapDirtyEntries;
        this.#swapDirtyEntries = changedEntries;
        try {
          for (let i = 0; i < spatials.length; i++) {
            const spatial = spatials[i];
            this.#view.update(values[i], spatial, changedEntries.has(spatial));
          }
        } finally {
          changedEntries.clear();
        }
      } else {
        dirtyEntries.clear();
        for (let i = 0; i < spatials.length; i++) {
          this.#view.update(values[i], spatials[i], dirtyAll);
        }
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

    const pending = drainSortedSpatials(dirtyEntries, this.#scratchDirtyEntries);
    this.#scratchDirtyEntries = [];
    try {
      for (let i = 0; i < pending.length; i++) {
        const spatial = pending[i];
        const value = this.#bindings.get(spatial);
        if (value !== undefined) {
          this.#view.update(value, spatial, true);
        }
      }
    } finally {
      pending.length = 0;
      this.#scratchDirtyEntries = pending;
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
