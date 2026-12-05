import { Node } from '../../src/nodes/node';
import { Node2D } from '../../src/nodes/node-2d';
import { Prop } from '../../src/nodes/props';
import { material2DSchema } from '../../src/scene/schema';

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
