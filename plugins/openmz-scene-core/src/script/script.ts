import { Guard } from 'typebox/guard';
import type { Node, NodeConstructor } from '../node/node.ts';
import { cloneJsonFast, copyJson, setJsonProperty } from '../schema/schema.ts';
import type { JsonObject, JsonValue, NodeScriptData } from '../schema/schema.ts';
import type { NodeSignals, SignalConnectOptions, SignalListener } from '../signal/signal.ts';
import { cloneExportDefault, resolvePropValidator } from './props.ts';
import type { ExportedProps, NodeExports, ResolvedPropValidator } from './props.ts';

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
  if (value.target !== undefined && typeof value.target !== 'function') {
    throw new TypeError(`${context}: script target must be a Node constructor.`);
  }
  if (value.props !== undefined) {
    if (!Guard.IsObject(value.props) || Guard.IsArray(value.props)) {
      throw new TypeError(`${context}: script props must be a Prop schema record.`);
    }
  }
  if (value.signals !== undefined) {
    if (!Guard.IsObject(value.signals) || Guard.IsArray(value.signals)) {
      throw new TypeError(`${context}: script signals must be a signal definition record.`);
    }
  }
  for (const hook of ['setup', 'onEnterTree', 'onReady', 'onUpdate', 'onExitTree'] as const) {
    if (value[hook] !== undefined && typeof value[hook] !== 'function') {
      throw new TypeError(`${context}: script ${hook} must be a function.`);
    }
  }
  if (value.actions !== undefined) {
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

interface CompiledScriptProp {
  readonly key: string;
  readonly defaultValue: JsonValue;
  readonly defaultIsPrimitive: boolean;
  readonly validator: ResolvedPropValidator;
}

interface CompiledScriptProps {
  readonly entries: ReadonlyArray<CompiledScriptProp>;
  readonly keys: ReadonlyArray<string>;
  readonly byKey: ReadonlyMap<string, CompiledScriptProp>;
}

const EMPTY_SCRIPT_PROPS: CompiledScriptProps = {
  entries: [],
  keys: [],
  byKey: new Map(),
};

const compiledScriptPropsCache = new WeakMap<NodeExports, CompiledScriptProps>();

function compileScriptProps(propSchemas: NodeExports | undefined, source: string): CompiledScriptProps {
  if (!propSchemas) {
    return EMPTY_SCRIPT_PROPS;
  }
  const cached = compiledScriptPropsCache.get(propSchemas);
  if (cached) {
    return cached;
  }
  const rawEntries = Object.entries(propSchemas);
  if (rawEntries.length === 0) {
    compiledScriptPropsCache.set(propSchemas, EMPTY_SCRIPT_PROPS);
    return EMPTY_SCRIPT_PROPS;
  }
  const entries: Array<CompiledScriptProp> = [];
  const keys: Array<string> = [];
  const byKey = new Map<string, CompiledScriptProp>();
  const ownerLabel = `script(${source})`;
  for (const [key, schema] of rawEntries) {
    const defaultValue = cloneExportDefault(schema, key, ownerLabel);
    const compiled: CompiledScriptProp = {
      key,
      defaultValue,
      defaultIsPrimitive: defaultValue === null || typeof defaultValue !== 'object',
      validator: resolvePropValidator(schema),
    };
    entries.push(compiled);
    keys.push(key);
    byKey.set(key, compiled);
  }
  const compiledProps: CompiledScriptProps = { entries, keys, byKey };
  compiledScriptPropsCache.set(propSchemas, compiledProps);
  return compiledProps;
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
  readonly #compiledProps: CompiledScriptProps;
  readonly #propValues?: Map<string, JsonValue>;
  readonly #propsProxy: JsonObject;
  #cleanups?: Set<() => void>;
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
    const compiledProps = compileScriptProps(def.props, source);
    this.#compiledProps = compiledProps;

    let propValues: Map<string, JsonValue> | undefined;
    if (compiledProps.entries.length > 0) {
      propValues = new Map<string, JsonValue>();
      for (const entry of compiledProps.entries) {
        propValues.set(entry.key, entry.defaultIsPrimitive ? entry.defaultValue : cloneJsonFast(entry.defaultValue));
      }
      this.#propValues = propValues;
    }

    const byKey = compiledProps.byKey;
    const keys = compiledProps.keys;
    this.#propsProxy = new Proxy<JsonObject>(
      {},
      {
        get(_target, prop) {
          return propValues && typeof prop === 'string' ? propValues.get(prop) : undefined;
        },
        set(_target, prop, rawValue: unknown) {
          const compiled = typeof prop === 'string' ? byKey.get(prop) : undefined;
          if (!compiled || !propValues) {
            throw new TypeError(`script("${source}"): property "${String(prop)}" is not declared in script props.`);
          }
          const validated = compiled.validator.validate(rawValue, compiled.key, `script(${source})`);
          propValues.set(compiled.key, validated);
          return true;
        },
        has(_target, prop) {
          return typeof prop === 'string' && byKey.has(prop);
        },
        ownKeys() {
          return keys.slice();
        },
        getOwnPropertyDescriptor(_target, prop) {
          if (propValues && typeof prop === 'string' && byKey.has(prop)) {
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
      const cleanups = (this.#cleanups ??= new Set());
      cleanups.add(unbind);
      return () => {
        if (this.#cleanups?.delete(unbind)) {
          unbind();
        }
      };
    };

    const getNode = (path: string) => this.#bridge.node.getNode(path);
    const emitSignal = (name: string, ...args: Array<unknown>) => this.#bridge.emitDynamic(name, ...args);

    if (this.def.setup) {
      const setupCtx: NodeScriptContext<Node, JsonObject, undefined> = Object.freeze({
        node: this.#bridge.node,
        props: this.#propsProxy,
        state: undefined,
        getNode,
        emitSignal,
        connect,
      });
      try {
        this.#state = this.def.setup(setupCtx);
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
    } else {
      this.#state = undefined;
      this.#ctx = Object.freeze({
        node: this.#bridge.node,
        props: this.#propsProxy,
        state: undefined,
        getNode,
        emitSignal,
        connect,
      });
    }
  }

  get props(): Readonly<JsonObject> {
    return this.#propsProxy;
  }

  applyProps(props: JsonObject, path: string, cloneNonFresh = false): void {
    const byKey = this.#compiledProps.byKey;
    const propValues = this.#propValues;
    for (const key of Object.keys(props)) {
      const compiled = byKey.get(key);
      if (!compiled || !propValues) {
        throw new TypeError(`${path}.${key}: not declared by script "${this.source}".`);
      }
      const validated = compiled.validator.validate(props[key], key, `script(${this.source})`);
      const stored =
        cloneNonFresh && !compiled.validator.returnsFreshObject && validated !== null && typeof validated === 'object'
          ? cloneJsonFast(validated)
          : validated;
      propValues.set(key, stored);
    }
  }

  /** @internal Shallow snapshot of already-validated props for merging before re-validation. */
  getValidatedPropsSnapshot(): JsonObject {
    const result: JsonObject = {};
    if (this.#propValues) {
      for (const [key, value] of this.#propValues) {
        setJsonProperty(result, key, value);
      }
    }
    return result;
  }

  serializeProps(): JsonObject {
    const result: JsonObject = {};
    const propValues = this.#propValues;
    if (!propValues) {
      return result;
    }
    for (const { key, validator } of this.#compiledProps.entries) {
      const current = propValues.get(key);
      if (validator.primitive && current !== undefined) {
        setJsonProperty(result, key, current);
        continue;
      }
      const raw = copyJson(current, `${this.source}.props.${key}`);
      validator.validate(raw, key, `script(${this.source})`);
      setJsonProperty(result, key, raw);
    }
    return result;
  }

  toData(): NodeScriptData {
    if (this.#compiledProps.entries.length === 0) {
      return { source: this.source };
    }
    return { source: this.source, props: this.serializeProps() };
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
    if (this.#cleanups) {
      for (const unbind of [...this.#cleanups].reverse()) {
        unbind();
      }
      this.#cleanups.clear();
    }
  }
}
