import { Guard } from 'typebox/guard';
import type { Node, NodeConstructor } from './node';

type Unbind = () => void;

export interface NodeExtension<Host extends Node = Node, View extends object = object> {
  members?: object & ThisType<Host>;
  bindView?(this: void, node: Host, view: View): Unbind | void;
}

type ViewHook = NonNullable<NodeExtension['bindView']>;
// Both members and hooks belong to the class, not a node or a particular view.
const viewHooks = new WeakMap<object, Array<ViewHook>>();
const instanceMembers = new Set<string>(['id', 'type', 'onEnterTree', 'onReady', 'onExitTree'] satisfies Array<
  keyof Node
>);

export function installNodeExtension<Host extends Node, View extends object>(
  target: NodeConstructor,
  { members, bindView }: NodeExtension<Host, View>,
): void {
  const descriptors: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(members ?? {});
  for (const key of Reflect.ownKeys(descriptors)) {
    if (
      key in target.prototype ||
      (typeof key === 'string' && (instanceMembers.has(key) || target.exports.includes(key)))
    ) {
      throw new TypeError(`Cannot extend ${target.type}: member "${String(key)}" already exists.`);
    }
    const descriptor = descriptors[key];
    if ('value' in descriptor && typeof descriptor.value !== 'function') {
      throw new TypeError(`Expected an accessor or method for ${target.type}.${String(key)}.`);
    }
    descriptor.enumerable = false;
  }
  Object.defineProperties(target.prototype, descriptors);
  if (bindView) {
    const hooks = viewHooks.get(target.prototype) ?? [];
    hooks.push(bindView);
    viewHooks.set(target.prototype, hooks);
  }
}

export function bindNodeView<View extends object>(node: Node, view: View): Unbind {
  const hooks: Array<ViewHook> = [];
  for (let proto: unknown = Object.getPrototypeOf(node); Guard.IsObject(proto); proto = Object.getPrototypeOf(proto)) {
    const own = viewHooks.get(proto);
    if (own) {
      hooks.unshift(...own);
    }
  }

  const cleanups: Array<Unbind> = [];
  function unbind(): void {
    const errors: Array<unknown> = [];
    while (cleanups.length) {
      try {
        cleanups.pop()?.();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, 'Failed to unbind node view.');
    }
  }

  try {
    for (const hook of hooks) {
      const cleanup = hook(node, view);
      if (cleanup) {
        cleanups.push(cleanup);
      }
    }
  } catch (error) {
    unbind();
    throw error;
  }
  return unbind;
}
