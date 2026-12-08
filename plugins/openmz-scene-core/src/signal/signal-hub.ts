import { createSignal, toReadonlySignal } from './signal.ts';
import type { NodeSignals, ReadonlySignal, Signal, SignalConnectOptions, SignalDef, SignalListener } from './signal.ts';

export type DynamicSignalListener = {
  bivarianceHack(...args: Array<unknown>): void;
}['bivarianceHack'];

export type DynamicSignalEmitter = {
  bivarianceHack(...args: Array<unknown>): void;
}['bivarianceHack'];

export interface SignalChannel {
  connect(listener: DynamicSignalListener, options?: SignalConnectOptions): () => void;
  disconnect(listener: DynamicSignalListener): boolean;
  readonly hasConnections: () => boolean;
  readonly meta?: unknown;
  readonly emit: DynamicSignalEmitter;
  readonly clear: () => void;
}

export interface SignalHubHost {
  readonly type: string;
  readonly id: string;
  hasDeclaredSignal(name: string): boolean;
  getDeclaredSignalMeta(name: string): SignalDef | undefined;
  getDeclaredSignalDefs(): Array<[string, SignalDef]>;
  onUserSignalCleared(name: string): void;
  createBuiltinChannel?(name: string): SignalChannel | undefined;
}

/**
 * Manages static, script-declared, and runtime user signal channels for a `Node`.
 */
export class NodeSignalHub {
  readonly #host: SignalHubHost;
  readonly #channels = new Map<string, SignalChannel>();
  readonly #userSignals = new Map<string, SignalDef>();
  readonly #readonlySignals = new Map<string, ReadonlySignal<Array<unknown>>>();

  constructor(host: SignalHubHost) {
    this.#host = host;
  }

  registerChannel<Args extends Array<unknown>>(
    name: string,
    signal: Signal<Args>,
    emit: (...args: Array<unknown>) => void,
  ): ReadonlySignal<Args> {
    const view = toReadonlySignal(signal);
    this.#readonlySignals.delete(name);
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

  hasSignal(name: string): boolean {
    return typeof name === 'string' && (this.#userSignals.has(name) || this.#host.hasDeclaredSignal(name));
  }

  hasUserSignal(name: string): boolean {
    return typeof name === 'string' && this.#userSignals.has(name);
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
    this.#userSignals.set(name, meta);
    this.#readonlySignals.delete(name);

    const signal = createSignal<Args>(meta);
    const isActive = () => this.#userSignals.get(name) === meta;
    const clear = (): void => {
      if (!isActive()) {
        return;
      }
      this.#host.onUserSignalCleared(name);
      signal.clear();
    };

    this.#channels.set(name, {
      connect: signal.connect,
      disconnect: signal.disconnect,
      hasConnections: signal.hasConnections,
      meta: signal.meta,
      emit: signal.emit,
      clear: signal.clear,
    });

    const assertActive = (): void => {
      if (!isActive()) {
        throw new TypeError(`${this.#host.type} "${this.#host.id}": unknown signal "${name}".`);
      }
    };

    return Object.freeze({
      connect: (listener: SignalListener<Args>, options?: SignalConnectOptions) => {
        assertActive();
        return signal.connect(listener, options);
      },
      disconnect: (listener: SignalListener<Args>) => isActive() && signal.disconnect(listener),
      waitFor: () => {
        assertActive();
        return signal.waitFor();
      },
      hasConnections: () => isActive() && signal.hasConnections(),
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
    this.#readonlySignals.delete(name);
    this.#channels.get(name)?.clear();
    this.#channels.delete(name);
    this.#host.onUserSignalCleared(name);
    return true;
  }

  getSignalDefs(): NodeSignals {
    const entries = this.#host.getDeclaredSignalDefs();
    for (const entry of this.#userSignals) {
      entries.push(entry);
    }
    return Object.fromEntries(entries);
  }

  #getOrCreateReadonlyView(name: string): ReadonlySignal<Array<unknown>> {
    let view = this.#readonlySignals.get(name);
    if (!view) {
      const meta =
        this.#channels.get(name)?.meta ?? this.#userSignals.get(name) ?? this.#host.getDeclaredSignalMeta(name);
      view = Object.freeze({
        connect: (listener: SignalListener<Array<unknown>>, options?: SignalConnectOptions) =>
          this.connect(name, listener, options),
        disconnect: (listener: SignalListener<Array<unknown>>) => this.disconnect(name, listener),
        waitFor: () => this.waitFor<Array<unknown>>(name),
        hasConnections: () => (this.hasSignal(name) ? (this.#channels.get(name)?.hasConnections() ?? false) : false),
        meta,
      });
      this.#readonlySignals.set(name, view);
    }
    return view;
  }

  getReadonlySignal<Args extends Array<unknown>>(name: string): ReadonlySignal<Args> {
    this.#assertSignal(name);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Signal payload tuple is statically bound per name by Node.
    return this.#getOrCreateReadonlyView(name) as ReadonlySignal<Args>;
  }

  getDynamicSignal(name: string): ReadonlySignal<Array<unknown>> {
    this.#assertSignal(name);
    return this.#getOrCreateReadonlyView(name);
  }

  hasChannelListeners(name: string): boolean {
    return this.#channels.get(name)?.hasConnections() ?? false;
  }

  invalidateCachedSignals(signalNames: Iterable<string>): void {
    for (const signalName of signalNames) {
      this.#readonlySignals.delete(signalName);
    }
  }

  connect(name: string, listener: DynamicSignalListener, options?: SignalConnectOptions): () => void {
    this.#assertSignal(name);
    return this.#getOrCreateChannel(name).connect(listener, options);
  }

  disconnect(name: string, listener: DynamicSignalListener): boolean {
    this.#assertSignal(name);
    return this.#channels.get(name)?.disconnect(listener) ?? false;
  }

  emit(name: string, ...args: Array<unknown>): void {
    this.#assertSignal(name);
    this.#channels.get(name)?.emit(...args);
  }

  emitIfPresent(name: string, ...args: Array<unknown>): void {
    this.#channels.get(name)?.emit(...args);
  }

  waitFor<Args extends Array<unknown>>(name: string): Promise<Args> {
    this.#assertSignal(name);
    return new Promise<Args>((resolve) => {
      const listener: SignalListener<Args> = (...args) => {
        resolve(args);
      };
      this.connect(name, listener, { oneShot: true });
    });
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

  #getOrCreateChannel(name: string): SignalChannel {
    let channel = this.#channels.get(name);
    if (!channel) {
      channel = this.#host.createBuiltinChannel?.(name);
      if (!channel) {
        const meta = this.#userSignals.get(name) ?? this.#host.getDeclaredSignalMeta(name);
        const signal = createSignal<Array<unknown>>(meta);
        channel = {
          connect: signal.connect,
          disconnect: signal.disconnect,
          hasConnections: signal.hasConnections,
          meta: signal.meta,
          emit: signal.emit,
          clear: signal.clear,
        };
      }
      this.#channels.set(name, channel);
    }
    return channel;
  }
}
