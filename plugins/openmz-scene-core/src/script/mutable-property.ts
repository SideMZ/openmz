import { copyJson, jsonEqual, setJsonProperty } from '../schema/schema.ts';
import type { JsonObject, JsonValue } from '../schema/schema.ts';

type Container = Extract<JsonValue, object>;
// Each native method interprets its own arguments, including omitted splice bounds.
type ArrayMutation = (this: Array<JsonValue>, ...args: Array<never>) => JsonValue | undefined;
const arrayMutators = new Map<string, ArrayMutation>([
  ['copyWithin', Array.prototype.copyWithin],
  ['fill', Array.prototype.fill],
  ['pop', Array.prototype.pop],
  ['push', Array.prototype.push],
  ['reverse', Array.prototype.reverse],
  ['shift', Array.prototype.shift],
  ['sort', Array.prototype.sort],
  ['splice', Array.prototype.splice],
  ['unshift', Array.prototype.unshift],
]);

export function isContainer(value: JsonValue): value is Container {
  return value !== null && typeof value === 'object';
}

/** One observer per node property. Slots and serialized values contain only ordinary JSON. */
export function observeMutableProperty(
  current: () => JsonValue,
  validate: (candidate: JsonValue) => void,
  notify: () => void,
  label: string,
): (value: Container) => Container {
  const proxies = new WeakMap<Container, Container>();
  const originals = new WeakMap<object, Container>();

  function owned(value: unknown): JsonValue {
    if (typeof value === 'object' && value !== null) {
      const original = originals.get(value);
      if (original) {
        return original;
      }
    }
    return copyJson(value, label);
  }

  // A retained handle can move within an array, or outlive its branch. Resolve
  // the edit by object identity and validate the complete prospective property.
  function validateEdit(target: Container, draft: Container): boolean {
    let attached = false;
    const ancestors = new Set<Container>();
    function snapshot(value: JsonValue | undefined): JsonValue {
      if (value === undefined) {
        throw new TypeError(`${label}: expected a JSON value.`);
      }
      if (!isContainer(value)) {
        return value;
      }
      if (ancestors.has(value)) {
        throw new TypeError(`${label}: circular JSON value.`);
      }
      ancestors.add(value);
      let source = value;
      if (value === target) {
        attached = true;
        source = draft;
      }
      let result: Container;
      if (Array.isArray(source)) {
        const items = new Array<JsonValue>(source.length);
        for (let i = 0; i < source.length; i++) {
          items[i] = snapshot(source[i]);
        }
        result = items;
      } else {
        const fields: JsonObject = {};
        for (const key of Object.keys(source)) {
          setJsonProperty(fields, key, snapshot(source[key]));
        }
        result = fields;
      }
      ancestors.delete(value);
      return result;
    }
    const candidate = snapshot(current());
    if (attached) {
      validate(candidate);
      return true;
    }
    snapshot(target);
    return false;
  }

  function editField(target: Container, key: string | symbol, value: unknown, remove: boolean): boolean {
    if (typeof key !== 'string') {
      return false;
    }
    let draft: Container;
    if (Array.isArray(target)) {
      const index = Number(key);
      if (
        key !== 'length' &&
        (!Number.isInteger(index) || index < 0 || index >= 2 ** 32 - 1 || String(index) !== key)
      ) {
        return false;
      }
      draft = target.slice();
    } else {
      draft = { ...target };
    }
    const next = remove ? null : owned(value);
    const apply = (object: Container): boolean => {
      if (remove) {
        return Reflect.deleteProperty(object, key);
      }
      if (Array.isArray(object)) {
        return Reflect.set(object, key, next);
      }
      setJsonProperty(object, key, next);
      return true;
    };
    if (!apply(draft)) {
      return false;
    }
    if (jsonEqual(target, draft)) {
      return true;
    }
    const attached = validateEdit(target, draft);
    apply(target);
    if (attached) {
      notify();
    }
    return true;
  }

  function read(value: JsonValue): JsonValue {
    return isContainer(value) ? wrap(value) : value;
  }

  function readOwn(object: Container, key: string): JsonValue | undefined {
    const value = Array.isArray(object) ? (key === 'length' ? object.length : object[Number(key)]) : object[key];
    return value === undefined ? undefined : read(value);
  }

  function wrap(target: Container): Container {
    const cached = proxies.get(target);
    if (cached || Object.isFrozen(target)) {
      return cached ?? target;
    }
    const proxy: Container = new Proxy(target, {
      get(object, key, receiver) {
        if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(object, key)) {
          return readOwn(object, key);
        }
        const mutate = typeof key === 'string' ? arrayMutators.get(key) : undefined;
        if (Array.isArray(object) && mutate) {
          return function (this: Array<JsonValue>, ...args: Array<never>): JsonValue | undefined {
            if (this !== proxy) {
              return mutate.apply(this, args);
            }
            // Run native coercion, sorting callbacks and element moves only once.
            const items = object.map(read);
            const result = mutate.apply(items, args);
            const draft = items.map(owned);
            const changed = !jsonEqual(object, draft);
            const attached = changed && validateEdit(object, draft);
            object.length = draft.length;
            for (let i = 0; i < draft.length; i++) {
              object[i] = draft[i];
            }
            if (attached) {
              notify();
            }
            return result === items ? proxy : result;
          };
        }
        // oxlint-disable-next-line quality/no-reflect-get -- Forward inherited JS methods and symbols with the original receiver.
        const inherited: unknown = Reflect.get(object, key, receiver);
        return inherited;
      },
      getOwnPropertyDescriptor(object, key) {
        const descriptor = Reflect.getOwnPropertyDescriptor(object, key);
        if (descriptor?.configurable && typeof key === 'string') {
          descriptor.value = readOwn(object, key);
        }
        return descriptor;
      },
      set: (object, key, value) => editField(object, key, value, false),
      deleteProperty: (object, key) => editField(object, key, undefined, true),
      defineProperty: () => false,
      setPrototypeOf: () => false,
      preventExtensions: () => false,
    });
    proxies.set(target, proxy);
    originals.set(proxy, target);
    return proxy;
  }
  return wrap;
}
