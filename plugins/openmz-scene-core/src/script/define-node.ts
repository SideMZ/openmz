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
import { isContainer, observeMutableProperty } from './mutable-property.ts';

interface NodePropertyDescriptor {
  readonly get?: (this: Node) => JsonValue;
  readonly set?: (this: Node, value: unknown) => void;
}

export interface CompiledExportEntry {
  readonly key: string;
  readonly validator: ResolvedPropValidator;
  readonly getter?: (this: Node) => JsonValue;
  readonly setter?: (this: Node, value: unknown, normalized?: boolean) => void;
}

export interface CompiledExportPlan {
  readonly exports: NodeExports;
  readonly entries: ReadonlyArray<CompiledExportEntry>;
  readonly byKey: ReadonlyMap<string, CompiledExportEntry>;
}

const generatedSetters = new WeakMap<object, TSchema>();
const generatedGetters = new WeakMap<object, { schema: TSchema; raw(this: Node): JsonValue }>();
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
    const generated = get && generatedGetters.get(get);
    const set = descriptor?.set;
    const entry: CompiledExportEntry = {
      key,
      validator,
      // oxlint-disable-next-line typescript/unbound-method -- The serializer calls this getter with the owning node as its receiver.
      getter: generated?.schema === schema ? generated.raw : undefined,
      setter: set && generatedSetters.get(set) === schema ? set : undefined,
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

export function writeExportedValue(node: Node, key: string, value: unknown): boolean {
  const entry = getCompiledExportPlan(node.getNodeConstructor(), node).byKey.get(key);
  if (!entry) {
    return false;
  }
  // A handwritten export can shadow an inherited generated setter.
  if (entry.setter && !globalThis.Object.hasOwn(node, key)) {
    entry.setter.call(node, value);
    return true;
  }
  return Reflect.set(node, key, entry.validator.validate(value, key, node.type));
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

  const defaultValues = new Array<JsonValue>(slotCount);
  const mutableIndices: Array<number> = [];
  const validators = ownEntries.map(([key, schema], index) => {
    const validator = resolvePropValidator(schema);
    const value = cloneExportDefault(schema, key, options.type, validator);
    defaultValues[index] = value;
    if (value !== null && typeof value === 'object' && !validator.immutable) {
      mutableIndices.push(index);
    }
    return validator;
  });

  class DefinedNode extends BaseClass {
    static override readonly type: string = options.type;
    static override readonly exports: NodeExports = mergedExports;
    static override readonly signals: NodeSignals = mergedSignals;
    static override readonly actions: NodeActions<Node> = mergedActions;
    readonly #slots: Array<JsonValue>;

    constructor(id: string) {
      super(id);
      const values = defaultValues.slice();
      for (let i = 0; i < mutableIndices.length; i++) {
        const index = mutableIndices[i];
        values[index] = cloneJsonFast(values[index]);
      }
      this.#slots = values;
    }

    static installAccessors(): void {
      for (let index = 0; index < ownEntries.length; index++) {
        const [key, schema] = ownEntries[index];
        const { validate, primitive, immutable, returnsFreshObject } = validators[index];
        function raw(this: DefinedNode): JsonValue {
          return this.#slots[index];
        }
        const observers =
          primitive || immutable ? undefined : new WeakMap<DefinedNode, ReturnType<typeof observeMutableProperty>>();
        const get = observers
          ? function get(this: DefinedNode): JsonValue {
              const value = this.#slots[index];
              if (!isContainer(value)) {
                return value;
              }
              let wrap = observers.get(this);
              if (!wrap) {
                wrap = observeMutableProperty(
                  () => this.#slots[index],
                  (candidate) => validate(candidate, key, this.type, true),
                  () => emitNodePropertyChanged(this, key),
                  `${this.type}.${key}`,
                );
                observers.set(this, wrap);
              }
              return wrap(value);
            }
          : raw;
        const set = primitive
          ? function set(this: DefinedNode, rawValue: unknown, normalized?: boolean): void {
              const values = this.#slots;
              const nextValue = validate(rawValue, key, this.type, normalized);
              if (!Object.is(values[index], nextValue)) {
                values[index] = nextValue;
                emitNodePropertyChanged(this, key);
              }
            }
          : function set(this: DefinedNode, rawValue: unknown, normalized?: boolean): void {
              const values = this.#slots;
              const nextValue = validate(rawValue, key, this.type, normalized);
              if (!jsonEqual(values[index], nextValue)) {
                values[index] =
                  !immutable && !returnsFreshObject && isContainer(nextValue) ? cloneJsonFast(nextValue) : nextValue;
                emitNodePropertyChanged(this, key);
              }
            };
        generatedGetters.set(get, { schema, raw });
        generatedSetters.set(set, schema);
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
