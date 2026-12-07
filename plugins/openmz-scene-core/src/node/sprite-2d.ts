import { Type } from 'typebox';
import { Node } from './node.ts';
import { Node2D } from './node-2d.ts';
import { Prop } from '../script/props.ts';

export interface Sprite2DRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const sprite2DRegionSchema = Prop.object(
  {
    x: Prop.int({ min: 0 }),
    y: Prop.int({ min: 0 }),
    width: Prop.int({ min: 1 }),
    height: Prop.int({ min: 1 }),
  },
  {
    normalize: (value) => Object.freeze({ x: value.x, y: value.y, width: value.width, height: value.height }),
  },
);

export class Sprite2D extends Node.make({
  type: 'Sprite2D',
  extends: Node2D,
  exports: {
    texture: Prop.resource({ default: '', group: 'Appearance', kind: 'texture' }),
    atlas: Prop.resource({ default: '', group: 'Appearance', kind: 'atlas' }),
    opacity: Prop.number({ min: 0, max: 255, default: 255, group: 'Appearance', widget: 'slider', step: 1 }),
    scaleX: Prop.number({ default: 1, group: 'Transform', step: 0.1 }),
    scaleY: Prop.number({ default: 1, group: 'Transform', step: 0.1 }),
    rotation: Prop.angle({ default: 0, group: 'Transform', unit: 'rad' }),
    columns: Prop.int({ min: 1, default: 1, group: 'SpriteSheet' }),
    rows: Prop.int({ min: 1, default: 1, group: 'SpriteSheet' }),
    frame: Prop.meta(Type.Union([Type.Integer({ minimum: 0 }), Type.String()]), {
      default: 0,
      group: 'SpriteSheet',
      validate(value, propertyName, nodeType) {
        if (typeof value === 'string') {
          return;
        }
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
          throw new RangeError(`${nodeType}.${propertyName} must be a non-negative integer or string.`);
        }
      },
    }),
    region: Prop.nullable(sprite2DRegionSchema, {
      default: null,
      group: 'Appearance',
      widget: 'rect',
    }),
  },
}) {
  get gridFrameCount(): number {
    return this.columns * this.rows;
  }
}
