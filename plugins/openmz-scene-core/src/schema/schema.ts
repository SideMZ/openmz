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
    normalized: Type.Optional(Type.Literal(true)),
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
        normalized: Type.Optional(Type.Literal(true)),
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
        normalized: Type.Optional(Type.Literal(true)),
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
  normalized?: true;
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

export function setJsonProperty<T = JsonValue>(target: Record<string, T>, key: string, value: T): void {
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
  const result: NodeScriptData = { source: script.source };
  if (script.props !== undefined) {
    result.props = cloneJsonFast(script.props);
  }
  if (script.normalized) {
    result.normalized = true;
  }
  return result;
}

export function cloneSceneDataFast(data: SceneNodeData): SceneNodeData {
  if (isSceneInstanceData(data)) {
    const result: SceneInstanceData = { id: data.id, scene: data.scene };
    if (data.normalized) {
      result.normalized = true;
    }
    if (data.props !== undefined) {
      result.props = cloneJsonFast(data.props);
    }
    if (data.overrides !== undefined) {
      const overrides: Record<string, JsonObject> = {};
      for (const key of Object.keys(data.overrides)) {
        setJsonProperty(overrides, key, cloneJsonFast(data.overrides[key]));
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
  if (data.normalized) {
    result.normalized = true;
  }
  if (data.script !== undefined) {
    result.script = cloneValidatedScript(data.script);
  }
  if (data.connections !== undefined) {
    result.connections = data.connections.map(copyValidatedConnection);
  }
  return result;
}

function formatDotPath(rootPath: string, segments?: ReadonlyArray<string | number>): string {
  return !segments || segments.length === 0 ? rootPath : `${rootPath}.${segments.join('.')}`;
}

function checkContainersInner(
  value: ReturnType<typeof readPlainObject>,
  rootPath: string,
  seen: Set<object> | undefined,
  segments: Array<string | number> | undefined,
): boolean {
  if (Array.isArray(value)) {
    if (seen?.has(value)) {
      throw new TypeError(`${formatDotPath(rootPath, segments)}: circular JSON value.`);
    }
    let validJson = true;
    let addedToSeen = false;
    try {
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
        if (!Guard.IsObject(item)) {
          validJson = false;
          continue;
        }
        if (!addedToSeen) {
          seen ??= new Set<object>();
          seen.add(value);
          addedToSeen = true;
        }
        segments ??= [];
        segments.push(i);
        if (!checkContainersInner(item, rootPath, seen, segments)) {
          validJson = false;
        }
        segments.pop();
      }
      return validJson;
    } finally {
      if (addedToSeen && seen) {
        seen.delete(value);
      }
    }
  }
  if (seen?.has(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: circular JSON value.`);
  }
  if (Guard.IsClassInstance(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a plain JSON object.`);
  }
  let validJson = true;
  let addedToSeen = false;
  try {
    for (const key of Object.keys(value)) {
      const item: unknown = value[key];
      if (item === null || typeof item === 'boolean' || typeof item === 'string') {
        continue;
      }
      if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
          validJson = false;
        }
        continue;
      }
      if (!Guard.IsObject(item)) {
        validJson = false;
        continue;
      }
      if (!addedToSeen) {
        seen ??= new Set<object>();
        seen.add(value);
        addedToSeen = true;
      }
      segments ??= [];
      segments.push(key);
      if (!checkContainersInner(item, rootPath, seen, segments)) {
        validJson = false;
      }
      segments.pop();
    }
    return validJson;
  } finally {
    if (addedToSeen && seen) {
      seen.delete(value);
    }
  }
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
  return checkContainersInner(value, path, ancestors, undefined);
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
  if (ancestors?.has(value)) {
    return false;
  }
  if (Array.isArray(value)) {
    let seen = ancestors;
    let addedToSeen = false;
    try {
      for (let i = 0; i < value.length; i++) {
        const item: unknown = value[i];
        if (item === null || typeof item === 'boolean' || typeof item === 'string') {
          continue;
        }
        if (typeof item === 'number') {
          if (!Number.isFinite(item)) {
            return false;
          }
          continue;
        }
        if (!Guard.IsObject(item)) {
          return false;
        }
        if (!addedToSeen) {
          seen ??= new Set<object>();
          seen.add(value);
          addedToSeen = true;
        }
        if (!isJsonValue(item, seen)) {
          return false;
        }
      }
      return true;
    } finally {
      if (addedToSeen && seen) {
        seen.delete(value);
      }
    }
  }
  if (Guard.IsClassInstance(value)) {
    return false;
  }
  let seen = ancestors;
  let addedToSeen = false;
  try {
    for (const key of Object.keys(value)) {
      const item = value[key];
      if (item === null || typeof item === 'boolean' || typeof item === 'string') {
        continue;
      }
      if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
          return false;
        }
        continue;
      }
      if (!Guard.IsObject(item)) {
        return false;
      }
      if (!addedToSeen) {
        seen ??= new Set<object>();
        seen.add(value);
        addedToSeen = true;
      }
      if (!isJsonValue(item, seen)) {
        return false;
      }
    }
    return true;
  } finally {
    if (addedToSeen && seen) {
      seen.delete(value);
    }
  }
}

function cloneJsonItem(
  item: unknown,
  keyOrIndex: string | number,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
): JsonValue {
  if (item === null || typeof item === 'boolean' || typeof item === 'string') {
    return item;
  }
  if (typeof item === 'number') {
    if (!Number.isFinite(item)) {
      segments.push(keyOrIndex);
      throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a JSON value.`);
    }
    return item;
  }
  segments.push(keyOrIndex);
  const cloned = cloneJsonContainer(item, rootPath, ancestors, segments);
  segments.pop();
  return cloned;
}

// These buffers belong to JSON.parse when there is no caller-owned graph to copy.
function outputArray<T>(input: ReadonlyArray<unknown>, ancestors?: Set<object>): Array<T> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Every element is validated by the caller before publication.
  return ancestors ? new Array<T>(input.length) : (input as Array<T>);
}

function parsedRecord<T extends object>(value: ReturnType<typeof readPlainObject> | ValidatedSignalConnectionBase): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Used only for private JSON after checking its declared fields.
  return value as T;
}

function cloneJsonArray(
  value: ReadonlyArray<unknown>,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
): Array<JsonValue> {
  if (ancestors?.has(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: circular JSON value.`);
  }
  ancestors?.add(value);
  const copy = outputArray<JsonValue>(value, ancestors);
  try {
    for (let i = 0; i < value.length; i++) {
      copy[i] = cloneJsonItem(value[i], i, rootPath, ancestors, segments);
    }
  } finally {
    ancestors?.delete(value);
  }
  return copy;
}

function clonePlainJsonObject(
  value: ReturnType<typeof readPlainObject>,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
) {
  ancestors?.add(value);
  const copy: JsonObject = ancestors ? {} : parsedRecord<JsonObject>(value);
  try {
    for (const key of Object.keys(value)) {
      setJsonProperty(copy, key, cloneJsonItem(value[key], key, rootPath, ancestors, segments));
    }
  } finally {
    ancestors?.delete(value);
  }
  return copy;
}

function cloneJsonContainer(
  value: unknown,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
): JsonValue {
  if (!Guard.IsObject(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a JSON value.`);
  }
  if (Array.isArray(value)) {
    return cloneJsonArray(value, rootPath, ancestors, segments);
  }
  if (ancestors?.has(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: circular JSON value.`);
  }
  if (ancestors !== undefined && Guard.IsClassInstance(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a plain JSON object.`);
  }
  return clonePlainJsonObject(value, rootPath, ancestors, segments);
}

const INVALID_SCENE_NODE_MESSAGE =
  'Expected a scene node with string type/id, JSON object props and array children, or a scene instance with string id and res:// scene URI.';
const INVALID_SCRIPT_MESSAGE = 'Expected a script object with non-empty string source and optional JSON object props.';
const INVALID_CONNECTION_MESSAGE =
  'Expected a signal connection with non-empty string from/signal/to/action and optional JSON args, boolean oneShot/deferred.';

function readPlainObject(
  value: unknown,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: ReadonlyArray<string | number> | undefined,
  message: string,
  prefixPath: boolean,
) {
  if (!Guard.IsObject(value) || Guard.IsArray(value)) {
    throw new TypeError(prefixPath ? `${formatDotPath(rootPath, segments)}: ${message}` : message);
  }
  if (ancestors?.has(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: circular JSON value.`);
  }
  if (ancestors !== undefined && Guard.IsClassInstance(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a plain JSON object.`);
  }
  return value;
}

function cloneJsonObject(
  input: unknown,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
  message = INVALID_SCENE_NODE_MESSAGE,
  prefixPath = false,
): JsonObject {
  const value = readPlainObject(input, rootPath, ancestors, segments, message, prefixPath);
  const savedLength = segments.length;
  try {
    return clonePlainJsonObject(value, rootPath, ancestors, segments);
  } catch (error) {
    if (error instanceof TypeError && error.message.endsWith(': expected a JSON value.')) {
      segments.length = savedLength;
      throw new TypeError(prefixPath ? `${formatDotPath(rootPath, segments)}: ${message}` : message, { cause: error });
    }
    throw error;
  }
}

export function isScriptUri(source: string): boolean {
  return source.startsWith('res://');
}

function cloneNodeScriptInner(
  input: unknown,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
): NodeScriptData {
  const value = readPlainObject(input, rootPath, ancestors, segments, INVALID_SCRIPT_MESSAGE, true);
  for (const key of Object.keys(value)) {
    if (key !== 'source' && key !== 'props' && key !== 'normalized') {
      throw new TypeError(`${formatDotPath(rootPath, segments)}: ${INVALID_SCRIPT_MESSAGE}`);
    }
  }
  if (
    (value.normalized !== undefined && value.normalized !== true) ||
    typeof value.source !== 'string' ||
    value.source.trim().length === 0
  ) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: ${INVALID_SCRIPT_MESSAGE}`);
  }
  if (isScriptUri(value.source)) {
    try {
      validateResourceUri(value.source);
    } catch (error) {
      segments.push('source');
      throw new TypeError(`${formatDotPath(rootPath, segments)}: ${INVALID_SCRIPT_MESSAGE}`, { cause: error });
    }
  }
  ancestors?.add(value);
  try {
    const result: NodeScriptData = ancestors ? { source: value.source } : parsedRecord<NodeScriptData>(value);
    if (value.normalized === true) {
      result.normalized = true;
    }
    if (value.props !== undefined) {
      segments.push('props');
      result.props = cloneJsonObject(value.props, rootPath, ancestors, segments, INVALID_SCRIPT_MESSAGE, true);
      segments.pop();
    }
    return result;
  } finally {
    ancestors?.delete(value);
  }
}

export function cloneNodeScript(input: unknown, path = '$', ancestors = new Set<object>()): NodeScriptData {
  return cloneNodeScriptInner(input, path, ancestors, []);
}

function assertJsonContainer(
  value: unknown,
  rootPath: string,
  ancestors: Set<object>,
  segments: Array<string | number>,
): void {
  if (!Guard.IsObject(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a JSON value.`);
  }
  if (ancestors.has(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: circular JSON value.`);
  }
  if (Array.isArray(value)) {
    ancestors.add(value);
    try {
      for (let i = 0; i < value.length; i++) {
        const item: unknown = value[i];
        if (item === null || typeof item === 'boolean' || typeof item === 'string') {
          continue;
        }
        if (typeof item === 'number') {
          if (!Number.isFinite(item)) {
            segments.push(i);
            throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a JSON value.`);
          }
          continue;
        }
        segments.push(i);
        assertJsonContainer(item, rootPath, ancestors, segments);
        segments.pop();
      }
    } finally {
      ancestors.delete(value);
    }
    return;
  }
  if (Guard.IsClassInstance(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a plain JSON object.`);
  }
  ancestors.add(value);
  try {
    for (const key of Object.keys(value)) {
      const item = value[key];
      if (item === null || typeof item === 'boolean' || typeof item === 'string') {
        continue;
      }
      if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
          segments.push(key);
          throw new TypeError(`${formatDotPath(rootPath, segments)}: expected a JSON value.`);
        }
        continue;
      }
      segments.push(key);
      assertJsonContainer(item, rootPath, ancestors, segments);
      segments.pop();
    }
  } finally {
    ancestors.delete(value);
  }
}

interface ValidatedSignalConnectionBase {
  readonly from: string;
  readonly signal: string;
  readonly to: string;
  readonly action: string;
  readonly args?: unknown;
  readonly oneShot?: unknown;
  readonly deferred?: unknown;
}

function assertSignalConnectionBase(
  input: unknown,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number> | undefined,
): asserts input is ValidatedSignalConnectionBase {
  const value = readPlainObject(input, rootPath, ancestors, segments, INVALID_CONNECTION_MESSAGE, true);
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
      throw new TypeError(`${formatDotPath(rootPath, segments)}: ${INVALID_CONNECTION_MESSAGE}`);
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
    throw new TypeError(`${formatDotPath(rootPath, segments)}: ${INVALID_CONNECTION_MESSAGE}`);
  }
}

function assertSignalConnectionFlags(
  value: ValidatedSignalConnectionBase,
  rootPath: string,
  segments: Array<string | number> | undefined,
): void {
  if (value.oneShot !== undefined && typeof value.oneShot !== 'boolean') {
    const path = segments ? formatDotPath(rootPath, [...segments, 'oneShot']) : `${rootPath}.oneShot`;
    throw new TypeError(`${path}: ${INVALID_CONNECTION_MESSAGE}`);
  }
  if (value.deferred !== undefined && typeof value.deferred !== 'boolean') {
    const path = segments ? formatDotPath(rootPath, [...segments, 'deferred']) : `${rootPath}.deferred`;
    throw new TypeError(`${path}: ${INVALID_CONNECTION_MESSAGE}`);
  }
}

export function validateSignalConnection(input: unknown): asserts input is SignalConnectionData {
  assertSignalConnectionBase(input, '$', undefined, undefined);
  const args = input.args;
  if (args !== undefined) {
    if (!Array.isArray(args)) {
      throw new TypeError(`$.args: ${INVALID_CONNECTION_MESSAGE}`);
    }
    let seen: Set<object> | undefined;
    let segments: Array<string | number> | undefined;
    for (let i = 0; i < args.length; i++) {
      const item: unknown = args[i];
      if (item === null || typeof item === 'boolean' || typeof item === 'string') {
        continue;
      }
      if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
          throw new TypeError(`$.args.${i}: expected a JSON value.`);
        }
        continue;
      }
      seen ??= new Set<object>([input, args]);
      segments ??= ['args'];
      segments.push(i);
      assertJsonContainer(item, '$', seen, segments);
      segments.pop();
    }
  }
  assertSignalConnectionFlags(input, '$', undefined);
}

function cloneSignalConnectionInner(
  input: unknown,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
): SignalConnectionData {
  assertSignalConnectionBase(input, rootPath, ancestors, segments);
  assertSignalConnectionFlags(input, rootPath, segments);
  ancestors?.add(input);
  try {
    const result: SignalConnectionData = ancestors
      ? {
          from: input.from,
          signal: input.signal,
          to: input.to,
          action: input.action,
        }
      : parsedRecord<SignalConnectionData>(input);
    if (input.args !== undefined) {
      segments.push('args');
      if (!Array.isArray(input.args)) {
        throw new TypeError(`${formatDotPath(rootPath, segments)}: ${INVALID_CONNECTION_MESSAGE}`);
      }
      result.args = cloneJsonArray(input.args, rootPath, ancestors, segments);
      segments.pop();
    }
    if (input.oneShot) {
      result.oneShot = true;
    } else if (input.oneShot === false) {
      delete result.oneShot;
    }
    if (input.deferred) {
      result.deferred = true;
    } else if (input.deferred === false) {
      delete result.deferred;
    }
    return result;
  } finally {
    ancestors?.delete(input);
  }
}

export function cloneSignalConnection(input: unknown, path = '$', ancestors = new Set<object>()): SignalConnectionData {
  return cloneSignalConnectionInner(input, path, ancestors, []);
}

function cloneSignalConnections(
  value: unknown,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
): Array<SignalConnectionData> {
  if (!Array.isArray(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: expected an array of signal connections.`);
  }
  if (ancestors?.has(value)) {
    throw new TypeError(`${formatDotPath(rootPath, segments)}: circular JSON value.`);
  }
  ancestors?.add(value);
  try {
    const result = outputArray<SignalConnectionData>(value, ancestors);
    for (let i = 0; i < value.length; i++) {
      segments.push(i);
      result[i] = cloneSignalConnectionInner(value[i], rootPath, ancestors, segments);
      segments.pop();
    }
    return result;
  } finally {
    ancestors?.delete(value);
  }
}

function readChildren(
  input: Array<unknown>,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
): Array<SceneNodeData> {
  const children = outputArray<SceneNodeData>(input, ancestors);
  segments.push('children');
  for (let i = 0; i < input.length; i++) {
    segments.push(i);
    children[i] = cloneSceneNode(input[i], rootPath, ancestors, segments);
    segments.pop();
  }
  segments.pop();
  return children;
}

function cloneSceneNode(
  input: unknown,
  rootPath: string,
  ancestors: Set<object> | undefined,
  segments: Array<string | number>,
): SceneNodeData {
  const value = readPlainObject(input, rootPath, ancestors, segments, INVALID_SCENE_NODE_MESSAGE, false);
  const hasType = globalThis.Object.hasOwn(value, 'type');
  const hasScene = globalThis.Object.hasOwn(value, 'scene');
  if (hasType === hasScene || (value.normalized !== undefined && value.normalized !== true)) {
    throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
  }
  ancestors?.add(value);
  try {
    if (hasType) {
      let hasProps = false;
      for (const key of Object.keys(value)) {
        if (key === 'props') {
          hasProps = true;
        } else if (
          key !== 'type' &&
          key !== 'id' &&
          key !== 'children' &&
          key !== 'script' &&
          key !== 'connections' &&
          key !== 'normalized'
        ) {
          throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
        }
      }
      if (
        typeof value.type !== 'string' ||
        typeof value.id !== 'string' ||
        !hasProps ||
        !Array.isArray(value.children)
      ) {
        throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
      }
      segments.push('props');
      const props = cloneJsonObject(value.props, rootPath, ancestors, segments);
      segments.pop();
      const children = readChildren(value.children, rootPath, ancestors, segments);
      const inlineResult: InlineSceneNodeData = ancestors
        ? { type: value.type, id: value.id, props, children }
        : parsedRecord<InlineSceneNodeData>(value);
      if (value.normalized === true) {
        inlineResult.normalized = true;
      }
      if (value.script !== undefined) {
        segments.push('script');
        inlineResult.script = cloneNodeScriptInner(value.script, rootPath, ancestors, segments);
        segments.pop();
      }
      if (value.connections !== undefined) {
        segments.push('connections');
        inlineResult.connections = cloneSignalConnections(value.connections, rootPath, ancestors, segments);
        segments.pop();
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
        key !== 'normalized' &&
        key !== 'children' &&
        key !== 'script' &&
        key !== 'connections'
      ) {
        throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
      }
    }
    const result: SceneInstanceData = ancestors
      ? { id: value.id, scene: value.scene }
      : parsedRecord<SceneInstanceData>(value);
    if (value.normalized === true) {
      result.normalized = true;
    }
    if (value.props !== undefined) {
      segments.push('props');
      result.props = cloneJsonObject(value.props, rootPath, ancestors, segments);
      segments.pop();
    }
    if (value.overrides !== undefined) {
      segments.push('overrides');
      const overrides = readPlainObject(
        value.overrides,
        rootPath,
        ancestors,
        segments,
        INVALID_SCENE_NODE_MESSAGE,
        false,
      );
      ancestors?.add(overrides);
      const clonedOverrides: Record<string, JsonObject> = ancestors ? {} : parsedRecord(overrides);
      try {
        for (const targetPath of Object.keys(overrides)) {
          segments.push(targetPath);
          setJsonProperty(
            clonedOverrides,
            targetPath,
            cloneJsonObject(overrides[targetPath], rootPath, ancestors, segments),
          );
          segments.pop();
        }
      } finally {
        ancestors?.delete(overrides);
      }
      segments.pop();
      result.overrides = clonedOverrides;
    }
    if (value.children !== undefined) {
      if (!Array.isArray(value.children)) {
        throw new TypeError(INVALID_SCENE_NODE_MESSAGE);
      }
      result.children = readChildren(value.children, rootPath, ancestors, segments);
    }
    if (value.script !== undefined) {
      segments.push('script');
      result.script = cloneNodeScriptInner(value.script, rootPath, ancestors, segments);
      segments.pop();
    }
    if (value.connections !== undefined) {
      segments.push('connections');
      result.connections = cloneSignalConnections(value.connections, rootPath, ancestors, segments);
      segments.pop();
    }
    return result;
  } finally {
    ancestors?.delete(value);
  }
}

export function readSceneData(value: unknown): SceneNodeData {
  return cloneSceneNode(value, '$', new Set<object>(), []);
}

/** @internal Consumes a fresh JSON.parse result. Use readSceneData for caller-owned inputs. */
export function readParsedSceneData(value: JsonValue): SceneNodeData {
  return cloneSceneNode(value, '$', undefined, []);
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
  return cloneJsonContainer(value, path, new Set<object>(), []);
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

function formatPathContext(context: string | ReadonlyArray<string | number>): string {
  return typeof context === 'string' ? context : context.join('');
}

export function validateOverridePath(targetPath: string, context: string | ReadonlyArray<string | number>): void {
  if (targetPath === '' || targetPath === '.') {
    throw new TypeError(
      `${formatPathContext(context)}: use "props" to override the instance root instead of overrides["${targetPath}"].`,
    );
  }
  let start = 0;
  for (;;) {
    const slash = targetPath.indexOf('/', start);
    const end = slash === -1 ? targetPath.length : slash;
    const length = end - start;
    if (
      length === 0 ||
      (length === 1 && targetPath.charCodeAt(start) === 46) ||
      (length === 2 && targetPath.charCodeAt(start) === 46 && targetPath.charCodeAt(start + 1) === 46)
    ) {
      throw new TypeError(`${formatPathContext(context)}: invalid descendant path "${targetPath}".`);
    }
    if (slash === -1) {
      break;
    }
    start = slash + 1;
  }
}

export function jsonEqual(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
    return false;
  }
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let i = 0; i < left.length; i++) {
      if (!jsonEqual(left[i], right[i])) {
        return false;
      }
    }
    return true;
  }
  if (Array.isArray(right)) {
    return false;
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (let i = 0; i < leftKeys.length; i++) {
    const key = leftKeys[i];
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
