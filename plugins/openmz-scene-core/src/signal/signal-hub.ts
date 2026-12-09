import { createSignal } from './signal.ts';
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

    this.#channels.set(name, signal);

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
        hasConnections: () => this.#channels.get(name)?.hasConnections() ?? false,
        meta,
      });
      this.#readonlySignals.set(name, view);
    }
    return view;
  }

  getReadonlySignal<Args extends Array<unknown>>(name: string): ReadonlySignal<Args> {
    const cached = this.#readonlySignals.get(name);
    if (cached) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Signal payload tuple is statically bound per name by Node.
      return cached as ReadonlySignal<Args>;
    }
    this.#assertSignal(name);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Signal payload tuple is statically bound per name by Node.
    return this.#getOrCreateReadonlyView(name) as ReadonlySignal<Args>;
  }

  getDynamicSignal(name: string): ReadonlySignal<Array<unknown>> {
    const cached = this.#readonlySignals.get(name);
    if (cached) {
      return cached;
    }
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
    let channel = this.#channels.get(name);
    if (!channel) {
      this.#assertSignal(name);
      channel = this.#getOrCreateChannel(name);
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

  emit(name: string, ...args: Array<unknown>): void {
    const channel = this.#channels.get(name);
    if (channel) {
      channel.emit(...args);
      return;
    }
    this.#assertSignal(name);
  }

  emitIfPresent(name: string, ...args: Array<unknown>): void {
    this.#channels.get(name)?.emit(...args);
  }

  waitFor<Args extends Array<unknown>>(name: string): Promise<Args> {
    let channel = this.#channels.get(name);
    if (!channel) {
      this.#assertSignal(name);
      channel = this.#getOrCreateChannel(name);
    }
    return new Promise<Args>((resolve) => {
      const listener: SignalListener<Args> = (...args) => {
        resolve(args);
      };
      channel.connect(listener, { oneShot: true });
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
        channel = createSignal<Array<unknown>>(meta);
      }
      this.#channels.set(name, channel);
    }
    return channel;
  }
}
