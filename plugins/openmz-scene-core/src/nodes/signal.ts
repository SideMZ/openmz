export interface SignalConnectOptions {
  readonly oneShot?: boolean;
  readonly deferred?: boolean;
}

export type SignalListener<Args extends Array<unknown> = []> = (...args: Args) => void;

export interface SignalDef<Args extends Array<unknown> = Array<unknown>> {
  readonly args?: ReadonlyArray<string>;
  readonly description?: string;
  readonly _args?: () => Args;
}

export function defineSignal<Args extends Array<unknown> = []>(
  def: Omit<SignalDef<Args>, '_args'> = {},
): SignalDef<Args> {
  return def;
}

export type NodeSignals = Readonly<Record<string, SignalDef>>;

export type SignalArgsOf<Def> = Def extends SignalDef<infer Args> ? Args : Array<unknown>;

export type SignalMapOf<Signals extends NodeSignals> = {
  readonly [K in keyof Signals]: SignalArgsOf<Signals[K]>;
};

export interface NodeActionDef<Self = unknown, Params extends Array<unknown> = Array<unknown>> {
  readonly params?: ReadonlyArray<string>;
  readonly description?: string;
  invoke(target: Self, ...args: Params): void;
}

export type NodeActions<Self = unknown> = Readonly<Record<string, NodeActionDef<Self>>>;

export type ActionParamsOf<Def> = Def extends { invoke(target: never, ...args: infer Params): void }
  ? Params
  : Array<unknown>;

export type ActionMapOf<Actions extends NodeActions<never>> = {
  readonly [K in keyof Actions]: ActionParamsOf<Actions[K]>;
};

export declare const NODE_SIGNALS: unique symbol;
export declare const NODE_ACTIONS: unique symbol;

export interface ReadonlySignal<Args extends Array<unknown> = [], Meta = unknown> {
  connect(this: void, listener: SignalListener<Args>, options?: SignalConnectOptions): () => void;
  disconnect(this: void, listener: SignalListener<Args>): boolean;
  waitFor(this: void): Promise<Args>;
  hasConnections(this: void): boolean;
  readonly meta?: Meta;
}

export interface Signal<Args extends Array<unknown> = [], Meta = unknown> extends ReadonlySignal<Args, Meta> {
  emit(this: void, ...args: Args): void;
  clear(this: void): void;
}

interface ListenerEntry<Args extends Array<unknown>> {
  readonly listener: SignalListener<Args>;
  oneShot: boolean;
  deferred: boolean;
  cancelled: boolean;
}

interface DeferredDelivery {
  readonly run: () => void;
}

const deferredQueue: Array<DeferredDelivery> = [];
let deferredScheduled = false;

export function flushDeferredSignals(): void {
  deferredScheduled = false;
  while (deferredQueue.length > 0) {
    const batch = deferredQueue.splice(0, deferredQueue.length);
    for (const item of batch) {
      item.run();
    }
  }
}

function enqueueDeferred(run: () => void): void {
  deferredQueue.push({ run });
  if (!deferredScheduled) {
    deferredScheduled = true;
    queueMicrotask(flushDeferredSignals);
  }
}

export function createSignal<Args extends Array<unknown> = [], Meta = unknown>(meta?: Meta): Signal<Args, Meta> {
  const entries = new Map<SignalListener<Args>, ListenerEntry<Args>>();

  function disconnect(listener: SignalListener<Args>): boolean {
    const entry = entries.get(listener);
    if (!entry) {
      return false;
    }
    entry.cancelled = true;
    entries.delete(listener);
    return true;
  }

  function connect(listener: SignalListener<Args>, options?: SignalConnectOptions): () => void {
    const existing = entries.get(listener);
    if (existing) {
      existing.oneShot = Boolean(options?.oneShot);
      existing.deferred = Boolean(options?.deferred);
    } else {
      entries.set(listener, {
        listener,
        oneShot: Boolean(options?.oneShot),
        deferred: Boolean(options?.deferred),
        cancelled: false,
      });
    }
    return () => {
      disconnect(listener);
    };
  }

  function waitFor(): Promise<Args> {
    return new Promise<Args>((resolve) => {
      connect(
        (...args) => {
          resolve(args);
        },
        { oneShot: true },
      );
    });
  }

  function hasConnections(): boolean {
    return entries.size > 0;
  }

  function emit(...args: Args): void {
    const size = entries.size;
    if (size === 0) {
      return;
    }
    if (size === 1) {
      const first = entries.values().next().value;
      if (!first || first.cancelled) {
        return;
      }
      if (first.oneShot) {
        entries.delete(first.listener);
      }
      if (first.deferred) {
        enqueueDeferred(() => {
          if (!first.cancelled) {
            first.listener(...args);
          }
        });
      } else {
        first.listener(...args);
      }
      return;
    }
    const snapshot = [...entries.values()];
    for (const entry of snapshot) {
      if (entry.cancelled) {
        continue;
      }
      if (entry.oneShot) {
        entries.delete(entry.listener);
      }
      if (entry.deferred) {
        enqueueDeferred(() => {
          if (!entry.cancelled) {
            entry.listener(...args);
          }
        });
      } else {
        entry.listener(...args);
      }
    }
  }

  function clear(): void {
    for (const entry of entries.values()) {
      entry.cancelled = true;
    }
    entries.clear();
  }

  return Object.freeze({
    connect,
    disconnect,
    waitFor,
    hasConnections,
    emit,
    clear,
    meta,
  });
}

export function toReadonlySignal<Args extends Array<unknown>, Meta = unknown>(
  signal: Signal<Args, Meta>,
): ReadonlySignal<Args, Meta> {
  return Object.freeze({
    connect: signal.connect,
    disconnect: signal.disconnect,
    waitFor: signal.waitFor,
    hasConnections: signal.hasConnections,
    meta: signal.meta,
  });
}
