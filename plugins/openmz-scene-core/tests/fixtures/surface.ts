import { Node } from '../../src/node/node.ts';
import { Node2D } from '../../src/node/node-2d.ts';
import { Prop } from '../../src/node/props.ts';
import { material2DSchema } from '../../src/scene/schema.ts';

export class Surface extends Node.make({
  type: 'Surface',
  extends: Node2D,
  exports: {
    material: Prop.meta(material2DSchema, {
      default: { textures: {} },
      group: 'Rendering',
    }),
  },
}) {}
