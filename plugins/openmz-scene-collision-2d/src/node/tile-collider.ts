import { Node, Node2D, Prop } from '@openmz/plugin-scene-core';

const MAX_BITMASK = 2_147_483_647;

const AutotileEdgeProp = Prop.nullable(
  Prop.object({
    insetTop: Prop.number({ min: 0, default: 0, unit: 'px' }),
    insetBottom: Prop.number({ min: 0, default: 0, unit: 'px' }),
    insetLeft: Prop.number({ min: 0, default: 0, unit: 'px' }),
    insetRight: Prop.number({ min: 0, default: 0, unit: 'px' }),
    cornerCut: Prop.number({ min: 0, default: 0, unit: 'px' }),
    layer: Prop.int({ min: 0, max: MAX_BITMASK, default: 1 }),
    mask: Prop.int({ min: 0, max: MAX_BITMASK, default: 1 }),
  }),
  { default: null, group: 'Autotile' },
);

/**
 * Tile collision binding node used inside tileset collision JSON resources.
 * Child `SolidBody2D` + `*Shape2D` nodes define local shapes relative to `(0, 0)` (tile top-left).
 */
export class TileCollider2D extends Node.make({
  type: 'TileCollider2D',
  extends: Node2D,
  exports: {
    tiles: Prop.string({ default: '', group: 'Tile' }),
    mode: Prop.enum(['replace', 'add'], { default: 'replace', group: 'Tile' }),
    autotileStyle: Prop.enum(['fill', 'cross'], { default: 'fill', group: 'Autotile' }),
    autotileEdge: AutotileEdgeProp,
    ySort: Prop.bool({ default: false, group: 'Rendering' }),
    sortOffsetY: Prop.number({ default: 0, group: 'Rendering', unit: 'px' }),
    sortRowOffset: Prop.int({ min: 0, default: 0, group: 'Rendering' }),
  },
}) {}
