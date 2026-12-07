import { Guard } from 'typebox/guard';
import { cloneSignalConnection, signalConnectionEqual } from '../scene/schema.ts';
import type { JsonObject, NodeScriptData, SignalConnectionData } from '../scene/schema.ts';
import { defineNode } from './define-node.ts';
import { validateExportedValue } from './props.ts';
import type { NodeExports } from './props.ts';
import { NodeScriptAttachment } from './script.ts';
import type { AnyNodeScriptDef } from './script.ts';
import { createSignal, defineSignal, toReadonlySignal } from './signal.ts';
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
} from './signal.ts';

export type ConnectionChangeKind = 'added' | 'removed' | 'updated' | 'cleared';

export interface ConnectActionOptions {
  readonly persistent?: boolean;
}

export interface BoundSignalConnection {
  readonly owner: Node;
  readonly connection: SignalConnectionData;
  readonly persistent: boolean;
}

export interface NodeActionMeta {
  readonly params?: ReadonlyArray<string>;
  readonly description?: string;
}

export type NodeActionMetaMap = Readonly<Record<string, NodeActionMeta>>;

interface ResolvedConnectionEndpoints {
  readonly source: Node;
  readonly target: Node;
}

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

function noop(): void {}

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

interface ActiveConnectionRecord {
  readonly owner: Node;
  readonly source: Node;
  readonly target: Node;
  readonly data: SignalConnectionData;
  persistent: boolean;
  readonly unbind: () => void;
  readonly detachSilent: () => boolean;
}

type NodeSignalArgs<T extends Node, K extends keyof T[typeof NODE_SIGNALS]> =
  T[typeof NODE_SIGNALS][K] extends Array<unknown> ? T[typeof NODE_SIGNALS][K] : Array<unknown>;

type NodeActionArgs<T extends Node, K extends keyof T[typeof NODE_ACTIONS]> =
  T[typeof NODE_ACTIONS][K] extends Array<unknown> ? T[typeof NODE_ACTIONS][K] : Array<unknown>;

type DynamicSignalListener = {
  bivarianceHack(...args: Array<unknown>): void;
}['bivarianceHack'];

type DynamicSignalEmitter = {
  bivarianceHack(...args: Array<unknown>): void;
}['bivarianceHack'];

interface SignalChannel {
  connect(listener: DynamicSignalListener, options?: SignalConnectOptions): () => void;
  disconnect(listener: DynamicSignalListener): boolean;
  readonly hasConnections: () => boolean;
  readonly meta?: unknown;
  readonly emit: DynamicSignalEmitter;
  readonly clear: () => void;
}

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

function unbindIfBrokenConnection(record: ActiveConnectionRecord): void {
  const fromBroken = record.owner.getNode(record.data.from) !== record.source;
  const toBroken = record.owner.getNode(record.data.to) !== record.target;
  if (fromBroken || toBroken) {
    record.unbind();
  }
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
      const validated = validateExportedValue(ctor.exports[key], value, key, target.type);
      if (!Reflect.set(target, key, validated)) {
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
      const validated = validateExportedValue(ctor.exports[key], !current, key, target.type);
      if (!Reflect.set(target, key, validated)) {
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
  readonly id: string;

  readonly #ctor: NodeConstructor;
  #parent?: Node;
  #children: Array<Node> = [];
  #childrenView = new Proxy(this.#children, readonlyChildren);
  #channels = new Map<string, SignalChannel>();
  readonly #childAddedSignal = createSignal<[child: Node]>(Node.signals.childAdded);
  readonly #childRemovedSignal = createSignal<[child: Node]>(Node.signals.childRemoved);
  readonly #propertyChangedSignal = createSignal<[property: string]>(Node.signals.propertyChanged);
  readonly #childAddedView: ReadonlySignal<[child: Node]>;
  readonly #childRemovedView: ReadonlySignal<[child: Node]>;
  readonly #propertyChangedView: ReadonlySignal<[property: string]>;
  #connections: Array<ActiveConnectionRecord> = [];
  #boundConnections = new Set<ActiveConnectionRecord>();
  #userSignals = new Map<string, SignalDef>();
  #script?: NodeScriptAttachment;
  #activeRoot = false;
  #inTree = false;
  #ready = false;
  #scriptReady = false;

  constructor(id: string) {
    this.#ctor = new.target;
    this.type = new.target.type;
    this.id = validateNodeId(id);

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
    const view = toReadonlySignal(signal);
    this.#channels.set(name, {
      connect: view.connect,
      disconnect: view.disconnect,
      hasConnections: view.hasConnections,
      meta: view.meta,
      emit,
      clear: signal.clear,
    });
    return view;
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
    return this.#connections.filter((record) => record.persistent).map((record) => cloneSignalConnection(record.data));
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
        this.#cleanupDetachedScriptSignals(previous);
        this.#cleanupInvalidMemberConnections();
      }
      if (!attached && previous) {
        this.#emitScriptChanged(undefined);
      }
    }

    if (this.#inTree && this.#script) {
      this.#script.onEnterTree();
      if (this.#ready && !this.#scriptReady) {
        this.#scriptReady = true;
        this.#script.onReady();
      }
    }
    this.#emitScriptChanged(source);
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
    this.#cleanupDetachedScriptSignals(current);
    this.#cleanupInvalidMemberConnections();
    this.#emitScriptChanged(undefined);
    return true;
  }

  hasSignal(name: string): boolean {
    return (
      typeof name === 'string' &&
      (this.#userSignals.has(name) ||
        Boolean(this.#script?.hasSignal(name)) ||
        globalThis.Object.hasOwn(this.#ctor.signals, name))
    );
  }

  hasUserSignal(name: string): boolean {
    return typeof name === 'string' && this.#userSignals.has(name);
  }

  addUserSignal<Args extends Array<unknown> = Array<unknown>>(
    name: string,
    def: Omit<SignalDef<Args>, '_args'> = {},
  ): Signal<Args> {
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new TypeError(`${this.type} "${this.id}": user signal name must be a non-empty string.`);
    }
    if (this.hasSignal(name)) {
      throw new TypeError(`${this.type} "${this.id}": signal "${name}" already exists.`);
    }
    const meta: SignalDef<Args> = Object.freeze({ ...def });
    this.#userSignals.set(name, meta);

    const signal = createSignal<Args>(meta);
    const clear = (): void => {
      if (!this.#userSignals.has(name)) {
        return;
      }
      for (const record of Array.from(this.#boundConnections)) {
        if (record.source === this && record.data.signal === name) {
          record.unbind();
        }
      }
      signal.clear();
    };

    this.#channels.set(name, {
      connect: signal.connect,
      disconnect: signal.disconnect,
      hasConnections: signal.hasConnections,
      meta: signal.meta,
      emit: signal.emit,
      clear,
    });

    const assertActive = (): void => {
      if (!this.#userSignals.has(name)) {
        throw new TypeError(`${this.type} "${this.id}": unknown signal "${name}".`);
      }
    };

    return Object.freeze({
      connect: (listener: SignalListener<Args>, options?: SignalConnectOptions) => {
        assertActive();
        return signal.connect(listener, options);
      },
      disconnect: (listener: SignalListener<Args>) =>
        this.#userSignals.has(name) ? signal.disconnect(listener) : false,
      waitFor: () => {
        assertActive();
        return signal.waitFor();
      },
      hasConnections: () => (this.#userSignals.has(name) ? signal.hasConnections() : false),
      emit: (...args: Args) => {
        assertActive();
        signal.emit(...args);
      },
      clear,
      meta: signal.meta,
    });
  }

  removeUserSignal(name: string): boolean {
    if (typeof name !== 'string' || !this.#userSignals.has(name)) {
      return false;
    }
    this.#userSignals.delete(name);
    for (const record of Array.from(this.#boundConnections)) {
      if (record.source === this && record.data.signal === name) {
        record.unbind();
      }
    }
    this.#channels.get(name)?.clear();
    this.#channels.delete(name);
    return true;
  }

  getSignalDefs(): NodeSignals {
    const entries: Array<[string, SignalDef]> = Object.entries(this.#ctor.signals);
    if (this.#script?.def.signals) {
      entries.push(...Object.entries(this.#script.def.signals));
    }
    for (const entry of this.#userSignals) {
      entries.push(entry);
    }
    return Object.fromEntries(entries);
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
    this.#assertSignal(name);
    const channel = this.#getOrCreateChannel(name);
    return Object.freeze({
      connect: (listener: SignalListener<NodeSignalArgs<this, K>>, options?: SignalConnectOptions) =>
        this.connect(name, listener, options),
      disconnect: (listener: SignalListener<NodeSignalArgs<this, K>>) => this.disconnect(name, listener),
      waitFor: () => this.waitFor(name),
      hasConnections: channel.hasConnections,
      meta: channel.meta,
    });
  }

  getDynamicSignal(name: string): ReadonlySignal<Array<unknown>> {
    this.#assertSignal(name);
    const channel = this.#getOrCreateChannel(name);
    return Object.freeze({
      connect: (listener: SignalListener<Array<unknown>>, options?: SignalConnectOptions) =>
        this.connectDynamic(name, listener, options),
      disconnect: (listener: SignalListener<Array<unknown>>) => this.disconnectDynamic(name, listener),
      waitFor: () => this.waitForDynamic(name),
      hasConnections: () => (this.hasSignal(name) ? (this.#channels.get(name)?.hasConnections() ?? false) : false),
      meta: channel.meta,
    });
  }

  connect<K extends keyof this[typeof NODE_SIGNALS] & string>(
    signalName: K,
    listener: SignalListener<NodeSignalArgs<this, K>>,
    options?: SignalConnectOptions,
  ): () => void {
    this.#assertSignal(signalName);
    const channel = this.#getOrCreateChannel(signalName);
    return channel.connect(listener, options);
  }

  connectDynamic(
    signalName: string,
    listener: SignalListener<Array<unknown>>,
    options?: SignalConnectOptions,
  ): () => void {
    this.#assertSignal(signalName);
    return this.#getOrCreateChannel(signalName).connect(listener, options);
  }

  disconnect<K extends keyof this[typeof NODE_SIGNALS] & string>(
    signalName: K,
    listener: SignalListener<NodeSignalArgs<this, K>>,
  ): boolean {
    this.#assertSignal(signalName);
    return this.#channels.get(signalName)?.disconnect(listener) ?? false;
  }

  disconnectDynamic(signalName: string, listener: SignalListener<Array<unknown>>): boolean {
    this.#assertSignal(signalName);
    return this.#channels.get(signalName)?.disconnect(listener) ?? false;
  }

  emitSignal<K extends keyof this[typeof NODE_SIGNALS] & string>(
    signalName: K,
    ...args: NodeSignalArgs<this, K>
  ): void {
    this.#assertSignal(signalName);
    this.#channels.get(signalName)?.emit(...args);
  }

  emitDynamic(signalName: string, ...args: Array<unknown>): void {
    this.#assertSignal(signalName);
    this.#channels.get(signalName)?.emit(...args);
  }

  waitFor<K extends keyof this[typeof NODE_SIGNALS] & string>(signalName: K): Promise<NodeSignalArgs<this, K>> {
    this.#assertSignal(signalName);
    return new Promise<NodeSignalArgs<this, K>>((resolve) => {
      this.connect(
        signalName,
        (...args) => {
          resolve(args);
        },
        { oneShot: true },
      );
    });
  }

  waitForDynamic(signalName: string): Promise<Array<unknown>> {
    this.#assertSignal(signalName);
    return new Promise<Array<unknown>>((resolve) => {
      this.connectDynamic(
        signalName,
        (...args) => {
          resolve(args);
        },
        { oneShot: true },
      );
    });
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
    const data = cloneSignalConnection(connection);
    const persistent = options?.persistent ?? true;
    const existing = this.#connections.find((record) => signalConnectionEqual(record.data, data));
    if (existing) {
      if (existing.persistent !== persistent) {
        existing.persistent = persistent;
        this.#emitConnectionsChanged('updated', existing.data);
      }
      return existing.unbind;
    }

    const { source, target } = this.#resolveConnectionEndpoints(data);
    const record = this.#createConnectionRecord(data, source, target, persistent);
    this.#connections.push(record);
    this.#emitConnectionsChanged('added', record.data);
    return record.unbind;
  }

  replaceConnection(
    previous: SignalConnectionData,
    next: SignalConnectionData,
    options?: ConnectActionOptions,
  ): () => void {
    const prevData = cloneSignalConnection(previous);
    const nextData = cloneSignalConnection(next);
    const prevIndex = this.#connections.findIndex((entry) => signalConnectionEqual(entry.data, prevData));
    if (prevIndex < 0) {
      throw new TypeError(`${this.type} "${this.id}": connection to replace was not found.`);
    }
    const prevRecord = this.#connections[prevIndex];
    const persistent = options?.persistent ?? prevRecord.persistent;

    if (signalConnectionEqual(prevRecord.data, nextData)) {
      if (prevRecord.persistent !== persistent) {
        prevRecord.persistent = persistent;
        this.#emitConnectionsChanged('updated', prevRecord.data);
      }
      return prevRecord.unbind;
    }

    // Validate replacement endpoints before detaching the existing connection so failures remain atomic.
    const { source, target } = this.#resolveConnectionEndpoints(nextData);
    const duplicate = this.#connections.find(
      (entry, index) => index !== prevIndex && signalConnectionEqual(entry.data, nextData),
    );
    if (duplicate) {
      prevRecord.detachSilent();
      if (duplicate.persistent !== persistent) {
        duplicate.persistent = persistent;
      }
      this.#emitConnectionsChanged('updated', duplicate.data);
      return duplicate.unbind;
    }

    prevRecord.detachSilent();
    const record = this.#createConnectionRecord(nextData, source, target, persistent);
    this.#connections.splice(prevIndex, 0, record);
    this.#emitConnectionsChanged('updated', record.data);
    return record.unbind;
  }

  disconnectAction(connection: SignalConnectionData): boolean {
    const data = cloneSignalConnection(connection);
    const record = this.#connections.find((entry) => signalConnectionEqual(entry.data, data));
    if (!record) {
      return false;
    }
    record.unbind();
    return true;
  }

  clearConnections(): void {
    if (this.#connections.length === 0) {
      return;
    }
    for (const record of this.#connections.slice()) {
      record.detachSilent();
    }
    this.#emitConnectionsChanged('cleared');
  }

  getIncomingConnections(): ReadonlyArray<BoundSignalConnection> {
    const result: Array<BoundSignalConnection> = [];
    for (const record of this.#boundConnections) {
      if (record.target === this) {
        result.push({
          owner: record.owner,
          connection: cloneSignalConnection(record.data),
          persistent: record.persistent,
        });
      }
    }
    return result;
  }

  getOutgoingConnections(): ReadonlyArray<BoundSignalConnection> {
    const result: Array<BoundSignalConnection> = [];
    for (const record of this.#boundConnections) {
      if (record.source === this) {
        result.push({
          owner: record.owner,
          connection: cloneSignalConnection(record.data),
          persistent: record.persistent,
        });
      }
    }
    return result;
  }

  #resolveConnectionEndpoints(data: SignalConnectionData): ResolvedConnectionEndpoints {
    const source = this.getNode(data.from);
    if (!source) {
      throw new TypeError(`${this.type} "${this.id}": connection source "${data.from}" not found.`);
    }
    if (!source.hasSignal(data.signal)) {
      throw new TypeError(`${source.type} "${source.id}": unknown signal "${data.signal}".`);
    }
    const target = this.getNode(data.to);
    if (!target) {
      throw new TypeError(`${this.type} "${this.id}": connection target "${data.to}" not found.`);
    }
    if (!target.hasAction(data.action)) {
      throw new TypeError(`${target.type} "${target.id}": unknown action "${data.action}".`);
    }
    return { source, target };
  }

  #createConnectionRecord(
    data: SignalConnectionData,
    source: Node,
    target: Node,
    persistent: boolean,
  ): ActiveConnectionRecord {
    let detached = false;
    let cleanup: () => void = noop;
    const detachSilent = (): boolean => {
      if (detached) {
        return false;
      }
      detached = true;
      cleanup();
      source.#boundConnections.delete(record);
      target.#boundConnections.delete(record);
      this.#removeConnectionRecord(record);
      return true;
    };
    const record: ActiveConnectionRecord = {
      owner: this,
      source,
      target,
      data,
      persistent,
      detachSilent,
      unbind: () => {
        if (detachSilent()) {
          this.#emitConnectionsChanged('removed', record.data);
        }
      },
    };

    cleanup = source.connectDynamic(
      data.signal,
      (...emittedArgs) => {
        if (detached) {
          return;
        }
        if (data.oneShot) {
          if (detachSilent()) {
            this.#emitConnectionsChanged('removed', record.data);
          }
        }
        const boundArgs = data.args ? data.args : [];
        target.#invokeActionDynamic(data.action, ...boundArgs, ...emittedArgs);
      },
      { oneShot: data.oneShot, deferred: data.deferred },
    );

    source.#boundConnections.add(record);
    target.#boundConnections.add(record);
    return record;
  }

  #emitConnectionsChanged(kind: ConnectionChangeKind, connection?: SignalConnectionData): void {
    this.#channels.get('connectionsChanged')?.emit(kind, connection ? cloneSignalConnection(connection) : undefined);
  }

  #emitScriptChanged(source: string | undefined): void {
    this.#channels.get('scriptChanged')?.emit(source);
  }

  #cleanupDetachedScriptSignals(script: NodeScriptAttachment): void {
    if (!script.def.signals) {
      return;
    }
    for (const signalName of Object.keys(script.def.signals)) {
      if (!this.hasSignal(signalName)) {
        this.#channels.get(signalName)?.clear();
        this.#channels.delete(signalName);
      }
    }
  }

  #cleanupInvalidMemberConnections(): void {
    for (const record of Array.from(this.#boundConnections)) {
      const invalidSignal = record.source === this && !this.hasSignal(record.data.signal);
      const invalidAction = record.target === this && !this.hasAction(record.data.action);
      if (invalidSignal || invalidAction) {
        record.unbind();
      }
    }
  }

  #cleanupBrokenConnectionsInSubtree(): void {
    const visit = (node: Node): void => {
      for (const record of Array.from(node.#boundConnections)) {
        unbindIfBrokenConnection(record);
      }
      for (const record of node.#connections.slice()) {
        unbindIfBrokenConnection(record);
      }
      for (const child of node.#children) {
        visit(child);
      }
    };
    visit(this);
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

  #assertSignal(name: string): void {
    if (!this.hasSignal(name)) {
      throw new TypeError(`${this.type} "${this.id}": unknown signal "${name}".`);
    }
  }

  #getOrCreateChannel(name: string): SignalChannel {
    let channel = this.#channels.get(name);
    if (!channel) {
      const meta = this.#userSignals.get(name) ?? this.#script?.def.signals?.[name] ?? this.#ctor.signals[name];
      const signal = createSignal<Array<unknown>>(meta);
      channel = {
        connect: signal.connect,
        disconnect: signal.disconnect,
        hasConnections: signal.hasConnections,
        meta: signal.meta,
        emit: signal.emit,
        clear: signal.clear,
      };
      this.#channels.set(name, channel);
    }
    return channel;
  }

  #removeConnectionRecord(record: ActiveConnectionRecord): void {
    const index = this.#connections.indexOf(record);
    if (index >= 0) {
      this.#connections.splice(index, 1);
    }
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
    this.onUpdate?.(dt);
    this.#script?.onUpdate(dt);
    const count = this.#children.length;
    if (!this.#inTree || count === 0) {
      return;
    }
    const start = updateTreeStack.length;
    for (let i = 0; i < count; i++) {
      updateTreeStack.push(this.#children[i]);
    }
    try {
      for (let i = start; i < start + count; i++) {
        const child = updateTreeStack[i];
        if (child.#inTree) {
          child.updateTree(dt);
        }
      }
    } finally {
      updateTreeStack.length = start;
    }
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
    child.#parent = undefined;
    child.#cleanupBrokenConnectionsInSubtree();
    publishChange({
      notify: () => this.#childRemovedSignal.emit(child),
      sync: () => child.#syncTree(),
    });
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
