import type { TSchema } from 'typebox';
import { Guard } from 'typebox/guard';
import { emitNodePropertyChanged, Node } from '../node/node.ts';
import type { NodeConstructor } from '../node/node.ts';
import { jsonEqual } from '../schema/schema.ts';
import type { JsonValue } from '../schema/schema.ts';
import type {
  ActionMapOf,
  NODE_ACTIONS,
  NODE_SIGNALS,
  NodeActions,
  NodeSignals,
  SignalMapOf,
} from '../signal/signal.ts';
import { cloneExportDefault, validateExportedValue } from './props.ts';
import type { ExportedProps, NodeExports } from './props.ts';

const generatedSetters = new WeakMap<object, TSchema>();

export function writeExportedValue(node: Node, key: string, schema: TSchema, value: unknown): boolean {
  // A handwritten export can shadow an inherited generated setter.
  for (let proto: unknown = node; Guard.IsObject(proto); proto = Object.getPrototypeOf(proto)) {
    const descriptor: { set?: (this: Node, value: unknown) => void } | undefined = Object.getOwnPropertyDescriptor(
      proto,
      key,
    );
    if (descriptor) {
      if (descriptor.set && generatedSetters.get(descriptor.set) === schema) {
        descriptor.set.call(node, value);
        return true;
      }
      break;
    }
  }
  return Reflect.set(node, key, validateExportedValue(schema, value, key, node.type));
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

  const ownDefaults = ownEntries.map(([key, schema]) => {
    const value = cloneExportDefault(schema, key, options.type);
    const isPrimitive = value === null || typeof value !== 'object';
    return [key, value, isPrimitive] as const;
  });

  const slots = new WeakMap<Node, Map<string, JsonValue>>();

  class DefinedNode extends BaseClass {
    static override readonly type: string = options.type;
    static override readonly exports: NodeExports = mergedExports;
    static override readonly signals: NodeSignals = mergedSignals;
    static override readonly actions: NodeActions<Node> = mergedActions;

    constructor(id: string) {
      super(id);
      const values = new Map<string, JsonValue>();
      for (const [key, defaultValue, isPrimitive] of ownDefaults) {
        values.set(key, isPrimitive ? defaultValue : structuredClone(defaultValue));
      }
      slots.set(this, values);
    }
  }

  Object.defineProperty(DefinedNode, 'name', { value: options.type });

  for (const [key, schema] of ownEntries) {
    function set(this: Node, rawValue: unknown): void {
      const values = slots.get(this);
      if (!values) {
        throw new TypeError(`Cannot set exported property "${key}" on uninitialized ${options.type}.`);
      }
      const nextValue = validateExportedValue(schema, rawValue, key, this.type);
      const currentValue = values.get(key);
      if (!jsonEqual(currentValue, nextValue)) {
        values.set(key, nextValue);
        emitNodePropertyChanged(this, key);
      }
    }
    generatedSetters.set(set, schema);
    Object.defineProperty(DefinedNode.prototype, key, {
      configurable: true,
      get(this: Node) {
        return slots.get(this)?.get(key);
      },
      set,
    });
  }

  return DefinedNode;
}
