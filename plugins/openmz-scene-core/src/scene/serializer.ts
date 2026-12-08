import { Guard } from 'typebox/guard';
import type { Node, NodeConstructor } from '../node/node.ts';
import { ResourceManager } from '../resource/manager.ts';
import {
  copyJson,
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
import { writeExportedValue } from '../script/define-node.ts';
import { validateExportedValue } from '../script/props.ts';
import { validateNodeScriptDef } from '../script/script.ts';
import type { AnyNodeScriptDef } from '../script/script.ts';
import type { NodeRegistry } from './registry.ts';

export type MissingOverrideHandler = 'throw' | 'ignore' | ((path: string, sceneUri: string) => void);

export interface InstantiateOptions {
  resolveScene?: (uri: string) => SceneNodeData | undefined;
  resolveScript?: (source: string) => AnyNodeScriptDef | undefined;
  onMissingOverride?: MissingOverrideHandler;
}

export interface PackedInstantiateOptions {
  props?: JsonObject;
  overrides?: Record<string, JsonObject>;
  children?: Array<SceneNodeData>;
  script?: NodeScriptData;
  connections?: Array<SignalConnectionData>;
  onMissingOverride?: MissingOverrideHandler;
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

function diffProps(current: JsonObject, base: JsonObject): JsonObject {
  const diff: JsonObject = {};
  for (const [key, value] of Object.entries(current)) {
    if (!globalThis.Object.hasOwn(base, key) || !jsonEqual(value, base[key])) {
      diff[key] = value;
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
    return structuredClone(this.#data);
  }

  instantiate(id?: string, options?: PackedInstantiateOptions): Node {
    const instanceData: SceneInstanceData = {
      id: id ?? this.#data.id,
      scene: this.uri,
    };
    if (options?.props) {
      instanceData.props = options.props;
    }
    if (options?.overrides) {
      instanceData.overrides = options.overrides;
    }
    if (options?.children) {
      instanceData.children = options.children;
    }
    if (options?.script) {
      instanceData.script = options.script;
    }
    if (options?.connections) {
      instanceData.connections = options.connections;
    }
    return this.#serializer.instantiate(instanceData, {
      onMissingOverride: options?.onMissingOverride,
    });
  }
}

export class SceneSerializer {
  readonly #registry: NodeRegistry;
  readonly #instances = new WeakMap<Node, SceneInstanceRecord>();

  constructor(registry: NodeRegistry) {
    this.#registry = registry;
  }

  getInstanceScene(node: Node): string | undefined {
    return this.#instances.get(node)?.scene;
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

  #applyProps(node: Node, props: JsonObject, path: string): void {
    const ctor = this.#getType(node.type, node.id, path);
    for (const [key, value] of Object.entries(props)) {
      if (!globalThis.Object.hasOwn(ctor.exports, key)) {
        throw new TypeError(`${path}.${key}: not exported by ${node.type} "${node.id}".`);
      }
      if (!writeExportedValue(node, key, ctor.exports[key], value)) {
        throw new TypeError(`${path}.${key}: property is not writable.`);
      }
    }
  }

  #applyScript(node: Node, script: NodeScriptData, path: string, options: InstantiateOptions): void {
    const def = options.resolveScript ? options.resolveScript(script.source) : ResourceManager.getScript(script.source);
    if (!def) {
      throw new TypeError(
        `${path}: script "${script.source}" is not loaded. Call loadScript() or registerScript() first.`,
      );
    }
    const validated = validateNodeScriptDef(def, path);
    const mergedProps =
      node.scriptSource === script.source && node.scriptProps
        ? { ...node.getScriptData()?.props, ...script.props }
        : script.props;
    node.attachScript(script.source, validated, mergedProps);
  }

  #applyConnections(node: Node, connections: ReadonlyArray<SignalConnectionData>, path: string): void {
    for (const [i, connection] of connections.entries()) {
      try {
        node.connectAction(connection);
      } catch (error) {
        if (error instanceof TypeError) {
          throw new TypeError(`${path}[${i}]: ${error.message}`, { cause: error });
        }
        throw error;
      }
    }
  }

  #serializeProps(node: Node): JsonObject {
    const { type, id } = node;
    const ctor = this.#getType(type, id, id);
    return Object.fromEntries<JsonValue>(
      Object.entries(ctor.exports).map(([key, schema]) => {
        if (!Guard.HasPropertyKey(node, key)) {
          throw new TypeError(`${id}.props.${key}: missing exported property.`);
        }
        const raw = copyJson(node[key], `${id}.props.${key}`);
        validateExportedValue(schema, raw, key, type);
        return [key, raw];
      }),
    );
  }

  #snapshotOwnedDescendants(root: Node): Map<Node, OwnedNodeSnapshot> {
    const ownedNodes = new Map<Node, OwnedNodeSnapshot>();
    const visit = (parent: Node, prefix: string): void => {
      for (const [index, child] of parent.children.entries()) {
        const relPath = prefix ? `${prefix}/${child.id}` : child.id;
        ownedNodes.set(child, {
          path: relPath,
          parent,
          index,
          childCount: child.children.length,
          baseProps: this.#serializeProps(child),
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
    const pendingConnections: Array<{
      readonly node: Node;
      readonly connections: ReadonlyArray<SignalConnectionData>;
      readonly path: string;
    }> = [];
    const root = this.#restore(data, '$', options ?? {}, [], pendingConnections);
    for (const entry of pendingConnections) {
      this.#applyConnections(entry.node, entry.connections, entry.path);
    }
    return root;
  }

  #restore(
    data: SceneNodeData,
    path: string,
    options: InstantiateOptions,
    stack: ReadonlyArray<string>,
    pendingConnections: Array<{
      readonly node: Node;
      readonly connections: ReadonlyArray<SignalConnectionData>;
      readonly path: string;
    }>,
  ): Node {
    if (isSceneInstanceData(data)) {
      return this.#restoreInstance(data, path, options, stack, pendingConnections);
    }
    const ctor = this.#getType(data.type, data.id, path);
    const node = new ctor(data.id);
    this.#applyProps(node, data.props, `${path}.props`);
    for (const [i, child] of data.children.entries()) {
      node.addChild(this.#restore(child, `${path}.children[${i}]`, options, stack, pendingConnections));
    }
    if (data.script) {
      this.#applyScript(node, data.script, `${path}.script`, options);
    }
    if (data.connections) {
      pendingConnections.push({ node, connections: data.connections, path: `${path}.connections` });
    }
    return node;
  }

  #restoreInstance(
    data: SceneInstanceData,
    path: string,
    options: InstantiateOptions,
    stack: ReadonlyArray<string>,
    pendingConnections: Array<{
      readonly node: Node;
      readonly connections: ReadonlyArray<SignalConnectionData>;
      readonly path: string;
    }>,
  ): Node {
    if (stack.includes(data.scene)) {
      throw new RangeError(`${path}: circular scene reference "${[...stack, data.scene].join(' -> ')}".`);
    }
    const template = options.resolveScene ? options.resolveScene(data.scene) : ResourceManager.getScene(data.scene);
    if (!template) {
      throw new TypeError(`${path}: scene "${data.scene}" is not loaded. Call loadScene() or registerScene() first.`);
    }
    const overriddenTemplate: SceneNodeData = { ...template, id: data.id };
    const instanceConnections: Array<{
      readonly node: Node;
      readonly connections: ReadonlyArray<SignalConnectionData>;
      readonly path: string;
    }> = [];
    const root = this.#restore(
      overriddenTemplate,
      `${path}<${data.scene}>`,
      options,
      [...stack, data.scene],
      instanceConnections,
    );
    for (const entry of instanceConnections) {
      this.#applyConnections(entry.node, entry.connections, entry.path);
    }

    this.#instances.set(root, {
      scene: data.scene,
      baseProps: this.#serializeProps(root),
      baseScript: root.getScriptData(),
      baseConnections: root.connections,
      ownedNodes: this.#snapshotOwnedDescendants(root),
    });

    if (data.props) {
      this.#applyProps(root, data.props, `${path}.props`);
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
        this.#applyProps(target, overrideProps, overrideLabel);
      }
    }
    if (data.children) {
      for (const [i, child] of data.children.entries()) {
        root.addChild(this.#restore(child, `${path}.children[${i}]`, options, stack, pendingConnections));
      }
    }
    if (data.script) {
      this.#applyScript(root, data.script, `${path}.script`, options);
    }
    if (data.connections) {
      pendingConnections.push({ node: root, connections: data.connections, path: `${path}.connections` });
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
      children: node.children.map((child) => this.#serializeExpanded(child)),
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
    if (!record) {
      const script = node.getScriptData();
      const connections = node.connections;
      const result: InlineSceneNodeData = {
        type: node.type,
        id: node.id,
        props: this.#serializeProps(node),
        children: node.children.map((child) => this.#serializePreservingInstances(child)),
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
        parent.children[index] !== descendant ||
        descendant.children.length !== childCount ||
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
    for (const child of node.children) {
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
