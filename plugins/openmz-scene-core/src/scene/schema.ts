import { RecordFromPattern, Type } from 'typebox';
import type { Static, TSchema } from 'typebox';
import { Format } from 'typebox/format';
import { Guard } from 'typebox/guard';
import { resolveResourceUri } from '../resource/uri';

// An empty JSON Schema pattern matches every string key, including newlines.
function dictionary<T extends TSchema>(value: T) {
  return RecordFromPattern('', value);
}

const SCENE_URI_FORMAT = 'scene-resource-uri';

if (!Format.Has(SCENE_URI_FORMAT)) {
  Format.Set(SCENE_URI_FORMAT, (value) => {
    try {
      resolveResourceUri(value, '');
      return true;
    } catch {
      return false;
    }
  });
}

const jsonRef = Type.Ref('JsonValue');
const jsonObject = dictionary(jsonRef);
const json = {
  JsonValue: Type.Union([Type.Null(), Type.Boolean(), Type.Number(), Type.String(), Type.Array(jsonRef), jsonObject]),
};
export const jsonValueSchema = Type.Cyclic(json, 'JsonValue');
export type JsonValue = Static<typeof jsonValueSchema>;
export type JsonObject = Record<string, JsonValue>;

export const sceneNodeDataSchema = Type.Cyclic(
  {
    ...json,
    InlineNode: Type.Object(
      {
        type: Type.String(),
        id: Type.String(),
        props: jsonObject,
        children: Type.Array(Type.Ref('SceneNode')),
      },
      { additionalProperties: false },
    ),
    SceneInstance: Type.Object(
      {
        id: Type.String(),
        scene: Type.String({ format: SCENE_URI_FORMAT }),
        props: Type.Optional(jsonObject),
        overrides: Type.Optional(dictionary(jsonObject)),
        children: Type.Optional(Type.Array(Type.Ref('SceneNode'))),
      },
      { additionalProperties: false },
    ),
    SceneNode: Type.Union([Type.Ref('InlineNode'), Type.Ref('SceneInstance')]),
  },
  'SceneNode',
);
export type SceneNodeData = Static<typeof sceneNodeDataSchema>;
export type InlineSceneNodeData = Extract<SceneNodeData, { type: string }>;
export type SceneInstanceData = Extract<SceneNodeData, { scene: string }>;

export interface ExpandedSceneNodeData {
  type: string;
  id: string;
  props: JsonObject;
  children: Array<ExpandedSceneNodeData>;
}

export function isSceneInstanceData(data: SceneNodeData): data is SceneInstanceData {
  return 'scene' in data;
}

export const material2DSchema = Type.Cyclic(
  {
    ...json,
    Material: Type.Object({
      model: Type.Optional(Type.String()),
      textures: dictionary(Type.String()),
      params: Type.Optional(jsonObject),
    }),
  },
  'Material',
);
export type Material2D = Static<typeof material2DSchema>;

// JSON Schema assumes data, whereas plugin properties can contain live JS objects or cycles.
export function checkContainers(value: unknown, path: string, ancestors = new Set<object>()): void {
  if (!Guard.IsObject(value)) {
    return;
  }
  if (ancestors.has(value)) {
    throw new TypeError(`${path}: circular JSON value.`);
  }
  if (!Guard.IsArray(value) && Guard.IsClassInstance(value)) {
    throw new TypeError(`${path}: expected a plain JSON object.`);
  }
  ancestors.add(value);
  for (const [key, item] of Object.entries(value)) {
    checkContainers(item, `${path}.${key}`, ancestors);
  }
  ancestors.delete(value);
}

export function isJsonValue(value: unknown, ancestors = new Set<object>()): value is JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (!Guard.IsObject(value)) {
    return false;
  }
  if (ancestors.has(value)) {
    return false;
  }
  if (Array.isArray(value)) {
    ancestors.add(value);
    for (let i = 0; i < value.length; i++) {
      if (!isJsonValue(value[i], ancestors)) {
        ancestors.delete(value);
        return false;
      }
    }
    ancestors.delete(value);
    return true;
  }
  if (Guard.IsClassInstance(value)) {
    return false;
  }
  ancestors.add(value);
  for (const item of Object.values(value)) {
    if (!isJsonValue(item, ancestors)) {
      ancestors.delete(value);
      return false;
    }
  }
  ancestors.delete(value);
  return true;
}

function cloneJsonValue(value: unknown, path: string, ancestors: Set<object>): JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${path}: expected a JSON value.`);
    }
    return value;
  }
  if (!Guard.IsObject(value)) {
    throw new TypeError(`${path}: expected a JSON value.`);
  }
  if (ancestors.has(value)) {
    throw new TypeError(`${path}: circular JSON value.`);
  }
  if (Array.isArray(value)) {
    ancestors.add(value);
    const copy = new Array<JsonValue>(value.length);
    for (let i = 0; i < value.length; i++) {
      copy[i] = cloneJsonValue(value[i], `${path}.${i}`, ancestors);
    }
    ancestors.delete(value);
    return copy;
  }
  if (Guard.IsClassInstance(value)) {
    throw new TypeError(`${path}: expected a plain JSON object.`);
  }
  ancestors.add(value);
  const copy: JsonObject = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = cloneJsonValue(item, `${path}.${key}`, ancestors);
  }
  ancestors.delete(value);
  return copy;
}

const INVALID_SCENE_NODE_MESSAGE =
  'Expected a scene node with string type/id, JSON object props and array children, or a scene instance with string id and res:// scene URI.';

function cloneJsonObject(value: unknown, path: string, ancestors: Set<object>): JsonObject {
  if (Guard.IsObject(value)) {
    if (ancestors.has(value)) {
      throw new TypeError(`${path}: circular JSON value.`);
    }
    if (!Guard.IsArray(value) && Guard.IsClassInstance(value)) {
      throw new TypeError(`${path}: expected a plain JSON object.`);
    }
  }
  if (!Guard.IsObject(value) || Guard.IsArray(value) || Guard.IsClassInstance(value)) {
    throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
  }
  ancestors.add(value);
  const entries: Array<[string, JsonValue]> = [];
  for (const [key, item] of Object.entries(value)) {
    try {
      entries.push([key, cloneJsonValue(item, `${path}.${key}`, ancestors)]);
    } catch (error) {
      ancestors.delete(value);
      if (error instanceof TypeError && error.message.endsWith(': expected a JSON value.')) {
        throw new TypeError(INVALID_SCENE_NODE_MESSAGE, { cause: error });
      }
      throw error;
    }
  }
  ancestors.delete(value);
  return Object.fromEntries(entries);
}

function cloneSceneNode(value: unknown, path: string, ancestors: Set<object>): SceneNodeData {
  if (Guard.IsObject(value)) {
    if (ancestors.has(value)) {
      throw new TypeError(`${path}: circular JSON value.`);
    }
    if (!Guard.IsArray(value) && Guard.IsClassInstance(value)) {
      throw new TypeError(`${path}: expected a plain JSON object.`);
    }
  }
  if (!Guard.IsObject(value) || Guard.IsArray(value) || Guard.IsClassInstance(value)) {
    throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
  }
  const hasType = globalThis.Object.hasOwn(value, 'type');
  const hasScene = globalThis.Object.hasOwn(value, 'scene');
  if (hasType === hasScene) {
    throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
  }
  ancestors.add(value);
  try {
    if (hasType) {
      const keys = Object.keys(value);
      if (
        keys.length !== 4 ||
        typeof value.type !== 'string' ||
        typeof value.id !== 'string' ||
        !globalThis.Object.hasOwn(value, 'props') ||
        !Array.isArray(value.children)
      ) {
        throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
      }
      const props = cloneJsonObject(value.props, `${path}.props`, ancestors);
      const children = new Array<SceneNodeData>(value.children.length);
      for (let i = 0; i < value.children.length; i++) {
        children[i] = cloneSceneNode(value.children[i], `${path}.children.${i}`, ancestors);
      }
      return { type: value.type, id: value.id, props, children };
    }

    if (typeof value.id !== 'string' || typeof value.scene !== 'string') {
      throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
    }
    try {
      resolveResourceUri(value.scene, '');
    } catch (error) {
      throw new TypeError(INVALID_SCENE_NODE_MESSAGE, { cause: error });
    }
    for (const key of Object.keys(value)) {
      if (key !== 'id' && key !== 'scene' && key !== 'props' && key !== 'overrides' && key !== 'children') {
        throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
      }
    }
    const result: SceneInstanceData = { id: value.id, scene: value.scene };
    if (value.props !== undefined) {
      result.props = cloneJsonObject(value.props, `${path}.props`, ancestors);
    }
    if (value.overrides !== undefined) {
      if (Guard.IsObject(value.overrides)) {
        if (ancestors.has(value.overrides)) {
          throw new TypeError(`${path}.overrides: circular JSON value.`);
        }
        if (!Guard.IsArray(value.overrides) && Guard.IsClassInstance(value.overrides)) {
          throw new TypeError(`${path}.overrides: expected a plain JSON object.`);
        }
      }
      if (
        !Guard.IsObject(value.overrides) ||
        Guard.IsArray(value.overrides) ||
        Guard.IsClassInstance(value.overrides)
      ) {
        throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
      }
      ancestors.add(value.overrides);
      const overrideEntries: Array<[string, JsonObject]> = [];
      try {
        for (const [targetPath, overrideProps] of Object.entries(value.overrides)) {
          overrideEntries.push([
            targetPath,
            cloneJsonObject(overrideProps, `${path}.overrides.${targetPath}`, ancestors),
          ]);
        }
      } finally {
        ancestors.delete(value.overrides);
      }
      result.overrides = Object.fromEntries(overrideEntries);
    }
    if (value.children !== undefined) {
      if (!Array.isArray(value.children)) {
        throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
      }
      const children = new Array<SceneNodeData>(value.children.length);
      for (let i = 0; i < value.children.length; i++) {
        children[i] = cloneSceneNode(value.children[i], `${path}.children.${i}`, ancestors);
      }
      result.children = children;
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

export function readSceneData(value: unknown): SceneNodeData {
  return cloneSceneNode(value, '$', new Set<object>());
}

export function copyJson(value: unknown, path: string): JsonValue {
  return cloneJsonValue(value, path, new Set<object>());
}

export function collectSceneRefs(data: SceneNodeData): Array<string> {
  const refs = new Set<string>();
  const visit = (node: SceneNodeData): void => {
    if (isSceneInstanceData(node)) {
      refs.add(node.scene);
    }
    if (node.children) {
      for (const child of node.children) {
        visit(child);
      }
    }
  };
  visit(data);
  return [...refs];
}

export function validateOverridePath(targetPath: string, context: string): void {
  if (targetPath === '' || targetPath === '.') {
    throw new TypeError(`${context}: use "props" to override the instance root instead of overrides["${targetPath}"].`);
  }
  const segments = targetPath.split('/');
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      throw new TypeError(`${context}: invalid descendant path "${targetPath}".`);
    }
  }
}

export function jsonEqual(left: JsonValue, right: JsonValue): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== typeof right || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let i = 0; i < left.length; i++) {
      if (!jsonEqual(left[i], right[i])) {
        return false;
      }
    }
    return true;
  }
  if (typeof left === 'object' && typeof right === 'object') {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }
    for (const key of leftKeys) {
      if (!globalThis.Object.hasOwn(right, key) || !jsonEqual(left[key], right[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
}
