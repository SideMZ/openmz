import { Guard } from 'typebox/guard';
import type { Node, NodeConstructor } from '../node/node.ts';
import { cloneJsonFast, copyJson } from '../schema/schema.ts';
import type { JsonObject, JsonValue, NodeScriptData } from '../schema/schema.ts';
import type { NodeSignals, SignalConnectOptions, SignalListener } from '../signal/signal.ts';
import { cloneExportDefault, resolvePropValidator, validateExportedValue } from './props.ts';
import type { ExportedProps, NodeExports } from './props.ts';

export interface NodeScriptContext<
  Host extends Node = Node,
  Props extends Record<string, JsonValue> = Record<string, JsonValue>,
  State = undefined,
> {
  readonly node: Host;
  readonly props: Props;
  readonly state: State;
  getNode(path: string): Node | undefined;
  emitSignal(name: string, ...args: Array<unknown>): void;
  connect(
    source: Node | string,
    signal: string,
    listener: SignalListener<Array<unknown>>,
    options?: SignalConnectOptions,
  ): () => void;
}

export type NodeScriptAction<
  Host extends Node = Node,
  Props extends Record<string, JsonValue> = Record<string, JsonValue>,
  State = undefined,
> = {
  bivarianceHack(ctx: NodeScriptContext<Host, Props, State>, ...args: Array<unknown>): void;
}['bivarianceHack'];

export interface NodeScriptDef<
  Host extends Node = Node,
  OwnProps extends NodeExports = Record<never, never>,
  OwnSignals extends NodeSignals = Record<never, never>,
  State = undefined,
> {
  readonly target?: NodeConstructor<Host>;
  readonly props?: OwnProps;
  readonly signals?: OwnSignals;
  setup?(ctx: NodeScriptContext<Host, ExportedProps<OwnProps>, undefined>): State;
  onEnterTree?(ctx: NodeScriptContext<Host, ExportedProps<OwnProps>, State>): void;
  onReady?(ctx: NodeScriptContext<Host, ExportedProps<OwnProps>, State>): void;
  onUpdate?(ctx: NodeScriptContext<Host, ExportedProps<OwnProps>, State>, dt: number): void;
  onExitTree?(ctx: NodeScriptContext<Host, ExportedProps<OwnProps>, State>): void;
  readonly actions?: Readonly<Record<string, NodeScriptAction<Host, ExportedProps<OwnProps>, State>>>;
}

export type NodeScriptState = object | string | number | boolean | null | undefined;

export interface AnyNodeScriptDef {
  readonly target?: NodeConstructor;
  readonly props?: NodeExports;
  readonly signals?: NodeSignals;
  setup?(ctx: NodeScriptContext<Node, JsonObject, undefined>): NodeScriptState;
  onEnterTree?(ctx: NodeScriptContext<Node, JsonObject, NodeScriptState>): void;
  onReady?(ctx: NodeScriptContext<Node, JsonObject, NodeScriptState>): void;
  onUpdate?(ctx: NodeScriptContext<Node, JsonObject, NodeScriptState>, dt: number): void;
  onExitTree?(ctx: NodeScriptContext<Node, JsonObject, NodeScriptState>): void;
  readonly actions?: Readonly<Record<string, NodeScriptAction<Node, JsonObject, NodeScriptState>>>;
}

export function defineScript<
  Host extends Node = Node,
  const OwnProps extends NodeExports = Record<never, never>,
  const OwnSignals extends NodeSignals = Record<never, never>,
  State extends NodeScriptState = undefined,
>(def: NodeScriptDef<Host, OwnProps, OwnSignals, State>): NodeScriptDef<Host, OwnProps, OwnSignals, State> {
  return def;
}

export function validateNodeScriptDef(value: unknown, context: string): AnyNodeScriptDef {
  if (!Guard.IsObject(value) || Guard.IsArray(value)) {
    throw new TypeError(`${context}: expected a script definition object.`);
  }
  if ('target' in value && value.target !== undefined && typeof value.target !== 'function') {
    throw new TypeError(`${context}: script target must be a Node constructor.`);
  }
  if ('props' in value && value.props !== undefined) {
    if (!Guard.IsObject(value.props) || Guard.IsArray(value.props)) {
      throw new TypeError(`${context}: script props must be a Prop schema record.`);
    }
  }
  if ('signals' in value && value.signals !== undefined) {
    if (!Guard.IsObject(value.signals) || Guard.IsArray(value.signals)) {
      throw new TypeError(`${context}: script signals must be a signal definition record.`);
    }
  }
  for (const hook of ['setup', 'onEnterTree', 'onReady', 'onUpdate', 'onExitTree'] as const) {
    if (hook in value && value[hook] !== undefined && typeof value[hook] !== 'function') {
      throw new TypeError(`${context}: script ${hook} must be a function.`);
    }
  }
  if ('actions' in value && value.actions !== undefined) {
    if (!Guard.IsObject(value.actions) || Guard.IsArray(value.actions)) {
      throw new TypeError(`${context}: script actions must be a function record.`);
    }
    for (const [key, handler] of Object.entries(value.actions)) {
      if (key.trim().length === 0 || typeof handler !== 'function') {
        throw new TypeError(`${context}: script action "${key}" must be a function.`);
      }
    }
  }
  return value;
}

export interface NodeScriptHostBridge {
  readonly node: Node;
  emitDynamic(signalName: string, ...args: Array<unknown>): void;
  connectDynamic(
    source: Node,
    signalName: string,
    listener: SignalListener<Array<unknown>>,
    options?: SignalConnectOptions,
  ): () => void;
}

export class NodeScriptAttachment {
  readonly source: string;
  readonly def: AnyNodeScriptDef;
  readonly #bridge: NodeScriptHostBridge;
  readonly #propSchemas: NodeExports;
  readonly #propValues = new Map<string, JsonValue>();
  readonly #propsProxy: JsonObject;
  readonly #cleanups = new Set<() => void>();
  readonly #state: NodeScriptState;
  readonly #ctx: NodeScriptContext<Node, JsonObject, NodeScriptState>;
  #disposed = false;

  constructor(
    source: string,
    def: AnyNodeScriptDef,
    bridge: NodeScriptHostBridge,
    initialProps?: JsonObject,
    cloneNonFresh = false,
  ) {
    this.source = source;
    this.def = def;
    this.#bridge = bridge;
    this.#propSchemas = def.props ?? {};

    for (const [key, schema] of Object.entries(this.#propSchemas)) {
      const defaultValue = cloneExportDefault(schema, key, `script(${source})`);
      this.#propValues.set(key, defaultValue);
    }

    const propValues = this.#propValues;
    const propSchemas = this.#propSchemas;
    this.#propsProxy = new Proxy<JsonObject>(
      {},
      {
        get(_target, prop) {
          return typeof prop === 'string' ? propValues.get(prop) : undefined;
        },
        set(_target, prop, rawValue: unknown) {
          if (typeof prop !== 'string' || !globalThis.Object.hasOwn(propSchemas, prop)) {
            throw new TypeError(`script("${source}"): property "${String(prop)}" is not declared in script props.`);
          }
          const validated = validateExportedValue(propSchemas[prop], rawValue, prop, `script(${source})`);
          propValues.set(prop, validated);
          return true;
        },
        has(_target, prop) {
          return typeof prop === 'string' && globalThis.Object.hasOwn(propSchemas, prop);
        },
        ownKeys() {
          return Object.keys(propSchemas);
        },
        getOwnPropertyDescriptor(_target, prop) {
          if (typeof prop === 'string' && globalThis.Object.hasOwn(propSchemas, prop)) {
            return {
              enumerable: true,
              configurable: true,
              value: propValues.get(prop),
            };
          }
          return undefined;
        },
      },
    );

    if (initialProps) {
      this.applyProps(initialProps, `script("${source}").props`, cloneNonFresh);
    }

    const connect = (
      sourceNodeOrPath: Node | string,
      signal: string,
      listener: SignalListener<Array<unknown>>,
      options?: SignalConnectOptions,
    ): (() => void) => {
      const targetNode =
        typeof sourceNodeOrPath === 'string' ? this.#bridge.node.getNode(sourceNodeOrPath) : sourceNodeOrPath;
      if (!targetNode) {
        throw new TypeError(`script("${this.source}"): signal source "${String(sourceNodeOrPath)}" not found.`);
      }
      const unbind = this.#bridge.connectDynamic(targetNode, signal, listener, options);
      this.#cleanups.add(unbind);
      return () => {
        if (this.#cleanups.delete(unbind)) {
          unbind();
        }
      };
    };

    const getNode = (path: string) => this.#bridge.node.getNode(path);
    const emitSignal = (name: string, ...args: Array<unknown>) => this.#bridge.emitDynamic(name, ...args);

    const setupCtx: NodeScriptContext<Node, JsonObject, undefined> = Object.freeze({
      node: this.#bridge.node,
      props: this.#propsProxy,
      state: undefined,
      getNode,
      emitSignal,
      connect,
    });

    try {
      this.#state = this.def.setup?.(setupCtx);
    } catch (error) {
      this.dispose();
      throw error;
    }
    this.#ctx = Object.freeze({
      node: this.#bridge.node,
      props: this.#propsProxy,
      state: this.#state,
      getNode,
      emitSignal,
      connect,
    });
  }

  get props(): Readonly<JsonObject> {
    return this.#propsProxy;
  }

  applyProps(props: JsonObject, path: string, cloneNonFresh = false): void {
    for (const [key, value] of Object.entries(props)) {
      if (!globalThis.Object.hasOwn(this.#propSchemas, key)) {
        throw new TypeError(`${path}.${key}: not declared by script "${this.source}".`);
      }
      const validator = resolvePropValidator(this.#propSchemas[key]);
      const validated = validator.validate(value, key, `script(${this.source})`);
      const stored =
        cloneNonFresh && !validator.returnsFreshObject && validated !== null && typeof validated === 'object'
          ? cloneJsonFast(validated)
          : validated;
      this.#propValues.set(key, stored);
    }
  }

  /** @internal Shallow snapshot of already-validated props for merging before re-validation. */
  getValidatedPropsSnapshot(): JsonObject {
    const result: JsonObject = {};
    for (const [key, value] of this.#propValues) {
      if (key === '__proto__') {
        Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  serializeProps(): JsonObject {
    const result: JsonObject = {};
    for (const [key, schema] of Object.entries(this.#propSchemas)) {
      const raw = copyJson(this.#propValues.get(key), `${this.source}.props.${key}`);
      validateExportedValue(schema, raw, key, `script(${this.source})`);
      if (key === '__proto__') {
        Object.defineProperty(result, key, { value: raw, enumerable: true, writable: true, configurable: true });
      } else {
        result[key] = raw;
      }
    }
    return result;
  }

  toData(): NodeScriptData {
    const props = this.serializeProps();
    if (Object.keys(props).length > 0) {
      return { source: this.source, props };
    }
    return { source: this.source };
  }

  hasSignal(name: string): boolean {
    return Boolean(this.def.signals && globalThis.Object.hasOwn(this.def.signals, name));
  }

  hasAction(name: string): boolean {
    return Boolean(this.def.actions && globalThis.Object.hasOwn(this.def.actions, name));
  }

  invokeAction(name: string, ...args: Array<unknown>): void {
    const handler = this.def.actions?.[name];
    if (!handler) {
      throw new TypeError(`script("${this.source}"): unknown action "${name}".`);
    }
    handler(this.#ctx, ...args);
  }

  onEnterTree(): void {
    this.def.onEnterTree?.(this.#ctx);
  }

  onReady(): void {
    this.def.onReady?.(this.#ctx);
  }

  onUpdate(dt: number): void {
    this.def.onUpdate?.(this.#ctx, dt);
  }

  onExitTree(): void {
    this.def.onExitTree?.(this.#ctx);
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const unbind of [...this.#cleanups].reverse()) {
      unbind();
    }
    this.#cleanups.clear();
  }
}
