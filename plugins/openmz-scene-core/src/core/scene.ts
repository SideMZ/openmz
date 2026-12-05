import { Guard } from 'typebox/guard';
import { Node } from './node';
import type { NodeConstructor } from './node';
import { Node2D } from './node-2d';
import { installNodeExtension, NodeViewRegistry, validateNodeRegistration } from './node-extension';
import type { NodeExtension, SceneView } from './node-extension';
import { normalizeResourceDir, SceneResourceLoader } from './resource';
import { copyJson, readSceneData } from './scene-data';
import type { JsonValue, SceneNodeData } from './scene-data';

type Texture = InstanceType<typeof PIXI.Texture>;
type Spritesheet = InstanceType<typeof PIXI.Spritesheet>;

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

export class Game_SceneCore {
  #resourceDir: string;
  readonly registry = new Map<string, NodeConstructor>();
  readonly #views = new NodeViewRegistry();
  readonly #resources: SceneResourceLoader;

  constructor(resourceDir = '') {
    this.#resourceDir = normalizeResourceDir(resourceDir);
    this.#resources = new SceneResourceLoader(() => this.#resourceDir);
    this.register(Node);
    this.register(Node2D);
  }

  get resourceDir(): string {
    return this.#resourceDir;
  }

  set resourceDir(value: string) {
    this.#resourceDir = normalizeResourceDir(value);
  }

  register(node: NodeConstructor): void {
    validateNodeRegistration(node);
    this.registry.set(node.type, node);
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

  resolveResource(uri: string): string {
    return this.#resources.resolve(uri);
  }

  loadJson(uri: string): Promise<JsonValue> {
    return this.#resources.loadJson(uri);
  }

  loadOptionalJson(uri: string): Promise<JsonValue | undefined> {
    return this.#resources.loadOptionalJson(uri);
  }

  loadTexture(uri: string): Promise<Texture> {
    return this.#resources.loadTexture(uri);
  }

  loadAtlas(uri: string): Promise<Spritesheet> {
    return this.#resources.loadAtlas(uri);
  }

  clearResourceCache(): void {
    this.#resources.clearCache();
  }

  #getType(type: string, id: string, path: string): NodeConstructor {
    const ctor = this.registry.get(type);
    if (!ctor) {
      throw new TypeError(`${path}: unknown node type "${type}" for "${id}".`);
    }
    return ctor;
  }

  instantiate(data: unknown): Node {
    return this.#restore(readSceneData(data), '$');
  }

  #restore(data: SceneNodeData, path: string): Node {
    const ctor = this.#getType(data.type, data.id, path);
    const node = new ctor(data.id);
    for (const [key, value] of Object.entries(data.props)) {
      if (!ctor.exports.includes(key)) {
        throw new TypeError(`${path}.props.${key}: not exported by ${data.type} "${data.id}".`);
      }
      if (!Reflect.set(node, key, value)) {
        throw new TypeError(`${path}.props.${key}: property is not writable.`);
      }
    }
    for (const [i, child] of data.children.entries()) {
      node.addChild(this.#restore(child, `${path}.children[${i}]`));
    }
    return node;
  }

  serialize(node: Node): SceneNodeData {
    const { type, id } = node;
    const ctor = this.#getType(type, id, id);
    const props = Object.fromEntries<JsonValue>(
      ctor.exports.map((key) => {
        if (!Guard.HasPropertyKey(node, key)) {
          throw new TypeError(`${id}.props.${key}: missing exported property.`);
        }
        return [key, copyJson(node[key], `${id}.props.${key}`)];
      }),
    );
    return { type, id, props, children: node.children.map((child) => this.serialize(child)) };
  }
}
