import { Node, Node2D, Prop } from '@openmz/plugin-scene-core';
import { createPolygonShape, createRectShape } from './shapes.ts';
import type { CollisionShape, Point2D } from './shapes.ts';

const MAX_BITMASK = 2_147_483_647;
const SHEET_COLUMNS = 8;

export type TileCollisionMode = 'replace' | 'add';
export type AutotileTableKind = 'floor' | 'wall' | 'waterfall';
export type AutotileEdgeStyle = 'fill' | 'cross';

export interface AutotileEdgeConfig {
  readonly style?: AutotileEdgeStyle;
  readonly insetTop: number;
  readonly insetBottom: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly cornerCut: number;
  readonly layer: number;
  readonly mask: number;
}

export interface AutotileExposedEdges {
  readonly left: boolean;
  readonly top: boolean;
  readonly right: boolean;
  readonly bottom: boolean;
}

export interface ParsedTileSelector {
  readonly localIndex: number;
  readonly shapes?: ReadonlyArray<number>;
}

export interface TilesetSlotSpec {
  readonly slot: number;
  readonly isAutotile: boolean;
  readonly maxRows: number;
  readonly maxEntries: number;
  readonly baseId: number;
}

/**
 * MZ `tilesetNames[0..8]` slot specifications:
 * 0: A1, 1: A2, 2: A3, 3: A4, 4: A5, 5: B, 6: C, 7: D, 8: E.
 */
export const TILESET_SLOT_SPECS: ReadonlyArray<TilesetSlotSpec> = Object.freeze([
  { slot: 0, isAutotile: true, maxRows: 2, maxEntries: 16, baseId: 0 },
  { slot: 1, isAutotile: true, maxRows: 4, maxEntries: 32, baseId: 16 },
  { slot: 2, isAutotile: true, maxRows: 4, maxEntries: 32, baseId: 48 },
  { slot: 3, isAutotile: true, maxRows: 6, maxEntries: 48, baseId: 80 },
  { slot: 4, isAutotile: false, maxRows: 16, maxEntries: 128, baseId: 1536 },
  { slot: 5, isAutotile: false, maxRows: 32, maxEntries: 256, baseId: 0 },
  { slot: 6, isAutotile: false, maxRows: 32, maxEntries: 256, baseId: 256 },
  { slot: 7, isAutotile: false, maxRows: 32, maxEntries: 256, baseId: 512 },
  { slot: 8, isAutotile: false, maxRows: 32, maxEntries: 256, baseId: 768 },
]);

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

const COORD_RE = /^(\d+),(\d+)$/;
const INDEX_RE = /^#(\d+)$/;
const SHAPE_NUM_RE = /^(\d+)$/;
const SHAPE_RANGE_RE = /^(\d+)\.\.(\d+)$/;

function parseShapeFilter(raw: string): Array<number> {
  const rangeMatch = SHAPE_RANGE_RE.exec(raw);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    if (start < 0 || end > 47) {
      throw new RangeError(`Autotile shape range "${raw}" is out of bounds (expected 0..47).`);
    }
    const result: Array<number> = [];
    for (let s = start; s <= end; s++) {
      result.push(s);
    }
    return result;
  }
  const singleMatch = SHAPE_NUM_RE.exec(raw);
  if (singleMatch) {
    const shape = Number(singleMatch[1]);
    if (shape < 0 || shape > 47) {
      throw new RangeError(`Autotile shape "${raw}" is out of bounds (expected 0..47).`);
    }
    return [shape];
  }
  throw new SyntaxError(`Invalid autotile shape selector "${raw}".`);
}

function parseGridCoord(raw: string) {
  const match = COORD_RE.exec(raw);
  if (!match) {
    throw new SyntaxError(`Invalid tile coordinate "${raw}" (expected "col,row").`);
  }
  const col = Number(match[1]);
  const row = Number(match[2]);
  if (col < 0 || col >= SHEET_COLUMNS) {
    throw new RangeError(`Tile column ${col} in "${raw}" is out of bounds (expected 0..${SHEET_COLUMNS - 1}).`);
  }
  return { col, row };
}

function parseSingleToken(token: string): Array<ParsedTileSelector> {
  // Separate optional autotile shape suffix:
  // - "2,3#46" or "0,1#16..19" -> base "2,3", shape "46"
  // - "#26#46" or "#26..30#46..47" -> base "#26", shape "46"
  // - "#26" or "#26..30" -> direct index (no shape suffix)
  let base = token;
  let shapes: Array<number> | undefined;

  const lastHash = token.lastIndexOf('#');
  if (lastHash > 0) {
    base = token.slice(0, lastHash);
    shapes = parseShapeFilter(token.slice(lastHash + 1));
  }

  const results: Array<ParsedTileSelector> = [];
  if (base.startsWith('#')) {
    const body = base.slice(1);
    const rangeMatch = SHAPE_RANGE_RE.exec(body);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      const start = Math.min(a, b);
      const end = Math.max(a, b);
      for (let index = start; index <= end; index++) {
        results.push(shapes ? { localIndex: index, shapes } : { localIndex: index });
      }
      return results;
    }
    const singleMatch = INDEX_RE.exec(base);
    if (!singleMatch) {
      throw new SyntaxError(`Invalid tile index selector "${token}".`);
    }
    const index = Number(singleMatch[1]);
    results.push(shapes ? { localIndex: index, shapes } : { localIndex: index });
    return results;
  }

  const rangeParts = base.split('..');
  if (rangeParts.length === 1) {
    const { col, row } = parseGridCoord(rangeParts[0]);
    const localIndex = row * SHEET_COLUMNS + col;
    results.push(shapes ? { localIndex, shapes } : { localIndex });
    return results;
  }

  if (rangeParts.length === 2) {
    const start = parseGridCoord(rangeParts[0]);
    const end = parseGridCoord(rangeParts[1]);
    const minCol = Math.min(start.col, end.col);
    const maxCol = Math.max(start.col, end.col);
    const minRow = Math.min(start.row, end.row);
    const maxRow = Math.max(start.row, end.row);
    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const localIndex = row * SHEET_COLUMNS + col;
        results.push(shapes ? { localIndex, shapes } : { localIndex });
      }
    }
    return results;
  }

  throw new SyntaxError(`Invalid tile selector "${token}".`);
}

/**
 * Parse a `tiles` expression into normalized local tile indices (and optional autotile shapes).
 *
 * Supported tokens (separated by whitespace or `;`):
 * - Single grid cell: `"2,3"`
 * - Grid rectangle: `"0,2..3,4"` (reversed endpoints auto-normalized)
 * - Direct local index / range: `"#26"`, `"#26..30"`
 * - Autotile shape filter suffix: `"0,1#46"`, `"0,1#16..19"`
 */
export function parseTileSelectors(expression: string): Array<ParsedTileSelector> {
  const trimmed = expression.trim();
  if (!trimmed) {
    return [];
  }

  const tokens = trimmed.split(/[\s;]+/).filter((part) => part.length > 0);
  const byIndex = new Map<number, { allShapes: boolean; shapes: Set<number> }>();

  for (const token of tokens) {
    for (const item of parseSingleToken(token)) {
      let bucket = byIndex.get(item.localIndex);
      if (!bucket) {
        bucket = { allShapes: false, shapes: new Set<number>() };
        byIndex.set(item.localIndex, bucket);
      }
      if (!item.shapes) {
        bucket.allShapes = true;
      } else {
        for (const s of item.shapes) {
          bucket.shapes.add(s);
        }
      }
    }
  }

  const output: Array<ParsedTileSelector> = [];
  for (const [localIndex, bucket] of byIndex) {
    if (bucket.allShapes) {
      output.push({ localIndex });
    } else {
      output.push({ localIndex, shapes: [...bucket.shapes].toSorted((a, b) => a - b) });
    }
  }
  return output;
}

/** Determine the MZ autotile table kind (`floor` 48 / `wall` 16 / `waterfall` 4) for an A1–A4 slot and local index. */
export function resolveAutotileTableKind(slot: number, localIndex: number): AutotileTableKind {
  if (slot === 0) {
    return localIndex >= 4 && localIndex % 2 === 1 ? 'waterfall' : 'floor';
  }
  if (slot === 1) {
    return 'floor';
  }
  if (slot === 2) {
    return 'wall';
  }
  // A4: even rows (0, 2, 4) are ceiling/top (floor table); odd rows (1, 3, 5) are wall faces (wall table).
  return Math.floor(localIndex / SHEET_COLUMNS) % 2 === 0 ? 'floor' : 'wall';
}

export function autotileShapeCount(tableKind: AutotileTableKind): number {
  if (tableKind === 'waterfall') {
    return 4;
  }
  if (tableKind === 'wall') {
    return 16;
  }
  return 48;
}

// Exposed cardinal edge bitmask (1=Left, 2=Top, 4=Right, 8=Bottom) for FLOOR_AUTOTILE_TABLE[0..47].
const FLOOR_EDGE_MASKS: ReadonlyArray<number> = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 8, 8, 8, 8, 5, 10, 3, 3, 6, 6, 12,
  12, 9, 9, 7, 11, 13, 14, 15, 15,
];

/** Decode exposed cardinal edges (non-connected sides) for a given autotile table kind and shape index. */
export function decodeAutotileExposedEdges(tableKind: AutotileTableKind, shape: number): AutotileExposedEdges {
  let mask = 0;
  if (tableKind === 'floor') {
    mask = FLOOR_EDGE_MASKS[shape] ?? 0;
  } else if (tableKind === 'wall') {
    mask = shape & 0x0f;
  } else {
    // Waterfall: bit 0 = left exposed, bit 1 = right exposed.
    if ((shape & 1) !== 0) {
      mask |= 1;
    }
    if ((shape & 2) !== 0) {
      mask |= 4;
    }
  }
  return {
    left: (mask & 1) !== 0,
    top: (mask & 2) !== 0,
    right: (mask & 4) !== 0,
    bottom: (mask & 8) !== 0,
  };
}

/**
 * Build a local-space collision shape (rect or chamfered convex polygon) for one autotile shape
 * given exposed cardinal edges and an `AutotileEdgeConfig`.
 */
export function buildAutotileEdgeShape(
  tileWidth: number,
  tileHeight: number,
  edges: AutotileExposedEdges,
  config: AutotileEdgeConfig,
): CollisionShape | undefined {
  const minX = edges.left ? config.insetLeft : 0;
  const maxX = edges.right ? tileWidth - config.insetRight : tileWidth;
  const minY = edges.top ? config.insetTop : 0;
  const maxY = edges.bottom ? tileHeight - config.insetBottom : tileHeight;

  const width = maxX - minX;
  const height = maxY - minY;
  if (width <= 1e-6 || height <= 1e-6) {
    return undefined;
  }

  const cutTL = edges.top && edges.left;
  const cutTR = edges.top && edges.right;
  const cutBR = edges.bottom && edges.right;
  const cutBL = edges.bottom && edges.left;
  const maxCut = Math.min(config.cornerCut, width * 0.45, height * 0.45);

  if (maxCut <= 1e-6 || (!cutTL && !cutTR && !cutBR && !cutBL)) {
    return createRectShape(minX, minY, maxX, maxY);
  }

  const vertices: Array<Point2D> = [];
  if (cutTL) {
    vertices.push({ x: minX, y: minY + maxCut }, { x: minX + maxCut, y: minY });
  } else {
    vertices.push({ x: minX, y: minY });
  }
  if (cutTR) {
    vertices.push({ x: maxX - maxCut, y: minY }, { x: maxX, y: minY + maxCut });
  } else {
    vertices.push({ x: maxX, y: minY });
  }
  if (cutBR) {
    vertices.push({ x: maxX, y: maxY - maxCut }, { x: maxX - maxCut, y: maxY });
  } else {
    vertices.push({ x: maxX, y: maxY });
  }
  if (cutBL) {
    vertices.push({ x: minX + maxCut, y: maxY }, { x: minX, y: maxY - maxCut });
  } else {
    vertices.push({ x: minX, y: maxY });
  }

  return createPolygonShape(vertices);
}

/**
 * Build one or more local-space collision shapes for an autotile shape.
 * - `style: 'fill'` (default): single inset rect or chamfered polygon for area autotiles (water, roofs, walls).
 * - `style: 'cross'`: 1-2 overlapping arm rects for linear/fence autotiles (clean L, T, and + junctions).
 */
export function buildAutotileEdgeShapes(
  tileWidth: number,
  tileHeight: number,
  edges: AutotileExposedEdges,
  config: AutotileEdgeConfig,
): Array<CollisionShape> {
  if (config.style !== 'cross') {
    const single = buildAutotileEdgeShape(tileWidth, tileHeight, edges, config);
    return single ? [single] : [];
  }

  const cx0 = config.insetLeft;
  const cx1 = tileWidth - config.insetRight;
  const cy0 = config.insetTop;
  const cy1 = tileHeight - config.insetBottom;
  if (cx1 - cx0 <= 1e-6 || cy1 - cy0 <= 1e-6) {
    return [];
  }

  const hasH = !edges.left || !edges.right;
  const hasV = !edges.top || !edges.bottom;
  if (!hasH && !hasV) {
    return [createRectShape(cx0, cy0, cx1, cy1)];
  }

  const shapes: Array<CollisionShape> = [];
  if (hasH) {
    const hx0 = edges.left ? cx0 : 0;
    const hx1 = edges.right ? cx1 : tileWidth;
    shapes.push(createRectShape(hx0, cy0, hx1, cy1));
  }
  if (hasV) {
    const vy0 = edges.top ? cy0 : 0;
    const vy1 = edges.bottom ? cy1 : tileHeight;
    shapes.push(createRectShape(cx0, vy0, cx1, vy1));
  }
  return shapes;
}
