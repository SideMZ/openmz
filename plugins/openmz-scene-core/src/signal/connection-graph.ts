import {
  adjustNodeSubtreeConnectionCount,
  getNodeChildrenInternal,
  getNodeConnectionGraphInternal,
  getNodeSubtreeConnectionCount,
} from '../node/node.ts';
import type { Node } from '../node/node.ts';
import {
  cloneJsonFast,
  cloneSignalConnection,
  copyValidatedConnection,
  signalConnectionEqual,
  validateSignalConnection,
} from '../schema/schema.ts';
import type { JsonValue, SignalConnectionData } from '../schema/schema.ts';

export { validateSignalConnection };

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
  readonly key: string;
  readonly owner: Node;
  readonly source: Node;
  readonly target: Node;
  readonly sourceGraph: NodeConnectionGraph;
  readonly targetGraph: NodeConnectionGraph;
  readonly data: SignalConnectionData;
  persistent: boolean;
  detached: boolean;
  readonly cleanup: () => void;
  readonly unbind: () => void;
}

export interface ConnectionGraphHost {
  readonly node: Node;
  ensureNodeGraph(node: Node): NodeConnectionGraph;
  invokeTargetAction(target: Node, action: string, args: ReadonlyArray<unknown>): void;
  onConnectionsChanged(kind: ConnectionChangeKind, connection?: SignalConnectionData): void;
}

const brokenConnectionScratch: Array<ActiveConnectionRecord> = [];

// Match jsonEqual: object order is immaterial and negative zero is distinct.
function jsonKey(value: JsonValue | undefined): string {
  if (Array.isArray(value)) {
    return '[' + value.map(jsonKey).join(',') + ']';
  }
  if (value !== null && typeof value === 'object') {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + jsonKey(value[key]))
        .join(',') +
      '}'
    );
  }
  return Object.is(value, -0) ? '-0' : JSON.stringify(value);
}

function connectionKey(data: SignalConnectionData): string {
  return (
    JSON.stringify([data.from, data.signal, data.to, data.action, !!data.oneShot, !!data.deferred]) +
    jsonKey(data.args ?? [])
  );
}

function persistence(source: Node, signal: string, requested: boolean | undefined, fallback = true): boolean {
  if (source.hasUserSignal(signal)) {
    if (requested) {
      throw new TypeError(`Cannot persist runtime user signal "${signal}". Declare it on the node type or script.`);
    }
    return false;
  }
  return requested ?? fallback;
}

function isBrokenConnection(record: ActiveConnectionRecord): boolean {
  return (
    record.owner.getNode(record.data.from) !== record.source || record.owner.getNode(record.data.to) !== record.target
  );
}

function createConnectionListener(
  host: ConnectionGraphHost,
  target: Node,
  action: string,
  boundArgs: SignalConnectionData['args'],
  onOneShot?: () => void,
): (...emittedArgs: Array<unknown>) => void {
  const mutableArgs = boundArgs?.some((arg) => arg !== null && typeof arg === 'object');
  return (...emittedArgs) => {
    onOneShot?.();
    const args = mutableArgs && boundArgs ? cloneJsonFast(boundArgs) : boundArgs;
    host.invokeTargetAction(
      target,
      action,
      args ? (emittedArgs.length ? [...args, ...emittedArgs] : args) : emittedArgs,
    );
  };
}

/**
 * Manages declarative signal-to-action connections owned by or bound to a `Node`.
 */
export class NodeConnectionGraph {
  static cleanupBrokenInSubtree(root: Node): Array<unknown> | undefined {
    const mayVisitMultiple = getNodeChildrenInternal(root).length > 0;
    let checked: Set<ActiveConnectionRecord> | undefined;
    const scratchStart = brokenConnectionScratch.length;
    const check = (record: ActiveConnectionRecord): void => {
      if (record.detached || checked?.has(record)) {
        return;
      }
      if (isBrokenConnection(record)) {
        brokenConnectionScratch.push(record);
      }
      if (mayVisitMultiple) {
        (checked ??= new Set()).add(record);
      }
    };
    const visit = (node: Node): void => {
      const graph = getNodeConnectionGraphInternal(node);
      if (graph) {
        if (graph.#boundConnections.size > 0) {
          for (const record of graph.#boundConnections) {
            check(record);
          }
        }
        if (graph.#connections.length > 0) {
          for (let i = 0; i < graph.#connections.length; i++) {
            const record = graph.#connections[i];
            if (record.source !== node && record.target !== node) {
              check(record);
            }
          }
        }
      }
      const children = getNodeChildrenInternal(node);
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (getNodeSubtreeConnectionCount(child) > 0) {
          visit(child);
        }
      }
    };
    let errors: Array<unknown> | undefined;
    try {
      visit(root);
      for (let i = scratchStart; i < brokenConnectionScratch.length; i++) {
        const record = brokenConnectionScratch[i];
        if (!record.detached) {
          try {
            record.unbind();
          } catch (error) {
            (errors ??= []).push(error);
          }
        }
      }
    } finally {
      brokenConnectionScratch.length = scratchStart;
    }
    return errors;
  }

  readonly #host: ConnectionGraphHost;
  readonly #connections: Array<ActiveConnectionRecord> = [];
  #byKey?: Map<string, ActiveConnectionRecord>;
  readonly #boundConnections = new Set<ActiveConnectionRecord>();

  constructor(host: ConnectionGraphHost) {
    this.#host = host;
  }

  get persistentConnections(): Array<SignalConnectionData> {
    const count = this.#connections.length;
    if (count === 0) {
      return [];
    }
    const result: Array<SignalConnectionData> = [];
    for (let i = 0; i < count; i++) {
      const record = this.#connections[i];
      if (record.persistent) {
        result.push(copyValidatedConnection(record.data));
      }
    }
    return result;
  }

  matchesPersistentConnections(expected: ReadonlyArray<SignalConnectionData>): boolean {
    let matched = 0;
    for (let i = 0; i < this.#connections.length; i++) {
      const record = this.#connections[i];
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
    for (let i = 0; i < this.#connections.length; i++) {
      const record = this.#connections[i];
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
    const key = connectionKey(data);
    const existing = this.#byKey?.get(key);
    if (existing) {
      const persistent = persistence(existing.source, data.signal, options?.persistent);
      if (existing.persistent !== persistent) {
        existing.persistent = persistent;
        this.#host.onConnectionsChanged('updated', existing.data);
      }
      return existing.unbind;
    }

    const { source, target } = this.#resolveEndpoints(data);
    const record = this.#createRecord(key, data, source, target, persistence(source, data.signal, options?.persistent));
    this.#connections.push(record);
    this.#host.onConnectionsChanged('added', record.data);
    return record.unbind;
  }

  replaceConnection(
    previous: SignalConnectionData,
    next: SignalConnectionData,
    options?: ConnectActionOptions,
  ): () => void {
    validateSignalConnection(previous);
    const prevRecord = this.#byKey?.get(connectionKey(previous));
    if (!prevRecord) {
      validateSignalConnection(next);
      throw new TypeError(`${this.#host.node.type} "${this.#host.node.id}": connection to replace was not found.`);
    }
    const nextData = cloneSignalConnection(next);
    const key = connectionKey(nextData);
    if (prevRecord.key === key) {
      const persistent = persistence(prevRecord.source, nextData.signal, options?.persistent, prevRecord.persistent);
      if (prevRecord.persistent !== persistent) {
        prevRecord.persistent = persistent;
        this.#host.onConnectionsChanged('updated', prevRecord.data);
      }
      return prevRecord.unbind;
    }

    // Validate replacement endpoints before detaching the existing connection so failures remain atomic.
    const { source, target } = this.#resolveEndpoints(nextData);
    const persistent = persistence(source, nextData.signal, options?.persistent, prevRecord.persistent);
    const duplicate = this.#byKey?.get(key);
    if (duplicate) {
      this.#detachRecord(prevRecord, true);
      duplicate.persistent = persistent;
      this.#host.onConnectionsChanged('updated', duplicate.data);
      return duplicate.unbind;
    }

    const index = this.#connections.indexOf(prevRecord);
    const record = this.#createRecord(key, nextData, source, target, persistent);
    this.#detachRecord(prevRecord, false);
    this.#connections[index] = record;
    this.#host.onConnectionsChanged('updated', record.data);
    return record.unbind;
  }

  disconnectAction(connection: SignalConnectionData): boolean {
    validateSignalConnection(connection);
    const record = this.#byKey?.get(connectionKey(connection));
    if (!record) {
      return false;
    }
    this.#detachRecord(record, true);
    this.#host.onConnectionsChanged('removed', record.data);
    return true;
  }

  clearConnections(): void {
    if (this.#connections.length === 0) {
      return;
    }
    const records = this.#connections.splice(0);
    for (let i = 0; i < records.length; i++) {
      this.#detachRecord(records[i], false);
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
    this.#unbindMatching((record) => record.source === this.#host.node && record.data.signal === signalName);
  }

  cleanupInvalidMemberConnections(): void {
    const node = this.#host.node;
    this.#unbindMatching(
      (record) =>
        (record.source === node && !node.hasSignal(record.data.signal)) ||
        (record.target === node && !node.hasAction(record.data.action)),
    );
  }

  #unbindMatching(matches: (record: ActiveConnectionRecord) => boolean): void {
    let errors: Array<unknown> | undefined;
    for (const record of Array.from(this.#boundConnections)) {
      if (matches(record)) {
        try {
          record.unbind();
        } catch (error) {
          (errors ??= []).push(error);
        }
      }
    }
    if (errors?.length === 1) {
      throw errors[0];
    }
    if (errors) {
      throw new AggregateError(errors, 'Failed to notify removed connections.');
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

  #detachRecord(record: ActiveConnectionRecord, removeFromOwner: boolean): boolean {
    if (record.detached) {
      return false;
    }
    record.detached = true;
    this.#byKey?.delete(record.key);
    const owner = this.#host.node;
    const { source, target, sourceGraph, targetGraph } = record;
    adjustNodeSubtreeConnectionCount(owner, -1);
    if (source !== owner) {
      adjustNodeSubtreeConnectionCount(source, -1);
    }
    if (target !== owner && target !== source) {
      adjustNodeSubtreeConnectionCount(target, -1);
    }
    record.cleanup();
    sourceGraph.#boundConnections.delete(record);
    if (targetGraph !== sourceGraph) {
      targetGraph.#boundConnections.delete(record);
    }
    if (removeFromOwner) {
      this.#removeRecord(record);
    }
    return true;
  }

  #createRecord(
    key: string,
    data: SignalConnectionData,
    source: Node,
    target: Node,
    persistent: boolean,
  ): ActiveConnectionRecord {
    const owner = this.#host.node;
    const sourceGraph = this.#host.ensureNodeGraph(source);
    const targetGraph = target === source ? sourceGraph : this.#host.ensureNodeGraph(target);
    const boundArgs = data.args && data.args.length > 0 ? data.args : undefined;
    const onOneShot = data.oneShot ? () => record.unbind() : undefined;
    const cleanup = source.connectDynamic(
      data.signal,
      createConnectionListener(this.#host, target, data.action, boundArgs, onOneShot),
      { oneShot: data.oneShot, deferred: data.deferred },
    );

    const record: ActiveConnectionRecord = {
      key,
      owner,
      source,
      target,
      sourceGraph,
      targetGraph,
      data,
      persistent,
      detached: false,
      cleanup,
      unbind: () => {
        if (this.#detachRecord(record, true)) {
          this.#host.onConnectionsChanged('removed', record.data);
        }
      },
    };

    (this.#byKey ??= new Map()).set(key, record);
    sourceGraph.#boundConnections.add(record);
    if (targetGraph !== sourceGraph) {
      targetGraph.#boundConnections.add(record);
    }
    adjustNodeSubtreeConnectionCount(owner, 1);
    if (source !== owner) {
      adjustNodeSubtreeConnectionCount(source, 1);
    }
    if (target !== owner && target !== source) {
      adjustNodeSubtreeConnectionCount(target, 1);
    }
    return record;
  }

  #removeRecord(record: ActiveConnectionRecord): void {
    const index = this.#connections.indexOf(record);
    if (index >= 0) {
      this.#connections.splice(index, 1);
    }
  }
}
