import { Guard } from 'typebox/guard';
import { copyValidatedConnection } from '../schema/schema.ts';
import type { JsonObject, NodeScriptData, SignalConnectionData } from '../schema/schema.ts';
import { defineNode, writeExportedValue } from '../script/define-node.ts';
import type { NodeExports } from '../script/props.ts';
import { NodeScriptAttachment } from '../script/script.ts';
import type { AnyNodeScriptDef, NormalizedScriptProps } from '../script/script.ts';
import { NodeConnectionGraph, validateSignalConnection } from '../signal/connection-graph.ts';
import type { BoundSignalConnection, ConnectActionOptions, ConnectionChangeKind } from '../signal/connection-graph.ts';
import { createSignal, defineSignal, EMIT_SIGNAL_ARGS } from '../signal/signal.ts';
import type {
  ActionMapOf,
  InternalSignal,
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
import type { DynamicSignalListener, SignalChannel } from '../signal/signal-hub.ts';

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
/** @internal */
export const GET_CHILDREN_INTERNAL = Symbol('getChildrenInternal');
const GET_CONNECTION_GRAPH_INTERNAL = Symbol('getConnectionGraphInternal');
const CONNECT_VALIDATED_ACTION = Symbol('connectValidatedAction');
const ATTACH_SCRIPT_INTERNAL = Symbol('attachScriptInternal');
const GET_VALIDATED_SCRIPT_PROPS = Symbol('getValidatedScriptProps');
const MATCHES_SCRIPT_DATA = Symbol('matchesScriptData');
const ADD_INTERNAL_OBSERVER = Symbol('addInternalObserver');
const REMOVE_INTERNAL_OBSERVER = Symbol('removeInternalObserver');
const MATCH_PERSISTENT_CONNECTIONS = Symbol('matchPersistentConnections');
const GET_EXTRA_PERSISTENT_CONNECTIONS = Symbol('getExtraPersistentConnections');
const ADJUST_SUBTREE_CONNECTION_COUNT = Symbol('adjustSubtreeConnectionCount');
const GET_SUBTREE_CONNECTION_COUNT = Symbol('getSubtreeConnectionCount');
const HAS_RESTORE_LISTENERS = Symbol('hasRestoreListeners');
const GET_ON_UPDATE = Symbol('getOnUpdate');
const SET_ON_UPDATE = Symbol('setOnUpdate');
const EMPTY_CHILDREN: ReadonlyArray<Node> = Object.freeze([]);
const EMPTY_CONNECTIONS: ReadonlyArray<SignalConnectionData> = Object.freeze([]);
const updateTreeStack: Array<Node> = [];
const syncTreeStack: Array<Node> = [];
let nextUpdateTick = 0;
let activeUpdateTick = 0;

const FLAG_HAS_SELF_UPDATE = 1 << 0;
const FLAG_HAS_PROTO_UPDATE = 1 << 1;
const FLAG_ACTIVE_ROOT = 1 << 2;
const FLAG_IN_TREE = 1 << 3;
const FLAG_READY = 1 << 4;
const FLAG_SCRIPT_READY = 1 << 5;

/** @internal Lightweight structural/property observer used by SceneTree2DHost without waking NodeSignalHub. */
export interface NodeInternalObserver {
  onChildrenChanged(node: Node, child: Node): void;
  onPropertyChanged?(node: Node, property: string): void;
}

export function hasNodeRestoreListeners(node: Node): boolean {
  return node[HAS_RESTORE_LISTENERS]();
}

export function emitNodePropertyChanged(node: Node, property: string): void {
  node[EMIT_PROPERTY_CHANGED](property);
}

/** @internal Direct read-only view of a node's child array without crossing the public Proxy. */
export function getNodeChildrenInternal(node: Node): ReadonlyArray<Node> {
  return node[GET_CHILDREN_INTERNAL]();
}

/** @internal Direct read of a node's connection graph without WeakMap indirection. */
export function getNodeConnectionGraphInternal(node: Node): NodeConnectionGraph | undefined {
  return node[GET_CONNECTION_GRAPH_INTERNAL]();
}

/** @internal Register a lightweight observer for child/property mutations without allocating NodeSignalHub. */
export function addNodeInternalObserver(node: Node, observer: NodeInternalObserver): void {
  node[ADD_INTERNAL_OBSERVER](observer);
}

/** @internal Unregister a lightweight observer registered via addNodeInternalObserver. */
export function removeNodeInternalObserver(node: Node, observer: NodeInternalObserver): void {
  node[REMOVE_INTERNAL_OBSERVER](observer);
}

/** @internal Check whether a node's persistent connections match `expected` without cloning. */
export function matchNodePersistentConnections(node: Node, expected: ReadonlyArray<SignalConnectionData>): boolean {
  return node[MATCH_PERSISTENT_CONNECTIONS](expected);
}

/** @internal Return cloned persistent connections beyond `base`, or undefined if the base prefix differs. */
export function getExtraNodePersistentConnections(
  node: Node,
  base: ReadonlyArray<SignalConnectionData>,
): Array<SignalConnectionData> | undefined {
  return node[GET_EXTRA_PERSISTENT_CONNECTIONS](base);
}

/** @internal Adjust subtree connection count along the ancestor chain from `node` to its root. */
export function adjustNodeSubtreeConnectionCount(node: Node, delta: number): void {
  node[ADJUST_SUBTREE_CONNECTION_COUNT](delta);
}

/** @internal Return the number of active connection endpoints/owners in `node`'s subtree. */
export function getNodeSubtreeConnectionCount(node: Node): number {
  return node[GET_SUBTREE_CONNECTION_COUNT]();
}

/** @internal Connect an already-validated SignalConnectionData without re-running schema checks. */
export function connectValidatedNodeAction(
  node: Node,
  connection: SignalConnectionData,
  options?: ConnectActionOptions,
): () => void {
  return node[CONNECT_VALIDATED_ACTION](connection, options);
}

/** @internal Attach a script with optional write-time cloning of non-fresh object props. */
export function attachNodeScriptInternal(
  node: Node,
  source: string,
  def: AnyNodeScriptDef,
  initialProps?: JsonObject,
  cloneNonFresh = false,
  normalized?: NormalizedScriptProps,
): void {
  node[ATTACH_SCRIPT_INTERNAL](source, def, initialProps, cloneNonFresh, normalized);
}

/** @internal Shallow snapshot of already-validated script props for same-source merges. */
export function getValidatedNodeScriptProps(node: Node): JsonObject | undefined {
  return node[GET_VALIDATED_SCRIPT_PROPS]();
}

/** @internal Compare a node's attached script against an expected snapshot without full serialization. */
export function matchesNodeScriptData(node: Node, expected: NodeScriptData): boolean {
  return node[MATCHES_SCRIPT_DATA](expected);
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

type TreeChange = { notify: () => void; sync: () => void; connectionErrors?: Array<unknown> };
let pendingChanges: Array<TreeChange> | undefined;

// Deliver nested edits to all subscribers in order before running lifecycle hooks.
function publishChange(change: TreeChange): void {
  if (pendingChanges) {
    pendingChanges.push(change);
    return;
  }
  const changes = [change];
  pendingChanges = changes;
  let errors: Array<unknown> | undefined;
  try {
    for (const entry of changes) {
      if (entry.connectionErrors) {
        for (const error of entry.connectionErrors) {
          (errors ??= []).push(error);
        }
      }
      try {
        entry.notify();
      } catch (error) {
        (errors ??= []).push(error);
      }
    }
  } finally {
    pendingChanges = undefined;
    for (const entry of changes) {
      try {
        entry.sync();
      } catch (error) {
        (errors ??= []).push(error);
      }
    }
  }
  if (errors) {
    if (errors.length === 1) {
      throw errors[0];
    }
    throw new AggregateError(errors, 'Failed to publish node tree changes.');
  }
}

type NodeSignalArgs<T extends Node, K extends keyof T[typeof NODE_SIGNALS]> =
  T[typeof NODE_SIGNALS][K] extends Array<unknown> ? T[typeof NODE_SIGNALS][K] : Array<unknown>;

type NodeActionArgs<T extends Node, K extends keyof T[typeof NODE_ACTIONS]> =
  T[typeof NODE_ACTIONS][K] extends Array<unknown> ? T[typeof NODE_ACTIONS][K] : Array<unknown>;

const staticActionDefsCache = new WeakMap<NodeConstructor, NodeActionMetaMap>();
const scriptActionDefsCache = new WeakMap<AnyNodeScriptDef, WeakMap<NodeConstructor, NodeActionMetaMap>>();
const staticSignalDefsCache = new WeakMap<NodeConstructor, NodeSignals>();
const scriptSignalDefsCache = new WeakMap<AnyNodeScriptDef, WeakMap<NodeConstructor, NodeSignals>>();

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

/** @internal Shared visibility actions for Node2D and Control. */
export const VISIBILITY_ACTIONS = {
  show: {
    params: [] as ReadonlyArray<string>,
    description: 'Set visible to true.',
    invoke(target: Node & { visible: boolean }): void {
      target.visible = true;
    },
  },
  hide: {
    params: [] as ReadonlyArray<string>,
    description: 'Set visible to false.',
    invoke(target: Node & { visible: boolean }): void {
      target.visible = false;
    },
  },
  toggleVisible: {
    params: [] as ReadonlyArray<string>,
    description: 'Toggle visible between true and false.',
    invoke(target: Node & { visible: boolean }): void {
      target.visible = !target.visible;
    },
  },
};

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
      if (!writeExportedValue(target, key, value)) {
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
      if (!writeExportedValue(target, key, !current)) {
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

  readonly #ctor: NodeConstructor;
  readonly #id: string;
  #parent?: Node;
  #children?: Array<Node>;
  #childrenById?: Map<string, Node>;
  #lastUpdateTick = 0;
  #subtreeConnectionCount = 0;
  #subtreeUpdateCount = 0;
  #flags = 0;
  #onUpdate?: (dt: number) => void;
  #childrenView?: ReadonlyArray<Node>;
  #signalHub?: NodeSignalHub;
  #connectionGraph?: NodeConnectionGraph;
  #childAddedSignal?: InternalSignal<[child: Node]>;
  #childRemovedSignal?: InternalSignal<[child: Node]>;
  #propertyChangedSignal?: InternalSignal<[property: string]>;
  #observer?: NodeInternalObserver;
  #observers?: Set<NodeInternalObserver>;
  #script?: NodeScriptAttachment;
  #exitingScript?: NodeScriptAttachment;

  constructor(id: string) {
    this.#ctor = new.target;
    this.type = new.target.type;
    this.#id = validateNodeId(id);
    if (typeof this.onUpdate === 'function' || this.updateTree !== updateNodeTree) {
      this.#flags = FLAG_HAS_PROTO_UPDATE | FLAG_HAS_SELF_UPDATE;
      this.#subtreeUpdateCount = 1;
    }
  }

  [EMIT_PROPERTY_CHANGED](property: string): void {
    if (this.#observer) {
      this.#observer.onPropertyChanged?.(this, property);
    } else if (this.#observers) {
      for (const observer of this.#observers) {
        observer.onPropertyChanged?.(this, property);
      }
    }
    this.#propertyChangedSignal?.emit(property);
  }

  [GET_CHILDREN_INTERNAL](): ReadonlyArray<Node> {
    return this.#children ?? EMPTY_CHILDREN;
  }

  [GET_CONNECTION_GRAPH_INTERNAL](): NodeConnectionGraph | undefined {
    return this.#connectionGraph;
  }

  [ADD_INTERNAL_OBSERVER](observer: NodeInternalObserver): void {
    if (this.#observers) {
      this.#observers.add(observer);
      return;
    }
    if (!this.#observer || this.#observer === observer) {
      this.#observer = observer;
      return;
    }
    this.#observers = new Set([this.#observer, observer]);
    this.#observer = undefined;
  }

  [REMOVE_INTERNAL_OBSERVER](observer: NodeInternalObserver): void {
    if (this.#observer === observer) {
      this.#observer = undefined;
    } else if (this.#observers) {
      this.#observers.delete(observer);
      if (this.#observers.size === 1) {
        for (const remaining of this.#observers) {
          this.#observer = remaining;
          break;
        }
        this.#observers = undefined;
      }
    }
  }

  [ADJUST_SUBTREE_CONNECTION_COUNT](delta: number): void {
    this.#adjustSubtreeConnectionCount(delta);
  }

  [GET_SUBTREE_CONNECTION_COUNT](): number {
    return this.#subtreeConnectionCount;
  }

  [HAS_RESTORE_LISTENERS](): boolean {
    return Boolean(this.#childAddedSignal?.hasConnections() || this.#propertyChangedSignal?.hasConnections());
  }

  [GET_ON_UPDATE](): ((dt: number) => void) | undefined {
    return this.#onUpdate;
  }

  [SET_ON_UPDATE](value: ((dt: number) => void) | undefined): void {
    this.#onUpdate = value;
    this.#syncSelfUpdateState();
  }

  [MATCH_PERSISTENT_CONNECTIONS](expected: ReadonlyArray<SignalConnectionData>): boolean {
    if (!this.#connectionGraph) {
      return expected.length === 0;
    }
    return this.#connectionGraph.matchesPersistentConnections(expected);
  }

  [GET_EXTRA_PERSISTENT_CONNECTIONS](
    base: ReadonlyArray<SignalConnectionData>,
  ): Array<SignalConnectionData> | undefined {
    if (!this.#connectionGraph) {
      return base.length === 0 ? [] : undefined;
    }
    return this.#connectionGraph.getExtraPersistentConnections(base);
  }

  [CONNECT_VALIDATED_ACTION](connection: SignalConnectionData, options?: ConnectActionOptions): () => void {
    return this.#ensureConnectionGraph().connectValidatedAction(connection, options);
  }

  [ATTACH_SCRIPT_INTERNAL](
    source: string,
    def: AnyNodeScriptDef,
    initialProps?: JsonObject,
    cloneNonFresh = false,
    normalized?: NormalizedScriptProps,
  ): void {
    this.#attachScriptImpl(source, def, initialProps, cloneNonFresh, normalized);
  }

  [GET_VALIDATED_SCRIPT_PROPS](): JsonObject | undefined {
    return this.#script?.getValidatedPropsSnapshot();
  }

  [MATCHES_SCRIPT_DATA](expected: NodeScriptData): boolean {
    return this.#script ? this.#script.matchesData(expected) : false;
  }

  #ensureConnectionGraph(): NodeConnectionGraph {
    if (!this.#connectionGraph) {
      this.#connectionGraph = new NodeConnectionGraph({
        node: this,
        ensureNodeGraph: (node) => node.#ensureConnectionGraph(),
        invokeTargetAction: (target, action, args) => {
          target.#invokeActionArgs(action, args);
        },
        onConnectionsChanged: (kind, connection) => {
          const channel = this.#signalHub?.getListeningChannel('connectionsChanged');
          if (channel) {
            channel[EMIT_SIGNAL_ARGS]([kind, connection ? copyValidatedConnection(connection) : undefined]);
          }
        },
      });
    }
    return this.#connectionGraph;
  }

  #createBuiltinSignalChannel(name: string): SignalChannel | undefined {
    if (name === 'childAdded') {
      return (this.#childAddedSignal ??= createSignal<[child: Node]>(Node.signals.childAdded));
    }
    if (name === 'childRemoved') {
      return (this.#childRemovedSignal ??= createSignal<[child: Node]>(Node.signals.childRemoved));
    }
    if (name === 'propertyChanged') {
      return (this.#propertyChangedSignal ??= createSignal<[property: string]>(Node.signals.propertyChanged));
    }
    return undefined;
  }

  #hasDeclaredSignal(name: string): boolean {
    return (
      typeof name === 'string' &&
      (Boolean(this.#script?.hasSignal(name)) || globalThis.Object.hasOwn(this.#ctor.signals, name))
    );
  }

  #getDeclaredSignalDefs(): NodeSignals {
    const script = this.#script;
    const scriptSignals = script?.def.signals;
    if (!scriptSignals) {
      let cached = staticSignalDefsCache.get(this.#ctor);
      if (!cached) {
        cached = Object.freeze({ ...this.#ctor.signals });
        staticSignalDefsCache.set(this.#ctor, cached);
      }
      return cached;
    }
    let byCtor = scriptSignalDefsCache.get(script.def);
    if (!byCtor) {
      byCtor = new WeakMap();
      scriptSignalDefsCache.set(script.def, byCtor);
    }
    let cached = byCtor.get(this.#ctor);
    if (!cached) {
      cached = Object.freeze({ ...this.#ctor.signals, ...scriptSignals });
      byCtor.set(this.#ctor, cached);
    }
    return cached;
  }

  #ensureSignalHub(): NodeSignalHub {
    if (!this.#signalHub) {
      this.#signalHub = new NodeSignalHub({
        type: this.type,
        id: this.id,
        hasDeclaredSignal: (name) => this.#hasDeclaredSignal(name),
        getDeclaredSignalMeta: (name) => this.#script?.def.signals?.[name] ?? this.#ctor.signals[name],
        getDeclaredSignalDefs: () => this.#getDeclaredSignalDefs(),
        onUserSignalCleared: (name) => {
          this.#connectionGraph?.unbindSourceSignal(name);
        },
        createBuiltinChannel: (name) => this.#createBuiltinSignalChannel(name),
      });
    }
    return this.#signalHub;
  }

  /** @internal */
  getNodeConstructor(): NodeConstructor {
    return this.#ctor;
  }

  get id(): string {
    return this.#id;
  }

  get parent(): Node | undefined {
    return this.#parent;
  }

  get children(): ReadonlyArray<Node> {
    return (this.#childrenView ??= new Proxy((this.#children ??= []), readonlyChildren));
  }

  get childAdded(): ReadonlySignal<[child: Node]> {
    return this.#ensureSignalHub().getReadonlySignal<[child: Node]>('childAdded');
  }

  get childRemoved(): ReadonlySignal<[child: Node]> {
    return this.#ensureSignalHub().getReadonlySignal<[child: Node]>('childRemoved');
  }

  get propertyChanged(): ReadonlySignal<[property: string]> {
    return this.#ensureSignalHub().getReadonlySignal<[property: string]>('propertyChanged');
  }

  get connectionsChanged(): ReadonlySignal<[kind: ConnectionChangeKind, connection?: SignalConnectionData]> {
    return this.#ensureSignalHub().getReadonlySignal<[kind: ConnectionChangeKind, connection?: SignalConnectionData]>(
      'connectionsChanged',
    );
  }

  get scriptChanged(): ReadonlySignal<[source: string | undefined]> {
    return this.#ensureSignalHub().getReadonlySignal<[source: string | undefined]>('scriptChanged');
  }

  get connections(): ReadonlyArray<SignalConnectionData> {
    if (!this.#connectionGraph) {
      return EMPTY_CONNECTIONS;
    }
    const persistent = this.#connectionGraph.persistentConnections;
    return persistent.length === 0 ? EMPTY_CONNECTIONS : persistent;
  }

  // Signals and actions are available during setup. Lifecycle hooks need the returned state.
  get #initializedScript(): NodeScriptAttachment | undefined {
    const script = this.#script;
    return script?.initialized ? script : undefined;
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
    this.#attachScriptImpl(source, def, initialProps, false);
  }

  #attachScriptImpl(
    source: string,
    def: AnyNodeScriptDef,
    initialProps: JsonObject | undefined,
    cloneNonFresh: boolean,
    normalized?: NormalizedScriptProps,
  ): void {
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
      if ((this.#flags & FLAG_IN_TREE) !== 0) {
        this.#exitScript(previous);
      }
      previous.dispose();
      if (this.#script === previous) {
        this.#script = undefined;
        this.#syncSelfUpdateState();
      }
    }

    let attachment: NodeScriptAttachment | undefined;
    try {
      attachment = new NodeScriptAttachment(source, def, this, initialProps, cloneNonFresh, normalized);
      this.#script = attachment;
      this.#flags &= ~FLAG_SCRIPT_READY;
      if (attachment.def.signals) {
        this.#signalHub?.invalidateCachedSignals(Object.keys(attachment.def.signals));
      }
      attachment.setup();
    } catch (error) {
      if (attachment && this.#script === attachment) {
        this.#script = undefined;
        attachment.dispose();
        if (def.signals) {
          this.#signalHub?.cleanupDetachedScriptSignals(Object.keys(def.signals));
        }
        this.#connectionGraph?.cleanupInvalidMemberConnections();
      }
      throw error;
    } finally {
      this.#syncSelfUpdateState();
      if (previous) {
        if (previous.def.signals) {
          this.#signalHub?.cleanupDetachedScriptSignals(Object.keys(previous.def.signals));
        }
        this.#connectionGraph?.cleanupInvalidMemberConnections();
      }
      if (previous && this.#script === undefined) {
        this.#signalHub?.emitIfPresentArgs('scriptChanged', [undefined]);
      }
    }

    if ((this.#flags & FLAG_IN_TREE) !== 0 && this.#script === attachment) {
      attachment.onEnterTree();
      if (
        (this.#flags & (FLAG_IN_TREE | FLAG_READY | FLAG_SCRIPT_READY)) === (FLAG_IN_TREE | FLAG_READY) &&
        this.#script === attachment
      ) {
        this.#flags |= FLAG_SCRIPT_READY;
        attachment.onReady();
      }
    }
    if (this.#script === attachment) {
      this.#signalHub?.emitIfPresentArgs('scriptChanged', [source]);
    }
  }

  detachScript(): boolean {
    const current = this.#script;
    if (!current) {
      return false;
    }
    if ((this.#flags & FLAG_IN_TREE) !== 0) {
      this.#exitScript(current);
    }
    current.dispose();
    if (this.#script !== current) {
      return true;
    }
    this.#script = undefined;
    this.#flags &= ~FLAG_SCRIPT_READY;
    this.#syncSelfUpdateState();
    if (current.def.signals) {
      this.#signalHub?.cleanupDetachedScriptSignals(Object.keys(current.def.signals));
    }
    this.#connectionGraph?.cleanupInvalidMemberConnections();
    this.#signalHub?.emitIfPresentArgs('scriptChanged', [undefined]);
    return true;
  }

  hasSignal(name: string): boolean {
    return this.#signalHub ? this.#signalHub.hasSignal(name) : this.#hasDeclaredSignal(name);
  }

  hasUserSignal(name: string): boolean {
    return this.#signalHub ? this.#signalHub.hasUserSignal(name) : false;
  }

  addUserSignal<Args extends Array<unknown> = Array<unknown>>(
    name: string,
    def: Omit<SignalDef<Args>, '_args'> = {},
  ): Signal<Args> {
    return this.#ensureSignalHub().addUserSignal(name, def);
  }

  removeUserSignal(name: string): boolean {
    return this.#signalHub ? this.#signalHub.removeUserSignal(name) : false;
  }

  getSignalDefs(): NodeSignals {
    if (this.#signalHub) {
      return this.#signalHub.getSignalDefs();
    }
    return this.#getDeclaredSignalDefs();
  }

  getActionDefs(): NodeActionMetaMap {
    const script = this.#script;
    const scriptActions = script?.def.actions;
    if (!scriptActions) {
      let cached = staticActionDefsCache.get(this.#ctor);
      if (!cached) {
        const defs: Record<string, NodeActionMeta> = {};
        const staticActions = this.#ctor.actions;
        for (const name of Object.keys(staticActions)) {
          defs[name] = toActionMeta(staticActions[name]);
        }
        cached = Object.freeze(defs);
        staticActionDefsCache.set(this.#ctor, cached);
      }
      return cached;
    }
    let byCtor = scriptActionDefsCache.get(script.def);
    if (!byCtor) {
      byCtor = new WeakMap();
      scriptActionDefsCache.set(script.def, byCtor);
    }
    let cached = byCtor.get(this.#ctor);
    if (!cached) {
      const defs: Record<string, NodeActionMeta> = {};
      const staticActions = this.#ctor.actions;
      for (const name of Object.keys(staticActions)) {
        defs[name] = toActionMeta(staticActions[name]);
      }
      for (const name of Object.keys(scriptActions)) {
        if (name === '__proto__') {
          Object.defineProperty(defs, name, {
            value: {},
            enumerable: true,
            configurable: true,
            writable: true,
          });
        } else {
          defs[name] = {};
        }
      }
      cached = Object.freeze(defs);
      byCtor.set(this.#ctor, cached);
    }
    return cached;
  }

  getSignal<K extends keyof this[typeof NODE_SIGNALS] & string>(name: K): ReadonlySignal<NodeSignalArgs<this, K>> {
    return this.#ensureSignalHub().getReadonlySignal<NodeSignalArgs<this, K>>(name);
  }

  getDynamicSignal(name: string): ReadonlySignal<Array<unknown>> {
    return this.#ensureSignalHub().getDynamicSignal(name);
  }

  connect<K extends keyof this[typeof NODE_SIGNALS] & string>(
    signalName: K,
    listener: SignalListener<NodeSignalArgs<this, K>>,
    options?: SignalConnectOptions,
  ): () => void {
    return this.#ensureSignalHub().connect(signalName, listener, options);
  }

  connectDynamic(
    signalName: string,
    listener: SignalListener<Array<unknown>>,
    options?: SignalConnectOptions,
  ): () => void {
    return this.#ensureSignalHub().connect(signalName, listener, options);
  }

  disconnect<K extends keyof this[typeof NODE_SIGNALS] & string>(
    signalName: K,
    listener: SignalListener<NodeSignalArgs<this, K>>,
  ): boolean {
    return this.#disconnectImpl(signalName, listener);
  }

  disconnectDynamic(signalName: string, listener: SignalListener<Array<unknown>>): boolean {
    return this.#disconnectImpl(signalName, listener);
  }

  #disconnectImpl(signalName: string, listener: DynamicSignalListener): boolean {
    if (!this.#signalHub) {
      if (!this.#hasDeclaredSignal(signalName)) {
        throw new TypeError(`${this.type} "${this.id}": unknown signal "${signalName}".`);
      }
      return false;
    }
    return this.#signalHub.disconnect(signalName, listener);
  }

  emitSignal<K extends keyof this[typeof NODE_SIGNALS] & string>(
    signalName: K,
    ...args: NodeSignalArgs<this, K>
  ): void {
    this.#emitArgs(signalName, args);
  }

  emitDynamic(signalName: string, ...args: Array<unknown>): void {
    this.#emitArgs(signalName, args);
  }

  #emitArgs(signalName: string, args: Array<unknown>): void {
    if (!this.#signalHub) {
      if (!this.#hasDeclaredSignal(signalName)) {
        throw new TypeError(`${this.type} "${this.id}": unknown signal "${signalName}".`);
      }
      return;
    }
    this.#signalHub.emitArgs(signalName, args);
  }

  waitFor<K extends keyof this[typeof NODE_SIGNALS] & string>(signalName: K): Promise<NodeSignalArgs<this, K>> {
    return this.#ensureSignalHub().waitFor<NodeSignalArgs<this, K>>(signalName);
  }

  waitForDynamic(signalName: string): Promise<Array<unknown>> {
    return this.#ensureSignalHub().waitFor<Array<unknown>>(signalName);
  }

  hasAction(name: string): boolean {
    return (
      typeof name === 'string' &&
      (Boolean(this.#script?.hasAction(name)) || globalThis.Object.hasOwn(this.#ctor.actions, name))
    );
  }

  invokeAction<K extends keyof this[typeof NODE_ACTIONS] & string>(name: K, ...args: NodeActionArgs<this, K>): void {
    this.#invokeActionArgs(name, args);
  }

  connectAction(connection: SignalConnectionData, options?: ConnectActionOptions): () => void {
    return this.#ensureConnectionGraph().connectAction(connection, options);
  }

  replaceConnection(
    previous: SignalConnectionData,
    next: SignalConnectionData,
    options?: ConnectActionOptions,
  ): () => void {
    if (!this.#connectionGraph) {
      validateSignalConnection(previous);
      validateSignalConnection(next);
      throw new TypeError(`${this.type} "${this.id}": connection to replace was not found.`);
    }
    return this.#connectionGraph.replaceConnection(previous, next, options);
  }

  disconnectAction(connection: SignalConnectionData): boolean {
    if (!this.#connectionGraph) {
      validateSignalConnection(connection);
      return false;
    }
    return this.#connectionGraph.disconnectAction(connection);
  }

  clearConnections(): void {
    this.#connectionGraph?.clearConnections();
  }

  getIncomingConnections(): ReadonlyArray<BoundSignalConnection> {
    return this.#connectionGraph ? this.#connectionGraph.getIncomingConnections() : [];
  }

  getOutgoingConnections(): ReadonlyArray<BoundSignalConnection> {
    return this.#connectionGraph ? this.#connectionGraph.getOutgoingConnections() : [];
  }

  #invokeActionArgs(name: string, args: ReadonlyArray<unknown>): void {
    if (this.#script?.tryInvokeAction(name, args)) {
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
    if ((this.#flags & FLAG_IN_TREE) === 0 || this.#subtreeUpdateCount === 0) {
      return;
    }
    if (activeUpdateTick !== 0) {
      if (this.#lastUpdateTick !== activeUpdateTick) {
        this.#updateSubtree(dt, activeUpdateTick);
      }
      return;
    }
    const tick = ++nextUpdateTick;
    activeUpdateTick = tick;
    try {
      this.#updateSubtree(dt, tick);
    } finally {
      activeUpdateTick = 0;
    }
  }

  #updateSubtree(dt: number, tick: number): void {
    this.#lastUpdateTick = tick;
    if ((this.#flags & FLAG_HAS_PROTO_UPDATE) !== 0) {
      this.onUpdate?.(dt);
    } else {
      this.#onUpdate?.(dt);
    }
    if ((this.#flags & FLAG_IN_TREE) === 0) {
      return;
    }
    this.#initializedScript?.onUpdate(dt);
    if (
      (this.#flags & FLAG_IN_TREE) === 0 ||
      this.#subtreeUpdateCount <= ((this.#flags & FLAG_HAS_SELF_UPDATE) !== 0 ? 1 : 0)
    ) {
      return;
    }
    // Static leaves/subtrees need no tick. Snapshot from the first updater-bearing branch:
    // its hooks can move siblings or install an onUpdate on a later leaf.
    // oxlint-disable-next-line typescript/no-non-null-assertion -- The subtree count above includes an updating descendant.
    const children = this.#children!;
    const count = children.length;
    let first = 0;
    while (children[first].#subtreeUpdateCount === 0) {
      const child = children[first];
      if ((child.#flags & FLAG_IN_TREE) !== 0) {
        child.#lastUpdateTick = tick;
      }
      first++;
    }
    if (first === count - 1) {
      const child = children[first];
      if ((child.#flags & FLAG_IN_TREE) !== 0 && child.#lastUpdateTick !== tick) {
        if (child.updateTree === updateNodeTree) {
          child.#updateSubtree(dt, tick);
        } else {
          child.updateTree(dt);
        }
      }
      return;
    }
    const start = updateTreeStack.length;
    for (let i = first; i < count; i++) {
      updateTreeStack.push(children[i]);
    }
    try {
      const end = start + count - first;
      for (let i = start; i < end; i++) {
        const child = updateTreeStack[i];
        if ((child.#flags & FLAG_IN_TREE) !== 0 && child.#lastUpdateTick !== tick) {
          if (child.#subtreeUpdateCount > 0) {
            if (child.updateTree === updateNodeTree) {
              child.#updateSubtree(dt, tick);
            } else {
              child.updateTree(dt);
            }
          } else {
            child.#lastUpdateTick = tick;
          }
        }
      }
    } finally {
      updateTreeStack.length = start;
    }
  }

  #adjustSubtreeConnectionCount(delta: number): void {
    for (let current: Node | undefined = this; current; current = current.#parent) {
      current.#subtreeConnectionCount += delta;
    }
  }

  #adjustSubtreeUpdateCount(delta: number): void {
    for (let current: Node | undefined = this; current; current = current.#parent) {
      current.#subtreeUpdateCount += delta;
    }
  }

  #syncSelfUpdateState(): void {
    const next =
      (this.#flags & FLAG_HAS_PROTO_UPDATE) !== 0 ||
      typeof this.#onUpdate === 'function' ||
      typeof this.#initializedScript?.def.onUpdate === 'function';
    const current = (this.#flags & FLAG_HAS_SELF_UPDATE) !== 0;
    if (next === current) {
      return;
    }
    if (next) {
      this.#flags |= FLAG_HAS_SELF_UPDATE;
      this.#adjustSubtreeUpdateCount(1);
    } else {
      this.#flags &= ~FLAG_HAS_SELF_UPDATE;
      this.#adjustSubtreeUpdateCount(-1);
    }
  }

  #adoptOwnOnUpdate(): void {
    if ((this.#flags & FLAG_HAS_PROTO_UPDATE) === 0 && globalThis.Object.hasOwn(this, 'onUpdate')) {
      // oxlint-disable-next-line typescript/unbound-method -- Promote own class-field onUpdate into Node.#onUpdate.
      const value = this.onUpdate;
      delete this.onUpdate;
      this.#onUpdate = value;
      this.#syncSelfUpdateState();
    }
  }

  #setRootActive(active: boolean): void {
    if (this.#parent) {
      throw new Error('Only a root node can activate or deactivate its tree.');
    }
    this.#adoptOwnOnUpdate();
    if (active) {
      this.#flags |= FLAG_ACTIVE_ROOT;
    } else {
      this.#flags &= ~FLAG_ACTIVE_ROOT;
    }
    this.#syncTree();
  }

  addSibling(node: Node): void {
    const parent = this.#parent;
    if (!parent) {
      throw new Error('A root node cannot have siblings.');
    }
    parent.#insertChild(node, getNodeChildrenInternal(parent).indexOf(this) + 1);
  }

  addChild<T extends Node>(child: T): T {
    this.#insertChild(child, this.#children ? this.#children.length : 0);
    return child;
  }

  #insertChild(child: Node, index: number): void {
    if (child.#parent) {
      throw new Error('Remove the node from its parent before adding it.');
    }
    if ((child.#flags & FLAG_ACTIVE_ROOT) !== 0) {
      throw new Error('Deactivate the root before adding it as a child.');
    }
    if (child === this) {
      throw new Error('A node cannot be added below itself.');
    }
    if (child.#children && child.#children.length > 0) {
      for (let ancestor = this.#parent; ancestor; ancestor = ancestor.#parent) {
        if (ancestor === child) {
          throw new Error('A node cannot be added below itself.');
        }
      }
    }
    if (this.getChild(child.id)) {
      throw new Error(`Duplicate sibling node id "${child.id}" under "${this.id}".`);
    }
    child.#adoptOwnOnUpdate();
    (this.#childrenById ??= new Map()).set(child.id, child);
    const children = (this.#children ??= []);
    if (index === children.length) {
      children.push(child);
    } else {
      children.splice(index, 0, child);
    }
    child.#parent = this;
    if (child.#subtreeConnectionCount > 0) {
      this.#adjustSubtreeConnectionCount(child.#subtreeConnectionCount);
    }
    if (child.#subtreeUpdateCount > 0) {
      this.#adjustSubtreeUpdateCount(child.#subtreeUpdateCount);
    }
    this.#notifyChildrenChanged(child);
    if (!pendingChanges && !this.#childAddedSignal?.hasConnections()) {
      if ((this.#flags & FLAG_IN_TREE) !== 0) {
        child.#syncTree();
      }
      return;
    }
    publishChange({
      notify: () => this.#childAddedSignal?.emit(child),
      sync: () => child.#syncTree(),
    });
  }

  removeChild(child: Node): void {
    if (child.#parent !== this) {
      return;
    }
    // oxlint-disable-next-line typescript/no-non-null-assertion -- #insertChild installs both collections before assigning #parent.
    const children = this.#children!;
    if (children[children.length - 1] === child) {
      children.pop();
    } else {
      children.splice(children.indexOf(child), 1);
    }
    // oxlint-disable-next-line typescript/no-non-null-assertion -- A parented child is present in the same parent's ID index.
    this.#childrenById!.delete(child.id);
    child.#parent = undefined;
    if (child.#subtreeUpdateCount > 0) {
      this.#adjustSubtreeUpdateCount(-child.#subtreeUpdateCount);
    }
    let connectionErrors: Array<unknown> | undefined;
    const childConnections = child.#subtreeConnectionCount;
    if (childConnections > 0) {
      this.#adjustSubtreeConnectionCount(-childConnections);
      connectionErrors = NodeConnectionGraph.cleanupBrokenInSubtree(child);
    }
    this.#notifyChildrenChanged(child);
    if (!pendingChanges && !connectionErrors && !this.#childRemovedSignal?.hasConnections()) {
      if ((child.#flags & FLAG_IN_TREE) !== 0) {
        child.#syncTree();
      }
      return;
    }
    publishChange({
      connectionErrors,
      notify: () => this.#childRemovedSignal?.emit(child),
      sync: () => child.#syncTree(),
    });
  }

  #notifyChildrenChanged(child: Node): void {
    if (this.#observer) {
      this.#observer.onChildrenChanged(this, child);
    } else if (this.#observers) {
      for (const observer of this.#observers) {
        observer.onChildrenChanged(this, child);
      }
    }
  }

  #exitScript(script: NodeScriptAttachment): void {
    if (!script.initialized || this.#exitingScript === script) {
      return;
    }
    this.#exitingScript = script;
    try {
      script.onExitTree();
    } finally {
      if (this.#exitingScript === script) {
        this.#exitingScript = undefined;
      }
    }
  }

  getChild(id: string): Node | undefined {
    return this.#childrenById?.get(id);
  }

  getNode(path: string): Node | undefined {
    if (typeof path !== 'string' || path.length === 0) {
      return undefined;
    }
    let slash = path.indexOf('/');
    if (slash < 0) {
      if (path === '.') {
        return this;
      }
      return path === '..' ? this.#parent : this.getChild(path);
    }
    let start = 0;
    let current: Node | undefined = this;
    while (current) {
      const segment = slash < 0 ? path.slice(start) : path.slice(start, slash);
      if (segment.length === 0) {
        return undefined;
      }
      if (segment !== '.') {
        current = segment === '..' ? current.#parent : current.getChild(segment);
      }
      if (slash < 0) {
        return current;
      }
      start = slash + 1;
      slash = path.indexOf('/', start);
    }
    return undefined;
  }

  #syncTree(): void {
    const active = this.#parent ? (this.#parent.#flags & FLAG_IN_TREE) !== 0 : (this.#flags & FLAG_ACTIVE_ROOT) !== 0;
    if (((this.#flags & FLAG_IN_TREE) !== 0) === active) {
      return;
    }
    if (active) {
      this.#flags |= FLAG_IN_TREE;
      const enteringScript = this.#initializedScript;
      this.onEnterTree?.();
      if ((this.#flags & FLAG_IN_TREE) === 0) {
        return;
      }
      if (this.#script === enteringScript) {
        enteringScript?.onEnterTree();
      }
      if ((this.#flags & FLAG_IN_TREE) === 0) {
        return;
      }
    } else {
      this.#flags &= ~FLAG_IN_TREE;
    }
    // A hook may remove itself or a sibling. Visit the other original children exactly once.
    const children = this.#children;
    if (children && children.length > 0) {
      if (children.length === 1) {
        children[0].#syncTree();
      } else {
        const start = syncTreeStack.length;
        const count = children.length;
        for (let i = 0; i < count; i++) {
          syncTreeStack.push(children[i]);
        }
        try {
          const end = start + count;
          for (let i = start; i < end; i++) {
            syncTreeStack[i].#syncTree();
          }
        } finally {
          syncTreeStack.length = start;
        }
      }
      if (((this.#flags & FLAG_IN_TREE) !== 0) !== active) {
        return;
      }
    }
    if (!active) {
      this.onExitTree?.();
      if ((this.#flags & FLAG_IN_TREE) === 0 && this.#script) {
        this.#exitScript(this.#script);
      }
    } else {
      if ((this.#flags & FLAG_READY) === 0) {
        this.#flags |= FLAG_READY;
        this.onReady?.();
      }
      const script = this.#initializedScript;
      if ((this.#flags & FLAG_IN_TREE) !== 0 && script && (this.#flags & FLAG_SCRIPT_READY) === 0) {
        this.#flags |= FLAG_SCRIPT_READY;
        script.onReady();
      }
    }
  }

  onEnterTree?(): void;
  onReady?(): void;
  onUpdate?(dt: number): void;
  onExitTree?(): void;
}

Object.defineProperty(Node.prototype, 'onUpdate', {
  configurable: true,
  enumerable: false,
  get(this: Node) {
    return this[GET_ON_UPDATE]();
  },
  set(this: Node, value: ((dt: number) => void) | undefined) {
    this[SET_ON_UPDATE](value);
  },
});

// oxlint-disable-next-line typescript/unbound-method -- Retain the original for plugin override detection.
const updateNodeTree = Node.prototype.updateTree;
