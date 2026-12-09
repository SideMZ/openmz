import { RecordFromPattern, Type } from 'typebox';
import type { Static, TSchema } from 'typebox';
import { Format } from 'typebox/format';
import { Guard } from 'typebox/guard';
import { validateResourceUri } from '../resource/uri.ts';

// An empty JSON Schema pattern matches every string key, including newlines.
function dictionary<T extends TSchema>(value: T) {
  return RecordFromPattern('', value);
}

const SCENE_URI_FORMAT = 'scene-resource-uri';

if (!Format.Has(SCENE_URI_FORMAT)) {
  Format.Set(SCENE_URI_FORMAT, (value) => {
    try {
      validateResourceUri(value);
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

const nodeScriptObject = Type.Object(
  {
    source: Type.String({ minLength: 1 }),
    props: Type.Optional(jsonObject),
  },
  { additionalProperties: false },
);

export const nodeScriptSchema = Type.Cyclic(
  {
    ...json,
    NodeScript: nodeScriptObject,
  },
  'NodeScript',
);
export type NodeScriptData = Static<typeof nodeScriptSchema>;
export type JsonValue = null | boolean | number | string | Array<JsonValue> | { [key: string]: JsonValue | undefined };
export type JsonObject = Record<string, JsonValue>;

const signalConnectionObject = Type.Object(
  {
    from: Type.String({ minLength: 1 }),
    signal: Type.String({ minLength: 1 }),
    to: Type.String({ minLength: 1 }),
    action: Type.String({ minLength: 1 }),
    args: Type.Optional(Type.Array(jsonRef)),
    oneShot: Type.Optional(Type.Boolean()),
    deferred: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

export const signalConnectionSchema = Type.Cyclic(
  {
    ...json,
    SignalConnection: signalConnectionObject,
  },
  'SignalConnection',
);
export type SignalConnectionData = Static<typeof signalConnectionSchema>;

export const sceneNodeDataSchema = Type.Cyclic(
  {
    ...json,
    NodeScript: nodeScriptObject,
    SignalConnection: signalConnectionObject,
    InlineNode: Type.Object(
      {
        type: Type.String(),
        id: Type.String(),
        props: jsonObject,
        children: Type.Array(Type.Ref('SceneNode')),
        script: Type.Optional(Type.Ref('NodeScript')),
        connections: Type.Optional(Type.Array(Type.Ref('SignalConnection'))),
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
        script: Type.Optional(Type.Ref('NodeScript')),
        connections: Type.Optional(Type.Array(Type.Ref('SignalConnection'))),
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
  script?: NodeScriptData;
  connections?: Array<SignalConnectionData>;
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

export function setJsonProperty(target: JsonObject, key: string, value: JsonValue): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    target[key] = value;
  }
}

function setRecordEntry<T>(target: Record<string, T>, key: string, value: T): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    target[key] = value;
  }
}

export function cloneJsonFast<T extends JsonValue>(value: T): T;
export function cloneJsonFast(value: JsonValue): JsonValue {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    const length = value.length;
    const copy = new Array<JsonValue>(length);
    for (let i = 0; i < length; i++) {
      copy[i] = cloneJsonFast(value[i]);
    }
    return copy;
  }
  const copy: JsonObject = {};
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (item !== undefined) {
      setJsonProperty(copy, key, cloneJsonFast(item));
    }
  }
  return copy;
}

export function copyValidatedConnection(connection: SignalConnectionData): SignalConnectionData {
  const result: SignalConnectionData = {
    from: connection.from,
    signal: connection.signal,
    to: connection.to,
    action: connection.action,
  };
  if (connection.args !== undefined) {
    result.args = cloneJsonFast(connection.args);
  }
  if (connection.oneShot) {
    result.oneShot = true;
  }
  if (connection.deferred) {
    result.deferred = true;
  }
  return result;
}

function cloneValidatedScript(script: NodeScriptData): NodeScriptData {
  return script.props !== undefined
    ? { source: script.source, props: cloneJsonFast(script.props) }
    : { source: script.source };
}

export function cloneSceneDataFast(data: SceneNodeData): SceneNodeData {
  if (isSceneInstanceData(data)) {
    const result: SceneInstanceData = { id: data.id, scene: data.scene };
    if (data.props !== undefined) {
      result.props = cloneJsonFast(data.props);
    }
    if (data.overrides !== undefined) {
      const overrides: Record<string, JsonObject> = {};
      for (const key of Object.keys(data.overrides)) {
        setRecordEntry(overrides, key, cloneJsonFast(data.overrides[key]));
      }
      result.overrides = overrides;
    }
    if (data.children !== undefined) {
      result.children = data.children.map(cloneSceneDataFast);
    }
    if (data.script !== undefined) {
      result.script = cloneValidatedScript(data.script);
    }
    if (data.connections !== undefined) {
      result.connections = data.connections.map(copyValidatedConnection);
    }
    return result;
  }
  const result: InlineSceneNodeData = {
    type: data.type,
    id: data.id,
    props: cloneJsonFast(data.props),
    children: data.children.map(cloneSceneDataFast),
  };
  if (data.script !== undefined) {
    result.script = cloneValidatedScript(data.script);
  }
  if (data.connections !== undefined) {
    result.connections = data.connections.map(copyValidatedConnection);
  }
  return result;
}

function formatDotPath(rootPath: string, segments: ReadonlyArray<string | number>): string {
  return segments.length === 0 ? rootPath : `${rootPath}.${segments.join('.')}`;
}

function checkContainersInner(
  value: unknown,
  rootPath: string,
  seen: Set<object>,
  segments: Array<string | number>,
): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (!Guard.IsObject(value)) {
    return false;
  }
  if (seen.has(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: circular JSON value.`);
  }
  if (Array.isArray(value)) {
    seen.add(value);
    let validJson = true;
    for (let i = 0; i < value.length; i++) {
      const item: unknown = value[i];
      if (item === null || typeof item === 'boolean' || typeof item === 'string') {
        continue;
      }
      if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
          validJson = false;
        }
        continue;
      }
      segments.push(i);
      if (!checkContainersInner(item, rootPath, seen, segments)) {
        validJson = false;
      }
      segments.pop();
    }
    seen.delete(value);
    return validJson;
  }
  if (Guard.IsClassInstance(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a plain JSON object.`);
  }
  seen.add(value);
  let validJson = true;
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (item === null || typeof item === 'boolean' || typeof item === 'string') {
      continue;
    }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) {
        validJson = false;
      }
      continue;
    }
    segments.push(key);
    if (!checkContainersInner(item, rootPath, seen, segments)) {
      validJson = false;
    }
    segments.pop();
  }
  seen.delete(value);
  return validJson;
}

// JSON Schema assumes data, whereas plugin properties can contain live JS objects or cycles.
// Returns whether the subtree is also valid JSON so callers can avoid a second full traversal.
export function checkContainers(value: unknown, path: string, ancestors?: Set<object>): value is JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (!Guard.IsObject(value)) {
    return false;
  }
  return checkContainersInner(value, path, ancestors ?? new Set<object>(), []);
}

export function isJsonValue(value: unknown, ancestors?: Set<object>): value is JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (!Guard.IsObject(value)) {
    return false;
  }
  const seen = ancestors ?? new Set<object>();
  if (seen.has(value)) {
    return false;
  }
  if (Array.isArray(value)) {
    seen.add(value);
    for (let i = 0; i < value.length; i++) {
      if (!isJsonValue(value[i], seen)) {
        seen.delete(value);
        return false;
      }
    }
    seen.delete(value);
    return true;
  }
  if (Guard.IsClassInstance(value)) {
    return false;
  }
  seen.add(value);
  for (const item of Object.values(value)) {
    if (!isJsonValue(item, seen)) {
      seen.delete(value);
      return false;
    }
  }
  seen.delete(value);
  return true;
}

function cloneJsonValue(
  value: unknown,
  rootPath: string,
  ancestors: Set<object>,
  segments: Array<string | number>,
): JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a JSON value.`);
    }
    return value;
  }
  if (!Guard.IsObject(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a JSON value.`);
  }
  if (ancestors.has(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: circular JSON value.`);
  }
  if (Array.isArray(value)) {
    ancestors.add(value);
    const copy = new Array<JsonValue>(value.length);
    try {
      for (let i = 0; i < value.length; i++) {
        const item: unknown = value[i];
        if (item === null || typeof item === 'boolean' || typeof item === 'string') {
          copy[i] = item;
        } else if (typeof item === 'number') {
          if (!Number.isFinite(item)) {
            segments.push(i);
            throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a JSON value.`);
          }
          copy[i] = item;
        } else {
          segments.push(i);
          copy[i] = cloneJsonValue(item, rootPath, ancestors, segments);
          segments.pop();
        }
      }
    } finally {
      ancestors.delete(value);
    }
    return copy;
  }
  if (Guard.IsClassInstance(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a plain JSON object.`);
  }
  ancestors.add(value);
  const copy: JsonObject = {};
  try {
    for (const key of Object.keys(value)) {
      const item = value[key];
      if (item === null || typeof item === 'boolean' || typeof item === 'string') {
        setJsonProperty(copy, key, item);
      } else if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
          segments.push(key);
          throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a JSON value.`);
        }
        setJsonProperty(copy, key, item);
      } else {
        segments.push(key);
        setJsonProperty(copy, key, cloneJsonValue(item, rootPath, ancestors, segments));
        segments.pop();
      }
    }
  } finally {
    ancestors.delete(value);
  }
  return copy;
}

const INVALID_SCENE_NODE_MESSAGE =
  'Expected a scene node with string type/id, JSON object props and array children, or a scene instance with string id and res:// scene URI.';
const INVALID_SCRIPT_MESSAGE = 'Expected a script object with non-empty string source and optional JSON object props.';
const INVALID_CONNECTION_MESSAGE =
  'Expected a signal connection with non-empty string from/signal/to/action and optional JSON args, boolean oneShot/deferred.';

function readPlainObject(value: unknown, path: string, ancestors: Set<object>, message: string) {
  if (!Guard.IsObject(value)) {
    throw new TypeError(message);
  }
  if (ancestors.has(value)) {
    throw new TypeError(`${path}: circular JSON value.`);
  }
  if (Guard.IsArray(value)) {
    throw new TypeError(message);
  }
  if (Guard.IsClassInstance(value)) {
    throw new TypeError(`${path}: expected a plain JSON object.`);
  }
  return value;
}

function cloneJsonObject(input: unknown, path: string, ancestors: Set<object>, message = INVALID_SCENE_NODE_MESSAGE) {
  const value = readPlainObject(input, path, ancestors, message);
  ancestors.add(value);
  const result: JsonObject = {};
  const segments: Array<string | number> = [];
  try {
    for (const key of Object.keys(value)) {
      const item = value[key];
      if (item === null || typeof item === 'boolean' || typeof item === 'string') {
        setJsonProperty(result, key, item);
      } else if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
          segments.push(key);
          throw new TypeError(`${formatDotPath(path, segments)}: expected a JSON value.`);
        }
        setJsonProperty(result, key, item);
      } else {
        segments.push(key);
        setJsonProperty(result, key, cloneJsonValue(item, path, ancestors, segments));
        segments.pop();
      }
    }
  } catch (error) {
    if (error instanceof TypeError && error.message.endsWith(': expected a JSON value.')) {
      throw new TypeError(message, { cause: error });
    }
    throw error;
  } finally {
    ancestors.delete(value);
  }
  return result;
}

export function isScriptUri(source: string): boolean {
  return source.startsWith('res://');
}

export function cloneNodeScript(input: unknown, path = '$', ancestors = new Set<object>()): NodeScriptData {
  const value = readPlainObject(input, path, ancestors, `${path}: ${INVALID_SCRIPT_MESSAGE}`);
  for (const key of Object.keys(value)) {
    if (key !== 'source' && key !== 'props') {
      throw new TypeError(`${path}: ${INVALID_SCRIPT_MESSAGE}`);
    }
  }
  if (typeof value.source !== 'string' || value.source.trim().length === 0) {
    throw new TypeError(`${path}: ${INVALID_SCRIPT_MESSAGE}`);
  }
  if (isScriptUri(value.source)) {
    try {
      validateResourceUri(value.source);
    } catch (error) {
      throw new TypeError(`${path}.source: ${INVALID_SCRIPT_MESSAGE}`, { cause: error });
    }
  }
  ancestors.add(value);
  try {
    const result: NodeScriptData = { source: value.source };
    if (value.props !== undefined) {
      result.props = cloneJsonObject(
        value.props,
        `${path}.props`,
        ancestors,
        `${path}.props: ${INVALID_SCRIPT_MESSAGE}`,
      );
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

export function cloneSignalConnection(input: unknown, path = '$', ancestors = new Set<object>()): SignalConnectionData {
  const value = readPlainObject(input, path, ancestors, `${path}: ${INVALID_CONNECTION_MESSAGE}`);
  for (const key of Object.keys(value)) {
    if (
      key !== 'from' &&
      key !== 'signal' &&
      key !== 'to' &&
      key !== 'action' &&
      key !== 'args' &&
      key !== 'oneShot' &&
      key !== 'deferred'
    ) {
      throw new TypeError(`${path}: ${INVALID_CONNECTION_MESSAGE}`);
    }
  }
  if (
    typeof value.from !== 'string' ||
    value.from.length === 0 ||
    typeof value.signal !== 'string' ||
    value.signal.length === 0 ||
    typeof value.to !== 'string' ||
    value.to.length === 0 ||
    typeof value.action !== 'string' ||
    value.action.length === 0
  ) {
    throw new TypeError(`${path}: ${INVALID_CONNECTION_MESSAGE}`);
  }

  ancestors.add(value);
  try {
    const result: SignalConnectionData = {
      from: value.from,
      signal: value.signal,
      to: value.to,
      action: value.action,
    };
    if (value.args !== undefined) {
      if (!Array.isArray(value.args)) {
        throw new TypeError(`${path}.args: ${INVALID_CONNECTION_MESSAGE}`);
      }
      const clonedArgs = new Array<JsonValue>(value.args.length);
      const argsPath = `${path}.args`;
      const segments: Array<string | number> = [];
      for (let i = 0; i < value.args.length; i++) {
        segments.push(i);
        clonedArgs[i] = cloneJsonValue(value.args[i], argsPath, ancestors, segments);
        segments.pop();
      }
      result.args = clonedArgs;
    }
    if (value.oneShot !== undefined) {
      if (typeof value.oneShot !== 'boolean') {
        throw new TypeError(`${path}.oneShot: ${INVALID_CONNECTION_MESSAGE}`);
      }
      if (value.oneShot) {
        result.oneShot = true;
      }
    }
    if (value.deferred !== undefined) {
      if (typeof value.deferred !== 'boolean') {
        throw new TypeError(`${path}.deferred: ${INVALID_CONNECTION_MESSAGE}`);
      }
      if (value.deferred) {
        result.deferred = true;
      }
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

function cloneSignalConnections(value: unknown, path: string, ancestors: Set<object>): Array<SignalConnectionData> {
  if (!Array.isArray(value)) {
    throw new TypeError(`${path}: expected an array of signal connections.`);
  }
  if (ancestors.has(value)) {
    throw new TypeError(`${path}: circular JSON value.`);
  }
  ancestors.add(value);
  try {
    const result = new Array<SignalConnectionData>(value.length);
    for (let i = 0; i < value.length; i++) {
      result[i] = cloneSignalConnection(value[i], `${path}.${i}`, ancestors);
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

function cloneSceneNode(input: unknown, path: string, ancestors: Set<object>): SceneNodeData {
  const value = readPlainObject(input, path, ancestors, INVALID_SCENE_NODE_MESSAGE);
  const hasType = globalThis.Object.hasOwn(value, 'type');
  const hasScene = globalThis.Object.hasOwn(value, 'scene');
  if (hasType === hasScene) {
    throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
  }
  ancestors.add(value);
  try {
    if (hasType) {
      for (const key of Object.keys(value)) {
        if (
          key !== 'type' &&
          key !== 'id' &&
          key !== 'props' &&
          key !== 'children' &&
          key !== 'script' &&
          key !== 'connections'
        ) {
          throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
        }
      }
      if (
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
      const inlineResult: InlineSceneNodeData = { type: value.type, id: value.id, props, children };
      if (value.script !== undefined) {
        inlineResult.script = cloneNodeScript(value.script, `${path}.script`, ancestors);
      }
      if (value.connections !== undefined) {
        inlineResult.connections = cloneSignalConnections(value.connections, `${path}.connections`, ancestors);
      }
      return inlineResult;
    }

    if (typeof value.id !== 'string' || typeof value.scene !== 'string') {
      throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
    }
    try {
      validateResourceUri(value.scene);
    } catch (error) {
      throw new TypeError(INVALID_SCENE_NODE_MESSAGE, { cause: error });
    }
    for (const key of Object.keys(value)) {
      if (
        key !== 'id' &&
        key !== 'scene' &&
        key !== 'props' &&
        key !== 'overrides' &&
        key !== 'children' &&
        key !== 'script' &&
        key !== 'connections'
      ) {
        throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
      }
    }
    const result: SceneInstanceData = { id: value.id, scene: value.scene };
    if (value.props !== undefined) {
      result.props = cloneJsonObject(value.props, `${path}.props`, ancestors, INVALID_SCENE_NODE_MESSAGE);
    }
    if (value.overrides !== undefined) {
      const overrides = readPlainObject(value.overrides, `${path}.overrides`, ancestors, INVALID_SCENE_NODE_MESSAGE);
      ancestors.add(overrides);
      const clonedOverrides: Record<string, JsonObject> = {};
      try {
        for (const targetPath of Object.keys(overrides)) {
          setRecordEntry(
            clonedOverrides,
            targetPath,
            cloneJsonObject(overrides[targetPath], `${path}.overrides.${targetPath}`, ancestors),
          );
        }
      } finally {
        ancestors.delete(overrides);
      }
      result.overrides = clonedOverrides;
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
    if (value.script !== undefined) {
      result.script = cloneNodeScript(value.script, `${path}.script`, ancestors);
    }
    if (value.connections !== undefined) {
      result.connections = cloneSignalConnections(value.connections, `${path}.connections`, ancestors);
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
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${path}: expected a JSON value.`);
    }
    return value;
  }
  return cloneJsonValue(value, path, new Set<object>(), []);
}

function collectRefs(node: SceneNodeData, scenes?: Set<string>, scripts?: Set<string>): void {
  if (scenes && isSceneInstanceData(node)) {
    scenes.add(node.scene);
  }
  if (scripts && node.script && isScriptUri(node.script.source)) {
    scripts.add(node.script.source);
  }
  if (node.children) {
    for (const child of node.children) {
      collectRefs(child, scenes, scripts);
    }
  }
}

export function collectSceneDependencies(data: SceneNodeData) {
  const scenes = new Set<string>();
  const scripts = new Set<string>();
  collectRefs(data, scenes, scripts);
  return { scenes: [...scenes], scripts: [...scripts] };
}

export function collectSceneRefs(data: SceneNodeData): Array<string> {
  const refs = new Set<string>();
  collectRefs(data, refs);
  return [...refs];
}

export function collectScriptRefs(data: SceneNodeData): Array<string> {
  const refs = new Set<string>();
  collectRefs(data, undefined, refs);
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

export function jsonEqual(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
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

export function signalConnectionEqual(left: SignalConnectionData, right: SignalConnectionData): boolean {
  if (
    left.from !== right.from ||
    left.signal !== right.signal ||
    left.to !== right.to ||
    left.action !== right.action ||
    Boolean(left.oneShot) !== Boolean(right.oneShot) ||
    Boolean(left.deferred) !== Boolean(right.deferred)
  ) {
    return false;
  }
  const leftArgs = left.args;
  const rightArgs = right.args;
  const leftLen = leftArgs ? leftArgs.length : 0;
  const rightLen = rightArgs ? rightArgs.length : 0;
  if (leftLen !== rightLen) {
    return false;
  }
  if (leftLen === 0) {
    return true;
  }
  return jsonEqual(leftArgs, rightArgs);
}
