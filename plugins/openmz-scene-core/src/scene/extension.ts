import { Guard } from 'typebox/guard';
import type { Node, NodeConstructor } from '../node/node.ts';
import { RESERVED_NODE_KEYS } from '../script/define-node.ts';

type Unbind = () => void;

// oxlint-disable-next-line typescript/no-empty-object-type -- Open for module augmentation by view plugins.
export interface SceneViewMap {}

export type SceneView<Channel extends string, Views = SceneViewMap> = Channel extends keyof Views
  ? Extract<Views[Channel], object>
  : object;

export type NodeViewBinder<Host extends Node = Node, View extends object = object> = (
  this: void,
  node: Host,
  view: View,
) => Unbind | void;

// Allow ad-hoc channels to narrow their view parameter while still typing unannotated `view` as `object`.
type AnyNodeViewBinder<Host extends Node, View extends object = object> = {
  bivarianceHack(this: void, node: Host, view: View): Unbind | void;
}['bivarianceHack'];

export type NodeViewBindings<Host extends Node = Node, Views = SceneViewMap> = {
  [K in keyof Views & string]?: NodeViewBinder<Host, Extract<Views[K], object>>;
} & Record<string, AnyNodeViewBinder<Host> | undefined>;

export interface NodeExtension<Host extends Node = Node, Views = SceneViewMap> {
  members?: object & ThisType<Host>;
  views?: NodeViewBindings<Host, Views>;
}

type ViewHook = AnyNodeViewBinder<Node>;
// Prototype members live on the class prototype and are shared across scene instances.
const extensionMembers = new WeakMap<object, Set<PropertyKey>>();

const EMPTY_HOOKS: ReadonlyArray<ViewHook> = [];
function noop(): void {}

function assertChannel(channel: string | symbol, context: string): asserts channel is string {
  if (!Guard.IsString(channel) || channel.trim().length === 0) {
    throw new TypeError(`${context}: expected a non-empty string view channel.`);
  }
}

function isViewHook(value: unknown): value is ViewHook {
  return typeof value === 'function';
}

function getPrototypeObject(target: unknown): object | null {
  if (target === null || target === undefined) {
    return null;
  }
  const proto: unknown = Object.getPrototypeOf(target);
  return typeof proto === 'object' ? proto : typeof proto === 'function' ? proto : null;
}

export class NodeViewRegistry {
  readonly #hooks = new WeakMap<object, Map<string, Array<ViewHook>>>();
  #resolvedCache = new WeakMap<object, Map<string, ReadonlyArray<ViewHook>>>();

  add(target: NodeConstructor, channel: string, hook: ViewHook): void {
    const proto = target.prototype;
    let channels = this.#hooks.get(proto);
    if (!channels) {
      channels = new Map();
      this.#hooks.set(proto, channels);
    }
    const hooks = channels.get(channel) ?? [];
    hooks.push(hook);
    channels.set(channel, hooks);
    this.#resolvedCache = new WeakMap();
  }

  #collect(node: Node, channel: string): ReadonlyArray<ViewHook> {
    const nodeProto = getPrototypeObject(node);
    if (nodeProto !== null && typeof channel === 'string') {
      const cached = this.#resolvedCache.get(nodeProto)?.get(channel);
      if (cached !== undefined) {
        return cached;
      }
    }
    assertChannel(channel, 'Cannot bind node view');
    const hooks: Array<ViewHook> = [];
    for (let proto: object | null = nodeProto; proto !== null; proto = getPrototypeObject(proto)) {
      const own = this.#hooks.get(proto)?.get(channel);
      if (own) {
        hooks.unshift(...own);
      }
    }
    const resolved = hooks.length > 0 ? hooks : EMPTY_HOOKS;
    if (nodeProto !== null) {
      let byChannel = this.#resolvedCache.get(nodeProto);
      if (!byChannel) {
        byChannel = new Map();
        this.#resolvedCache.set(nodeProto, byChannel);
      }
      byChannel.set(channel, resolved);
    }
    return resolved;
  }

  /** Resolve installed hooks before allocating a view. Each binding owns its cleanup functions. */
  resolve<Channel extends string>(node: Node, channel: Channel): ((view: SceneView<Channel>) => Unbind) | undefined {
    const hooks = this.#collect(node, channel);
    return hooks.length ? (view) => bindViewHooks(node, channel, view, hooks) : undefined;
  }

  bind<Channel extends string>(node: Node, channel: Channel, view: SceneView<Channel>): Unbind {
    return bindViewHooks(node, channel, view, this.#collect(node, channel));
  }
}

export function validateNodeRegistration(node: NodeConstructor): void {
  const chain: Array<object> = [];
  let hasExtensions = false;
  for (let proto: object | null = node.prototype; proto !== null; proto = getPrototypeObject(proto)) {
    chain.push(proto);
    if (!hasExtensions && extensionMembers.has(proto)) {
      hasExtensions = true;
    }
  }

  if (!Guard.IsObject(node.exports) || Guard.IsArray(node.exports)) {
    throw new TypeError(`Cannot register ${node.type}: expected static exports to be a schema record.`);
  }

  let installedOnChain: Set<PropertyKey> | undefined;
  if (hasExtensions) {
    installedOnChain = new Set<PropertyKey>();
    for (const proto of chain) {
      const installed = extensionMembers.get(proto);
      if (installed) {
        for (const key of installed) {
          installedOnChain.add(key);
        }
      }
    }
  }

  for (const key of Object.keys(node.exports)) {
    if (RESERVED_NODE_KEYS.has(key)) {
      throw new TypeError(`Cannot register ${node.type}: exported field "${key}" conflicts with reserved Node member.`);
    }
    if (installedOnChain?.has(key)) {
      throw new TypeError(
        `Cannot register ${node.type}: exported field "${key}" conflicts with an installed extension.`,
      );
    }
  }

  if (!hasExtensions) {
    return;
  }

  const ancestorExtensions = new Set<PropertyKey>();
  for (let i = chain.length - 1; i >= 0; i--) {
    const proto = chain[i];
    for (const key of ancestorExtensions) {
      if (globalThis.Object.hasOwn(proto, key)) {
        throw new TypeError(
          `Cannot register ${node.type}: member "${String(key)}" conflicts with an installed ancestor extension.`,
        );
      }
    }
    const installed = extensionMembers.get(proto);
    if (installed) {
      for (const key of installed) {
        ancestorExtensions.add(key);
      }
    }
  }
}

export function installNodeExtension<Host extends Node, Views = SceneViewMap>(
  target: NodeConstructor,
  { members, views }: NodeExtension<Host, Views>,
  viewRegistry: NodeViewRegistry,
  subclasses: ReadonlyArray<NodeConstructor> = [],
): void {
  let descriptors: PropertyDescriptorMap | undefined;
  let memberKeys: Array<string | symbol> | undefined;
  if (members !== undefined && members !== null) {
    descriptors = Object.getOwnPropertyDescriptors(members);
    memberKeys = Reflect.ownKeys(descriptors);
    for (const key of memberKeys) {
      if (
        key in target.prototype ||
        (typeof key === 'string' && (RESERVED_NODE_KEYS.has(key) || globalThis.Object.hasOwn(target.exports, key)))
      ) {
        throw new TypeError(`Cannot extend ${target.type}: member "${String(key)}" already exists.`);
      }
      for (const subclass of subclasses) {
        if (key in subclass.prototype || (typeof key === 'string' && globalThis.Object.hasOwn(subclass.exports, key))) {
          throw new TypeError(
            `Cannot extend ${target.type}: member "${String(key)}" conflicts with subclass ${subclass.type}.`,
          );
        }
      }
      const descriptor = descriptors[key];
      if ('value' in descriptor && typeof descriptor.value !== 'function') {
        throw new TypeError(`Expected an accessor or method for ${target.type}.${String(key)}.`);
      }
      descriptor.enumerable = false;
    }
  }

  const pendingViews: Array<[channel: string, hook: ViewHook]> = [];
  if (views !== undefined) {
    if (!Guard.IsObject(views) || Guard.IsArray(views)) {
      throw new TypeError(`Cannot extend ${target.type}: expected views to be an object.`);
    }
    const viewDescriptors: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(views);
    for (const key of Reflect.ownKeys(viewDescriptors)) {
      assertChannel(key, `Cannot extend ${target.type}`);
      const descriptor = viewDescriptors[key];
      if (!('value' in descriptor)) {
        throw new TypeError(`Expected a view binder function for ${target.type} view channel "${key}".`);
      }
      if (descriptor.value === undefined) {
        continue;
      }
      if (!isViewHook(descriptor.value)) {
        throw new TypeError(`Expected a view binder function for ${target.type} view channel "${key}".`);
      }
      pendingViews.push([key, descriptor.value]);
    }
  }

  if (descriptors && memberKeys && memberKeys.length > 0) {
    Object.defineProperties(target.prototype, descriptors);
    let installed = extensionMembers.get(target.prototype);
    if (!installed) {
      installed = new Set();
      extensionMembers.set(target.prototype, installed);
    }
    for (const key of memberKeys) {
      installed.add(key);
    }
  }
  for (const [channel, hook] of pendingViews) {
    viewRegistry.add(target, channel, hook);
  }
}

function bindViewHooks(node: Node, channel: string, view: unknown, hooks: ReadonlyArray<ViewHook>): Unbind {
  if (!Guard.IsObject(view)) {
    throw new TypeError(`Cannot bind node view for channel "${channel}": expected a view object.`);
  }
  if (hooks.length === 0) {
    return noop;
  }
  if (hooks.length === 1) {
    const cleanup = hooks[0](node, view);
    if (!cleanup) {
      return noop;
    }
    let activeCleanup: Unbind | undefined = cleanup;
    return () => {
      const fn = activeCleanup;
      if (!fn) {
        return;
      }
      activeCleanup = undefined;
      try {
        fn();
      } catch (error) {
        throw new AggregateError([error], 'Failed to unbind node view.', { cause: error });
      }
    };
  }
  let cleanups: Array<Unbind> | undefined;
  function unbind(): void {
    if (!cleanups || cleanups.length === 0) {
      return;
    }
    let errors: Array<unknown> | undefined;
    while (cleanups.length) {
      try {
        cleanups.pop()?.();
      } catch (error) {
        (errors ??= []).push(error);
      }
    }
    if (errors) {
      throw new AggregateError(errors, 'Failed to unbind node view.');
    }
  }

  try {
    for (const hook of hooks) {
      const cleanup = hook(node, view);
      if (cleanup) {
        (cleanups ??= []).push(cleanup);
      }
    }
  } catch (error) {
    unbind();
    throw error;
  }
  return cleanups ? unbind : noop;
}
