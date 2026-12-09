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

const deferredQueue: Array<() => void> = [];
let deferredHead = 0;
let deferredScheduled = false;
let flushDepth = 0;

export function flushDeferredSignals(): void {
  deferredScheduled = false;
  flushDepth++;
  try {
    while (deferredHead < deferredQueue.length) {
      const run = deferredQueue[deferredHead];
      deferredHead++;
      run();
    }
  } finally {
    flushDepth--;
    if (deferredHead >= deferredQueue.length) {
      deferredQueue.length = 0;
      deferredHead = 0;
    } else if (flushDepth === 0) {
      deferredQueue.splice(0, deferredHead);
      deferredHead = 0;
      if (!deferredScheduled) {
        deferredScheduled = true;
        queueMicrotask(flushDeferredSignals);
      }
    }
  }
}

function enqueueDeferred(run: () => void): void {
  deferredQueue.push(run);
  if (!deferredScheduled && flushDepth === 0) {
    deferredScheduled = true;
    queueMicrotask(flushDeferredSignals);
  }
}

export function createSignal<Args extends Array<unknown> = [], Meta = unknown>(meta?: Meta): Signal<Args, Meta> {
  let single: ListenerEntry<Args> | undefined;
  let entries: Map<SignalListener<Args>, ListenerEntry<Args>> | undefined;
  let pendingOneShots: Map<SignalListener<Args>, Set<ListenerEntry<Args>>> | undefined;

  let clearGeneration = 0;

  function demoteEntries(): void {
    if (!entries) {
      return;
    }
    if (entries.size === 1) {
      for (const remaining of entries.values()) {
        single = remaining;
        break;
      }
      entries = undefined;
    } else if (entries.size === 0) {
      entries = undefined;
    }
  }

  function removePendingOneShot(entry: ListenerEntry<Args>): void {
    const set = pendingOneShots?.get(entry.listener);
    if (set) {
      set.delete(entry);
      if (set.size === 0) {
        pendingOneShots?.delete(entry.listener);
      }
    }
  }

  function unbindEntry(entry: ListenerEntry<Args>): void {
    entry.cancelled = true;
    if (single === entry) {
      single = undefined;
    } else if (entries && entries.get(entry.listener) === entry) {
      entries.delete(entry.listener);
      if (entries.size <= 1) {
        demoteEntries();
      }
    }
    if (pendingOneShots) {
      removePendingOneShot(entry);
    }
  }

  function disconnect(listener: SignalListener<Args>): boolean {
    let removed = false;
    if (single && single.listener === listener) {
      single.cancelled = true;
      single = undefined;
      removed = true;
    } else if (entries) {
      const entry = entries.get(listener);
      if (entry) {
        entry.cancelled = true;
        entries.delete(listener);
        if (entries.size <= 1) {
          demoteEntries();
        }
        removed = true;
      }
    }
    const pending = pendingOneShots?.get(listener);
    if (pending) {
      for (const pendingEntry of pending) {
        pendingEntry.cancelled = true;
      }
      pendingOneShots?.delete(listener);
      removed = true;
    }
    return removed;
  }

  function connect(listener: SignalListener<Args>, options?: SignalConnectOptions): () => void {
    const oneShot = Boolean(options?.oneShot);
    const deferred = Boolean(options?.deferred);
    let entry: ListenerEntry<Args>;
    if (entries) {
      const existing = entries.get(listener);
      if (existing) {
        existing.oneShot = oneShot;
        existing.deferred = deferred;
        entry = existing;
      } else {
        entry = { listener, oneShot, deferred, cancelled: false };
        entries.set(listener, entry);
      }
    } else if (single) {
      if (single.listener === listener) {
        single.oneShot = oneShot;
        single.deferred = deferred;
        entry = single;
      } else {
        entries = new Map([
          [single.listener, single],
          [listener, (entry = { listener, oneShot, deferred, cancelled: false })],
        ]);
        single = undefined;
      }
    } else {
      entry = { listener, oneShot, deferred, cancelled: false };
      single = entry;
    }
    const boundEntry = entry;
    return () => {
      unbindEntry(boundEntry);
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
    return single !== undefined || entries !== undefined;
  }

  function emit(...args: Args): void {
    if (single) {
      deliver(single, args);
      return;
    }
    if (!entries) {
      return;
    }
    const snapshot = [...entries.values()];
    for (const entry of snapshot) {
      if (single === entry || entries?.get(entry.listener) === entry) {
        deliver(entry, args);
      }
    }
  }

  function deliver(entry: ListenerEntry<Args>, args: Args): void {
    if (entry.oneShot) {
      if (single === entry) {
        single = undefined;
      } else if (entries) {
        entries.delete(entry.listener);
        if (entries.size <= 1) {
          demoteEntries();
        }
      }
    }
    if (entry.deferred) {
      const generation = clearGeneration;
      if (entry.oneShot) {
        const map = (pendingOneShots ??= new Map<SignalListener<Args>, Set<ListenerEntry<Args>>>());
        let set = map.get(entry.listener);
        if (!set) {
          set = new Set<ListenerEntry<Args>>();
          map.set(entry.listener, set);
        }
        set.add(entry);
      }
      enqueueDeferred(() => {
        if (entry.oneShot && pendingOneShots) {
          removePendingOneShot(entry);
        }
        if (!entry.cancelled && generation === clearGeneration) {
          entry.listener(...args);
        }
      });
    } else {
      entry.listener(...args);
    }
  }

  function clear(): void {
    clearGeneration++;
    if (single) {
      single.cancelled = true;
      single = undefined;
    }
    if (entries) {
      for (const entry of entries.values()) {
        entry.cancelled = true;
      }
      entries = undefined;
    }
    if (pendingOneShots) {
      for (const set of pendingOneShots.values()) {
        for (const entry of set) {
          entry.cancelled = true;
        }
      }
      pendingOneShots.clear();
    }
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
