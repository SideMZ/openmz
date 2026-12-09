import type { TSchema } from 'typebox';
import { Guard } from 'typebox/guard';
import { emitNodePropertyChanged, Node } from '../node/node.ts';
import type { NodeConstructor } from '../node/node.ts';
import { cloneJsonFast, jsonEqual } from '../schema/schema.ts';
import type { JsonValue } from '../schema/schema.ts';
import type {
  ActionMapOf,
  NODE_ACTIONS,
  NODE_SIGNALS,
  NodeActions,
  NodeSignals,
  SignalMapOf,
} from '../signal/signal.ts';
import { cloneExportDefault, resolvePropValidator } from './props.ts';
import type { ExportedProps, NodeExports, ResolvedPropValidator } from './props.ts';

interface NodePropertyDescriptor {
  readonly get?: (this: Node) => JsonValue;
  readonly set?: (this: Node, value: unknown) => void;
}

interface GeneratedPropMeta {
  readonly schema: TSchema;
  readonly primitive: boolean;
  readonly returnsFreshObject: boolean;
  readonly immutable: boolean;
}

interface CachedAccessor {
  readonly getter?: (this: Node) => JsonValue;
  readonly getterMeta?: GeneratedPropMeta;
  readonly setter?: (this: Node, value: unknown) => void;
  readonly setterMeta?: GeneratedPropMeta;
}

export interface GeneratedReadResult {
  readonly value: JsonValue;
  readonly primitive: boolean;
  readonly immutable: boolean;
}

export interface CompiledExportEntry {
  readonly key: string;
  readonly schema: TSchema;
  readonly validator: ResolvedPropValidator;
  readonly getter?: (this: Node) => JsonValue;
  readonly setter?: (this: Node, value: unknown) => void;
}

export interface CompiledExportPlan {
  readonly exports: NodeExports;
  readonly entries: ReadonlyArray<CompiledExportEntry>;
  readonly byKey: ReadonlyMap<string, CompiledExportEntry>;
}

const generatedSetters = new WeakMap<object, GeneratedPropMeta>();
const generatedGetters = new WeakMap<object, GeneratedPropMeta>();
const accessorCache = new WeakMap<object, Map<string, CachedAccessor | null>>();
const exportPlanCache = new WeakMap<object, CompiledExportPlan>();

function findPrototypeDescriptor(startProto: unknown, key: string): NodePropertyDescriptor | undefined {
  for (let current: unknown = startProto; current !== null && typeof current === 'object';) {
    const descriptor: NodePropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(current, key);
    if (descriptor) {
      return descriptor;
    }
    current = Object.getPrototypeOf(current);
  }
  return undefined;
}

function resolveCachedAccessor(node: Node, key: string): CachedAccessor | null {
  const proto: unknown = Object.getPrototypeOf(node);
  if (proto === null || typeof proto !== 'object') {
    return null;
  }
  let byKey = accessorCache.get(proto);
  if (byKey) {
    const cached = byKey.get(key);
    if (cached !== undefined) {
      return cached;
    }
  }
  const descriptor = findPrototypeDescriptor(proto, key);
  let found: CachedAccessor | null = null;
  if (descriptor) {
    const { get, set } = descriptor;
    const getterMeta = get ? generatedGetters.get(get) : undefined;
    const setterMeta = set ? generatedSetters.get(set) : undefined;
    found = {
      getter: getterMeta ? get : undefined,
      getterMeta,
      setter: set,
      setterMeta,
    };
  }
  if (!byKey) {
    byKey = new Map();
    accessorCache.set(proto, byKey);
  }
  byKey.set(key, found);
  return found;
}

/** @internal Return a cached per-prototype/constructor export plan for serialization and prop application. */
export function getCompiledExportPlan(ctor: NodeConstructor, node: Node): CompiledExportPlan {
  const proto: unknown = Object.getPrototypeOf(node);
  const validProto = proto !== null && typeof proto === 'object' ? proto : null;
  if (validProto) {
    const cached = exportPlanCache.get(validProto);
    if (cached && cached.exports === ctor.exports) {
      return cached;
    }
  }
  const exportsMap = ctor.exports;
  const keys = Object.keys(exportsMap);
  const entries = new Array<CompiledExportEntry>(keys.length);
  const byKey = new Map<string, CompiledExportEntry>();
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const schema = exportsMap[key];
    const validator = resolvePropValidator(schema);
    const descriptor = findPrototypeDescriptor(validProto, key);
    const get = descriptor?.get;
    const set = descriptor?.set;
    const getterMeta = get ? generatedGetters.get(get) : undefined;
    const setterMeta = set ? generatedSetters.get(set) : undefined;
    const entry: CompiledExportEntry = {
      key,
      schema,
      validator,
      getter: getterMeta?.schema === schema ? get : undefined,
      setter: setterMeta?.schema === schema ? set : undefined,
    };
    entries[i] = entry;
    byKey.set(key, entry);
  }
  const plan: CompiledExportPlan = { exports: exportsMap, entries, byKey };
  if (validProto) {
    exportPlanCache.set(validProto, plan);
  }
  return plan;
}

/** @internal Read a validated generated slot directly when `node[key]` matches `schema`. */
export function readGeneratedExportValue(node: Node, key: string, schema: TSchema): GeneratedReadResult | undefined {
  if (globalThis.Object.hasOwn(node, key)) {
    return undefined;
  }
  const accessor = resolveCachedAccessor(node, key);
  if (!accessor?.getter || !accessor.getterMeta || accessor.getterMeta.schema !== schema) {
    return undefined;
  }
  return {
    value: accessor.getter.call(node),
    primitive: accessor.getterMeta.primitive,
    immutable: accessor.getterMeta.immutable,
  };
}

export function writeExportedValue(node: Node, key: string, schema: TSchema, value: unknown): boolean {
  // A handwritten export can shadow an inherited generated setter.
  if (!globalThis.Object.hasOwn(node, key)) {
    const accessor = resolveCachedAccessor(node, key);
    if (accessor?.setter && accessor.setterMeta && accessor.setterMeta.schema === schema) {
      accessor.setter.call(node, value);
      return true;
    }
  }
  const validator = resolvePropValidator(schema);
  return Reflect.set(node, key, validator.validate(value, key, node.type));
}

/** @internal Write an already-parsed JsonValue, cloning mutable objects when reading from a shared template. */
export function writeValidatedExportedValue(
  node: Node,
  key: string,
  schema: TSchema,
  value: JsonValue,
  cloneNonFresh: boolean,
): boolean {
  if (!globalThis.Object.hasOwn(node, key)) {
    const accessor = resolveCachedAccessor(node, key);
    if (accessor?.setter && accessor.setterMeta && accessor.setterMeta.schema === schema) {
      const nextInput =
        cloneNonFresh && !accessor.setterMeta.returnsFreshObject && value !== null && typeof value === 'object'
          ? cloneJsonFast(value)
          : value;
      accessor.setter.call(node, nextInput);
      return true;
    }
  }
  const validator = resolvePropValidator(schema);
  const validated = validator.validate(value, key, node.type);
  const finalValue =
    cloneNonFresh && !validator.returnsFreshObject && validated !== null && typeof validated === 'object'
      ? cloneJsonFast(validated)
      : validated;
  return Reflect.set(node, key, finalValue);
}

export const RESERVED_NODE_KEYS = new Set<string>([
  'id',
  'type',
  'parent',
  'children',
  'childAdded',
  'childRemoved',
  'propertyChanged',
  'connectionsChanged',
  'scriptChanged',
  'connections',
  'scriptSource',
  'scriptProps',
  'attachScript',
  'detachScript',
  'getScriptData',
  'getNodeConstructor',
  'hasSignal',
  'hasUserSignal',
  'addUserSignal',
  'removeUserSignal',
  'getSignalDefs',
  'getActionDefs',
  'getSignal',
  'getDynamicSignal',
  'connect',
  'connectDynamic',
  'disconnect',
  'disconnectDynamic',
  'emitSignal',
  'emitDynamic',
  'waitFor',
  'waitForDynamic',
  'hasAction',
  'invokeAction',
  'connectAction',
  'replaceConnection',
  'disconnectAction',
  'clearConnections',
  'getIncomingConnections',
  'getOutgoingConnections',
  'activateTree',
  'deactivateTree',
  'updateTree',
  'addSibling',
  'addChild',
  'removeChild',
  'getChild',
  'getNode',
  'onEnterTree',
  'onReady',
  'onUpdate',
  'onExitTree',
]);

type DefinedNodeActionTarget<
  Base extends NodeConstructor,
  Own extends NodeExports,
  OwnSignals extends NodeSignals,
> = InstanceType<Base> &
  ExportedProps<Own> & {
    readonly [NODE_SIGNALS]: InstanceType<Base>[typeof NODE_SIGNALS] & SignalMapOf<OwnSignals>;
  };

export interface DefineNodeOptions<
  Base extends NodeConstructor = typeof Node,
  Own extends NodeExports = Record<never, never>,
  OwnSignals extends NodeSignals = Record<never, never>,
  OwnActions extends NodeActions<NoInfer<DefinedNodeActionTarget<Base, Own, OwnSignals>>> = Record<never, never>,
> {
  readonly type: string;
  readonly extends?: Base;
  readonly exports?: Own;
  readonly signals?: OwnSignals;
  readonly actions?: OwnActions & NodeActions<NoInfer<DefinedNodeActionTarget<Base, Own, OwnSignals>>>;
}

export type DefinedNodeExports<Base extends NodeConstructor, Own extends NodeExports> = Readonly<
  Omit<Base['exports'], keyof Own> & Own
>;

export type DefinedNodeSignals<Base extends NodeConstructor, OwnSignals extends NodeSignals> = Readonly<
  Omit<Base['signals'], keyof OwnSignals> & OwnSignals
>;

export type DefinedNodeActions<Base extends NodeConstructor, OwnActions extends NodeActions<never>> = Readonly<
  Omit<Base['actions'], keyof OwnActions> & OwnActions
>;

export type DefinedNodeInstance<
  Base extends NodeConstructor,
  Own extends NodeExports,
  OwnSignals extends NodeSignals = Record<never, never>,
  OwnActions extends NodeActions<never> = Record<never, never>,
> = InstanceType<Base> &
  ExportedProps<Own> & {
    readonly [NODE_SIGNALS]: InstanceType<Base>[typeof NODE_SIGNALS] & SignalMapOf<OwnSignals>;
    readonly [NODE_ACTIONS]: InstanceType<Base>[typeof NODE_ACTIONS] & ActionMapOf<OwnActions>;
  };

export interface DefinedNodeConstructor<
  Base extends NodeConstructor = typeof Node,
  Own extends NodeExports = Record<never, never>,
  OwnSignals extends NodeSignals = Record<never, never>,
  OwnActions extends NodeActions<never> = Record<never, never>,
> {
  readonly prototype: DefinedNodeInstance<Base, Own, OwnSignals, OwnActions>;
  readonly type: string;
  readonly exports: DefinedNodeExports<Base, Own>;
  readonly signals: DefinedNodeSignals<Base, OwnSignals>;
  readonly actions: DefinedNodeActions<Base, OwnActions>;
  new (id: string): DefinedNodeInstance<Base, Own, OwnSignals, OwnActions>;
}

export function defineNode<
  Base extends NodeConstructor = typeof Node,
  const Own extends NodeExports = Record<never, never>,
  const OwnSignals extends NodeSignals = Record<never, never>,
  const OwnActions extends NodeActions<NoInfer<DefinedNodeActionTarget<Base, Own, OwnSignals>>> = Record<never, never>,
>(
  options: DefineNodeOptions<Base, Own, OwnSignals, OwnActions>,
): DefinedNodeConstructor<Base, Own, OwnSignals, OwnActions>;
export function defineNode(options: DefineNodeOptions): NodeConstructor {
  if (!Guard.IsString(options.type) || options.type.trim().length === 0) {
    throw new TypeError('Node.make requires a non-empty string type.');
  }

  const BaseClass: NodeConstructor = options.extends ?? Node;
  const own: NodeExports = options.exports ?? {};
  const ownEntries = Object.entries(own);

  for (const [key] of ownEntries) {
    if (RESERVED_NODE_KEYS.has(key)) {
      throw new TypeError(
        `Cannot define ${options.type}: exported field "${key}" conflicts with reserved Node member.`,
      );
    }
  }

  const ownSignals: NodeSignals = options.signals ?? {};
  for (const key of Object.keys(ownSignals)) {
    if (key.trim().length === 0) {
      throw new TypeError(`Cannot define ${options.type}: signal name must be a non-empty string.`);
    }
  }

  const ownActions: NodeActions<Node> = options.actions ?? {};
  for (const [key, def] of Object.entries(ownActions)) {
    if (key.trim().length === 0) {
      throw new TypeError(`Cannot define ${options.type}: action name must be a non-empty string.`);
    }
    if (typeof def.invoke !== 'function') {
      throw new TypeError(`Cannot define ${options.type}: action "${key}" requires an invoke function.`);
    }
  }

  const mergedExports: NodeExports = Object.freeze({
    ...BaseClass.exports,
    ...own,
  });

  const mergedSignals: NodeSignals = Object.freeze({
    ...BaseClass.signals,
    ...ownSignals,
  });

  const mergedActions: NodeActions<Node> = Object.freeze({
    ...BaseClass.actions,
    ...ownActions,
  });

  const slotCount = ownEntries.length;
  if (slotCount === 0) {
    class DefinedNode extends BaseClass {
      static override readonly type: string = options.type;
      static override readonly exports: NodeExports = mergedExports;
      static override readonly signals: NodeSignals = mergedSignals;
      static override readonly actions: NodeActions<Node> = mergedActions;
    }
    Object.defineProperty(DefinedNode, 'name', { value: options.type });
    return DefinedNode;
  }

  const ownDefaults = ownEntries.map(([key, schema]) => {
    const value = cloneExportDefault(schema, key, options.type);
    const validator = resolvePropValidator(schema);
    const skipClone = value === null || typeof value !== 'object' || validator.immutable;
    return [value, skipClone] as const;
  });

  class DefinedNode extends BaseClass {
    static override readonly type: string = options.type;
    static override readonly exports: NodeExports = mergedExports;
    static override readonly signals: NodeSignals = mergedSignals;
    static override readonly actions: NodeActions<Node> = mergedActions;
    readonly #slots: Array<JsonValue>;

    constructor(id: string) {
      super(id);
      const values = new Array<JsonValue>(slotCount);
      for (let i = 0; i < slotCount; i++) {
        const [defaultValue, skipClone] = ownDefaults[i];
        values[i] = skipClone ? defaultValue : cloneJsonFast(defaultValue);
      }
      this.#slots = values;
    }

    static installAccessors(): void {
      for (let index = 0; index < ownEntries.length; index++) {
        const [key, schema] = ownEntries[index];
        const { validate, primitive, returnsFreshObject, immutable } = resolvePropValidator(schema);
        const meta: GeneratedPropMeta = { schema, primitive, returnsFreshObject, immutable };
        function get(this: DefinedNode): JsonValue {
          return this.#slots[index];
        }
        function set(this: DefinedNode, rawValue: unknown): void {
          const values = this.#slots;
          const nextValue = validate(rawValue, key, this.type);
          const currentValue = values[index];
          if (primitive ? !Object.is(currentValue, nextValue) : !jsonEqual(currentValue, nextValue)) {
            values[index] = nextValue;
            emitNodePropertyChanged(this, key);
          }
        }
        generatedGetters.set(get, meta);
        generatedSetters.set(set, meta);
        Object.defineProperty(DefinedNode.prototype, key, {
          configurable: true,
          get,
          set,
        });
      }
    }
  }

  Object.defineProperty(DefinedNode, 'name', { value: options.type });
  DefinedNode.installAccessors();

  return DefinedNode;
}
