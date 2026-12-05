import { Type } from 'typebox';
import type { TObject } from 'typebox';
import { Guard } from 'typebox/guard';
import { Node } from '../nodes/node';
import type { NodeConstructor } from '../nodes/node';
import { Node2D } from '../nodes/node-2d';
import { validateExportedValue } from '../nodes/props';
import { installNodeExtension, NodeViewRegistry, validateNodeRegistration } from './extension';
import type { NodeExtension, SceneView } from './extension';
import { copyJson, readSceneData } from './schema';
import type { JsonValue, SceneNodeData } from './schema';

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
  readonly registry = new Map<string, NodeConstructor>();
  readonly #schemas = new Map<string, TObject>();
  readonly #views = new NodeViewRegistry();

  constructor() {
    this.register(Node);
    this.register(Node2D);
  }

  register(node: NodeConstructor): void {
    validateNodeRegistration(node);
    this.registry.set(node.type, node);
    this.#schemas.set(node.type, Type.Object({ ...node.exports }, { additionalProperties: false }));
  }

  getNodeSchema(type: string): TObject | undefined {
    return this.#schemas.get(type);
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

  instantiate(data: unknown): Node {
    return this.#restore(readSceneData(data), '$');
  }

  #restore(data: SceneNodeData, path: string): Node {
    const ctor = this.#getType(data.type, data.id, path);
    const node = new ctor(data.id);
    for (const [key, value] of Object.entries(data.props)) {
      if (!globalThis.Object.hasOwn(ctor.exports, key)) {
        throw new TypeError(`${path}.props.${key}: not exported by ${data.type} "${data.id}".`);
      }
      const schema = ctor.exports[key];
      const validated = validateExportedValue(schema, value, key, data.type);
      if (!Reflect.set(node, key, validated)) {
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
      Object.entries(ctor.exports).map(([key, schema]) => {
        if (!Guard.HasPropertyKey(node, key)) {
          throw new TypeError(`${id}.props.${key}: missing exported property.`);
        }
        const raw = copyJson(node[key], `${id}.props.${key}`);
        validateExportedValue(schema, raw, key, type);
        return [key, raw];
      }),
    );
    return { type, id, props, children: node.children.map((child) => this.serialize(child)) };
  }
}
