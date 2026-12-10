import { Guard } from 'typebox/guard';
import type { Node, NodeConstructor } from '../node/node.ts';
import { cloneJsonFast, jsonEqual, setJsonProperty } from '../schema/schema.ts';
import type { JsonObject, JsonValue, NodeScriptData } from '../schema/schema.ts';
import { ON_SIGNAL_FINISHED } from '../signal/signal.ts';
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

const SCRIPT_HOOKS = ['setup', 'onEnterTree', 'onReady', 'onUpdate', 'onExitTree'] as const;

function formatContext(context: string | ReadonlyArray<string | number>): string {
  return typeof context === 'string' ? context : context.join('');
}

function validateNodeScriptDefImpl(value: unknown, context: string | ReadonlyArray<string | number>): AnyNodeScriptDef {
  if (!Guard.IsObject(value) || Guard.IsArray(value)) {
    throw new TypeError(`${formatContext(context)}: expected a script definition object.`);
  }
  if (value.target !== undefined && typeof value.target !== 'function') {
    throw new TypeError(`${formatContext(context)}: script target must be a Node constructor.`);
  }
  if (value.props !== undefined) {
    if (!Guard.IsObject(value.props) || Guard.IsArray(value.props)) {
      throw new TypeError(`${formatContext(context)}: script props must be a Prop schema record.`);
    }
  }
  if (value.signals !== undefined) {
    if (!Guard.IsObject(value.signals) || Guard.IsArray(value.signals)) {
      throw new TypeError(`${formatContext(context)}: script signals must be a signal definition record.`);
    }
  }
  for (const hook of SCRIPT_HOOKS) {
    if (value[hook] !== undefined && typeof value[hook] !== 'function') {
      throw new TypeError(`${formatContext(context)}: script ${hook} must be a function.`);
    }
  }
  if (value.actions !== undefined) {
    if (!Guard.IsObject(value.actions) || Guard.IsArray(value.actions)) {
      throw new TypeError(`${formatContext(context)}: script actions must be a function record.`);
    }
    for (const [key, handler] of Object.entries(value.actions)) {
      if (key.trim().length === 0 || typeof handler !== 'function') {
        throw new TypeError(`${formatContext(context)}: script action "${key}" must be a function.`);
      }
    }
  }
  return value;
}

export function validateNodeScriptDef(value: unknown, context: string): AnyNodeScriptDef {
  return validateNodeScriptDefImpl(value, context);
}

/** @internal Validate a script definition with deferred path formatting. */
export function validateNodeScriptDefAtPath(
  value: unknown,
  pathSegments: ReadonlyArray<string | number>,
): AnyNodeScriptDef {
  return validateNodeScriptDefImpl(value, pathSegments);
}

interface CompiledScriptProp {
  readonly index: number;
  readonly key: string;
  readonly validator: ResolvedPropValidator;
}

interface CompiledScriptProps {
  readonly entries: ReadonlyArray<CompiledScriptProp>;
  readonly byKey: ReadonlyMap<string, CompiledScriptProp>;
  readonly defaultValues: ReadonlyArray<JsonValue>;
  readonly mutableIndices: ReadonlyArray<number>;
  readonly createPropsProxy?: (slots: Array<JsonValue>, source: string) => JsonObject;
}

const EMPTY_SCRIPT_PROPS: CompiledScriptProps = {
  entries: [],
  byKey: new Map(),
  defaultValues: [],
  mutableIndices: [],
};

const emptyPropsTarget: JsonObject = {};
Object.setPrototypeOf(emptyPropsTarget, null);
Object.freeze(emptyPropsTarget);

const EMPTY_PROPS_PROXY: JsonObject = new Proxy<JsonObject>(emptyPropsTarget, {
  set(_target, prop) {
    throw new TypeError(`script: property "${String(prop)}" is not declared in script props.`);
  },
});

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
  const entries = new Array<CompiledScriptProp>(rawEntries.length);
  const byKey = new Map<string, CompiledScriptProp>();
  const defaultValues = new Array<JsonValue>(rawEntries.length);
  const mutableIndices: Array<number> = [];
  const compileOwnerLabel = `script(${source})`;

  const propKeys = rawEntries.map(([key]) => key);

  class ScriptPropsHolder {
    [key: string]: JsonValue;
    readonly #slots: Array<JsonValue>;
    readonly #source: string;

    constructor(slots: Array<JsonValue>, instanceSource: string) {
      this.#slots = slots;
      this.#source = instanceSource;
    }

    static readonly proxyHandler: ProxyHandler<ScriptPropsHolder> = {
      get(target, prop) {
        return typeof prop === 'string' ? target[prop] : undefined;
      },
      set(target, prop, value) {
        if (typeof prop === 'string' && prop in target) {
          return Reflect.set(target, prop, value);
        }
        throw new TypeError(`script("${target.#source}"): property "${String(prop)}" is not declared in script props.`);
      },
      defineProperty(_target, prop) {
        throw new TypeError(`script: cannot define property "${String(prop)}" on script props.`);
      },
      ownKeys() {
        return propKeys;
      },
      getOwnPropertyDescriptor(target, prop) {
        if (typeof prop === 'string' && prop in target) {
          return {
            enumerable: true,
            configurable: true,
            writable: true,
            value: target[prop],
          };
        }
        return undefined;
      },
    };

    static createDescriptors(): PropertyDescriptorMap {
      const map: PropertyDescriptorMap = {};
      for (let index = 0; index < rawEntries.length; index++) {
        const [key, schema] = rawEntries[index];
        const validator = resolvePropValidator(schema);
        const defaultValue = cloneExportDefault(schema, key, compileOwnerLabel, validator);
        defaultValues[index] = defaultValue;
        if (defaultValue !== null && typeof defaultValue === 'object' && !validator.immutable) {
          mutableIndices.push(index);
        }
        const compiled: CompiledScriptProp = {
          index,
          key,
          validator,
        };
        entries[index] = compiled;
        byKey.set(key, compiled);

        function get(this: ScriptPropsHolder): JsonValue {
          return this.#slots[index];
        }
        function set(this: ScriptPropsHolder, rawValue: unknown): void {
          this.#slots[index] = validator.validate(rawValue, key, `script(${this.#source})`);
        }
        Object.defineProperty(map, key, {
          enumerable: true,
          configurable: true,
          value: {
            enumerable: true,
            configurable: false,
            get,
            set,
          },
        });
      }
      return map;
    }
  }
  Reflect.deleteProperty(ScriptPropsHolder.prototype, 'constructor');
  Object.setPrototypeOf(ScriptPropsHolder.prototype, null);
  Object.defineProperties(ScriptPropsHolder.prototype, ScriptPropsHolder.createDescriptors());

  const compiledProps: CompiledScriptProps = {
    entries,
    byKey,
    defaultValues,
    mutableIndices,
    createPropsProxy: (slots, instanceSource) =>
      new Proxy(new ScriptPropsHolder(slots, instanceSource), ScriptPropsHolder.proxyHandler),
  };
  compiledScriptPropsCache.set(propSchemas, compiledProps);
  return compiledProps;
}

/** A merged prefab script can contain both editor-written and authored values. */
export type NormalizedScriptProps = boolean | ReadonlySet<string>;
export interface ScriptInput {
  source: string;
  props?: JsonObject;
  normalized?: NormalizedScriptProps;
}

export function isNormalizedProp(normalized: NormalizedScriptProps | undefined, key: string): boolean {
  return typeof normalized === 'boolean' ? normalized : (normalized?.has(key) ?? false);
}

/** Snapshot template props for editor diffs without running user setup. */
export function snapshotScriptData(script: ScriptInput, def: AnyNodeScriptDef): NodeScriptData {
  const { entries, defaultValues } = compileScriptProps(def.props, script.source);
  if (!entries.length) {
    return { source: script.source };
  }
  const props: JsonObject = {};
  for (const { key, index, validator } of entries) {
    const value =
      script.props && globalThis.Object.hasOwn(script.props, key)
        ? validator.validate(
            cloneJsonFast(script.props[key]),
            key,
            `script(${script.source})`,
            isNormalizedProp(script.normalized, key),
          )
        : defaultValues[index];
    setJsonProperty(props, key, cloneJsonFast(value));
  }
  return { source: script.source, props };
}

export class NodeScriptAttachment {
  readonly source: string;
  readonly def: AnyNodeScriptDef;
  readonly #node: Node;
  readonly #compiledProps: CompiledScriptProps;
  readonly #slots?: Array<JsonValue>;
  readonly #propsProxy: JsonObject;
  #cleanups?: Set<() => void>;
  #ctx!: NodeScriptContext<Node, JsonObject, NodeScriptState>;
  initialized = false;
  #disposed = false;

  constructor(
    source: string,
    def: AnyNodeScriptDef,
    node: Node,
    initialProps?: JsonObject,
    cloneNonFresh = false,
    normalized?: NormalizedScriptProps,
  ) {
    this.source = source;
    this.def = def;
    this.#node = node;
    const compiledProps = compileScriptProps(def.props, source);
    this.#compiledProps = compiledProps;

    if (compiledProps.createPropsProxy) {
      const slots = compiledProps.defaultValues.slice();
      const mutableIndices = compiledProps.mutableIndices;
      for (let i = 0; i < mutableIndices.length; i++) {
        const index = mutableIndices[i];
        slots[index] = cloneJsonFast(slots[index]);
      }
      this.#slots = slots;
      this.#propsProxy = compiledProps.createPropsProxy(slots, source);
    } else {
      this.#propsProxy = EMPTY_PROPS_PROXY;
    }

    if (initialProps) {
      this.applyProps(initialProps, cloneNonFresh, normalized);
    }
  }

  setup(): void {
    const connect = (
      sourceNodeOrPath: Node | string,
      signal: string,
      listener: SignalListener<Array<unknown>>,
      options?: SignalConnectOptions,
    ): (() => void) => {
      if (this.#disposed) {
        throw new TypeError('Cannot connect a detached script.');
      }
      const targetNode = typeof sourceNodeOrPath === 'string' ? this.#node.getNode(sourceNodeOrPath) : sourceNodeOrPath;
      if (!targetNode) {
        throw new TypeError(`script("${this.source}"): signal source "${String(sourceNodeOrPath)}" not found.`);
      }
      const cleanups = (this.#cleanups ??= new Set());
      const unbind = targetNode.connectDynamic(signal, listener, {
        ...options,
        [ON_SIGNAL_FINISHED]: () => {
          cleanups.delete(unbind);
        },
      });
      cleanups.add(unbind);
      return () => {
        if (this.#cleanups?.delete(unbind)) {
          unbind();
        }
      };
    };

    const getNode = (path: string) => this.#node.getNode(path);
    const emitSignal = (name: string, ...args: Array<unknown>) => this.#node.emitDynamic(name, ...args);

    const setupCtx = Object.freeze({
      node: this.#node,
      props: this.#propsProxy,
      state: undefined,
      getNode,
      emitSignal,
      connect,
    });
    this.#ctx = setupCtx;
    const state = this.def.setup?.(setupCtx);
    if (state !== undefined) {
      this.#ctx = Object.freeze({ ...setupCtx, state });
    }
    this.initialized = true;
  }

  get props(): Readonly<JsonObject> {
    return this.#propsProxy;
  }

  applyProps(props: JsonObject, cloneNonFresh: boolean, normalized?: NormalizedScriptProps): void {
    const byKey = this.#compiledProps.byKey;
    const slots = this.#slots;
    if (!slots) {
      for (const key of Object.keys(props)) {
        throw new TypeError(`script("${this.source}").props.${key}: not declared by script "${this.source}".`);
      }
      return;
    }
    let ownerLabel: string | undefined;
    for (const key of Object.keys(props)) {
      const compiled = byKey.get(key);
      if (!compiled) {
        throw new TypeError(`script("${this.source}").props.${key}: not declared by script "${this.source}".`);
      }
      const validated = compiled.validator.validate(
        props[key],
        key,
        (ownerLabel ??= `script(${this.source})`),
        isNormalizedProp(normalized, key),
      );
      slots[compiled.index] =
        cloneNonFresh && !compiled.validator.returnsFreshObject && validated !== null && typeof validated === 'object'
          ? cloneJsonFast(validated)
          : validated;
    }
  }

  /** @internal Shallow snapshot of already-validated props for merging before re-validation. */
  getValidatedPropsSnapshot(): JsonObject {
    const result: JsonObject = {};
    const slots = this.#slots;
    if (slots) {
      const entries = this.#compiledProps.entries;
      for (let i = 0; i < entries.length; i++) {
        setJsonProperty(result, entries[i].key, slots[i]);
      }
    }
    return result;
  }

  toData(): NodeScriptData {
    const data: NodeScriptData = { source: this.source };
    const slots = this.#slots;
    if (!slots) {
      return data;
    }
    const result: JsonObject = {};
    const entries = this.#compiledProps.entries;
    let ownerLabel: string | undefined;
    for (let i = 0; i < entries.length; i++) {
      const { key, validator } = entries[i];
      if (validator.customNormalized) {
        data.normalized = true;
      }
      const current = slots[i];
      if (validator.primitive || validator.immutable) {
        setJsonProperty(result, key, current);
        continue;
      }
      const owner = (ownerLabel ??= `script(${this.source})`);
      setJsonProperty(result, key, validator.serializeValue(current, key, owner, `${this.source}.props.${key}`));
    }
    data.props = result;
    return data;
  }

  matchesData(expected: NodeScriptData): boolean {
    if (this.source !== expected.source) {
      return false;
    }
    const entries = this.#compiledProps.entries;
    const slots = this.#slots;
    if (!slots) {
      return expected.props === undefined;
    }
    const expectedProps = expected.props;
    if (!expectedProps) {
      return false;
    }
    if (Object.keys(expectedProps).length !== entries.length) {
      return false;
    }
    let ownerLabel: string | undefined;
    for (let i = 0; i < entries.length; i++) {
      const { key, validator } = entries[i];
      if (!globalThis.Object.hasOwn(expectedProps, key)) {
        return false;
      }
      const current = slots[i];
      const value =
        validator.primitive || validator.immutable
          ? current
          : validator.serializeValue(
              current,
              key,
              (ownerLabel ??= `script(${this.source})`),
              `${this.source}.props.${key}`,
            );
      if (!jsonEqual(value, expectedProps[key])) {
        return false;
      }
    }
    return true;
  }

  hasSignal(name: string): boolean {
    return Boolean(this.def.signals && globalThis.Object.hasOwn(this.def.signals, name));
  }

  hasAction(name: string): boolean {
    return Boolean(this.def.actions && globalThis.Object.hasOwn(this.def.actions, name));
  }

  tryInvokeAction(name: string, args: ReadonlyArray<unknown>): boolean {
    const actions = this.def.actions;
    if (!actions || !globalThis.Object.hasOwn(actions, name)) {
      return false;
    }
    actions[name](this.#ctx, ...args);
    return true;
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
