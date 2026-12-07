import { createPolygonShape, createRectShape } from '../geometry/shapes.ts';
import type { CollisionShape, Point2D } from '../geometry/shapes.ts';

const SHEET_COLUMNS = 8;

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
