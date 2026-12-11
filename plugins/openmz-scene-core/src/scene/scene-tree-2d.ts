import { addNodeInternalObserver, getNodeChildrenInternal, removeNodeInternalObserver } from '../node/node.ts';
import type { Node, NodeInternalObserver } from '../node/node.ts';
import { Node2D } from '../node/node-2d.ts';
import type { ResolvedRenderLayer } from '../node/node-2d.ts';
import { composeNodeTransform, createTransform2D } from '../node/transform-2d.ts';
import type { Transform2D } from '../node/transform-2d.ts';

export interface WorldTransform {
  /** Maps this node's local coordinates into the world of its entire scene. */
  readonly worldTransform: Transform2D;
  worldX: number;
  worldY: number;
  worldVisible: boolean;
  worldRenderLayer: ResolvedRenderLayer;
  worldZIndex: number;
  worldYSort: boolean;
  sortWorldY: number | undefined;
  /** Preorder index among spatial nodes in the observed subtree. */
  treeOrder: number;
}

interface TreeView<T> {
  bind(node: Node2D): T | undefined;
  release(value: T): void;
  update(value: T, transform: Readonly<WorldTransform>, changed: boolean): void;
  properties?: ReadonlySet<string>;
  /** Changes to these properties also affect bindings on descendant nodes. */
  subtreeProperties?: ReadonlySet<string>;
  trackOrder?: boolean;
  /** Receive updates for renderLayer, zIndex, zAsRelative and ySort changes. */
  trackRenderOrder?: boolean;
}

interface HostSpatialEntry extends WorldTransform {
  readonly node: Node2D;
  readonly worldTransform: ReturnType<typeof createTransform2D>;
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
  readonly trackRenderOrder: boolean;
  dirtyAll: boolean;
  dirtyEntries: Set<HostSpatialEntry>;
  markDirty(spatial: HostSpatialEntry): void;
  bindNode(spatial: HostSpatialEntry): void;
  releaseNode(spatial: HostSpatialEntry): void;
  releaseAll(): void;
  readonly properties?: ReadonlySet<string>;
  readonly subtree?: { properties: ReadonlySet<string>; pending: Set<HostSpatialEntry> };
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

function drainSubtreeRoots(source: Set<HostSpatialEntry>, scratch: Array<HostSpatialEntry>): Array<HostSpatialEntry> {
  const sorted = drainSortedSpatials(source, scratch);
  // Preorder ranges are either disjoint or nested.
  let end = 0;
  let count = 0;
  for (const entry of sorted) {
    if (entry.index >= end) {
      sorted[count++] = entry;
      end = entry.subtreeEnd;
    }
  }
  sorted.length = count;
  return sorted;
}

function createSpatialEntry(node: Node2D, parent?: HostSpatialEntry, index = 0): HostSpatialEntry {
  return {
    node,
    parent,
    worldTransform: createTransform2D(),
    worldX: 0,
    worldY: 0,
    worldVisible: true,
    worldRenderLayer: 'same',
    worldZIndex: 0,
    worldYSort: false,
    sortWorldY: undefined,
    treeOrder: index,
    index,
    subtreeEnd: 0,
  };
}

function updateWorldState(
  entry: HostSpatialEntry,
  parent: HostSpatialEntry | undefined,
  spatialChanged: boolean,
): void {
  const { node } = entry;
  if (spatialChanged) {
    composeNodeTransform(entry.worldTransform, parent?.worldTransform, node);
    entry.worldX = entry.worldTransform.tx;
    entry.worldY = entry.worldTransform.ty;
    entry.worldVisible = (parent?.worldVisible ?? true) && node.visible;
  }
  const renderLayer = node.renderLayer;
  entry.worldRenderLayer = renderLayer === 'inherit' ? (parent?.worldRenderLayer ?? 'same') : renderLayer;
  entry.worldZIndex = node.zAsRelative ? (parent?.worldZIndex ?? 0) + node.zIndex : node.zIndex;
  entry.sortWorldY = parent?.node.ySort
    ? entry.worldY
    : (parent?.sortWorldY ?? (node.ySort ? entry.worldY : undefined));
  entry.worldYSort = entry.sortWorldY !== undefined;
}

const SPATIAL_PROPS = new Set(['x', 'y', 'rotation', 'scaleX', 'scaleY', 'visible']);
const RENDER_ORDER_PROPS = new Set(['renderLayer', 'zIndex', 'zAsRelative', 'ySort']);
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
  readonly #ancestors: Array<Node> = [];
  readonly #ancestorSpatials: Array<HostSpatialEntry> = [];
  #ancestorPathChanged = true;
  #ancestorSpatialChanged = false;
  #ancestorOrderChanged = false;
  readonly #ancestorObserver: NodeInternalObserver = {
    onChildrenChanged: (_node, child) => {
      if (child === this.#root || this.#ancestors.includes(child)) {
        this.#ancestorPathChanged = true;
      }
    },
    onPropertyChanged: (node, property) => {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Logical parents cannot change the inherited spatial state.
      if (!(node instanceof Node2D)) {
        return;
      }
      if (SPATIAL_PROPS.has(property)) {
        this.#ancestorSpatialChanged = true;
      } else if (RENDER_ORDER_PROPS.has(property)) {
        this.#ancestorOrderChanged = true;
      }
    },
  };
  #epoch = 0;
  #layoutRevision = 0;
  #treeChanged = true;
  #pendingChange?: { readonly parent: Node; readonly removed: boolean; readonly children: Array<Node> };
  readonly #dirtyRenderOrder = new Set<HostSpatialEntry>();
  #dirtySubtrees = new Set<HostSpatialEntry>();
  #scratchSubtrees: Array<HostSpatialEntry> = [];
  #propertyConsumerCount = 0;

  private constructor(root: Node) {
    this.#root = root;
    this.#observer = {
      onChildrenChanged: (node, child) => {
        const removed = child.parent !== node;
        if (!this.#treeChanged) {
          this.#pendingChange = { parent: node, removed, children: [child] };
        } else if (this.#pendingChange?.parent === node && this.#pendingChange.removed === removed) {
          this.#pendingChange.children.push(child);
        } else {
          this.#pendingChange = undefined;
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
        if (RENDER_ORDER_PROPS.has(property)) {
          this.#dirtyRenderOrder.add(spatial);
          return;
        }
        if (this.#propertyConsumerCount === 0) {
          return;
        }
        for (const consumer of this.#consumers) {
          if (consumer.dirtyAll) {
            continue;
          }
          if (consumer.subtree?.properties.has(property)) {
            consumer.subtree.pending.add(spatial);
          } else if (consumer.properties?.has(property)) {
            consumer.markDirty(spatial);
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
    if (!this.#consumers.has(consumer)) {
      this.#consumers.add(consumer);
      if (consumer.properties || consumer.subtree) {
        this.#propertyConsumerCount++;
      }
    }
    for (const spatial of this.#transforms) {
      consumer.bindNode(spatial);
    }
    consumer.dirtyAll = true;
    consumer.dirtyEntries.clear();
  }

  detach(consumer: HostConsumerSlot): void {
    if (this.#consumers.delete(consumer) && (consumer.properties || consumer.subtree)) {
      this.#propertyConsumerCount--;
    }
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
    consumer.subtree?.pending.clear();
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
      const change = this.#pendingChange;
      this.#pendingChange = undefined;
      if (!change || !this.#syncIncremental(change.parent, change.children, change.removed)) {
        this.#epoch++;
        this.#transforms.length = 0;
        this.#visit(this.#root, undefined);
        this.#cleanupRemoved();
        this.#layoutRevision++;
      }
    }

    this.#syncAncestors();
    if (this.#dirtyRenderOrder.size === 0) {
      if (this.#dirtySubtrees.size > 0) {
        this.#drainDirtySubtrees(this.#dirtySubtrees, false);
      }
      return;
    }
    if (this.#dirtySubtrees.size === 0) {
      this.#drainDirtySubtrees(this.#dirtyRenderOrder, true);
      return;
    }
    // Visit the union once. Spatial changes also notify consumers that ignore ordering.
    const spatialChanges = this.#dirtySubtrees;
    this.#dirtySubtrees = new Set();
    for (const entry of spatialChanges) {
      this.#dirtyRenderOrder.add(entry);
    }
    this.#drainDirtySubtrees(this.#dirtyRenderOrder, true, spatialChanges);
  }

  #clearAncestors(): void {
    for (const ancestor of this.#ancestors) {
      removeNodeInternalObserver(ancestor, this.#ancestorObserver);
    }
    this.#ancestors.length = 0;
    this.#ancestorSpatials.length = 0;
    this.#ancestorPathChanged = true;
  }

  #syncAncestors(): void {
    // Attaching the old scene root only notifies its new parent, which we do not observe yet.
    if (this.#ancestorPathChanged || (this.#ancestors[0] ?? this.#root).parent) {
      this.#clearAncestors();
      for (let ancestor = this.#root.parent; ancestor; ancestor = ancestor.parent) {
        this.#ancestors.push(ancestor);
      }
      this.#ancestors.reverse();
      for (const ancestor of this.#ancestors) {
        addNodeInternalObserver(ancestor, this.#ancestorObserver);
        // oxlint-disable-next-line @nkzw/no-instanceof -- Logical ancestors only contribute to the parent chain.
        if (ancestor instanceof Node2D) {
          this.#ancestorSpatials.push(createSpatialEntry(ancestor));
        }
      }
      this.#ancestorPathChanged = false;
      this.#ancestorSpatialChanged = true;
    }
    if (!this.#ancestorSpatialChanged && !this.#ancestorOrderChanged) {
      return;
    }
    let parent: HostSpatialEntry | undefined;
    for (const entry of this.#ancestorSpatials) {
      updateWorldState(entry, parent, this.#ancestorSpatialChanged);
      parent = entry;
    }
    // A logical observation root may have several top-level spatial branches.
    const dirty = this.#ancestorSpatialChanged ? this.#dirtySubtrees : this.#dirtyRenderOrder;
    for (const entry of this.#transforms) {
      if (!entry.parent) {
        dirty.add(entry);
      }
    }
    this.#ancestorSpatialChanged = false;
    this.#ancestorOrderChanged = false;
  }

  #drainDirtySubtrees(
    dirtySubtrees: Set<HostSpatialEntry>,
    renderOrderOnly: boolean,
    spatialChanges?: ReadonlySet<HostSpatialEntry>,
  ): void {
    if (dirtySubtrees.size === 1) {
      const [single] = dirtySubtrees;
      dirtySubtrees.clear();
      this.#updateSpatialRange(single.index, single.subtreeEnd, renderOrderOnly, spatialChanges);
      return;
    }
    const pending = drainSubtreeRoots(dirtySubtrees, this.#scratchSubtrees);
    this.#scratchSubtrees = [];
    try {
      for (const { index, subtreeEnd } of pending) {
        this.#updateSpatialRange(index, subtreeEnd, renderOrderOnly, spatialChanges);
      }
    } finally {
      pending.length = 0;
      this.#scratchSubtrees = pending;
    }
  }

  #updateSpatialRange(
    start: number,
    end: number,
    renderOrderOnly: boolean,
    spatialChanges?: ReadonlySet<HostSpatialEntry>,
  ): void {
    const transforms = this.#transforms;
    const worldParent = this.#ancestorSpatials[this.#ancestorSpatials.length - 1];
    let spatialEnd = renderOrderOnly ? start : end;
    for (let i = start; i < end; i++) {
      const transform = transforms[i];
      if (i >= spatialEnd && spatialChanges?.has(transform)) {
        spatialEnd = transform.subtreeEnd;
      }
      updateWorldState(transform, transform.parent ?? worldParent, i < spatialEnd);
      transform.treeOrder = i;
      for (const consumer of this.#consumers) {
        if (i < spatialEnd || consumer.trackRenderOrder) {
          consumer.markDirty(transform);
        }
      }
    }
  }

  #invalidate(): void {
    this.#pendingChange = undefined;
    this.#treeChanged = true;
  }

  #collectRemovedSubtreeEntries(node: Node, out: Array<HostNodeEntry>): void {
    const entry = this.#entries.get(node);
    if (entry) {
      entry.epoch = -1;
      out.push(entry);
    }
    for (const child of getNodeChildrenInternal(node)) {
      this.#collectRemovedSubtreeEntries(child, out);
    }
  }

  #visitIncremental(
    node: Node,
    parent: HostSpatialEntry | undefined,
    baseOffset: number,
    inserted: Array<HostSpatialEntry>,
    parentDirty: boolean,
  ): void {
    addNodeInternalObserver(node, this.#observer);
    const entry: HostNodeEntry = { node, epoch: this.#epoch };
    this.#entries.set(node, entry);

    // oxlint-disable-next-line @nkzw/no-instanceof -- Logical groups inherit their nearest spatial ancestor.
    if (!(node instanceof Node2D)) {
      for (const child of getNodeChildrenInternal(node)) {
        this.#visitIncremental(child, parent, baseOffset, inserted, parentDirty);
      }
      return;
    }

    const spatial = createSpatialEntry(node, parent, baseOffset + inserted.length);
    inserted.push(spatial);
    entry.spatial = spatial;
    for (const consumer of this.#consumers) {
      consumer.bindNode(spatial);
    }
    if (!parentDirty) {
      this.#dirtySubtrees.add(spatial);
    }
    for (const child of getNodeChildrenInternal(node)) {
      this.#visitIncremental(child, spatial, baseOffset, inserted, true);
    }
    spatial.subtreeEnd = baseOffset + inserted.length;
  }

  // Spatial siblings already know their entire range. Only logical groups need a look inside.
  #precedingSpatialEnd(siblings: ReadonlyArray<Node>, before: number): number | undefined {
    for (let i = before - 1; i >= 0; i--) {
      const sibling = siblings[i];
      const spatial = this.#entries.get(sibling)?.spatial;
      if (spatial) {
        return spatial.subtreeEnd;
      }
      const children = getNodeChildrenInternal(sibling);
      const end = this.#precedingSpatialEnd(children, children.length);
      if (end !== undefined) {
        return end;
      }
    }
    return undefined;
  }

  #syncIncremental(parent: Node, changed: ReadonlyArray<Node>, removed: boolean): boolean {
    const parentEntry = this.#entries.get(parent);
    if (!parentEntry) {
      return false;
    }

    if (removed) {
      const removedEntries: Array<HostNodeEntry> = [];
      for (const child of changed) {
        if (child.parent || !this.#entries.has(child)) {
          return false;
        }
        this.#collectRemovedSubtreeEntries(child, removedEntries);
      }
      let first: HostSpatialEntry | undefined;
      let end = 0;
      let removedCount = 0;
      for (const { spatial } of removedEntries) {
        if (spatial) {
          if (!first || spatial.index < first.index) {
            first = spatial;
          }
          end = Math.max(end, spatial.subtreeEnd);
          removedCount++;
        }
      }
      if (!first) {
        this.#cleanupRemoved(removedEntries);
        return true;
      }
      const start = first.index;
      if (end - start !== removedCount) {
        return false;
      }
      const transforms = this.#transforms;
      if (end === transforms.length) {
        transforms.length = start;
      } else {
        transforms.splice(start, removedCount);
        for (let i = start; i < transforms.length; i++) {
          const t = transforms[i];
          t.index = i;
          t.subtreeEnd -= removedCount;
          t.treeOrder = i;
          this.#markOrderDirtyForConsumers(t);
        }
        this.#layoutRevision++;
      }
      for (let ancestor = first.parent; ancestor; ancestor = ancestor.parent) {
        ancestor.subtreeEnd -= removedCount;
      }
      this.#cleanupRemoved(removedEntries);
      return true;
    }

    const siblings = getNodeChildrenInternal(parent);
    const start = siblings.length - changed.length;
    for (let i = 0; i < changed.length; i++) {
      if (siblings[start + i] !== changed[i] || this.#entries.has(changed[i])) {
        return false;
      }
    }
    let parentSpatial = parentEntry.spatial;
    const transforms = this.#transforms;
    let insertAt = parentSpatial?.subtreeEnd ?? transforms.length;
    if (!parentSpatial && parent !== this.#root) {
      let precedingEnd = this.#precedingSpatialEnd(siblings, start);
      let group = parent;
      while (!parentSpatial && group !== this.#root && group.parent) {
        const ancestor = group.parent;
        if (precedingEnd === undefined) {
          const peers = getNodeChildrenInternal(ancestor);
          precedingEnd = this.#precedingSpatialEnd(peers, peers.indexOf(group));
        }
        parentSpatial = this.#entries.get(ancestor)?.spatial;
        group = ancestor;
      }
      insertAt = precedingEnd ?? (parentSpatial ? parentSpatial.index + 1 : 0);
    }
    const inserted: Array<HostSpatialEntry> = [];
    for (const added of changed) {
      this.#visitIncremental(added, parentSpatial, insertAt, inserted, false);
    }
    const addedCount = inserted.length;
    if (addedCount > 0) {
      if (insertAt === transforms.length) {
        for (let i = 0; i < addedCount; i++) {
          transforms.push(inserted[i]);
        }
      } else {
        transforms.splice(insertAt, 0, ...inserted);
        for (let i = insertAt + addedCount; i < transforms.length; i++) {
          const t = transforms[i];
          t.index = i;
          t.subtreeEnd += addedCount;
          t.treeOrder = i;
          this.#markOrderDirtyForConsumers(t);
        }
        this.#layoutRevision++;
      }
      for (let ancestor = parentSpatial; ancestor; ancestor = ancestor.parent) {
        ancestor.subtreeEnd += addedCount;
      }
    }
    return true;
  }

  #markOrderDirtyForConsumers(spatial: HostSpatialEntry): void {
    for (const consumer of this.#consumers) {
      if (consumer.trackOrder) {
        consumer.markDirty(spatial);
      }
    }
  }

  #visit(node: Node, parent?: HostSpatialEntry, parentDirty = false): void {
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
        this.#visit(child, parent, parentDirty);
      }
      return;
    }

    const hadSpatial = entry.spatial !== undefined;
    const spatial = entry.spatial ?? createSpatialEntry(node);
    const parentChanged = hadSpatial && spatial.parent !== parent;
    const selfDirty = !hadSpatial || parentChanged;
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

    if (selfDirty && !parentDirty) {
      this.#dirtySubtrees.add(spatial);
    }
    const childDirty = parentDirty || selfDirty || this.#dirtySubtrees.has(spatial);

    for (const child of getNodeChildrenInternal(node)) {
      this.#visit(child, spatial, childDirty);
    }
    spatial.subtreeEnd = this.#transforms.length;

    if (!selfDirty && !parentDirty && prevIndex !== nextIndex) {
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
        this.#dirtyRenderOrder.delete(entry.spatial);
        for (const consumer of this.#consumers) {
          consumer.dirtyEntries.delete(entry.spatial);
          consumer.subtree?.pending.delete(entry.spatial);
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
    this.#clearAncestors();
    for (const entry of this.#entries.values()) {
      removeNodeInternalObserver(entry.node, this.#observer);
    }
    this.#entries.clear();
    this.#transforms.length = 0;
    this.#layoutRevision++;
    this.#invalidate();
    this.#dirtySubtrees.clear();
    this.#dirtyRenderOrder.clear();
  }
}

/** Tracks world transforms for one consumer using the shared `SceneTree2DHost` for its root. */
export class SceneTree2D<T> {
  readonly #view: TreeView<T>;
  readonly #bindings = new Map<HostSpatialEntry, T>();
  readonly #boundSpatials: Array<HostSpatialEntry> = [];
  readonly #boundValues: Array<T> = [];
  readonly #slot: HostConsumerSlot;
  #swapDirtyEntries?: Set<HostSpatialEntry> = new Set();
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
      trackRenderOrder: view.trackRenderOrder ?? true,
      dirtyAll: false,
      dirtyEntries: new Set(),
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
      properties: view.properties,
      subtree: view.subtreeProperties ? { properties: view.subtreeProperties, pending: new Set() } : undefined,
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

    // Resolve preorder ranges after layout so edits and reparenting can share a sync.
    const dirtySubtrees = this.#slot.subtree?.pending;
    if (dirtySubtrees?.size) {
      const transforms = host.transforms;
      const roots = drainSubtreeRoots(dirtySubtrees, this.#scratchDirtyEntries);
      for (const { index, subtreeEnd } of roots) {
        for (let i = index; i < subtreeEnd; i++) {
          this.#slot.markDirty(transforms[i]);
        }
      }
      roots.length = 0;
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
        this.#slot.dirtyEntries = this.#swapDirtyEntries ?? new Set();
        this.#swapDirtyEntries = undefined;
        try {
          for (let i = 0; i < spatials.length; i++) {
            const spatial = spatials[i];
            this.#view.update(values[i], spatial, changedEntries.has(spatial));
          }
        } finally {
          changedEntries.clear();
          this.#swapDirtyEntries = changedEntries;
        }
      } else {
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
