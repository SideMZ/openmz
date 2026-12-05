import { RecordFromPattern, Type } from 'typebox';
import type { Static, TSchema } from 'typebox';
import { Guard } from 'typebox/guard';
import { Check } from 'typebox/value';

// An empty JSON Schema pattern matches every string key, including newlines.
function dictionary<T extends TSchema>(value: T) {
  return RecordFromPattern('', value);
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
    SceneNode: Type.Object({
      type: Type.String(),
      id: Type.String(),
      props: jsonObject,
      children: Type.Array(Type.Ref('SceneNode')),
    }),
  },
  'SceneNode',
);
export type SceneNodeData = Static<typeof sceneNodeDataSchema>;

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
    throw new TypeError('Expected a scene node with string type/id, JSON object props and array children.');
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
