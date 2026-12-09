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
  JsonValue,
  NodeScriptData,
  SceneInstanceData,
  SceneNodeData,
  SignalConnectionData,
} from '../schema/schema.ts';
import { getCompiledExportPlan } from '../script/define-node.ts';
import { validateNodeScriptDefAtPath } from '../script/script.ts';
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
  readonly pathSegments: ReadonlyArray<string | number>;
  readonly trusted: boolean;
  readonly clone: boolean;
}

const EMPTY_INSTANTIATE_OPTIONS: InstantiateOptions = Object.freeze({});
const templateHasConnectionsCache = new WeakMap<SceneNodeData, boolean>();

function diffProps(current: JsonObject, base: JsonObject): JsonObject | undefined {
  let diff: JsonObject | undefined;
  for (const key in current) {
    if (!globalThis.Object.hasOwn(current, key)) {
      continue;
    }
    const value = current[key];
    if (!globalThis.Object.hasOwn(base, key) || !jsonEqual(value, base[key])) {
      diff ??= {};
      setJsonProperty(diff, key, value);
    }
  }
  return diff;
}

function hasAnyConnections(node: SceneNodeData): boolean {
  if (node.connections && node.connections.length > 0) {
    return true;
  }
  if (node.children) {
    for (let i = 0; i < node.children.length; i++) {
      if (hasAnyConnections(node.children[i])) {
        return true;
      }
    }
  }
  return false;
}

function hasAnyConnectionsCached(node: SceneNodeData): boolean {
  let cached = templateHasConnectionsCache.get(node);
  if (cached === undefined) {
    cached = hasAnyConnections(node);
    templateHasConnectionsCache.set(node, cached);
  }
  return cached;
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
    const resolvedId = id === undefined ? this.#data.id : id;
    if (typeof resolvedId !== 'string') {
      throw new TypeError(
        'Expected a scene node with string type/id, JSON object props and array children, or a scene instance with string id and res:// scene URI.',
      );
    }
    if (
      !options ||
      (options.props === undefined &&
        options.overrides === undefined &&
        options.children === undefined &&
        options.script === undefined &&
        options.connections === undefined)
    ) {
      return this.#serializer.instantiateParsed({ id: resolvedId, scene: this.uri }, options);
    }
    const instanceData: SceneInstanceData = {
      id: resolvedId,
      scene: this.uri,
    };
    if (options.props !== undefined) {
      instanceData.props = options.props;
    }
    if (options.overrides !== undefined) {
      instanceData.overrides = options.overrides;
    }
    if (options.children !== undefined) {
      instanceData.children = options.children;
    }
    if (options.script !== undefined) {
      instanceData.script = options.script;
    }
    if (options.connections !== undefined) {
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
    const plan = getCompiledExportPlan(ctor, node);
    const byKey = plan.byKey;
    for (const key in props) {
      if (!globalThis.Object.hasOwn(props, key)) {
        continue;
      }
      const entry = byKey.get(key);
      if (!entry) {
        throw new TypeError(`${pathSegments.join('')}.${key}: not exported by ${node.type} "${node.id}".`);
      }
      const rawValue = props[key];
      if (entry.setter && !globalThis.Object.hasOwn(node, key)) {
        const nextInput =
          cloneNonFresh && !entry.validator.returnsFreshObject && rawValue !== null && typeof rawValue === 'object'
            ? cloneJsonFast(rawValue)
            : rawValue;
        entry.setter.call(node, nextInput);
        continue;
      }
      const validated = entry.validator.validate(rawValue, key, node.type);
      const finalValue =
        cloneNonFresh && !entry.validator.returnsFreshObject && validated !== null && typeof validated === 'object'
          ? cloneJsonFast(validated)
          : validated;
      if (!Reflect.set(node, key, finalValue)) {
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
    baseScriptProps?: JsonObject,
  ): void {
    const def = options.resolveScript ? options.resolveScript(script.source) : ResourceManager.getScript(script.source);
    if (!def) {
      throw new TypeError(
        `${pathSegments.join('')}: script "${script.source}" is not loaded. Call loadScript() or registerScript() first.`,
      );
    }
    const validated = options.resolveScript ? validateNodeScriptDefAtPath(def, pathSegments) : def;
    const existingProps =
      baseScriptProps ?? (node.scriptSource === script.source ? getValidatedNodeScriptProps(node) : undefined);
    const mergedProps = existingProps ? { ...existingProps, ...script.props } : script.props;
    attachNodeScriptInternal(node, script.source, validated, mergedProps, cloneNonFresh);
  }

  #applyConnections(
    node: Node,
    connections: ReadonlyArray<SignalConnectionData>,
    pathSegments: ReadonlyArray<string | number>,
    trusted: boolean,
    clone: boolean,
  ): void {
    for (let i = 0; i < connections.length; i++) {
      const connection = connections[i];
      try {
        if (trusted) {
          connectValidatedNodeAction(node, clone ? copyValidatedConnection(connection) : connection);
        } else {
          node.connectAction(connection);
        }
      } catch (error) {
        if (error instanceof TypeError) {
          throw new TypeError(`${pathSegments.join('')}.connections[${i}]: ${error.message}`, { cause: error });
        }
        throw error;
      }
    }
  }

  #collectProps(node: Node, trustGenerated: boolean, base?: JsonObject): JsonObject | undefined {
    const { type, id } = node;
    const ctor = this.#getTypeForNode(type, id);
    let result: JsonObject | undefined;
    const entries = getCompiledExportPlan(ctor, node).entries;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const { key, validator } = entry;
      let serialized: JsonValue;
      if (entry.getter && !globalThis.Object.hasOwn(node, key)) {
        const value = entry.getter.call(node);
        if (validator.primitive || validator.immutable) {
          serialized = value;
        } else if (trustGenerated) {
          serialized = cloneJsonFast(value);
        } else {
          serialized = validator.serializeValue(value, key, type, `${id}.props.${key}`);
        }
      } else {
        if (!Guard.HasPropertyKey(node, key)) {
          throw new TypeError(`${id}.props.${key}: missing exported property.`);
        }
        serialized = validator.serializeValue(node[key], key, type, `${id}.props.${key}`);
      }
      if (!base || !globalThis.Object.hasOwn(base, key) || !jsonEqual(serialized, base[key])) {
        setJsonProperty((result ??= {}), key, serialized);
      }
    }
    return result;
  }

  #serializeProps(node: Node, trustGenerated = false): JsonObject {
    return this.#collectProps(node, trustGenerated) ?? {};
  }

  #diffProps(node: Node, base: JsonObject): JsonObject | undefined {
    return this.#collectProps(node, false, base);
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
    const root = this.#restore(
      data,
      pathSegments,
      options ?? EMPTY_INSTANTIATE_OPTIONS,
      [],
      pendingConnections,
      false,
      true,
    );
    for (const entry of pendingConnections) {
      this.#applyConnections(entry.node, entry.connections, entry.pathSegments, entry.trusted, entry.clone);
    }
    return root;
  }

  #restore(
    data: SceneNodeData,
    pathSegments: Array<string | number>,
    options: InstantiateOptions,
    stack: Array<string>,
    pendingConnections: Array<PendingConnectionBatch>,
    fromReadOnlyTemplate: boolean,
    trustedData: boolean,
    skipRootScript = false,
    overrideId?: string,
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
        overrideId,
      );
    }
    const nodeId = overrideId ?? data.id;
    const ctor = this.#getType(data.type, nodeId, pathSegments);
    const node = new ctor(nodeId);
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
    if (data.script && !skipRootScript) {
      pathSegments.push('.script');
      this.#applyScript(node, data.script, pathSegments, options, fromReadOnlyTemplate);
      pathSegments.pop();
    }
    if (data.connections && data.connections.length > 0) {
      pendingConnections.push({
        node,
        connections: data.connections,
        pathSegments: pathSegments.slice(),
        trusted: trustedData,
        clone: fromReadOnlyTemplate,
      });
    }
    return node;
  }

  #restoreInstance(
    data: SceneInstanceData,
    pathSegments: Array<string | number>,
    options: InstantiateOptions,
    stack: Array<string>,
    pendingConnections: Array<PendingConnectionBatch>,
    fromReadOnlyTemplate: boolean,
    trustedData: boolean,
    overrideId?: string,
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
    const nodeId = overrideId ?? data.id;
    const deferredBaseScript =
      !options.trackInstance &&
      data.script &&
      !isSceneInstanceData(template) &&
      template.script?.source === data.script.source &&
      !(templateFromCache ? hasAnyConnectionsCached(template) : hasAnyConnections(template))
        ? template.script
        : undefined;
    const instanceConnections: Array<PendingConnectionBatch> = [];
    pathSegments.push('<', data.scene, '>');
    stack.push(data.scene);
    let root: Node;
    try {
      root = this.#restore(
        template,
        pathSegments,
        options,
        stack,
        instanceConnections,
        templateFromCache,
        templateFromCache,
        Boolean(deferredBaseScript),
        nodeId,
      );
    } finally {
      stack.pop();
    }
    pathSegments.length -= 3;
    for (const entry of instanceConnections) {
      this.#applyConnections(entry.node, entry.connections, entry.pathSegments, entry.trusted, entry.clone);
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
        validateOverridePath(targetPath, pathSegments);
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
      this.#applyScript(
        root,
        data.script,
        pathSegments,
        options,
        fromReadOnlyTemplate || Boolean(deferredBaseScript && templateFromCache),
        deferredBaseScript?.props,
      );
      pathSegments.pop();
    }
    if (data.connections && data.connections.length > 0) {
      pendingConnections.push({
        node: root,
        connections: data.connections,
        pathSegments: pathSegments.slice(),
        trusted: trustedData,
        clone: fromReadOnlyTemplate,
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
    return this.#serializeInline(node, false);
  }

  #serializeInline(node: Node, preserveInstances: false): ExpandedSceneNodeData;
  #serializeInline(node: Node, preserveInstances: true): InlineSceneNodeData;
  #serializeInline(node: Node, preserveInstances: boolean): InlineSceneNodeData {
    const script = node.getScriptData();
    const connections = node.connections;
    const rawChildren = getNodeChildrenInternal(node);
    const children = new Array<SceneNodeData>(rawChildren.length);
    for (let i = 0; i < rawChildren.length; i++) {
      children[i] = preserveInstances
        ? this.#serializePreservingInstances(rawChildren[i])
        : this.#serializeInline(rawChildren[i], false);
    }
    const result: InlineSceneNodeData = {
      type: node.type,
      id: node.id,
      props: this.#serializeProps(node),
      children,
    };
    if (script) {
      result.script = script;
    }
    if (connections.length > 0) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- persistentConnections allocates a fresh mutable array when non-empty.
      result.connections = connections as Array<SignalConnectionData>;
    }
    return result;
  }

  #serializePreservingInstances(node: Node): SceneNodeData {
    const record = this.#instances.get(node);
    if (!record || typeof record === 'string') {
      return this.#serializeInline(node, true);
    }

    if (record.baseScript && !node.scriptSource) {
      return this.#serializeInline(node, false);
    }
    const extraConnections = getExtraNodePersistentConnections(node, record.baseConnections);
    if (!extraConnections) {
      return this.#serializeInline(node, false);
    }

    for (const [descendant, snapshot] of record.ownedNodes) {
      // The prefab format can only override descendant properties and append root children.
      if (
        getNodeChildrenInternal(snapshot.parent)[snapshot.index] !== descendant ||
        getNodeChildrenInternal(descendant).length !== snapshot.childCount ||
        descendant.scriptSource !== snapshot.script?.source ||
        !matchNodePersistentConnections(descendant, snapshot.connections)
      ) {
        return this.#serializeInline(node, false);
      }
    }
    for (const [descendant, snapshot] of record.ownedNodes) {
      if (snapshot.script && !jsonEqual(descendant.getScriptData(), snapshot.script)) {
        return this.#serializeInline(node, false);
      }
    }

    const result: SceneInstanceData = {
      id: node.id,
      scene: record.scene,
    };

    const rootDiff = this.#diffProps(node, record.baseProps);
    if (rootDiff) {
      result.props = rootDiff;
    }

    let overrides: Record<string, JsonObject> | undefined;
    for (const [descendant, snapshot] of record.ownedNodes) {
      const descendantDiff = this.#diffProps(descendant, snapshot.baseProps);
      if (descendantDiff) {
        setJsonProperty((overrides ??= {}), snapshot.path, descendantDiff);
      }
    }
    if (overrides) {
      result.overrides = overrides;
    }

    let extraChildren: Array<SceneNodeData> | undefined;
    for (const child of getNodeChildrenInternal(node)) {
      if (!record.ownedNodes.has(child)) {
        (extraChildren ??= []).push(this.#serializePreservingInstances(child));
      }
    }
    if (extraChildren) {
      result.children = extraChildren;
    }

    const currentScript = node.getScriptData();
    if (currentScript) {
      if (!record.baseScript || record.baseScript.source !== currentScript.source) {
        result.script = currentScript;
      } else {
        const scriptPropDiff = diffProps(currentScript.props ?? {}, record.baseScript.props ?? {});
        if (scriptPropDiff) {
          result.script = { source: currentScript.source, props: scriptPropDiff };
        }
      }
    }

    if (extraConnections.length > 0) {
      result.connections = extraConnections;
    }

    return result;
  }
}
