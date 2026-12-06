import { createRectShape } from './shapes.ts';
import type { AABB, RectShape } from './shapes.ts';

/** Structural subset of RMMZ `Game_Map` needed for pixel-level tile collision. */
export interface TilePassabilityMap {
  tileWidth(): number;
  tileHeight(): number;
  width(): number;
  height(): number;
  isValid(x: number, y: number): boolean;
  isPassable(x: number, y: number, d: number): boolean;
  isLoopHorizontal?(): boolean;
  isLoopVertical?(): boolean;
}

const DEFAULT_EDGE_THICKNESS = 2;

const DIRECTIONS = [
  { d: 8, reverse: 2, dx: 0, dy: -1 },
  { d: 6, reverse: 4, dx: 1, dy: 0 },
  { d: 2, reverse: 8, dx: 0, dy: 1 },
  { d: 4, reverse: 6, dx: -1, dy: 0 },
] as const;

function wrapCoordinate(value: number, size: number, loop: boolean): number {
  if (!loop || size <= 0) {
    return value;
  }
  const mod = value % size;
  return mod < 0 ? mod + size : mod;
}

function isTileFullyBlocked(map: TilePassabilityMap, x: number, y: number): boolean {
  return !map.isPassable(x, y, 8) && !map.isPassable(x, y, 6) && !map.isPassable(x, y, 2) && !map.isPassable(x, y, 4);
}

/**
 * Convert non-passable tiles and directional blocked tile edges overlapping `bounds`
 * into pixel-space `RectShape` obstacles.
 */
export function collectTileObstacles(
  map: TilePassabilityMap,
  bounds: AABB,
  edgeThickness = DEFAULT_EDGE_THICKNESS,
): Array<RectShape> {
  const tw = map.tileWidth();
  const th = map.tileHeight();
  if (tw <= 0 || th <= 0) {
    return [];
  }

  const mapWidth = map.width();
  const mapHeight = map.height();
  const loopH = map.isLoopHorizontal?.() ?? false;
  const loopV = map.isLoopVertical?.() ?? false;

  const minTx = Math.floor((bounds.minX + 1e-6) / tw);
  const maxTx = Math.floor((bounds.maxX - 1e-6) / tw);
  const minTy = Math.floor((bounds.minY + 1e-6) / th);
  const maxTy = Math.floor((bounds.maxY - 1e-6) / th);

  const halfEdge = Math.min(edgeThickness * 0.5, tw * 0.25, th * 0.25);
  const obstacles: Array<RectShape> = [];

  for (let ty = minTy; ty <= maxTy; ty++) {
    const wrappedTy = wrapCoordinate(ty, mapHeight, loopV);
    for (let tx = minTx; tx <= maxTx; tx++) {
      const wrappedTx = wrapCoordinate(tx, mapWidth, loopH);
      const px = tx * tw;
      const py = ty * th;

      if (!map.isValid(wrappedTx, wrappedTy)) {
        obstacles.push(createRectShape(px, py, px + tw, py + th));
        continue;
      }

      if (isTileFullyBlocked(map, wrappedTx, wrappedTy)) {
        obstacles.push(createRectShape(px, py, px + tw, py + th));
        continue;
      }

      // Partially passable tile: emit thin edge barriers for directional blocks against passable neighbors.
      for (const { d, reverse, dx, dy } of DIRECTIONS) {
        // Avoid emitting duplicate shared edges when the adjacent tile was already visited in this bounds loop.
        if ((d === 8 && ty > minTy) || (d === 4 && tx > minTx)) {
          continue;
        }
        const nx = wrapCoordinate(wrappedTx + dx, mapWidth, loopH);
        const ny = wrapCoordinate(wrappedTy + dy, mapHeight, loopV);
        if (!map.isValid(nx, ny) || isTileFullyBlocked(map, nx, ny)) {
          continue;
        }
        const blocked = !map.isPassable(wrappedTx, wrappedTy, d) || !map.isPassable(nx, ny, reverse);
        if (!blocked) {
          continue;
        }
        if (d === 8) {
          obstacles.push(createRectShape(px, py - halfEdge, px + tw, py + halfEdge));
        } else if (d === 2) {
          obstacles.push(createRectShape(px, py + th - halfEdge, px + tw, py + th + halfEdge));
        } else if (d === 4) {
          obstacles.push(createRectShape(px - halfEdge, py, px + halfEdge, py + th));
        } else {
          obstacles.push(createRectShape(px + tw - halfEdge, py, px + tw + halfEdge, py + th));
        }
      }
    }
  }

  return obstacles;
}
