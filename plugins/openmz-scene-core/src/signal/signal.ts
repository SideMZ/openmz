/** @internal Release an attachment's cleanup when the subscription finishes. */
export const ON_SIGNAL_FINISHED = Symbol('onSignalFinished');

export interface SignalConnectOptions {
  readonly [ON_SIGNAL_FINISHED]?: () => void;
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

/** @internal */
export const EMIT_SIGNAL_ARGS = Symbol('emitSignalArgs');

/** @internal */
export interface InternalSignal<Args extends Array<unknown> = [], Meta = unknown> extends Signal<Args, Meta> {
  readonly [EMIT_SIGNAL_ARGS]: (this: void, args: Args) => void;
}

interface ListenerEntry<Args extends Array<unknown>> {
  readonly listener: SignalListener<Args>;
  oneShot: boolean;
  deferred: boolean;
  active: boolean;
  cancelled: boolean;
  onFinished?: Array<() => void>;
  pendingDeliveries?: number;
}

const deferredQueue: Array<(() => void) | undefined> = [];
let deferredHead = 0;
let deferredScheduled = false;
let flushDepth = 0;

export function flushDeferredSignals(): void {
  deferredScheduled = false;
  if (deferredHead >= deferredQueue.length) {
    return;
  }
  flushDepth++;
  try {
    while (deferredHead < deferredQueue.length) {
      const run = deferredQueue[deferredHead];
      deferredQueue[deferredHead] = undefined;
      deferredHead++;
      run?.();
    }
  } finally {
    flushDepth--;
    if (deferredHead >= deferredQueue.length) {
      deferredQueue.length = 0;
      deferredHead = 0;
    } else if (flushDepth === 0) {
      deferredQueue.splice(0, deferredHead);
      deferredHead = 0;
      deferredScheduled = true;
      queueMicrotask(flushDeferredSignals);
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

export function createSignal<Args extends Array<unknown> = [], Meta = unknown>(
  meta?: Meta,
): InternalSignal<Args, Meta> {
  let single: ListenerEntry<Args> | undefined;
  let entries: Map<SignalListener<Args>, ListenerEntry<Args>> | undefined;
  let cachedEntries: Array<ListenerEntry<Args>> | undefined;
  let pendingOneShots: Map<SignalListener<Args>, Set<ListenerEntry<Args>>> | undefined;

  let scopedEntries: Set<ListenerEntry<Args>> | undefined;
  let clearGeneration = 0;

  function releaseScopes(entry: ListenerEntry<Args>): void {
    if (entry.onFinished) {
      for (const finish of entry.onFinished) {
        finish();
      }
      entry.onFinished = undefined;
      scopedEntries?.delete(entry);
    }
  }

  function demoteEntries(map: Map<SignalListener<Args>, ListenerEntry<Args>>): void {
    single = map.values().next().value;
    entries = undefined;
    cachedEntries = undefined;
  }

  function removePendingOneShot(
    map: Map<SignalListener<Args>, Set<ListenerEntry<Args>>>,
    entry: ListenerEntry<Args>,
  ): void {
    const set = map.get(entry.listener);
    if (set) {
      set.delete(entry);
      if (set.size === 0) {
        map.delete(entry.listener);
        if (map.size === 0) {
          pendingOneShots = undefined;
        }
      }
    }
  }

  function unbindEntry(entry: ListenerEntry<Args>): void {
    releaseScopes(entry);
    entry.cancelled = true;
    if (entry.active) {
      entry.active = false;
      if (single === entry) {
        single = undefined;
      } else if (entries && entries.get(entry.listener) === entry) {
        entries.delete(entry.listener);
        cachedEntries = undefined;
        if (entries.size === 1) {
          demoteEntries(entries);
        }
      }
    }
    if (pendingOneShots) {
      removePendingOneShot(pendingOneShots, entry);
    }
  }

  function disconnect(listener: SignalListener<Args>): boolean {
    let removed = false;
    if (single && single.listener === listener) {
      releaseScopes(single);
      single.active = false;
      single.cancelled = true;
      single = undefined;
      removed = true;
    } else if (entries) {
      const entry = entries.get(listener);
      if (entry) {
        releaseScopes(entry);
        entry.active = false;
        entry.cancelled = true;
        entries.delete(listener);
        cachedEntries = undefined;
        if (entries.size === 1) {
          demoteEntries(entries);
        }
        removed = true;
      }
    }
    if (pendingOneShots) {
      const pending = pendingOneShots.get(listener);
      if (pending) {
        for (const pendingEntry of pending) {
          releaseScopes(pendingEntry);
          pendingEntry.cancelled = true;
        }
        pendingOneShots.delete(listener);
        if (pendingOneShots.size === 0) {
          pendingOneShots = undefined;
        }
        removed = true;
      }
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
        entry = { listener, oneShot, deferred, active: true, cancelled: false };
        entries.set(listener, entry);
        cachedEntries = undefined;
      }
    } else if (single) {
      if (single.listener === listener) {
        single.oneShot = oneShot;
        single.deferred = deferred;
        entry = single;
      } else {
        entries = new Map();
        entries.set(single.listener, single);
        entries.set(listener, (entry = { listener, oneShot, deferred, active: true, cancelled: false }));
        single = undefined;
        cachedEntries = undefined;
      }
    } else {
      entry = { listener, oneShot, deferred, active: true, cancelled: false };
      single = entry;
    }
    const finish = options?.[ON_SIGNAL_FINISHED];
    if (finish) {
      (entry.onFinished ??= []).push(finish);
      (scopedEntries ??= new Set()).add(entry);
    }
    return () => unbindEntry(entry);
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

  function emitArgs(args: Args): void {
    if (single) {
      deliver(single, args);
      return;
    }
    if (!entries) {
      return;
    }
    const snapshot = (cachedEntries ??= Array.from(entries.values()));
    const generation = clearGeneration;
    for (let i = 0; i < snapshot.length; i++) {
      if (generation !== clearGeneration) {
        break;
      }
      const entry = snapshot[i];
      if (entry.active) {
        deliver(entry, args);
      }
    }
  }

  function emit(...args: Args): void {
    emitArgs(args);
  }

  function deliver(entry: ListenerEntry<Args>, args: Args): void {
    if (entry.oneShot) {
      entry.active = false;
      if (single === entry) {
        single = undefined;
      } else if (entries) {
        entries.delete(entry.listener);
        cachedEntries = undefined;
        if (entries.size === 1) {
          demoteEntries(entries);
        }
      }
    }
    const consumed = entry.oneShot;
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
      entry.pendingDeliveries = (entry.pendingDeliveries ?? 0) + 1;
      enqueueDeferred(() => {
        entry.pendingDeliveries = (entry.pendingDeliveries ?? 1) - 1;
        if (!entry.active && entry.pendingDeliveries === 0) {
          releaseScopes(entry);
        }
        if (consumed && pendingOneShots) {
          removePendingOneShot(pendingOneShots, entry);
        }
        if (!entry.cancelled && generation === clearGeneration) {
          entry.listener(...args);
        }
      });
    } else {
      if (consumed && !entry.pendingDeliveries) {
        releaseScopes(entry);
      }
      entry.listener(...args);
    }
  }

  function clear(): void {
    clearGeneration++;
    if (scopedEntries) {
      for (const entry of scopedEntries) {
        releaseScopes(entry);
      }
    }
    single = undefined;
    entries = undefined;
    cachedEntries = undefined;
    pendingOneShots = undefined;
  }

  return Object.freeze({
    connect,
    disconnect,
    waitFor,
    hasConnections,
    emit,
    clear,
    meta,
    [EMIT_SIGNAL_ARGS]: emitArgs,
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
