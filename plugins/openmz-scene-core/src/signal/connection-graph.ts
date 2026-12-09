import { Guard } from 'typebox/guard';
import {
  adjustNodeSubtreeConnectionCount,
  getNodeChildrenInternal,
  getNodeSubtreeConnectionCount,
} from '../node/node.ts';
import type { Node } from '../node/node.ts';
import {
  checkContainers,
  cloneSignalConnection,
  copyValidatedConnection,
  signalConnectionEqual,
} from '../schema/schema.ts';
import type { SignalConnectionData } from '../schema/schema.ts';

const INVALID_CONNECTION_MESSAGE =
  'Expected a signal connection with non-empty string from/signal/to/action and optional JSON args, boolean oneShot/deferred.';

/** @internal Validate a SignalConnectionData without deep-cloning its `args`. */
export function validateSignalConnection(input: unknown, path = '$'): SignalConnectionData {
  if (!Guard.IsObject(input) || Guard.IsArray(input)) {
    throw new TypeError(`${path}: ${INVALID_CONNECTION_MESSAGE}`);
  }
  if (Guard.IsClassInstance(input)) {
    throw new TypeError(`${path}: expected a plain JSON object.`);
  }
  for (const key of Object.keys(input)) {
    if (
      key !== 'from' &&
      key !== 'signal' &&
      key !== 'to' &&
      key !== 'action' &&
      key !== 'args' &&
      key !== 'oneShot' &&
      key !== 'deferred'
    ) {
      throw new TypeError(`${path}: ${INVALID_CONNECTION_MESSAGE}`);
    }
  }
  if (
    typeof input.from !== 'string' ||
    input.from.length === 0 ||
    typeof input.signal !== 'string' ||
    input.signal.length === 0 ||
    typeof input.to !== 'string' ||
    input.to.length === 0 ||
    typeof input.action !== 'string' ||
    input.action.length === 0
  ) {
    throw new TypeError(`${path}: ${INVALID_CONNECTION_MESSAGE}`);
  }
  const args = input.args;
  if (args !== undefined) {
    if (!Array.isArray(args)) {
      throw new TypeError(`${path}.args: ${INVALID_CONNECTION_MESSAGE}`);
    }
    for (let i = 0; i < args.length; i++) {
      const item: unknown = args[i];
      if (item === null || typeof item === 'boolean' || typeof item === 'string') {
        continue;
      }
      if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
          cloneSignalConnection(input, path);
        }
        continue;
      }
      if (!checkContainers(args, `${path}.args`, new Set([input]))) {
        cloneSignalConnection(input, path);
      }
      break;
    }
  }
  if (input.oneShot !== undefined && typeof input.oneShot !== 'boolean') {
    throw new TypeError(`${path}.oneShot: ${INVALID_CONNECTION_MESSAGE}`);
  }
  if (input.deferred !== undefined && typeof input.deferred !== 'boolean') {
    throw new TypeError(`${path}.deferred: ${INVALID_CONNECTION_MESSAGE}`);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Validated above against SignalConnectionData shape.
  return input as SignalConnectionData;
}

export type ConnectionChangeKind = 'added' | 'removed' | 'updated' | 'cleared';

export interface ConnectActionOptions {
  readonly persistent?: boolean;
}

export interface BoundSignalConnection {
  readonly owner: Node;
  readonly connection: SignalConnectionData;
  readonly persistent: boolean;
}

interface ResolvedConnectionEndpoints {
  readonly source: Node;
  readonly target: Node;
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

export interface ConnectionGraphHost {
  readonly node: Node;
  ensureNodeGraph(node: Node): NodeConnectionGraph;
  invokeTargetAction(target: Node, action: string, ...args: Array<unknown>): void;
  onConnectionsChanged(kind: ConnectionChangeKind, connection?: SignalConnectionData): void;
}

const graphByNode = new WeakMap<Node, NodeConnectionGraph>();
let activeConnectionCount = 0;

function noop(): void {}

function unbindIfBrokenConnection(record: ActiveConnectionRecord): void {
  if (
    record.owner.getNode(record.data.from) !== record.source ||
    record.owner.getNode(record.data.to) !== record.target
  ) {
    record.unbind();
  }
}

/**
 * Manages declarative signal-to-action connections owned by or bound to a `Node`.
 */
export class NodeConnectionGraph {
  static cleanupBrokenInSubtree(root: Node): void {
    if (activeConnectionCount === 0 || getNodeSubtreeConnectionCount(root) === 0) {
      return;
    }
    let checked: Set<ActiveConnectionRecord> | undefined;
    const check = (record: ActiveConnectionRecord): void => {
      if (checked) {
        if (checked.has(record)) {
          return;
        }
        checked.add(record);
      } else {
        checked = new Set([record]);
      }
      unbindIfBrokenConnection(record);
    };
    const visit = (node: Node): void => {
      if (activeConnectionCount === 0 || getNodeSubtreeConnectionCount(node) === 0) {
        return;
      }
      const graph = graphByNode.get(node);
      if (graph) {
        if (graph.#boundConnections.size > 0) {
          for (const record of Array.from(graph.#boundConnections)) {
            check(record);
          }
        }
        if (graph.#connections.length > 0) {
          for (const record of graph.#connections.slice()) {
            if (record.source === node || record.target === node) {
              continue;
            }
            check(record);
          }
        }
      }
      for (const child of getNodeChildrenInternal(node)) {
        if (getNodeSubtreeConnectionCount(child) > 0) {
          visit(child);
        }
      }
    };
    visit(root);
  }

  readonly #host: ConnectionGraphHost;
  readonly #connections: Array<ActiveConnectionRecord> = [];
  readonly #boundConnections = new Set<ActiveConnectionRecord>();

  constructor(host: ConnectionGraphHost) {
    this.#host = host;
    graphByNode.set(host.node, this);
  }

  get persistentConnections(): ReadonlyArray<SignalConnectionData> {
    if (this.#connections.length === 0) {
      return [];
    }
    const result: Array<SignalConnectionData> = [];
    for (const record of this.#connections) {
      if (record.persistent) {
        result.push(copyValidatedConnection(record.data));
      }
    }
    return result;
  }

  matchesPersistentConnections(expected: ReadonlyArray<SignalConnectionData>): boolean {
    let matched = 0;
    for (const record of this.#connections) {
      if (!record.persistent) {
        continue;
      }
      if (matched >= expected.length || !signalConnectionEqual(record.data, expected[matched])) {
        return false;
      }
      matched++;
    }
    return matched === expected.length;
  }

  getExtraPersistentConnections(base: ReadonlyArray<SignalConnectionData>): Array<SignalConnectionData> | undefined {
    let matched = 0;
    const extra: Array<SignalConnectionData> = [];
    for (const record of this.#connections) {
      if (!record.persistent) {
        continue;
      }
      if (matched < base.length) {
        if (!signalConnectionEqual(base[matched], record.data)) {
          return undefined;
        }
        matched++;
      } else {
        extra.push(copyValidatedConnection(record.data));
      }
    }
    return matched === base.length ? extra : undefined;
  }

  connectAction(connection: SignalConnectionData, options?: ConnectActionOptions): () => void {
    return this.connectValidatedAction(cloneSignalConnection(connection), options);
  }

  /** @internal Connect an already validated and privately owned SignalConnectionData. */
  connectValidatedAction(data: SignalConnectionData, options?: ConnectActionOptions): () => void {
    const persistent = options?.persistent ?? true;
    const existing = this.#connections.find((record) => signalConnectionEqual(record.data, data));
    if (existing) {
      if (existing.persistent !== persistent) {
        existing.persistent = persistent;
        this.#host.onConnectionsChanged('updated', existing.data);
      }
      return existing.unbind;
    }

    const { source, target } = this.#resolveEndpoints(data);
    const record = this.#createRecord(data, source, target, persistent);
    this.#connections.push(record);
    this.#host.onConnectionsChanged('added', record.data);
    return record.unbind;
  }

  replaceConnection(
    previous: SignalConnectionData,
    next: SignalConnectionData,
    options?: ConnectActionOptions,
  ): () => void {
    const prevData = validateSignalConnection(previous);
    const prevIndex = this.#connections.findIndex((entry) => signalConnectionEqual(entry.data, prevData));
    if (prevIndex < 0) {
      validateSignalConnection(next);
      throw new TypeError(`${this.#host.node.type} "${this.#host.node.id}": connection to replace was not found.`);
    }
    const nextData = cloneSignalConnection(next);
    const prevRecord = this.#connections[prevIndex];
    const persistent = options?.persistent ?? prevRecord.persistent;

    if (signalConnectionEqual(prevRecord.data, nextData)) {
      if (prevRecord.persistent !== persistent) {
        prevRecord.persistent = persistent;
        this.#host.onConnectionsChanged('updated', prevRecord.data);
      }
      return prevRecord.unbind;
    }

    // Validate replacement endpoints before detaching the existing connection so failures remain atomic.
    const { source, target } = this.#resolveEndpoints(nextData);
    const duplicate = this.#connections.find(
      (entry, index) => index !== prevIndex && signalConnectionEqual(entry.data, nextData),
    );
    if (duplicate) {
      prevRecord.detachSilent();
      if (duplicate.persistent !== persistent) {
        duplicate.persistent = persistent;
      }
      this.#host.onConnectionsChanged('updated', duplicate.data);
      return duplicate.unbind;
    }

    prevRecord.detachSilent();
    const record = this.#createRecord(nextData, source, target, persistent);
    this.#connections.splice(prevIndex, 0, record);
    this.#host.onConnectionsChanged('updated', record.data);
    return record.unbind;
  }

  disconnectAction(connection: SignalConnectionData): boolean {
    const data = validateSignalConnection(connection);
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
    const records = this.#connections.splice(0);
    for (const record of records) {
      record.detachSilent();
    }
    this.#host.onConnectionsChanged('cleared');
  }

  getIncomingConnections(): ReadonlyArray<BoundSignalConnection> {
    const result: Array<BoundSignalConnection> = [];
    for (const record of this.#boundConnections) {
      if (record.target === this.#host.node) {
        result.push({
          owner: record.owner,
          connection: copyValidatedConnection(record.data),
          persistent: record.persistent,
        });
      }
    }
    return result;
  }

  getOutgoingConnections(): ReadonlyArray<BoundSignalConnection> {
    const result: Array<BoundSignalConnection> = [];
    for (const record of this.#boundConnections) {
      if (record.source === this.#host.node) {
        result.push({
          owner: record.owner,
          connection: copyValidatedConnection(record.data),
          persistent: record.persistent,
        });
      }
    }
    return result;
  }

  unbindSourceSignal(signalName: string): void {
    if (this.#boundConnections.size === 0) {
      return;
    }
    for (const record of Array.from(this.#boundConnections)) {
      if (record.source === this.#host.node && record.data.signal === signalName) {
        record.unbind();
      }
    }
  }

  cleanupInvalidMemberConnections(): void {
    if (this.#boundConnections.size === 0) {
      return;
    }
    const node = this.#host.node;
    for (const record of Array.from(this.#boundConnections)) {
      const invalidSignal = record.source === node && !node.hasSignal(record.data.signal);
      const invalidAction = record.target === node && !node.hasAction(record.data.action);
      if (invalidSignal || invalidAction) {
        record.unbind();
      }
    }
  }

  #resolveEndpoints(data: SignalConnectionData): ResolvedConnectionEndpoints {
    const owner = this.#host.node;
    const source = owner.getNode(data.from);
    if (!source) {
      throw new TypeError(`${owner.type} "${owner.id}": connection source "${data.from}" not found.`);
    }
    if (!source.hasSignal(data.signal)) {
      throw new TypeError(`${source.type} "${source.id}": unknown signal "${data.signal}".`);
    }
    const target = owner.getNode(data.to);
    if (!target) {
      throw new TypeError(`${owner.type} "${owner.id}": connection target "${data.to}" not found.`);
    }
    if (!target.hasAction(data.action)) {
      throw new TypeError(`${target.type} "${target.id}": unknown action "${data.action}".`);
    }
    return { source, target };
  }

  #createRecord(data: SignalConnectionData, source: Node, target: Node, persistent: boolean): ActiveConnectionRecord {
    const sourceGraph = this.#host.ensureNodeGraph(source);
    const targetGraph = this.#host.ensureNodeGraph(target);
    let detached = false;
    let cleanup: () => void = noop;

    const detachSilent = (): boolean => {
      if (detached) {
        return false;
      }
      detached = true;
      activeConnectionCount--;
      adjustNodeSubtreeConnectionCount(this.#host.node, -1);
      adjustNodeSubtreeConnectionCount(source, -1);
      if (target !== source) {
        adjustNodeSubtreeConnectionCount(target, -1);
      }
      cleanup();
      sourceGraph.unbindBoundRecord(record);
      targetGraph.unbindBoundRecord(record);
      this.#removeRecord(record);
      return true;
    };

    const record: ActiveConnectionRecord = {
      owner: this.#host.node,
      source,
      target,
      data,
      persistent,
      detachSilent,
      unbind: () => {
        if (detachSilent()) {
          this.#host.onConnectionsChanged('removed', record.data);
        }
      },
    };

    cleanup = source.connectDynamic(
      data.signal,
      (...emittedArgs) => {
        if (data.oneShot) {
          record.unbind();
        }
        const boundArgs = data.args;
        if (boundArgs && boundArgs.length > 0) {
          this.#host.invokeTargetAction(target, data.action, ...boundArgs, ...emittedArgs);
        } else {
          this.#host.invokeTargetAction(target, data.action, ...emittedArgs);
        }
      },
      { oneShot: data.oneShot, deferred: data.deferred },
    );

    activeConnectionCount++;
    sourceGraph.#boundConnections.add(record);
    targetGraph.#boundConnections.add(record);
    adjustNodeSubtreeConnectionCount(this.#host.node, 1);
    adjustNodeSubtreeConnectionCount(source, 1);
    if (target !== source) {
      adjustNodeSubtreeConnectionCount(target, 1);
    }
    return record;
  }

  unbindBoundRecord(record: ActiveConnectionRecord): void {
    this.#boundConnections.delete(record);
  }

  #removeRecord(record: ActiveConnectionRecord): void {
    const index = this.#connections.indexOf(record);
    if (index >= 0) {
      this.#connections.splice(index, 1);
    }
  }
}
