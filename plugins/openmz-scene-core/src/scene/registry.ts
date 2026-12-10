import { Type } from 'typebox';
import type { TObject } from 'typebox';
import { Control } from '../node/control.ts';
import { getNodeChildrenInternal, Node } from '../node/node.ts';
import type { NodeConstructor } from '../node/node.ts';
import { Node2D } from '../node/node-2d.ts';
import { Sprite2D } from '../node/sprite-2d.ts';
import { getEditorMeta } from '../script/props.ts';
import { installNodeExtension, NodeViewRegistry, validateNodeRegistration } from './extension.ts';
import type { NodeExtension, SceneView } from './extension.ts';

interface ResourceExportField {
  readonly key: string;
  readonly kind: 'texture' | 'atlas';
}

export interface NodeResources {
  readonly textures: Array<string>;
  readonly atlases: Array<string>;
}

function isSubclassOf(ctor: NodeConstructor, base: NodeConstructor): boolean {
  return Object.prototype.isPrototypeOf.call(base.prototype, ctor.prototype);
}

const builtins = new Set<NodeConstructor>([Node, Node2D, Sprite2D, Control]);

export function isBuiltinNodeType(ctor: NodeConstructor): boolean {
  return builtins.has(ctor);
}

export class NodeRegistry {
  readonly types = new Map<string, NodeConstructor>();
  readonly #schemas = new Map<string, TObject>();
  readonly #resourceFields = new Map<string, ReadonlyArray<ResourceExportField>>();
  readonly #views = new NodeViewRegistry();

  constructor() {
    for (const ctor of builtins) {
      this.register(ctor);
    }
  }

  register(node: NodeConstructor): void {
    validateNodeRegistration(node);
    this.types.set(node.type, node);
    this.#schemas.delete(node.type);
    const fields: Array<ResourceExportField> = [];
    for (const [key, schema] of Object.entries(node.exports)) {
      const kind = getEditorMeta(schema)?.resource?.kind;
      if (kind === 'texture') {
        fields.push({ key, kind: 'texture' });
      } else if (kind === 'atlas') {
        fields.push({ key, kind: 'atlas' });
      }
    }
    if (fields.length > 0) {
      this.#resourceFields.set(node.type, fields);
    } else {
      this.#resourceFields.delete(node.type);
    }
  }

  get(type: string): NodeConstructor | undefined {
    return this.types.get(type);
  }

  getSchema(type: string): TObject | undefined {
    let schema = this.#schemas.get(type);
    if (!schema) {
      const ctor = this.types.get(type);
      if (!ctor) {
        return undefined;
      }
      schema = Type.Object({ ...ctor.exports }, { additionalProperties: false });
      this.#schemas.set(type, schema);
    }
    return schema;
  }

  collectNodeResources(root: Node): NodeResources {
    const textures = new Set<string>();
    const atlases = new Set<string>();
    const visit = (node: Node): void => {
      const fields = this.#resourceFields.get(node.type);
      if (fields) {
        const record: object = node;
        for (const { key, kind } of fields) {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Exported resource fields are string URIs on Node subclasses.
          const value = (record as Record<string, string | undefined>)[key];
          if (typeof value === 'string' && value.length > 0) {
            if (kind === 'texture') {
              textures.add(value);
            } else {
              atlases.add(value);
            }
          }
        }
      }
      for (const child of getNodeChildrenInternal(node)) {
        visit(child);
      }
    };
    visit(root);
    return { textures: [...textures], atlases: [...atlases] };
  }

  extendNode<Host extends Node = Node>(type: string, extension: NodeExtension<Host>): void;
  extendNode<Host extends Node, Views>(type: string, extension: NodeExtension<Host, Views>): void;
  extendNode<Host extends Node, Views>(type: string, extension: NodeExtension<Host, Views>): void {
    const target = this.types.get(type);
    if (!target) {
      throw new TypeError(`Cannot extend unknown node type "${type}". Register it first.`);
    }
    let subclasses: Array<NodeConstructor> | undefined;
    if (extension.members !== undefined && extension.members !== null) {
      subclasses = [];
      for (const ctor of this.types.values()) {
        if (isSubclassOf(ctor, target)) {
          subclasses.push(ctor);
        }
      }
    }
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
}
