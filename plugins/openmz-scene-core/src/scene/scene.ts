import type { TObject } from 'typebox';
import type { Node, NodeConstructor } from '../node/node.ts';
import { ResourceManager } from '../resource/manager.ts';
import { cloneSceneDataFast } from '../schema/schema.ts';
import type { ExpandedSceneNodeData, SceneNodeData } from '../schema/schema.ts';
import type { AnyNodeScriptDef } from '../script/script.ts';
import { SceneDefinitions } from './definitions.ts';
import type { LoadSceneOptions } from './definitions.ts';
import type { NodeExtension, SceneView } from './extension.ts';
import { NodeRegistry } from './registry.ts';
import type { NodeResources } from './registry.ts';
import { PackedScene, SceneSerializer } from './serializer.ts';
import type { InstantiateOptions, SerializeOptions } from './serializer.ts';

export type { LoadSceneOptions } from './definitions.ts';

export type {
  InstantiateOptions,
  MissingOverrideHandler,
  PackedInstantiateOptions,
  SerializeOptions,
} from './serializer.ts';
export type { NodeResources } from './registry.ts';
export { PackedScene };

export class Game_SceneCore {
  readonly #definitions = new SceneDefinitions();
  readonly nodeRegistry: NodeRegistry;
  readonly serializer: SceneSerializer;

  constructor(nodeRegistry = new NodeRegistry()) {
    this.nodeRegistry = nodeRegistry;
    this.serializer = new SceneSerializer(nodeRegistry, this.#definitions);
  }

  get registry(): Map<string, NodeConstructor> {
    return this.nodeRegistry.types;
  }

  register(node: NodeConstructor): void {
    this.nodeRegistry.register(node);
  }

  getNodeSchema(type: string): TObject | undefined {
    return this.nodeRegistry.getSchema(type);
  }

  registerScript(source: string, def: unknown): AnyNodeScriptDef {
    return this.#definitions.registerScript(source, def);
  }

  getScript(source: string): AnyNodeScriptDef | undefined {
    return this.#definitions.getScript(source);
  }

  unloadScript(source: string): void {
    this.#definitions.unloadScript(source);
  }

  clearScripts(): void {
    this.#definitions.unloadScript();
  }

  loadScript(uri: string, options?: LoadSceneOptions): Promise<AnyNodeScriptDef> {
    return this.#definitions.loadScript(uri, options);
  }

  preloadScriptRefs(data: SceneNodeData, options?: LoadSceneOptions): Promise<void> {
    return this.#definitions.preloadScriptRefs(data, options);
  }

  registerScene(uri: string, data: unknown): SceneNodeData {
    return this.#definitions.registerScene(uri, data);
  }

  getScene(uri: string): SceneNodeData | undefined {
    const template = this.#definitions.peekScene(uri);
    return template && cloneSceneDataFast(template);
  }

  unloadScene(uri: string): void {
    this.#definitions.unloadScene(uri);
  }

  clearScenes(): void {
    this.#definitions.unloadScene();
  }

  async loadScene(uri: string, options?: LoadSceneOptions): Promise<PackedScene> {
    await this.#definitions.loadScene(uri, options);
    return new PackedScene(this.serializer, uri);
  }

  async loadOptionalScene(uri: string, options?: LoadSceneOptions): Promise<PackedScene | undefined> {
    try {
      return await this.loadScene(uri, options);
    } catch (error) {
      if (ResourceManager.isNotFoundError(error) && error.uri === uri) {
        return undefined;
      }
      throw error;
    }
  }

  preloadSceneRefs(data: SceneNodeData, rootUri?: string, options?: LoadSceneOptions): Promise<void> {
    return this.#definitions.preloadSceneRefs(data, rootUri, options);
  }

  collectNodeResources(root: Node): NodeResources {
    return this.nodeRegistry.collectNodeResources(root);
  }

  async preloadNodeResources(root: Node): Promise<void> {
    const { textures, atlases } = this.nodeRegistry.collectNodeResources(root);
    const tasks: Array<Promise<unknown>> = [];
    for (const uri of textures) {
      const task = ResourceManager.loadTextureIfUncached(uri);
      if (task) {
        tasks.push(task);
      }
    }
    for (const uri of atlases) {
      const task = ResourceManager.loadAtlasIfUncached(uri);
      if (task) {
        tasks.push(task);
      }
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  getInstanceScene(node: Node): string | undefined {
    return this.serializer.getInstanceScene(node);
  }

  detachInstance(node: Node): boolean {
    return this.serializer.detachInstance(node);
  }

  extendNode<Host extends Node = Node>(type: string, extension: NodeExtension<Host>): void;
  extendNode<Host extends Node, Views>(type: string, extension: NodeExtension<Host, Views>): void;
  extendNode<Host extends Node, Views>(type: string, extension: NodeExtension<Host, Views>): void {
    this.nodeRegistry.extendNode(type, extension);
  }

  resolveNodeView<Channel extends string>(
    node: Node,
    channel: Channel,
  ): ((view: SceneView<Channel>) => () => void) | undefined {
    return this.nodeRegistry.resolveNodeView(node, channel);
  }

  bindNodeView<Channel extends string>(node: Node, channel: Channel, view: SceneView<Channel>): () => void {
    return this.nodeRegistry.bindNodeView(node, channel, view);
  }

  instantiate(data: unknown, options?: InstantiateOptions): Node {
    return this.serializer.instantiate(data, options);
  }

  serialize(node: Node): ExpandedSceneNodeData;
  serialize(node: Node, options: { preserveInstances: true }): SceneNodeData;
  serialize(node: Node, options?: SerializeOptions): SceneNodeData;
  serialize(node: Node, options?: SerializeOptions): SceneNodeData {
    return this.serializer.serialize(node, options);
  }
}
