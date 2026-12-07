import { Node } from '../../src/node/node.ts';
import { Node2D } from '../../src/node/node-2d.ts';
import { material2DSchema } from '../../src/schema/schema.ts';
import { Prop } from '../../src/script/props.ts';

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
