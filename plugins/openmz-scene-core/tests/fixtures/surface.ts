import { Node2D } from '../../src/core/node-2d';
import type { Material2D } from '../../src/core/scene-data';

export class Surface extends Node2D {
  static override readonly type = 'Surface';
  static override readonly exports = [...super.exports, 'material'];
  material: Material2D = { textures: {} };
}
