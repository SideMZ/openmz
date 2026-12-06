import { Guard } from 'typebox/guard';
import type { JsonValue } from '../scene/schema';
import { emitNodePropertyChanged, Node } from './node';
import type { NodeConstructor } from './node';
import { cloneExportDefault, validateExportedValue } from './props';
import type { ExportedProps, NodeExports } from './props';

const RESERVED_NODE_KEYS = new Set<string>([
  'id',
  'type',
  'parent',
  'children',
  'childAdded',
  'childRemoved',
  'propertyChanged',
  'activateTree',
  'deactivateTree',
  'addSibling',
  'addChild',
  'removeChild',
  'getChild',
  'getNode',
  'onEnterTree',
  'onReady',
  'onExitTree',
]);

export interface DefineNodeOptions<
  Base extends NodeConstructor = typeof Node,
  Own extends NodeExports = Record<never, never>,
> {
  readonly type: string;
  readonly extends?: Base;
  readonly exports?: Own;
}

export type DefinedNodeInstance<Base extends NodeConstructor, Own extends NodeExports> = InstanceType<Base> &
  ExportedProps<Own>;

export type DefinedNodeExports<Base extends NodeConstructor, Own extends NodeExports> = Readonly<
  Omit<Base['exports'], keyof Own> & Own
>;

export interface DefinedNodeConstructor<
  Base extends NodeConstructor = typeof Node,
  Own extends NodeExports = Record<never, never>,
> {
  readonly prototype: DefinedNodeInstance<Base, Own>;
  readonly type: string;
  readonly exports: DefinedNodeExports<Base, Own>;
  new (id: string): DefinedNodeInstance<Base, Own>;
}

export function defineNode<
  Base extends NodeConstructor = typeof Node,
  const Own extends NodeExports = Record<never, never>,
>(options: DefineNodeOptions<Base, Own>): DefinedNodeConstructor<Base, Own>;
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

  const mergedExports: NodeExports = Object.freeze({
    ...BaseClass.exports,
    ...own,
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
    Object.defineProperty(DefinedNode.prototype, key, {
      enumerable: false,
      configurable: true,
      get(this: Node) {
        return slots.get(this)?.get(key);
      },
      set(this: Node, rawValue: unknown) {
        const values = slots.get(this);
        if (!values) {
          throw new TypeError(`Cannot set exported property "${key}" on uninitialized ${options.type}.`);
        }
        const nextValue = validateExportedValue(schema, rawValue, key, this.type);
        if (!Object.is(values.get(key), nextValue)) {
          values.set(key, nextValue);
          emitNodePropertyChanged(this, key);
        }
      },
    });
  }

  return DefinedNode;
}
