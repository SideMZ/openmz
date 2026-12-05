import { RecordFromPattern, Type } from 'typebox';
import type { Static, TSchema } from 'typebox';
import { Format } from 'typebox/format';
import { Guard } from 'typebox/guard';
import { Check } from 'typebox/value';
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

export function readSceneData(value: unknown): SceneNodeData {
  checkContainers(value, '$');
  if (!Check(sceneNodeDataSchema, value)) {
    throw new TypeError(
      'Expected a scene node with string type/id, JSON object props and array children, or a scene instance with string id and res:// scene URI.',
    );
  }
  return structuredClone(value);
}

export function copyJson(value: unknown, path: string): JsonValue {
  checkContainers(value, path);
  if (!Check(jsonValueSchema, value)) {
    throw new TypeError(`${path}: expected a JSON value.`);
  }
  return structuredClone(value);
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
