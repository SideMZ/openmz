import { Guard } from 'typebox/guard';
import {
  attachNodeScriptInternal,
  connectValidatedNodeAction,
  getExtraNodePersistentConnections,
  getNodeChildrenInternal,
  getValidatedNodeScriptProps,
  matchNodePersistentConnections,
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
  setJsonProperty,
  validateOverridePath,
} from '../schema/schema.ts';
import type {
  ExpandedSceneNodeData,
  InlineSceneNodeData,
  JsonObject,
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

function diffProps(current: JsonObject, base: JsonObject): JsonObject {
  const diff: JsonObject = {};
  for (const key of Object.keys(current)) {
    const value = current[key];
    if (!globalThis.Object.hasOwn(base, key) || !jsonEqual(value, base[key])) {
      setJsonProperty(diff, key, value);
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

  #getType(type: string, id: string, pathSegments: ReadonlyArray<string | number>): NodeConstructor {
    const ctor = this.#registry.get(type);
    if (!ctor) {
      throw new TypeError(`${pathSegments.join('')}: unknown node type "${type}" for "${id}".`);
    }
    return ctor;
  }

  #getTypeForNode(type: string, id: string): NodeConstructor {
    const ctor = this.#registry.get(type);
    if (!ctor) {
      throw new TypeError(`${id}: unknown node type "${type}" for "${id}".`);
    }
    return ctor;
  }

  #applyProps(
    node: Node,
    ctor: NodeConstructor,
    props: JsonObject,
    pathSegments: ReadonlyArray<string | number>,
    cloneNonFresh: boolean,
  ): void {
    const exportsMap = ctor.exports;
    for (const key of Object.keys(props)) {
      if (!globalThis.Object.hasOwn(exportsMap, key)) {
        throw new TypeError(`${pathSegments.join('')}.${key}: not exported by ${node.type} "${node.id}".`);
      }
      if (!writeValidatedExportedValue(node, key, exportsMap[key], props[key], cloneNonFresh)) {
        throw new TypeError(`${pathSegments.join('')}.${key}: property is not writable.`);
      }
    }
  }

  #applyScript(
    node: Node,
    script: NodeScriptData,
    pathSegments: ReadonlyArray<string | number>,
    options: InstantiateOptions,
    cloneNonFresh: boolean,
  ): void {
    const def = options.resolveScript ? options.resolveScript(script.source) : ResourceManager.getScript(script.source);
    if (!def) {
      throw new TypeError(
        `${pathSegments.join('')}: script "${script.source}" is not loaded. Call loadScript() or registerScript() first.`,
      );
    }
    const validated = options.resolveScript ? validateNodeScriptDef(def, pathSegments.join('')) : def;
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
    const ctor = this.#getTypeForNode(type, id);
    const result: JsonObject = {};
    const exportsMap = ctor.exports;
    for (const key of Object.keys(exportsMap)) {
      const schema = exportsMap[key];
      const readResult = readGeneratedExportValue(node, key, schema);
      if (readResult) {
        if (readResult.primitive) {
          setJsonProperty(result, key, readResult.value);
          continue;
        }
        if (trustGenerated) {
          setJsonProperty(result, key, cloneJsonFast(readResult.value));
          continue;
        }
        const raw = copyJson(readResult.value, `${id}.props.${key}`);
        validateExportedValue(schema, raw, key, type);
        setJsonProperty(result, key, raw);
        continue;
      }
      if (!Guard.HasPropertyKey(node, key)) {
        throw new TypeError(`${id}.props.${key}: missing exported property.`);
      }
      const raw = copyJson(node[key], `${id}.props.${key}`);
      validateExportedValue(schema, raw, key, type);
      setJsonProperty(result, key, raw);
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
    const pathSegments: Array<string | number> = ['$'];
    const root = this.#restore(data, pathSegments, options ?? {}, [], pendingConnections, false, true);
    for (const entry of pendingConnections) {
      this.#applyConnections(entry.node, entry.connections, entry.path, entry.trusted);
    }
    return root;
  }

  #restore(
    data: SceneNodeData,
    pathSegments: Array<string | number>,
    options: InstantiateOptions,
    stack: ReadonlyArray<string>,
    pendingConnections: Array<PendingConnectionBatch>,
    fromReadOnlyTemplate: boolean,
    trustedData: boolean,
  ): Node {
    if (isSceneInstanceData(data)) {
      return this.#restoreInstance(
        data,
        pathSegments,
        options,
        stack,
        pendingConnections,
        fromReadOnlyTemplate,
        trustedData,
      );
    }
    const ctor = this.#getType(data.type, data.id, pathSegments);
    const node = new ctor(data.id);
    pathSegments.push('.props');
    this.#applyProps(node, ctor, data.props, pathSegments, fromReadOnlyTemplate);
    pathSegments.pop();
    for (let i = 0; i < data.children.length; i++) {
      pathSegments.push('.children[', i, ']');
      node.addChild(
        this.#restore(
          data.children[i],
          pathSegments,
          options,
          stack,
          pendingConnections,
          fromReadOnlyTemplate,
          trustedData,
        ),
      );
      pathSegments.length -= 3;
    }
    if (data.script) {
      pathSegments.push('.script');
      this.#applyScript(node, data.script, pathSegments, options, fromReadOnlyTemplate);
      pathSegments.pop();
    }
    if (data.connections) {
      pendingConnections.push({
        node,
        connections: data.connections,
        path: `${pathSegments.join('')}.connections`,
        trusted: trustedData,
      });
    }
    return node;
  }

  #restoreInstance(
    data: SceneInstanceData,
    pathSegments: Array<string | number>,
    options: InstantiateOptions,
    stack: ReadonlyArray<string>,
    pendingConnections: Array<PendingConnectionBatch>,
    fromReadOnlyTemplate: boolean,
    trustedData: boolean,
  ): Node {
    if (stack.includes(data.scene)) {
      throw new RangeError(
        `${pathSegments.join('')}: circular scene reference "${[...stack, data.scene].join(' -> ')}".`,
      );
    }
    const templateFromCache = !options.resolveScene;
    const template = options.resolveScene ? options.resolveScene(data.scene) : peekSceneTemplate(data.scene);
    if (!template) {
      throw new TypeError(
        `${pathSegments.join('')}: scene "${data.scene}" is not loaded. Call loadScene() or registerScene() first.`,
      );
    }
    const overriddenTemplate: SceneNodeData = { ...template, id: data.id };
    const instanceConnections: Array<PendingConnectionBatch> = [];
    pathSegments.push('<', data.scene, '>');
    const root = this.#restore(
      overriddenTemplate,
      pathSegments,
      options,
      [...stack, data.scene],
      instanceConnections,
      templateFromCache,
      templateFromCache,
    );
    pathSegments.length -= 3;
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
      pathSegments.push('.props');
      this.#applyProps(
        root,
        this.#getType(root.type, root.id, pathSegments),
        data.props,
        pathSegments,
        fromReadOnlyTemplate,
      );
      pathSegments.pop();
    }
    if (data.overrides) {
      const onMissing = options.onMissingOverride ?? 'throw';
      for (const targetPath of Object.keys(data.overrides)) {
        pathSegments.push('.overrides["', targetPath, '"]');
        const overrideProps = data.overrides[targetPath];
        validateOverridePath(targetPath, pathSegments.join(''));
        const target = root.getNode(targetPath);
        if (!target) {
          if (onMissing === 'throw') {
            throw new TypeError(`${pathSegments.join('')}: target node not found in scene "${data.scene}".`);
          }
          if (typeof onMissing === 'function') {
            onMissing(targetPath, data.scene);
          }
          pathSegments.length -= 3;
          continue;
        }
        this.#applyProps(
          target,
          this.#getType(target.type, target.id, pathSegments),
          overrideProps,
          pathSegments,
          fromReadOnlyTemplate,
        );
        pathSegments.length -= 3;
      }
    }
    if (data.children) {
      for (let i = 0; i < data.children.length; i++) {
        pathSegments.push('.children[', i, ']');
        root.addChild(
          this.#restore(
            data.children[i],
            pathSegments,
            options,
            stack,
            pendingConnections,
            fromReadOnlyTemplate,
            trustedData,
          ),
        );
        pathSegments.length -= 3;
      }
    }
    if (data.script) {
      pathSegments.push('.script');
      this.#applyScript(root, data.script, pathSegments, options, fromReadOnlyTemplate);
      pathSegments.pop();
    }
    if (data.connections) {
      pendingConnections.push({
        node: root,
        connections: data.connections,
        path: `${pathSegments.join('')}.connections`,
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
      if (
        getNodeChildrenInternal(parent)[index] !== descendant ||
        getNodeChildrenInternal(descendant).length !== childCount ||
        !jsonEqual(descendant.getScriptData(), snapshot.script) ||
        !matchNodePersistentConnections(descendant, snapshot.connections)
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

    const extraConnections = getExtraNodePersistentConnections(node, record.baseConnections);
    if (!extraConnections) {
      return this.#serializeExpanded(node);
    }
    if (extraConnections.length > 0) {
      result.connections = extraConnections;
    }

    return result;
  }
}
