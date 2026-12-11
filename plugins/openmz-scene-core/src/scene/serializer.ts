import { Guard } from 'typebox/guard';
import {
  attachNodeScriptInternal,
  connectValidatedNodeAction,
  getExtraNodePersistentConnections,
  getNodeChildrenInternal,
  getValidatedNodeScriptProps,
  hasNodeRestoreListeners,
  matchNodePersistentConnections,
  matchesNodeScriptData,
} from '../node/node.ts';
import type { Node, NodeConstructor } from '../node/node.ts';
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
import { isNormalizedProp, snapshotScriptData, validateNodeScriptDefAtPath } from '../script/script.ts';
import type { AnyNodeScriptDef, ScriptInput } from '../script/script.ts';
import { SceneDefinitions } from './definitions.ts';
import { isBuiltinNodeType } from './registry.ts';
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
  readonly node: Node;
  readonly index: number;
  readonly scene?: string;
  readonly baseProps: JsonObject;
  readonly script?: NodeScriptData;
  readonly connections: ReadonlyArray<SignalConnectionData>;
  readonly children: ReadonlyArray<OwnedNodeSnapshot>;
}

type SnapshotCache = Map<Node, ReadonlyArray<OwnedNodeSnapshot>>;
interface RestoreOptions extends InstantiateOptions {
  readonly snapshots?: SnapshotCache;
}

interface SceneInstanceRecord {
  readonly scene: string;
  readonly baseProps: JsonObject;
  readonly baseScript?: NodeScriptData;
  readonly baseConnections: ReadonlyArray<SignalConnectionData>;
  readonly ownedChildren: ReadonlyArray<OwnedNodeSnapshot>;
}

interface PendingConnectionBatch {
  readonly node: Node;
  readonly connections: ReadonlyArray<SignalConnectionData>;
  readonly pathSegments: ReadonlyArray<string | number>;
  readonly clone: boolean;
  removed?: Set<number>;
}

const EMPTY_INSTANTIATE_OPTIONS: RestoreOptions = Object.freeze({});
interface InstanceRootSetup {
  readonly id: string;
  script?: ScriptInput;
  afterSetup?: Array<() => void>;
}

function mergeScript(base: ScriptInput | undefined, next: ScriptInput): ScriptInput {
  if (!base?.props || base.source !== next.source) {
    return next;
  }
  if (!next.props) {
    return base;
  }
  const nextProps = next.props;
  const props = { ...base.props, ...nextProps };
  const normalized =
    base.normalized === next.normalized
      ? next.normalized
      : new Set(
          Object.keys(props).filter((key) =>
            isNormalizedProp(globalThis.Object.hasOwn(nextProps, key) ? next.normalized : base.normalized, key),
          ),
        );
  return { source: next.source, props, normalized };
}

// Replacing a root script also drops inherited wires to members that disappear at this layer.
function removeReplacedScriptConnections(
  root: Node,
  batches: ReadonlyArray<PendingConnectionBatch>,
  previous: AnyNodeScriptDef,
  next: AnyNodeScriptDef,
): void {
  const type = root.getNodeConstructor();
  const signals = new Set(
    Object.keys(previous.signals ?? {}).filter(
      (name) =>
        !globalThis.Object.hasOwn(type.signals, name) &&
        !(next.signals && globalThis.Object.hasOwn(next.signals, name)),
    ),
  );
  const actions = new Set(
    Object.keys(previous.actions ?? {}).filter(
      (name) =>
        !globalThis.Object.hasOwn(type.actions, name) &&
        !(next.actions && globalThis.Object.hasOwn(next.actions, name)),
    ),
  );
  for (const batch of batches) {
    for (let i = 0; i < batch.connections.length; i++) {
      const wire = batch.connections[i];
      if (
        (signals.has(wire.signal) && batch.node.getNode(wire.from) === root) ||
        (actions.has(wire.action) && batch.node.getNode(wire.to) === root)
      ) {
        (batch.removed ??= new Set()).add(i);
      }
    }
  }
}

function invalidateSnapshots(cache: SnapshotCache, node: Node, structural: boolean): void {
  // User setters and tree listeners can edit other branches, including mutable props in place.
  if (!isBuiltinNodeType(node.getNodeConstructor()) || hasNodeRestoreListeners(node)) {
    cache.clear();
    return;
  }
  for (let parent = structural ? node : node.parent; parent; parent = parent.parent) {
    cache.delete(parent);
  }
}

function addRestoredChild(parent: Node, child: Node, cache?: SnapshotCache): void {
  if (cache?.size) {
    invalidateSnapshots(cache, parent, true);
  }
  parent.addChild(child);
}

function handleMissingOverride(
  options: InstantiateOptions,
  path: string,
  scene: string,
  context: ReadonlyArray<string | number>,
): void {
  if (typeof options.onMissingOverride === 'function') {
    options.onMissingOverride(path, scene);
  } else if (options.onMissingOverride !== 'ignore') {
    throw new TypeError(`${context.join('')}: target node not found in scene "${scene}".`);
  }
}

function diffProps(current: JsonObject, base: JsonObject): JsonObject | undefined {
  let diff: JsonObject | undefined;
  for (const key of Object.keys(current)) {
    const value = current[key];
    if (!globalThis.Object.hasOwn(base, key) || !jsonEqual(value, base[key])) {
      diff ??= {};
      setJsonProperty(diff, key, value);
    }
  }
  return diff;
}

const definitions = Symbol('sceneDefinitions');

export class PackedScene {
  readonly #serializer: SceneSerializer;
  readonly uri: string;

  constructor(serializer: SceneSerializer, uri: string) {
    this.#serializer = serializer;
    this.uri = uri;
  }

  #template(): SceneNodeData {
    const data = this.#serializer[definitions].peekScene(this.uri);
    if (!data) {
      throw new TypeError(`Scene "${this.uri}" is not loaded.`);
    }
    return data;
  }

  get data(): SceneNodeData {
    return cloneSceneDataFast(this.#template());
  }

  instantiate(id?: string, options?: PackedInstantiateOptions): Node {
    if (id !== undefined && typeof id !== 'string') {
      throw new TypeError(
        'Expected a scene node with string type/id, JSON object props and array children, or a scene instance with string id and res:// scene URI.',
      );
    }
    const template = this.#template();
    const resolvedId = id ?? template.id;
    if (
      !options ||
      (options.props === undefined &&
        options.overrides === undefined &&
        options.children === undefined &&
        options.script === undefined &&
        options.connections === undefined)
    ) {
      return this.#serializer.instantiateParsed({ id: resolvedId, scene: this.uri }, options, template);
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
    return this.#serializer.instantiateParsed(
      readSceneData(instanceData),
      {
        onMissingOverride: options.onMissingOverride,
        trackInstance: options.trackInstance,
      },
      template,
    );
  }
}

export class SceneSerializer {
  readonly [definitions]: SceneDefinitions;
  readonly #registry: NodeRegistry;
  readonly #instances = new WeakMap<Node, string | SceneInstanceRecord>();

  constructor(registry: NodeRegistry, sceneDefinitions = new SceneDefinitions()) {
    this.#registry = registry;
    this[definitions] = sceneDefinitions;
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
    normalized: boolean | undefined,
    cache?: SnapshotCache,
  ): void {
    const plan = getCompiledExportPlan(ctor, node);
    const byKey = plan.byKey;
    const keys = Object.keys(props);
    if (keys.length && cache?.size) {
      invalidateSnapshots(cache, node, false);
    }
    for (const key of keys) {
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
        entry.setter.call(node, nextInput, normalized);
        continue;
      }
      const validated = entry.validator.validate(rawValue, key, node.type, normalized);
      const finalValue =
        cloneNonFresh && !entry.validator.returnsFreshObject && validated !== null && typeof validated === 'object'
          ? cloneJsonFast(validated)
          : validated;
      if (!Reflect.set(node, key, finalValue)) {
        throw new TypeError(`${pathSegments.join('')}.${key}: property is not writable.`);
      }
    }
  }

  #resolveScript(
    script: ScriptInput,
    pathSegments: ReadonlyArray<string | number>,
    options: InstantiateOptions,
  ): AnyNodeScriptDef {
    const def = options.resolveScript
      ? options.resolveScript(script.source)
      : this[definitions].getScript(script.source);
    if (!def) {
      throw new TypeError(
        `${pathSegments.join('')}: script "${script.source}" is not loaded. Call loadScript() or registerScript() first.`,
      );
    }
    return options.resolveScript ? validateNodeScriptDefAtPath(def, pathSegments) : def;
  }

  #applyScript(
    node: Node,
    script: ScriptInput,
    path: ReadonlyArray<string | number>,
    options: RestoreOptions,
    cloneNonFresh: boolean,
  ): void {
    const def = this.#resolveScript(script, path, options);
    const existing = node.scriptSource === script.source ? getValidatedNodeScriptProps(node) : undefined;
    const input = existing ? mergeScript({ source: script.source, props: existing, normalized: true }, script) : script;
    options.snapshots?.clear();
    attachNodeScriptInternal(node, script.source, def, input.props, cloneNonFresh, input.normalized);
  }

  #applyConnections({ node, connections, pathSegments, clone, removed }: PendingConnectionBatch): void {
    for (let i = 0; i < connections.length; i++) {
      if (removed?.has(i)) {
        continue;
      }
      const connection = connections[i];
      try {
        connectValidatedNodeAction(node, clone ? copyValidatedConnection(connection) : connection, {
          persistent: true,
        });
      } catch (error) {
        if (error instanceof TypeError) {
          throw new TypeError(`${pathSegments.join('')}.connections[${i}]: ${error.message}`, { cause: error });
        }
        throw error;
      }
    }
  }

  #collectProps(
    node: Node,
    trustGenerated: boolean,
    base?: JsonObject,
    output?: { normalized?: true },
  ): JsonObject | undefined {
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
        if (output && validator.customNormalized) {
          output.normalized = true;
        }
        setJsonProperty((result ??= {}), key, serialized);
      }
    }
    return result;
  }

  #serializeProps(node: Node, trustGenerated = false): JsonObject {
    return this.#collectProps(node, trustGenerated) ?? {};
  }

  #snapshotChildren(
    root: Node,
    cache: SnapshotCache,
    before?: ReadonlyMap<Node, OwnedNodeSnapshot>,
    extra?: ReadonlySet<Node>,
  ): ReadonlyArray<OwnedNodeSnapshot> {
    const cached = !before && !extra ? cache.get(root) : undefined;
    if (cached) {
      return cached;
    }
    const snapshots: Array<OwnedNodeSnapshot> = [];
    const children = getNodeChildrenInternal(root);
    for (let index = 0; index < children.length; index++) {
      const node = children[index];
      if (extra?.has(node)) {
        continue;
      }
      const previous = before?.get(node);
      snapshots.push({
        node,
        index,
        scene: this.getInstanceScene(node),
        baseProps: previous?.baseProps ?? this.#serializeProps(node, true),
        script: previous ? previous.script : node.getScriptData(),
        connections: node.connections,
        children: this.#snapshotChildren(node, cache, before),
      });
    }
    if (!before && !extra) {
      cache.set(root, snapshots);
    }
    return snapshots;
  }

  instantiate(data: unknown, options?: InstantiateOptions): Node {
    return this.instantiateParsed(readSceneData(data), options);
  }

  /** @internal Consumes the caller's private copy returned by readSceneData. */
  instantiateParsed(data: SceneNodeData, options?: InstantiateOptions, packedTemplate?: SceneNodeData): Node {
    const pendingConnections: Array<PendingConnectionBatch> = [];
    const pathSegments: Array<string | number> = ['$'];
    const restoreOptions: RestoreOptions = options?.trackInstance
      ? { ...options, snapshots: new Map() }
      : (options ?? EMPTY_INSTANTIATE_OPTIONS);
    const root = this.#restore(
      data,
      pathSegments,
      restoreOptions,
      [],
      pendingConnections,
      false,
      undefined,
      packedTemplate,
    );
    for (const entry of pendingConnections) {
      this.#applyConnections(entry);
    }
    return root;
  }

  #restore(
    data: SceneNodeData,
    pathSegments: Array<string | number>,
    options: RestoreOptions,
    stack: Array<string>,
    pendingConnections: Array<PendingConnectionBatch>,
    fromReadOnlyTemplate: boolean,
    outerSetup?: InstanceRootSetup,
    packedTemplate?: SceneNodeData,
  ): Node {
    if (isSceneInstanceData(data)) {
      return this.#restoreInstance(
        data,
        pathSegments,
        options,
        stack,
        pendingConnections,
        fromReadOnlyTemplate,
        outerSetup,
        packedTemplate,
      );
    }
    const nodeId = outerSetup?.id ?? data.id;
    const ctor = this.#getType(data.type, nodeId, pathSegments);
    if (options.snapshots?.size && !isBuiltinNodeType(ctor)) {
      options.snapshots.clear();
    }
    const node = new ctor(nodeId);
    pathSegments.push('.props');
    this.#applyProps(node, ctor, data.props, pathSegments, fromReadOnlyTemplate, data.normalized, options.snapshots);
    pathSegments.pop();
    for (let i = 0; i < data.children.length; i++) {
      pathSegments.push('.children[', i, ']');
      addRestoredChild(
        node,
        this.#restore(data.children[i], pathSegments, options, stack, pendingConnections, fromReadOnlyTemplate),
        options.snapshots,
      );
      pathSegments.length -= 3;
    }
    if (data.script && outerSetup) {
      outerSetup.script = data.script;
    } else if (data.script) {
      pathSegments.push('.script');
      this.#applyScript(node, data.script, pathSegments, options, fromReadOnlyTemplate);
      pathSegments.pop();
    }
    if (data.connections && data.connections.length > 0) {
      pendingConnections.push({
        node,
        connections: data.connections,
        pathSegments: pathSegments.slice(),
        clone: fromReadOnlyTemplate,
      });
    }
    return node;
  }

  #restoreInstance(
    data: SceneInstanceData,
    pathSegments: Array<string | number>,
    options: RestoreOptions,
    stack: Array<string>,
    pendingConnections: Array<PendingConnectionBatch>,
    fromReadOnlyTemplate: boolean,
    outerSetup?: InstanceRootSetup,
    packedTemplate?: SceneNodeData,
  ): Node {
    if (stack.includes(data.scene)) {
      throw new RangeError(
        `${pathSegments.join('')}: circular scene reference "${[...stack, data.scene].join(' -> ')}".`,
      );
    }
    const resolved =
      packedTemplate ??
      (options.resolveScene ? options.resolveScene(data.scene) : this[definitions].peekScene(data.scene));
    if (!resolved) {
      throw new TypeError(
        `${pathSegments.join('')}: scene "${data.scene}" is not loaded. Call loadScene() or registerScene() first.`,
      );
    }
    const template = options.resolveScene ? readSceneData(resolved) : resolved;
    // Assemble all aliases, overrides and extra children before running the final root script.
    const setup: InstanceRootSetup = outerSetup ?? { id: data.id };
    const instanceConnections: Array<PendingConnectionBatch> = [];
    pathSegments.push('<', data.scene, '>');
    stack.push(data.scene);
    let root: Node;
    try {
      root = this.#restore(template, pathSegments, options, stack, instanceConnections, !options.resolveScene, setup);
    } finally {
      stack.pop();
    }
    pathSegments.length -= 3;
    const baseScript = setup.script;
    const finalScript = data.script ? mergeScript(baseScript, data.script) : baseScript;
    if (instanceConnections.length && baseScript && data.script && baseScript.source !== data.script.source) {
      removeReplacedScriptConnections(
        root,
        instanceConnections,
        this.#resolveScript(baseScript, pathSegments, options),
        this.#resolveScript(data.script, pathSegments, options),
      );
    }
    if (!finalScript) {
      if (instanceConnections.length) {
        options.snapshots?.clear();
      }
      for (const entry of instanceConnections) {
        this.#applyConnections(entry);
      }
    }

    const record =
      options.snapshots && !outerSetup
        ? {
            scene: data.scene,
            baseProps: this.#serializeProps(root, true),
            baseScript: baseScript
              ? snapshotScriptData(baseScript, this.#resolveScript(baseScript, pathSegments, options))
              : root.getScriptData(),
            baseConnections: root.connections,
            ownedChildren: this.#snapshotChildren(root, options.snapshots),
          }
        : undefined;
    if (!outerSetup) {
      this.#instances.set(root, record ?? data.scene);
    }

    if (data.props) {
      pathSegments.push('.props');
      this.#applyProps(
        root,
        root.getNodeConstructor(),
        data.props,
        pathSegments,
        fromReadOnlyTemplate,
        data.normalized,
        options.snapshots,
      );
      pathSegments.pop();
    }
    const inheritedOverrides = setup.afterSetup?.length ?? 0;
    if (data.overrides) {
      for (const targetPath of Object.keys(data.overrides)) {
        pathSegments.push('.overrides["', targetPath, '"]');
        const overrideProps = data.overrides[targetPath];
        validateOverridePath(targetPath, pathSegments);
        const target = root.getNode(targetPath);
        if (target) {
          this.#applyProps(
            target,
            target.getNodeConstructor(),
            overrideProps,
            pathSegments,
            fromReadOnlyTemplate,
            data.normalized,
            options.snapshots,
          );
        } else if (finalScript && !data.children?.some((child) => child.id === targetPath.split('/', 1)[0])) {
          // Script-created descendants become available when the merged root script runs setup.
          const context = pathSegments.slice();
          (setup.afterSetup ??= []).push(() => {
            const generated = root.getNode(targetPath);
            if (generated) {
              this.#applyProps(
                generated,
                generated.getNodeConstructor(),
                overrideProps,
                context,
                fromReadOnlyTemplate,
                data.normalized,
                options.snapshots,
              );
            } else {
              handleMissingOverride(options, targetPath, data.scene, context);
            }
          });
        } else {
          handleMissingOverride(options, targetPath, data.scene, pathSegments);
        }
        pathSegments.length -= 3;
      }
    }
    const extraChildren = record && finalScript && data.children?.length ? new Set<Node>() : undefined;
    if (data.children) {
      for (let i = 0; i < data.children.length; i++) {
        pathSegments.push('.children[', i, ']');
        const child = this.#restore(
          data.children[i],
          pathSegments,
          options,
          stack,
          pendingConnections,
          fromReadOnlyTemplate,
        );
        addRestoredChild(root, child, options.snapshots);
        extraChildren?.add(child);
        pathSegments.length -= 3;
      }
    }
    setup.script = finalScript;
    if (finalScript && outerSetup) {
      for (const entry of instanceConnections) {
        pendingConnections.push(entry);
      }
    } else if (finalScript) {
      pathSegments.push('.script');
      this.#applyScript(root, finalScript, pathSegments, options, fromReadOnlyTemplate || Boolean(baseScript));
      pathSegments.pop();
      for (const entry of instanceConnections) {
        this.#applyConnections(entry);
      }
      const overrides = setup.afterSetup ?? [];
      for (let i = 0; i < inheritedOverrides; i++) {
        overrides[i]();
      }
      if (record && options.snapshots) {
        record.baseConnections = root.connections;
        const before = new Map<Node, OwnedNodeSnapshot>();
        const remember = (children: ReadonlyArray<OwnedNodeSnapshot>): void => {
          for (const child of children) {
            before.set(child.node, child);
            remember(child.children);
          }
        };
        remember(record.ownedChildren);
        record.ownedChildren = this.#snapshotChildren(root, options.snapshots, before, extraChildren);
      }
      for (let i = inheritedOverrides; i < overrides.length; i++) {
        overrides[i]();
      }
    }
    if (data.connections && data.connections.length > 0) {
      pendingConnections.push({
        node: root,
        connections: data.connections,
        pathSegments: pathSegments.slice(),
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
      props: {},
      children,
    };
    result.props = this.#collectProps(node, false, undefined, result) ?? result.props;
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
      return this.#serializeInline(node, true);
    }
    const extraConnections = getExtraNodePersistentConnections(node, record.baseConnections);
    if (!extraConnections) {
      return this.#serializeInline(node, true);
    }

    const result: SceneInstanceData = { id: node.id, scene: record.scene };
    const rootDiff = this.#collectProps(node, false, record.baseProps, result);
    if (rootDiff) {
      result.props = rootDiff;
    }

    const visit = (parent: Node, snapshots: ReadonlyArray<OwnedNodeSnapshot>, prefix: string): boolean => {
      const children = getNodeChildrenInternal(parent);
      for (const snapshot of snapshots) {
        const child = snapshot.node;
        if (
          children[snapshot.index] !== child ||
          getNodeChildrenInternal(child).length !== snapshot.children.length ||
          this.getInstanceScene(child) !== snapshot.scene ||
          child.scriptSource !== snapshot.script?.source ||
          !matchNodePersistentConnections(child, snapshot.connections) ||
          (snapshot.script && !matchesNodeScriptData(child, snapshot.script))
        ) {
          return false;
        }
        const path = prefix ? `${prefix}/${child.id}` : child.id;
        const diff = this.#collectProps(child, false, snapshot.baseProps, result);
        if (diff) {
          setJsonProperty((result.overrides ??= {}), path, diff);
        }
        if (!visit(child, snapshot.children, path)) {
          return false;
        }
      }
      return true;
    };
    if (!visit(node, record.ownedChildren, '')) {
      return this.#serializeInline(node, true);
    }

    let extraChildren: Array<SceneNodeData> | undefined;
    let owned = 0;
    for (const child of getNodeChildrenInternal(node)) {
      if (record.ownedChildren[owned]?.node === child) {
        owned++;
      } else {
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
          result.script = { ...currentScript, props: scriptPropDiff };
        }
      }
    }

    if (extraConnections.length > 0) {
      result.connections = extraConnections;
    }

    return result;
  }
}
