import { createSignal, EMIT_SIGNAL_ARGS } from './signal.ts';
import type { NodeSignals, ReadonlySignal, Signal, SignalConnectOptions, SignalDef, SignalListener } from './signal.ts';

export type DynamicSignalListener = {
  bivarianceHack(...args: Array<unknown>): void;
}['bivarianceHack'];

export type DynamicSignalArgsEmitter = {
  bivarianceHack(args: Array<unknown>): void;
}['bivarianceHack'];

export interface SignalChannel {
  connect(listener: DynamicSignalListener, options?: SignalConnectOptions): () => void;
  disconnect(listener: DynamicSignalListener): boolean;
  waitFor(): Promise<Array<unknown>>;
  readonly hasConnections: () => boolean;
  readonly meta?: unknown;
  readonly [EMIT_SIGNAL_ARGS]: DynamicSignalArgsEmitter;
  readonly clear: () => void;
}

export interface SignalHubHost {
  readonly type: string;
  readonly id: string;
  hasDeclaredSignal(name: string): boolean;
  getDeclaredSignalMeta(name: string): SignalDef | undefined;
  getDeclaredSignalDefs(): NodeSignals;
  onUserSignalCleared(name: string): void;
  createBuiltinChannel(name: string): SignalChannel | undefined;
}

interface UserSignalRecord {
  readonly meta: SignalDef;
  active: boolean;
}

/**
 * Manages static, script-declared, and runtime user signal channels for a `Node`.
 */
export class NodeSignalHub {
  readonly #host: SignalHubHost;
  readonly #channels = new Map<string, SignalChannel>();
  readonly #userSignals = new Map<string, UserSignalRecord>();
  readonly #readonlySignals = new Map<string, ReadonlySignal<Array<unknown>>>();

  constructor(host: SignalHubHost) {
    this.#host = host;
  }

  hasSignal(name: string): boolean {
    return this.#userSignals.has(name) || this.#host.hasDeclaredSignal(name);
  }

  hasUserSignal(name: string): boolean {
    return this.#userSignals.has(name);
  }

  addUserSignal<Args extends Array<unknown> = Array<unknown>>(
    name: string,
    def: Omit<SignalDef<Args>, '_args'> = {},
  ): Signal<Args> {
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new TypeError(`${this.#host.type} "${this.#host.id}": user signal name must be a non-empty string.`);
    }
    if (this.hasSignal(name)) {
      throw new TypeError(`${this.#host.type} "${this.#host.id}": signal "${name}" already exists.`);
    }
    const meta: SignalDef<Args> = Object.freeze({ ...def });
    const record: UserSignalRecord = { meta, active: true };
    this.#userSignals.set(name, record);

    const signal = createSignal<Args>(meta);
    const clear = (): void => {
      if (!record.active) {
        return;
      }
      try {
        this.#host.onUserSignalCleared(name);
      } finally {
        signal.clear();
      }
    };

    this.#channels.set(name, signal);

    const assertActive = (): void => {
      if (!record.active) {
        throw new TypeError(`${this.#host.type} "${this.#host.id}": unknown signal "${name}".`);
      }
    };

    return Object.freeze({
      connect: (listener: SignalListener<Args>, options?: SignalConnectOptions) => {
        assertActive();
        return signal.connect(listener, options);
      },
      disconnect: (listener: SignalListener<Args>) => record.active && signal.disconnect(listener),
      waitFor: () => {
        assertActive();
        return signal.waitFor();
      },
      hasConnections: () => record.active && signal.hasConnections(),
      emit: (...args: Args) => {
        assertActive();
        signal[EMIT_SIGNAL_ARGS](args);
      },
      clear,
      meta: signal.meta,
    });
  }

  removeUserSignal(name: string): boolean {
    const record = this.#userSignals.get(name);
    if (!record) {
      return false;
    }
    record.active = false;
    this.#userSignals.delete(name);
    this.#readonlySignals.delete(name);
    this.#channels.get(name)?.clear();
    this.#channels.delete(name);
    this.#host.onUserSignalCleared(name);
    return true;
  }

  getSignalDefs(): NodeSignals {
    const base = this.#host.getDeclaredSignalDefs();
    if (this.#userSignals.size === 0) {
      return base;
    }
    const defs = { ...base };
    for (const [name, record] of this.#userSignals) {
      if (name === '__proto__') {
        Object.defineProperty(defs, name, {
          value: record.meta,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      } else {
        defs[name] = record.meta;
      }
    }
    return defs;
  }

  #createReadonlyView(name: string): ReadonlySignal<Array<unknown>> {
    const meta = this.#channels.get(name)?.meta ?? this.#host.getDeclaredSignalMeta(name);
    const view = Object.freeze({
      connect: (listener: SignalListener<Array<unknown>>, options?: SignalConnectOptions) =>
        this.connect(name, listener, options),
      disconnect: (listener: SignalListener<Array<unknown>>) => this.disconnect(name, listener),
      waitFor: () => this.waitFor<Array<unknown>>(name),
      hasConnections: () => this.#channels.get(name)?.hasConnections() ?? false,
      meta,
    });
    this.#readonlySignals.set(name, view);
    return view;
  }

  getReadonlySignal<Args extends Array<unknown>>(name: string): ReadonlySignal<Args> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Signal payload tuple is statically bound per name by Node.
    return this.getDynamicSignal(name) as ReadonlySignal<Args>;
  }

  getDynamicSignal(name: string): ReadonlySignal<Array<unknown>> {
    const cached = this.#readonlySignals.get(name);
    if (cached) {
      return cached;
    }
    this.#assertSignal(name);
    return this.#createReadonlyView(name);
  }

  getListeningChannel(name: string): SignalChannel | undefined {
    const channel = this.#channels.get(name);
    return channel?.hasConnections() ? channel : undefined;
  }

  invalidateCachedSignals(signalNames: Iterable<string>): void {
    for (const signalName of signalNames) {
      this.#readonlySignals.delete(signalName);
    }
  }

  connect(name: string, listener: DynamicSignalListener, options?: SignalConnectOptions): () => void {
    let channel = this.#channels.get(name);
    if (!channel) {
      this.#assertSignal(name);
      channel = this.#createChannel(name);
    }
    return channel.connect(listener, options);
  }

  disconnect(name: string, listener: DynamicSignalListener): boolean {
    const channel = this.#channels.get(name);
    if (channel) {
      return channel.disconnect(listener);
    }
    this.#assertSignal(name);
    return false;
  }

  emitArgs(name: string, args: Array<unknown>): void {
    const channel = this.#channels.get(name);
    if (channel) {
      channel[EMIT_SIGNAL_ARGS](args);
      return;
    }
    this.#assertSignal(name);
  }

  emitIfPresentArgs(name: string, args: Array<unknown>): void {
    this.#channels.get(name)?.[EMIT_SIGNAL_ARGS](args);
  }

  waitFor<Args extends Array<unknown>>(name: string): Promise<Args> {
    let channel = this.#channels.get(name);
    if (!channel) {
      this.#assertSignal(name);
      channel = this.#createChannel(name);
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Signal payload tuple is statically bound per name by Node.
    return channel.waitFor() as Promise<Args>;
  }

  cleanupDetachedScriptSignals(signalNames: Iterable<string>): void {
    for (const signalName of signalNames) {
      this.#readonlySignals.delete(signalName);
      if (!this.hasSignal(signalName)) {
        this.#channels.get(signalName)?.clear();
        this.#channels.delete(signalName);
      }
    }
  }

  #assertSignal(name: string): void {
    if (!this.hasSignal(name)) {
      throw new TypeError(`${this.#host.type} "${this.#host.id}": unknown signal "${name}".`);
    }
  }

  #createChannel(name: string): SignalChannel {
    const channel =
      this.#host.createBuiltinChannel(name) ?? createSignal<Array<unknown>>(this.#host.getDeclaredSignalMeta(name));
    this.#channels.set(name, channel);
    return channel;
  }
}
