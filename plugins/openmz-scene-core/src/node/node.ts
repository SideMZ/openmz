import { Guard } from 'typebox/guard';
import { cloneSignalConnection } from '../schema/schema.ts';
import type { JsonObject, NodeScriptData, SignalConnectionData } from '../schema/schema.ts';
import { defineNode, writeExportedValue } from '../script/define-node.ts';
import type { NodeExports } from '../script/props.ts';
import { NodeScriptAttachment } from '../script/script.ts';
import type { AnyNodeScriptDef } from '../script/script.ts';
import { NodeConnectionGraph } from '../signal/connection-graph.ts';
import type { BoundSignalConnection, ConnectActionOptions, ConnectionChangeKind } from '../signal/connection-graph.ts';
import { createSignal, defineSignal } from '../signal/signal.ts';
import type {
  ActionMapOf,
  NODE_ACTIONS,
  NODE_SIGNALS,
  NodeActionDef,
  NodeActions,
  NodeSignals,
  ReadonlySignal,
  Signal,
  SignalConnectOptions,
  SignalDef,
  SignalListener,
  SignalMapOf,
} from '../signal/signal.ts';
import { NodeSignalHub } from '../signal/signal-hub.ts';

export type { BoundSignalConnection, ConnectActionOptions, ConnectionChangeKind };

export interface NodeActionMeta {
  readonly params?: ReadonlyArray<string>;
  readonly description?: string;
}

export type NodeActionMetaMap = Readonly<Record<string, NodeActionMeta>>;

export interface NodeConstructor<
  T extends Node = Node,
  Exports extends NodeExports = NodeExports,
  Signals extends NodeSignals = NodeSignals,
  Actions extends NodeActions<T> = NodeActions<T>,
> {
  readonly prototype: T;
  readonly type: string;
  readonly exports: Exports;
  readonly signals: Signals;
  readonly actions: Actions;
  new (id: string): T;
}

const EMIT_PROPERTY_CHANGED = Symbol('emitPropertyChanged');
const updateTreeStack: Array<Node> = [];
let nextUpdateTick = 0;
let activeUpdateTick = 0;

export function emitNodePropertyChanged(node: Node, property: string): void {
  node[EMIT_PROPERTY_CHANGED](property);
}

function validateNodeId(id: string): string {
  if (typeof id !== 'string' || id.length === 0 || id.includes('/') || id === '.' || id === '..') {
    throw new TypeError('Node id must be a non-empty string without "/", "." or "..".');
  }
  return id;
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

type NodeSignalArgs<T extends Node, K extends keyof T[typeof NODE_SIGNALS]> =
  T[typeof NODE_SIGNALS][K] extends Array<unknown> ? T[typeof NODE_SIGNALS][K] : Array<unknown>;

type NodeActionArgs<T extends Node, K extends keyof T[typeof NODE_ACTIONS]> =
  T[typeof NODE_ACTIONS][K] extends Array<unknown> ? T[typeof NODE_ACTIONS][K] : Array<unknown>;

function toActionMeta(def: NodeActionDef): NodeActionMeta {
  if (def.params && def.description !== undefined) {
    return { params: def.params, description: def.description };
  }
  if (def.params) {
    return { params: def.params };
  }
  if (def.description !== undefined) {
    return { description: def.description };
  }
  return {};
}

const BASE_NODE_SIGNALS = Object.freeze({
  childAdded: defineSignal<[child: Node]>({ args: ['child'], description: 'Emitted after a child node is added.' }),
  childRemoved: defineSignal<[child: Node]>({
    args: ['child'],
    description: 'Emitted after a child node is removed.',
  }),
  propertyChanged: defineSignal<[property: string]>({
    args: ['property'],
    description: 'Emitted after an exported property changes.',
  }),
  connectionsChanged: defineSignal<[kind: ConnectionChangeKind, connection?: SignalConnectionData]>({
    args: ['kind', 'connection'],
    description: 'Emitted after declarative signal connections on this node change.',
  }),
  scriptChanged: defineSignal<[source: string | undefined]>({
    args: ['source'],
    description: 'Emitted after the attached node script changes.',
  }),
});

const BASE_NODE_ACTIONS = Object.freeze({
  setProp: {
    params: ['property', 'value'],
    description: 'Set an exported property on this node.',
    invoke(target: Node, key: string, value: unknown): void {
      if (typeof key !== 'string' || key.length === 0) {
        throw new TypeError(`${target.type} "${target.id}": setProp requires a non-empty string property name.`);
      }
      const ctor = target.getNodeConstructor();
      if (!globalThis.Object.hasOwn(ctor.exports, key)) {
        throw new TypeError(`${target.type} "${target.id}": property "${key}" is not exported.`);
      }
      if (!writeExportedValue(target, key, ctor.exports[key], value)) {
        throw new TypeError(`${target.type} "${target.id}": property "${key}" is not writable.`);
      }
    },
  },
  toggleProp: {
    params: ['property'],
    description: 'Toggle a boolean exported property on this node.',
    invoke(target: Node, key: string): void {
      if (typeof key !== 'string' || key.length === 0) {
        throw new TypeError(`${target.type} "${target.id}": toggleProp requires a non-empty string property name.`);
      }
      const ctor = target.getNodeConstructor();
      if (!globalThis.Object.hasOwn(ctor.exports, key) || !Guard.HasPropertyKey(target, key)) {
        throw new TypeError(`${target.type} "${target.id}": property "${key}" is not exported.`);
      }
      const current = target[key];
      if (typeof current !== 'boolean') {
        throw new TypeError(`${target.type} "${target.id}": toggleProp requires boolean property "${key}".`);
      }
      if (!writeExportedValue(target, key, ctor.exports[key], !current)) {
        throw new TypeError(`${target.type} "${target.id}": property "${key}" is not writable.`);
      }
    },
  },
  removeSelf: {
    params: [],
    description: 'Remove this node from its parent.',
    invoke(target: Node): void {
      target.parent?.removeChild(target);
    },
  },
});

export class Node {
  static readonly make = defineNode;
  static readonly type: string = 'Node';
  static readonly exports: Readonly<Record<never, never>> = Object.freeze({});
  static readonly signals: typeof BASE_NODE_SIGNALS = BASE_NODE_SIGNALS;
  static readonly actions: typeof BASE_NODE_ACTIONS = BASE_NODE_ACTIONS;

  declare readonly [NODE_SIGNALS]: SignalMapOf<typeof BASE_NODE_SIGNALS>;
  declare readonly [NODE_ACTIONS]: ActionMapOf<typeof BASE_NODE_ACTIONS>;

  readonly type: string;
  declare readonly id: string;

  readonly #ctor: NodeConstructor;
  #parent?: Node;
  #children: Array<Node> = [];
  #childrenById?: Map<string, Node>;
  #lastUpdateTick = 0;
  #childrenView = new Proxy(this.#children, readonlyChildren);
  readonly #signalHub: NodeSignalHub;
  readonly #connectionGraph: NodeConnectionGraph;
  readonly #childAddedSignal = createSignal<[child: Node]>(Node.signals.childAdded);
  readonly #childRemovedSignal = createSignal<[child: Node]>(Node.signals.childRemoved);
  readonly #propertyChangedSignal = createSignal<[property: string]>(Node.signals.propertyChanged);
  readonly #childAddedView: ReadonlySignal<[child: Node]>;
  readonly #childRemovedView: ReadonlySignal<[child: Node]>;
  readonly #propertyChangedView: ReadonlySignal<[property: string]>;
  #script?: NodeScriptAttachment;
  #activeRoot = false;
  #inTree = false;
  #ready = false;
  #scriptReady = false;

  constructor(id: string) {
    this.#ctor = new.target;
    this.type = new.target.type;
    Object.defineProperty(this, 'id', { value: validateNodeId(id), enumerable: true });

    this.#connectionGraph = new NodeConnectionGraph({
      node: this,
      invokeTargetAction: (target, action, ...args) => {
        target.#invokeActionDynamic(action, ...args);
      },
      onConnectionsChanged: (kind, connection) => {
        this.#signalHub.emitIfPresent(
          'connectionsChanged',
          kind,
          connection ? cloneSignalConnection(connection) : undefined,
        );
      },
    });

    this.#signalHub = new NodeSignalHub({
      type: this.type,
      id: this.id,
      hasDeclaredSignal: (name) =>
        Boolean(this.#script?.hasSignal(name)) || globalThis.Object.hasOwn(this.#ctor.signals, name),
      getDeclaredSignalMeta: (name) => this.#script?.def.signals?.[name] ?? this.#ctor.signals[name],
      getDeclaredSignalDefs: () => {
        const entries: Array<[string, SignalDef]> = Object.entries(this.#ctor.signals);
        if (this.#script?.def.signals) {
          entries.push(...Object.entries(this.#script.def.signals));
        }
        return entries;
      },
      onUserSignalCleared: (name) => {
        this.#connectionGraph.unbindSourceSignal(name);
      },
    });

    this.#childAddedView = this.registerSignalChannel('childAdded', this.#childAddedSignal, (child) => {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Validate runtime Node payload for childAdded.
      if (child instanceof Node) {
        this.#childAddedSignal.emit(child);
      }
    });
    this.#childRemovedView = this.registerSignalChannel('childRemoved', this.#childRemovedSignal, (child) => {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Validate runtime Node payload for childRemoved.
      if (child instanceof Node) {
        this.#childRemovedSignal.emit(child);
      }
    });
    this.#propertyChangedView = this.registerSignalChannel('propertyChanged', this.#propertyChangedSignal, (prop) => {
      if (typeof prop === 'string') {
        this.#propertyChangedSignal.emit(prop);
      }
    });
  }

  [EMIT_PROPERTY_CHANGED](property: string): void {
    this.#propertyChangedSignal.emit(property);
  }

  /** @internal */
  getNodeConstructor(): NodeConstructor {
    return this.#ctor;
  }

  protected registerSignalChannel<Args extends Array<unknown>>(
    name: string,
    signal: Signal<Args>,
    emit: (...args: Array<unknown>) => void,
  ): ReadonlySignal<Args> {
    return this.#signalHub.registerChannel(name, signal, emit);
  }

  get parent(): Node | undefined {
    return this.#parent;
  }

  get children(): ReadonlyArray<Node> {
    return this.#childrenView;
  }

  get childAdded(): ReadonlySignal<[child: Node]> {
    return this.#childAddedView;
  }

  get childRemoved(): ReadonlySignal<[child: Node]> {
    return this.#childRemovedView;
  }

  get propertyChanged(): ReadonlySignal<[property: string]> {
    return this.#propertyChangedView;
  }

  get connectionsChanged(): ReadonlySignal<[kind: ConnectionChangeKind, connection?: SignalConnectionData]> {
    const self: Node = this;
    return self.getSignal('connectionsChanged');
  }

  get scriptChanged(): ReadonlySignal<[source: string | undefined]> {
    const self: Node = this;
    return self.getSignal('scriptChanged');
  }

  get connections(): ReadonlyArray<SignalConnectionData> {
    return this.#connectionGraph.persistentConnections;
  }

  get scriptSource(): string | undefined {
    return this.#script?.source;
  }

  get scriptProps(): Readonly<JsonObject> | undefined {
    return this.#script?.props;
  }

  getScriptData(): NodeScriptData | undefined {
    return this.#script?.toData();
  }

  attachScript(source: string, def: AnyNodeScriptDef, initialProps?: JsonObject): void {
    if (typeof source !== 'string' || source.trim().length === 0) {
      throw new TypeError(`${this.type} "${this.id}": script source must be a non-empty string.`);
    }
    if (def.target) {
      const { type, id } = this;
      // oxlint-disable-next-line @nkzw/no-instanceof -- Enforce script target node class constraint.
      if (!(this instanceof def.target)) {
        throw new TypeError(`${type} "${id}": script "${source}" requires target ${def.target.type}.`);
      }
    }
    const previous = this.#script;
    if (previous) {
      if (this.#inTree) {
        previous.onExitTree();
      }
      previous.dispose();
      this.#script = undefined;
    }

    let attached = false;
    try {
      const attachment = new NodeScriptAttachment(
        source,
        def,
        {
          node: this,
          emitDynamic: (signalName, ...args) => {
            this.emitDynamic(signalName, ...args);
          },
          connectDynamic: (targetNode, signalName, listener, options) =>
            targetNode.connectDynamic(signalName, listener, options),
        },
        initialProps,
      );
      this.#script = attachment;
      this.#scriptReady = false;
      attached = true;
    } finally {
      if (previous) {
        if (previous.def.signals) {
          this.#signalHub.cleanupDetachedScriptSignals(Object.keys(previous.def.signals));
        }
        this.#connectionGraph.cleanupInvalidMemberConnections();
      }
      if (!attached && previous) {
        this.#signalHub.emitIfPresent('scriptChanged', undefined);
      }
    }

    if (this.#inTree && this.#script) {
      this.#script.onEnterTree();
      if (this.#ready && !this.#scriptReady) {
        this.#scriptReady = true;
        this.#script.onReady();
      }
    }
    this.#signalHub.emitIfPresent('scriptChanged', source);
  }

  detachScript(): boolean {
    const current = this.#script;
    if (!current) {
      return false;
    }
    if (this.#inTree) {
      current.onExitTree();
    }
    current.dispose();
    this.#script = undefined;
    this.#scriptReady = false;
    if (current.def.signals) {
      this.#signalHub.cleanupDetachedScriptSignals(Object.keys(current.def.signals));
    }
    this.#connectionGraph.cleanupInvalidMemberConnections();
    this.#signalHub.emitIfPresent('scriptChanged', undefined);
    return true;
  }

  hasSignal(name: string): boolean {
    return this.#signalHub.hasSignal(name);
  }

  hasUserSignal(name: string): boolean {
    return this.#signalHub.hasUserSignal(name);
  }

  addUserSignal<Args extends Array<unknown> = Array<unknown>>(
    name: string,
    def: Omit<SignalDef<Args>, '_args'> = {},
  ): Signal<Args> {
    return this.#signalHub.addUserSignal(name, def);
  }

  removeUserSignal(name: string): boolean {
    return this.#signalHub.removeUserSignal(name);
  }

  getSignalDefs(): NodeSignals {
    return this.#signalHub.getSignalDefs();
  }

  getActionDefs(): NodeActionMetaMap {
    const entries: Array<[string, NodeActionMeta]> = [];
    for (const [name, def] of Object.entries(this.#ctor.actions)) {
      entries.push([name, toActionMeta(def)]);
    }
    if (this.#script?.def.actions) {
      for (const name of Object.keys(this.#script.def.actions)) {
        entries.push([name, {}]);
      }
    }
    return Object.fromEntries(entries);
  }

  getSignal<K extends keyof this[typeof NODE_SIGNALS] & string>(name: K): ReadonlySignal<NodeSignalArgs<this, K>> {
    return this.#signalHub.getReadonlySignal<NodeSignalArgs<this, K>>(name);
  }

  getDynamicSignal(name: string): ReadonlySignal<Array<unknown>> {
    return this.#signalHub.getDynamicSignal(name);
  }

  connect<K extends keyof this[typeof NODE_SIGNALS] & string>(
    signalName: K,
    listener: SignalListener<NodeSignalArgs<this, K>>,
    options?: SignalConnectOptions,
  ): () => void {
    return this.#signalHub.connect(signalName, listener, options);
  }

  connectDynamic(
    signalName: string,
    listener: SignalListener<Array<unknown>>,
    options?: SignalConnectOptions,
  ): () => void {
    return this.#signalHub.connect(signalName, listener, options);
  }

  disconnect<K extends keyof this[typeof NODE_SIGNALS] & string>(
    signalName: K,
    listener: SignalListener<NodeSignalArgs<this, K>>,
  ): boolean {
    return this.#signalHub.disconnect(signalName, listener);
  }

  disconnectDynamic(signalName: string, listener: SignalListener<Array<unknown>>): boolean {
    return this.#signalHub.disconnect(signalName, listener);
  }

  emitSignal<K extends keyof this[typeof NODE_SIGNALS] & string>(
    signalName: K,
    ...args: NodeSignalArgs<this, K>
  ): void {
    this.#signalHub.emit(signalName, ...args);
  }

  emitDynamic(signalName: string, ...args: Array<unknown>): void {
    this.#signalHub.emit(signalName, ...args);
  }

  waitFor<K extends keyof this[typeof NODE_SIGNALS] & string>(signalName: K): Promise<NodeSignalArgs<this, K>> {
    return this.#signalHub.waitFor<NodeSignalArgs<this, K>>(signalName);
  }

  waitForDynamic(signalName: string): Promise<Array<unknown>> {
    return this.#signalHub.waitFor<Array<unknown>>(signalName);
  }

  hasAction(name: string): boolean {
    return (
      typeof name === 'string' &&
      (Boolean(this.#script?.hasAction(name)) || globalThis.Object.hasOwn(this.#ctor.actions, name))
    );
  }

  invokeAction<K extends keyof this[typeof NODE_ACTIONS] & string>(name: K, ...args: NodeActionArgs<this, K>): void {
    this.#invokeActionDynamic(name, ...args);
  }

  connectAction(connection: SignalConnectionData, options?: ConnectActionOptions): () => void {
    return this.#connectionGraph.connectAction(connection, options);
  }

  replaceConnection(
    previous: SignalConnectionData,
    next: SignalConnectionData,
    options?: ConnectActionOptions,
  ): () => void {
    return this.#connectionGraph.replaceConnection(previous, next, options);
  }

  disconnectAction(connection: SignalConnectionData): boolean {
    return this.#connectionGraph.disconnectAction(connection);
  }

  clearConnections(): void {
    this.#connectionGraph.clearConnections();
  }

  getIncomingConnections(): ReadonlyArray<BoundSignalConnection> {
    return this.#connectionGraph.getIncomingConnections();
  }

  getOutgoingConnections(): ReadonlyArray<BoundSignalConnection> {
    return this.#connectionGraph.getOutgoingConnections();
  }

  #invokeActionDynamic(name: string, ...args: Array<unknown>): void {
    if (this.#script?.hasAction(name)) {
      this.#script.invokeAction(name, ...args);
      return;
    }
    if (!globalThis.Object.hasOwn(this.#ctor.actions, name)) {
      throw new TypeError(`${this.type} "${this.id}": unknown action "${name}".`);
    }
    this.#ctor.actions[name].invoke(this, ...args);
  }

  /** Activate this root and its subtree; detaching a child never turns it into an active root. */
  activateTree(): void {
    this.#setRootActive(true);
  }

  deactivateTree(): void {
    this.#setRootActive(false);
  }

  updateTree(dt: number): void {
    if (!this.#inTree) {
      return;
    }
    const previousTick = activeUpdateTick;
    const tick = previousTick || ++nextUpdateTick;
    if (this.#lastUpdateTick === tick) {
      return;
    }
    this.#lastUpdateTick = tick;
    activeUpdateTick = tick;
    const start = updateTreeStack.length;
    try {
      this.onUpdate?.(dt);
      this.#script?.onUpdate(dt);
      if (!this.#inTree) {
        return;
      }
      // Static leaves need no tick. Snapshot from the first callback-capable branch:
      // its hooks can move siblings or install an onUpdate on a later leaf.
      const count = this.#children.length;
      let first = 0;
      while (first < count) {
        const child = this.#children[first];
        if (child.#needsUpdate()) {
          break;
        }
        if (child.#inTree) {
          child.#lastUpdateTick = tick;
        }
        first++;
      }
      for (let i = first; i < count; i++) {
        updateTreeStack.push(this.#children[i]);
      }
      for (let i = start; i < start + count - first; i++) {
        const child = updateTreeStack[i];
        if (child.#inTree && child.#lastUpdateTick !== tick) {
          if (child.#needsUpdate()) {
            child.updateTree(dt);
          } else {
            child.#lastUpdateTick = tick;
          }
        }
      }
    } finally {
      updateTreeStack.length = start;
      activeUpdateTick = previousTick;
    }
  }

  #needsUpdate(): boolean {
    return (
      this.#children.length > 0 ||
      typeof this.onUpdate === 'function' ||
      typeof this.#script?.def.onUpdate === 'function' ||
      this.updateTree !== updateNodeTree
    );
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
    (this.#childrenById ??= new Map()).set(child.id, child);
    this.#children.splice(index, 0, child);
    child.#parent = this;
    publishChange({
      notify: () => this.#childAddedSignal.emit(child),
      sync: () => child.#syncTree(),
    });
  }

  removeChild(child: Node): void {
    if (child.#parent !== this) {
      return;
    }
    this.#children.splice(this.#children.indexOf(child), 1);
    this.#childrenById?.delete(child.id);
    child.#parent = undefined;
    NodeConnectionGraph.cleanupBrokenInSubtree(child);
    publishChange({
      notify: () => this.#childRemovedSignal.emit(child),
      sync: () => child.#syncTree(),
    });
  }

  getChild(id: string): Node | undefined {
    return this.#childrenById?.get(id);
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
      this.#script?.onEnterTree();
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
      this.#script?.onExitTree();
    } else if (!this.#ready) {
      this.#ready = true;
      this.onReady?.();
      if (this.#script && !this.#scriptReady) {
        this.#scriptReady = true;
        this.#script.onReady();
      }
    } else if (this.#script && !this.#scriptReady) {
      this.#scriptReady = true;
      this.#script.onReady();
    }
  }

  onEnterTree?(): void;
  onReady?(): void;
  onUpdate?(dt: number): void;
  onExitTree?(): void;
}

// oxlint-disable-next-line typescript/unbound-method -- Retain the original for plugin override detection.
const updateNodeTree = Node.prototype.updateTree;
