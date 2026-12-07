import { Type } from 'typebox';
import type { TObject } from 'typebox';
import { Guard } from 'typebox/guard';
import { Control } from '../node/control.ts';
import { Node } from '../node/node.ts';
import type { NodeConstructor } from '../node/node.ts';
import { Node2D } from '../node/node-2d.ts';
import { Sprite2D } from '../node/sprite-2d.ts';
import { ResourceManager } from '../resource/manager.ts';
import { resolveResourceUri } from '../resource/uri.ts';
import {
  collectSceneRefs,
  collectScriptRefs,
  copyJson,
  isSceneInstanceData,
  isScriptUri,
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
import { getEditorMeta, validateExportedValue } from '../script/props.ts';
import { validateNodeScriptDef } from '../script/script.ts';
import type { AnyNodeScriptDef } from '../script/script.ts';
import { installNodeExtension, NodeViewRegistry, validateNodeRegistration } from './extension.ts';
import type { NodeExtension, SceneView } from './extension.ts';

export type MissingOverrideHandler = 'throw' | 'ignore' | ((path: string, sceneUri: string) => void);

export interface InstantiateOptions {
  resolveScene?: (uri: string) => SceneNodeData | undefined;
  resolveScript?: (source: string) => AnyNodeScriptDef | undefined;
  onMissingOverride?: MissingOverrideHandler;
}

export interface LoadSceneOptions {
  reload?: boolean;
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
  readonly baseProps: JsonObject;
}

interface SceneInstanceRecord {
  readonly scene: string;
  readonly baseProps: JsonObject;
  readonly baseScript?: NodeScriptData;
  readonly baseConnections: ReadonlyArray<SignalConnectionData>;
  readonly ownedNodes: Map<Node, OwnedNodeSnapshot>;
}

function isSubclassOf(ctor: NodeConstructor, base: NodeConstructor): boolean {
  for (
    let proto: unknown = Object.getPrototypeOf(ctor.prototype);
    Guard.IsObject(proto);
    proto = Object.getPrototypeOf(proto)
  ) {
    if (Object.is(proto, base.prototype)) {
      return true;
    }
  }
  return false;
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
  readonly #scene: Game_SceneCore;
  readonly #data: SceneNodeData;
  readonly uri: string;

  constructor(scene: Game_SceneCore, uri: string, data: SceneNodeData) {
    this.#scene = scene;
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
    return this.#scene.instantiate(instanceData, {
      onMissingOverride: options?.onMissingOverride,
    });
  }
}

interface ResourceExportField {
  readonly key: string;
  readonly kind: 'texture' | 'atlas';
}

export interface NodeResources {
  readonly textures: Array<string>;
  readonly atlases: Array<string>;
}

export class Game_SceneCore {
  readonly registry = new Map<string, NodeConstructor>();
  readonly #schemas = new Map<string, TObject>();
  readonly #resourceFields = new Map<string, ReadonlyArray<ResourceExportField>>();
  readonly #views = new NodeViewRegistry();
  readonly #scenes = new Map<string, SceneNodeData>();
  readonly #scripts = new Map<string, AnyNodeScriptDef>();
  readonly #pendingScripts = new Map<string, Promise<AnyNodeScriptDef>>();
  readonly #instances = new WeakMap<Node, SceneInstanceRecord>();

  constructor() {
    this.register(Node);
    this.register(Node2D);
    this.register(Sprite2D);
    this.register(Control);
  }

  register(node: NodeConstructor): void {
    validateNodeRegistration(node);
    this.registry.set(node.type, node);
    this.#schemas.set(node.type, Type.Object({ ...node.exports }, { additionalProperties: false }));
    const fields: Array<ResourceExportField> = [];
    for (const [key, schema] of Object.entries(node.exports)) {
      const kind = getEditorMeta(schema)?.resource?.kind;
      if (kind === 'texture') {
        fields.push({ key, kind: 'texture' });
      } else if (kind === 'atlas') {
        fields.push({ key, kind: 'atlas' });
      }
    }
    this.#resourceFields.set(node.type, fields);
  }

  getNodeSchema(type: string): TObject | undefined {
    return this.#schemas.get(type);
  }

  registerScript(source: string, def: unknown): AnyNodeScriptDef {
    if (typeof source !== 'string' || source.trim().length === 0) {
      throw new TypeError('Script source must be a non-empty string.');
    }
    if (isScriptUri(source)) {
      resolveResourceUri(source, '');
    }
    const validated = validateNodeScriptDef(def, `registerScript("${source}")`);
    this.#scripts.set(source, validated);
    return validated;
  }

  getScript(source: string): AnyNodeScriptDef | undefined {
    return this.#scripts.get(source);
  }

  clearScripts(): void {
    this.#scripts.clear();
    this.#pendingScripts.clear();
  }

  async loadScript(uri: string, options?: LoadSceneOptions): Promise<AnyNodeScriptDef> {
    resolveResourceUri(uri, '');
    if (!options?.reload) {
      const cached = this.#scripts.get(uri);
      if (cached) {
        return cached;
      }
      const pending = this.#pendingScripts.get(uri);
      if (pending) {
        return pending;
      }
    }
    const task = ResourceManager.loadScript(uri, options).then((raw) => {
      const validated = validateNodeScriptDef(raw, `loadScript("${uri}")`);
      this.#scripts.set(uri, validated);
      return validated;
    });
    this.#pendingScripts.set(uri, task);
    const cleanup = () => {
      if (this.#pendingScripts.get(uri) === task) {
        this.#pendingScripts.delete(uri);
      }
    };
    void task.then(cleanup, cleanup);
    return task;
  }

  async preloadScriptRefs(data: SceneNodeData, options?: LoadSceneOptions): Promise<void> {
    const refs = collectScriptRefs(data);
    if (refs.length === 0) {
      return;
    }
    await Promise.all(refs.map((uri) => this.loadScript(uri, options)));
  }

  registerScene(uri: string, data: unknown): SceneNodeData {
    resolveResourceUri(uri, '');
    const parsed = readSceneData(data);
    this.#scenes.set(uri, parsed);
    return structuredClone(parsed);
  }

  getScene(uri: string): SceneNodeData | undefined {
    const data = this.#scenes.get(uri);
    return data ? structuredClone(data) : undefined;
  }

  clearScenes(): void {
    this.#scenes.clear();
  }

  async loadScene(uri: string, options?: LoadSceneOptions): Promise<PackedScene> {
    resolveResourceUri(uri, '');
    const cached = options?.reload ? undefined : this.#scenes.get(uri);
    const data = cached ?? readSceneData(await ResourceManager.loadJson(uri));
    await this.preloadSceneRefs(data, uri, options);
    if (!cached) {
      this.#scenes.set(uri, data);
    }
    return new PackedScene(this, uri, data);
  }

  async loadOptionalScene(uri: string, options?: LoadSceneOptions): Promise<PackedScene | undefined> {
    resolveResourceUri(uri, '');
    const raw = await ResourceManager.loadOptionalJson(uri);
    if (raw === undefined) {
      return undefined;
    }
    const data = readSceneData(raw);
    await this.preloadSceneRefs(data, uri, options);
    return new PackedScene(this, uri, data);
  }

  async preloadSceneRefs(data: SceneNodeData, rootUri?: string, options?: LoadSceneOptions): Promise<void> {
    const pending = new Map<string, Promise<SceneNodeData>>();
    const loadRef = (uri: string): Promise<SceneNodeData> => {
      resolveResourceUri(uri, '');
      if (!options?.reload) {
        const cached = this.#scenes.get(uri);
        if (cached) {
          return Promise.resolve(cached);
        }
      }
      const existing = pending.get(uri);
      if (existing) {
        return existing;
      }
      const task = ResourceManager.loadJson(uri).then((raw) => {
        const parsed = readSceneData(raw);
        this.#scenes.set(uri, parsed);
        return parsed;
      });
      pending.set(uri, task);
      return task;
    };

    const visit = async (nodeData: SceneNodeData, ancestors: ReadonlyArray<string>): Promise<void> => {
      const sceneRefs = collectSceneRefs(nodeData);
      const scriptRefs = collectScriptRefs(nodeData);
      const tasks: Array<Promise<unknown>> = [];
      for (const uri of scriptRefs) {
        tasks.push(this.loadScript(uri, options));
      }
      for (const ref of sceneRefs) {
        if (ancestors.includes(ref)) {
          throw new RangeError(`Circular scene reference detected: ${[...ancestors, ref].join(' -> ')}.`);
        }
        tasks.push(loadRef(ref).then((childData) => visit(childData, [...ancestors, ref])));
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    };

    await visit(data, rootUri ? [rootUri] : []);
  }

  collectNodeResources(root: Node): NodeResources {
    const textures = new Set<string>();
    const atlases = new Set<string>();
    const visit = (node: Node): void => {
      const fields = this.#resourceFields.get(node.type);
      if (fields && fields.length > 0) {
        for (const { key, kind } of fields) {
          if (!Guard.HasPropertyKey(node, key)) {
            continue;
          }
          const value = node[key];
          if (typeof value === 'string' && value.length > 0) {
            if (kind === 'texture') {
              textures.add(value);
            } else {
              atlases.add(value);
            }
          }
        }
      }
      for (const child of node.children) {
        visit(child);
      }
    };
    visit(root);
    return { textures: [...textures], atlases: [...atlases] };
  }

  async preloadNodeResources(root: Node): Promise<void> {
    const { textures, atlases } = this.collectNodeResources(root);
    const tasks: Array<Promise<unknown>> = [];
    for (const uri of textures) {
      if (!ResourceManager.getTexture(uri)) {
        tasks.push(ResourceManager.loadTexture(uri));
      }
    }
    for (const uri of atlases) {
      if (!ResourceManager.getAtlas(uri)) {
        tasks.push(ResourceManager.loadAtlas(uri));
      }
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  getInstanceScene(node: Node): string | undefined {
    return this.#instances.get(node)?.scene;
  }

  detachInstance(node: Node): boolean {
    return this.#instances.delete(node);
  }

  extendNode<Host extends Node = Node>(type: string, extension: NodeExtension<Host>): void;
  extendNode<Host extends Node, Views>(type: string, extension: NodeExtension<Host, Views>): void;
  extendNode<Host extends Node, Views>(type: string, extension: NodeExtension<Host, Views>): void {
    const target = this.registry.get(type);
    if (!target) {
      throw new TypeError(`Cannot extend unknown node type "${type}". Register it first.`);
    }
    const subclasses = [...this.registry.values()].filter((ctor) => isSubclassOf(ctor, target));
    installNodeExtension(target, extension, this.#views, subclasses);
  }

  resolveNodeView<Channel extends string>(
    node: Node,
    channel: Channel,
  ): ((view: SceneView<Channel>) => () => void) | undefined {
    return this.#views.resolve(node, channel);
  }

  bindNodeView<Channel extends string>(node: Node, channel: Channel, view: SceneView<Channel>): () => void {
    return this.#views.bind(node, channel, view);
  }

  #getType(type: string, id: string, path: string): NodeConstructor {
    const ctor = this.registry.get(type);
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
      const schema = ctor.exports[key];
      const validated = validateExportedValue(schema, value, key, node.type);
      if (!Reflect.set(node, key, validated)) {
        throw new TypeError(`${path}.${key}: property is not writable.`);
      }
    }
  }

  #applyScript(node: Node, script: NodeScriptData, path: string, options: InstantiateOptions): void {
    const def = options.resolveScript ? options.resolveScript(script.source) : this.#scripts.get(script.source);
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
      for (const child of parent.children) {
        const relPath = prefix ? `${prefix}/${child.id}` : child.id;
        ownedNodes.set(child, { path: relPath, baseProps: this.#serializeProps(child) });
        visit(child, relPath);
      }
    };
    visit(root, '');
    return ownedNodes;
  }

  instantiate(data: unknown, options?: InstantiateOptions): Node {
    const pendingConnections: Array<{
      readonly node: Node;
      readonly connections: ReadonlyArray<SignalConnectionData>;
      readonly path: string;
    }> = [];
    const root = this.#restore(readSceneData(data), '$', options ?? {}, [], pendingConnections);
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
    const template = options.resolveScene ? options.resolveScene(data.scene) : this.#scenes.get(data.scene);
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
    for (const [descendant, { path, baseProps }] of record.ownedNodes) {
      if (node.getNode(path) !== descendant) {
        continue;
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

    const extraConnections = node.connections.filter(
      (conn) => !record.baseConnections.some((baseConn) => signalConnectionEqual(baseConn, conn)),
    );
    if (extraConnections.length > 0) {
      result.connections = extraConnections;
    }

    return result;
  }
}
