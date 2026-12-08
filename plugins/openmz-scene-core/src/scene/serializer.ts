import { Guard } from 'typebox/guard';
import {
  attachNodeScriptInternal,
  connectValidatedNodeAction,
  getNodeChildrenInternal,
  getValidatedNodeScriptProps,
} from '../node/node.ts';
import type { Node, NodeConstructor } from '../node/node.ts';
import { peekSceneTemplate, ResourceManager } from '../resource/manager.ts';
import {
  cloneJsonFast,
  cloneSceneDataFast,
  copyJson,
  copyValidatedConnection,
  isSceneInstanceData,
  jsonEqual,
  readSceneData,
  signalConnectionEqual,
  validateOverridePath,
} from '../schema/schema.ts';
import type {
  ExpandedSceneNodeData,
  InlineSceneNodeData,
  JsonObject,
  JsonValue,
  NodeScriptData,
  SceneInstanceData,
  SceneNodeData,
  SignalConnectionData,
} from '../schema/schema.ts';
import { readGeneratedExportValue, writeValidatedExportedValue } from '../script/define-node.ts';
import { validateExportedValue } from '../script/props.ts';
import { validateNodeScriptDef } from '../script/script.ts';
import type { AnyNodeScriptDef } from '../script/script.ts';
import type { NodeRegistry } from './registry.ts';

export type MissingOverrideHandler = 'throw' | 'ignore' | ((path: string, sceneUri: string) => void);

export interface InstantiateOptions {
  resolveScene?: (uri: string) => SceneNodeData | undefined;
  resolveScript?: (source: string) => AnyNodeScriptDef | undefined;
  onMissingOverride?: MissingOverrideHandler;
  /** Record descendant diff snapshots for `serialize(node, { preserveInstances: true })`. Defaults to `false`. */
  trackInstance?: boolean;
}

export interface PackedInstantiateOptions {
  props?: JsonObject;
  overrides?: Record<string, JsonObject>;
  children?: Array<SceneNodeData>;
  script?: NodeScriptData;
  connections?: Array<SignalConnectionData>;
  onMissingOverride?: MissingOverrideHandler;
  /** Record descendant diff snapshots for `serialize(node, { preserveInstances: true })`. Defaults to `false`. */
  trackInstance?: boolean;
}

export interface SerializeOptions {
  preserveInstances?: boolean;
}

interface OwnedNodeSnapshot {
  readonly path: string;
  readonly parent: Node;
  readonly index: number;
  readonly childCount: number;
  readonly baseProps: JsonObject;
  readonly script?: NodeScriptData;
  readonly connections: ReadonlyArray<SignalConnectionData>;
}

interface SceneInstanceRecord {
  readonly scene: string;
  readonly baseProps: JsonObject;
  readonly baseScript?: NodeScriptData;
  readonly baseConnections: ReadonlyArray<SignalConnectionData>;
  readonly ownedNodes: Map<Node, OwnedNodeSnapshot>;
}

interface PendingConnectionBatch {
  readonly node: Node;
  readonly connections: ReadonlyArray<SignalConnectionData>;
  readonly path: string;
  readonly trusted: boolean;
}

function setRecordProperty(target: JsonObject, key: string, value: JsonValue): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    target[key] = value;
  }
}

function diffProps(current: JsonObject, base: JsonObject): JsonObject {
  const diff: JsonObject = {};
  for (const [key, value] of Object.entries(current)) {
    if (!globalThis.Object.hasOwn(base, key) || !jsonEqual(value, base[key])) {
      setRecordProperty(diff, key, value);
    }
  }
  return diff;
}

export class PackedScene {
  readonly #serializer: SceneSerializer;
  readonly #data: SceneNodeData;
  readonly uri: string;

  constructor(serializer: SceneSerializer, uri: string, data: SceneNodeData) {
    this.#serializer = serializer;
    this.uri = uri;
    this.#data = data;
  }

  get data(): SceneNodeData {
    return cloneSceneDataFast(this.#data);
  }

  instantiate(id?: string, options?: PackedInstantiateOptions): Node {
    const resolvedId = id ?? this.#data.id;
    if (typeof resolvedId !== 'string') {
      throw new TypeError(
        'Expected a scene node with string type/id, JSON object props and array children, or a scene instance with string id and res:// scene URI.',
      );
    }
    if (
      !options ||
      (!options.props && !options.overrides && !options.children && !options.script && !options.connections)
    ) {
      return this.#serializer.instantiateParsed(
        { id: resolvedId, scene: this.uri },
        {
          onMissingOverride: options?.onMissingOverride,
          trackInstance: options?.trackInstance,
        },
      );
    }
    const instanceData: SceneInstanceData = {
      id: resolvedId,
      scene: this.uri,
    };
    if (options.props) {
      instanceData.props = options.props;
    }
    if (options.overrides) {
      instanceData.overrides = options.overrides;
    }
    if (options.children) {
      instanceData.children = options.children;
    }
    if (options.script) {
      instanceData.script = options.script;
    }
    if (options.connections) {
      instanceData.connections = options.connections;
    }
    return this.#serializer.instantiate(instanceData, {
      onMissingOverride: options.onMissingOverride,
      trackInstance: options.trackInstance,
    });
  }
}

export class SceneSerializer {
  readonly #registry: NodeRegistry;
  readonly #instances = new WeakMap<Node, string | SceneInstanceRecord>();

  constructor(registry: NodeRegistry) {
    this.#registry = registry;
  }

  getInstanceScene(node: Node): string | undefined {
    const entry = this.#instances.get(node);
    return typeof entry === 'string' ? entry : entry?.scene;
  }

  detachInstance(node: Node): boolean {
    return this.#instances.delete(node);
  }

  #getType(type: string, id: string, path: string): NodeConstructor {
    const ctor = this.#registry.get(type);
    if (!ctor) {
      throw new TypeError(`${path}: unknown node type "${type}" for "${id}".`);
    }
    return ctor;
  }

  #applyProps(node: Node, props: JsonObject, path: string, cloneNonFresh: boolean): void {
    const ctor = this.#getType(node.type, node.id, path);
    for (const [key, value] of Object.entries(props)) {
      if (!globalThis.Object.hasOwn(ctor.exports, key)) {
        throw new TypeError(`${path}.${key}: not exported by ${node.type} "${node.id}".`);
      }
      if (!writeValidatedExportedValue(node, key, ctor.exports[key], value, cloneNonFresh)) {
        throw new TypeError(`${path}.${key}: property is not writable.`);
      }
    }
  }

  #applyScript(
    node: Node,
    script: NodeScriptData,
    path: string,
    options: InstantiateOptions,
    cloneNonFresh: boolean,
  ): void {
    const def = options.resolveScript ? options.resolveScript(script.source) : ResourceManager.getScript(script.source);
    if (!def) {
      throw new TypeError(
        `${path}: script "${script.source}" is not loaded. Call loadScript() or registerScript() first.`,
      );
    }
    const validated = options.resolveScript ? validateNodeScriptDef(def, path) : def;
    const mergedProps =
      node.scriptSource === script.source ? { ...getValidatedNodeScriptProps(node), ...script.props } : script.props;
    attachNodeScriptInternal(node, script.source, validated, mergedProps, cloneNonFresh);
  }

  #applyConnections(
    node: Node,
    connections: ReadonlyArray<SignalConnectionData>,
    path: string,
    trusted: boolean,
  ): void {
    for (const [i, connection] of connections.entries()) {
      try {
        if (trusted) {
          connectValidatedNodeAction(node, copyValidatedConnection(connection));
        } else {
          node.connectAction(connection);
        }
      } catch (error) {
        if (error instanceof TypeError) {
          throw new TypeError(`${path}[${i}]: ${error.message}`, { cause: error });
        }
        throw error;
      }
    }
  }

  #serializeProps(node: Node, trustGenerated = false): JsonObject {
    const { type, id } = node;
    const ctor = this.#getType(type, id, id);
    const result: JsonObject = {};
    for (const [key, schema] of Object.entries(ctor.exports)) {
      if (!Guard.HasPropertyKey(node, key)) {
        throw new TypeError(`${id}.props.${key}: missing exported property.`);
      }
      if (trustGenerated) {
        const readResult = readGeneratedExportValue(node, key, schema);
        if (readResult) {
          setRecordProperty(result, key, readResult.primitive ? readResult.value : cloneJsonFast(readResult.value));
          continue;
        }
      }
      const raw = copyJson(node[key], `${id}.props.${key}`);
      validateExportedValue(schema, raw, key, type);
      setRecordProperty(result, key, raw);
    }
    return result;
  }

  #snapshotOwnedDescendants(root: Node): Map<Node, OwnedNodeSnapshot> {
    const ownedNodes = new Map<Node, OwnedNodeSnapshot>();
    const visit = (parent: Node, prefix: string): void => {
      const children = getNodeChildrenInternal(parent);
      for (let index = 0; index < children.length; index++) {
        const child = children[index];
        const relPath = prefix ? `${prefix}/${child.id}` : child.id;
        ownedNodes.set(child, {
          path: relPath,
          parent,
          index,
          childCount: getNodeChildrenInternal(child).length,
          baseProps: this.#serializeProps(child, true),
          script: child.getScriptData(),
          connections: child.connections,
        });
        visit(child, relPath);
      }
    };
    visit(root, '');
    return ownedNodes;
  }

  instantiate(data: unknown, options?: InstantiateOptions): Node {
    return this.instantiateParsed(readSceneData(data), options);
  }

  /** @internal Consumes the caller's private copy returned by readSceneData. */
  instantiateParsed(data: SceneNodeData, options?: InstantiateOptions): Node {
    const pendingConnections: Array<PendingConnectionBatch> = [];
    const root = this.#restore(data, '$', options ?? {}, [], pendingConnections, false, true);
    for (const entry of pendingConnections) {
      this.#applyConnections(entry.node, entry.connections, entry.path, entry.trusted);
    }
    return root;
  }

  #restore(
    data: SceneNodeData,
    path: string,
    options: InstantiateOptions,
    stack: ReadonlyArray<string>,
    pendingConnections: Array<PendingConnectionBatch>,
    fromReadOnlyTemplate: boolean,
    trustedData: boolean,
  ): Node {
    if (isSceneInstanceData(data)) {
      return this.#restoreInstance(data, path, options, stack, pendingConnections, fromReadOnlyTemplate, trustedData);
    }
    const ctor = this.#getType(data.type, data.id, path);
    const node = new ctor(data.id);
    this.#applyProps(node, data.props, `${path}.props`, fromReadOnlyTemplate);
    for (let i = 0; i < data.children.length; i++) {
      node.addChild(
        this.#restore(
          data.children[i],
          `${path}.children[${i}]`,
          options,
          stack,
          pendingConnections,
          fromReadOnlyTemplate,
          trustedData,
        ),
      );
    }
    if (data.script) {
      this.#applyScript(node, data.script, `${path}.script`, options, fromReadOnlyTemplate);
    }
    if (data.connections) {
      pendingConnections.push({
        node,
        connections: data.connections,
        path: `${path}.connections`,
        trusted: trustedData,
      });
    }
    return node;
  }

  #restoreInstance(
    data: SceneInstanceData,
    path: string,
    options: InstantiateOptions,
    stack: ReadonlyArray<string>,
    pendingConnections: Array<PendingConnectionBatch>,
    fromReadOnlyTemplate: boolean,
    trustedData: boolean,
  ): Node {
    if (stack.includes(data.scene)) {
      throw new RangeError(`${path}: circular scene reference "${[...stack, data.scene].join(' -> ')}".`);
    }
    const templateFromCache = !options.resolveScene;
    const template = options.resolveScene ? options.resolveScene(data.scene) : peekSceneTemplate(data.scene);
    if (!template) {
      throw new TypeError(`${path}: scene "${data.scene}" is not loaded. Call loadScene() or registerScene() first.`);
    }
    const overriddenTemplate: SceneNodeData = { ...template, id: data.id };
    const instanceConnections: Array<PendingConnectionBatch> = [];
    const root = this.#restore(
      overriddenTemplate,
      `${path}<${data.scene}>`,
      options,
      [...stack, data.scene],
      instanceConnections,
      templateFromCache,
      templateFromCache,
    );
    for (const entry of instanceConnections) {
      this.#applyConnections(entry.node, entry.connections, entry.path, entry.trusted);
    }

    if (options.trackInstance) {
      this.#instances.set(root, {
        scene: data.scene,
        baseProps: this.#serializeProps(root, true),
        baseScript: root.getScriptData(),
        baseConnections: root.connections,
        ownedNodes: this.#snapshotOwnedDescendants(root),
      });
    } else {
      this.#instances.set(root, data.scene);
    }

    if (data.props) {
      this.#applyProps(root, data.props, `${path}.props`, fromReadOnlyTemplate);
    }
    if (data.overrides) {
      const onMissing = options.onMissingOverride ?? 'throw';
      for (const [targetPath, overrideProps] of Object.entries(data.overrides)) {
        const overrideLabel = `${path}.overrides["${targetPath}"]`;
        validateOverridePath(targetPath, overrideLabel);
        const target = root.getNode(targetPath);
        if (!target) {
          if (onMissing === 'throw') {
            throw new TypeError(`${overrideLabel}: target node not found in scene "${data.scene}".`);
          }
          if (typeof onMissing === 'function') {
            onMissing(targetPath, data.scene);
          }
          continue;
        }
        this.#applyProps(target, overrideProps, overrideLabel, fromReadOnlyTemplate);
      }
    }
    if (data.children) {
      for (let i = 0; i < data.children.length; i++) {
        root.addChild(
          this.#restore(
            data.children[i],
            `${path}.children[${i}]`,
            options,
            stack,
            pendingConnections,
            fromReadOnlyTemplate,
            trustedData,
          ),
        );
      }
    }
    if (data.script) {
      this.#applyScript(root, data.script, `${path}.script`, options, fromReadOnlyTemplate);
    }
    if (data.connections) {
      pendingConnections.push({
        node: root,
        connections: data.connections,
        path: `${path}.connections`,
        trusted: trustedData,
      });
    }
    return root;
  }

  serialize(node: Node): ExpandedSceneNodeData;
  serialize(node: Node, options: { preserveInstances: true }): SceneNodeData;
  serialize(node: Node, options?: SerializeOptions): SceneNodeData;
  serialize(node: Node, options?: SerializeOptions): SceneNodeData {
    if (options?.preserveInstances) {
      return this.#serializePreservingInstances(node);
    }
    return this.#serializeExpanded(node);
  }

  #serializeExpanded(node: Node): ExpandedSceneNodeData {
    const script = node.getScriptData();
    const connections = node.connections;
    const result: ExpandedSceneNodeData = {
      type: node.type,
      id: node.id,
      props: this.#serializeProps(node),
      children: getNodeChildrenInternal(node).map((child) => this.#serializeExpanded(child)),
    };
    if (script) {
      result.script = script;
    }
    if (connections.length > 0) {
      result.connections = [...connections];
    }
    return result;
  }

  #serializePreservingInstances(node: Node): SceneNodeData {
    const record = this.#instances.get(node);
    if (!record || typeof record === 'string') {
      const script = node.getScriptData();
      const connections = node.connections;
      const result: InlineSceneNodeData = {
        type: node.type,
        id: node.id,
        props: this.#serializeProps(node),
        children: getNodeChildrenInternal(node).map((child) => this.#serializePreservingInstances(child)),
      };
      if (script) {
        result.script = script;
      }
      if (connections.length > 0) {
        result.connections = [...connections];
      }
      return result;
    }

    const result: SceneInstanceData = {
      id: node.id,
      scene: record.scene,
    };

    const rootDiff = diffProps(this.#serializeProps(node), record.baseProps);
    if (Object.keys(rootDiff).length > 0) {
      result.props = rootDiff;
    }

    const overrides: Record<string, JsonObject> = {};
    for (const [descendant, snapshot] of record.ownedNodes) {
      const { path, baseProps, parent, index, childCount } = snapshot;
      // The prefab format can only override descendant properties and append root children.
      const connections = descendant.connections;
      if (
        getNodeChildrenInternal(parent)[index] !== descendant ||
        getNodeChildrenInternal(descendant).length !== childCount ||
        !jsonEqual(descendant.getScriptData(), snapshot.script) ||
        connections.length !== snapshot.connections.length ||
        connections.some((conn, i) => !signalConnectionEqual(conn, snapshot.connections[i]))
      ) {
        return this.#serializeExpanded(node);
      }
      const descendantDiff = diffProps(this.#serializeProps(descendant), baseProps);
      if (Object.keys(descendantDiff).length > 0) {
        overrides[path] = descendantDiff;
      }
    }
    if (Object.keys(overrides).length > 0) {
      result.overrides = overrides;
    }

    const extraChildren: Array<SceneNodeData> = [];
    for (const child of getNodeChildrenInternal(node)) {
      if (!record.ownedNodes.has(child)) {
        extraChildren.push(this.#serializePreservingInstances(child));
      }
    }
    if (extraChildren.length > 0) {
      result.children = extraChildren;
    }

    const currentScript = node.getScriptData();
    if (!currentScript && record.baseScript) {
      return this.#serializeExpanded(node);
    }
    if (currentScript) {
      if (!record.baseScript || record.baseScript.source !== currentScript.source) {
        result.script = currentScript;
      } else {
        const scriptPropDiff = diffProps(currentScript.props ?? {}, record.baseScript.props ?? {});
        if (Object.keys(scriptPropDiff).length > 0) {
          result.script = { source: currentScript.source, props: scriptPropDiff };
        }
      }
    }

    const currentConnections = node.connections;
    if (
      record.baseConnections.some(
        (base, i) => !currentConnections[i] || !signalConnectionEqual(base, currentConnections[i]),
      )
    ) {
      return this.#serializeExpanded(node);
    }
    const extraConnections = currentConnections.slice(record.baseConnections.length);
    if (extraConnections.length > 0) {
      result.connections = extraConnections;
    }

    return result;
  }
}
