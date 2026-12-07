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
  mapId?(): number;
  tilesetId?(): number;
  readonly _tileEvents?: ReadonlyArray<unknown>;
}

const DEFAULT_EDGE_THICKNESS = 2;

const BIT_DOWN = 1;
const BIT_LEFT = 2;
const BIT_RIGHT = 4;
const BIT_UP = 8;
const BIT_CACHED = 16;

const DIRECTIONS = [
  { d: 8, bit: BIT_UP, reverseBit: BIT_DOWN, dx: 0, dy: -1 },
  { d: 6, bit: BIT_RIGHT, reverseBit: BIT_LEFT, dx: 1, dy: 0 },
  { d: 2, bit: BIT_DOWN, reverseBit: BIT_UP, dx: 0, dy: 1 },
  { d: 4, bit: BIT_LEFT, reverseBit: BIT_RIGHT, dx: -1, dy: 0 },
] as const;

function wrapCoordinate(value: number, size: number, loop: boolean): number {
  if (!loop || size <= 0) {
    return value;
  }
  const mod = value % size;
  return mod < 0 ? mod + size : mod;
}

function readTileFlagsUncached(map: TilePassabilityMap, x: number, y: number): number {
  let flags = BIT_CACHED;
  if (map.isPassable(x, y, 2)) {
    flags |= BIT_DOWN;
  }
  if (map.isPassable(x, y, 4)) {
    flags |= BIT_LEFT;
  }
  if (map.isPassable(x, y, 6)) {
    flags |= BIT_RIGHT;
  }
  if (map.isPassable(x, y, 8)) {
    flags |= BIT_UP;
  }
  return flags;
}

/**
 * Lazy per-tile 4-direction passability bitmask cache (`Uint8Array`, 1 byte per tile).
 * Automatically invalidates when map dimensions, map ID, or tileset ID change, and
 * bypasses caching when dynamic tile events are active on the map.
 */
export class TilePassabilityCache {
  #map?: TilePassabilityMap;
  #width = 0;
  #height = 0;
  #mapId?: number;
  #tilesetId?: number;
  #flags?: Uint8Array;

  invalidate(): void {
    this.#flags = undefined;
  }

  prepare(map: TilePassabilityMap): Uint8Array | undefined {
    if (map._tileEvents && map._tileEvents.length > 0) {
      return undefined;
    }

    const width = map.width();
    const height = map.height();
    const mapId = map.mapId?.();
    const tilesetId = map.tilesetId?.();

    if (
      !this.#flags ||
      this.#map !== map ||
      this.#width !== width ||
      this.#height !== height ||
      this.#mapId !== mapId ||
      this.#tilesetId !== tilesetId
    ) {
      this.#map = map;
      this.#width = width;
      this.#height = height;
      this.#mapId = mapId;
      this.#tilesetId = tilesetId;
      this.#flags = new Uint8Array(Math.max(0, width * height));
    }

    return this.#flags;
  }

  getTileFlags(map: TilePassabilityMap, x: number, y: number): number {
    const cached = this.prepare(map);
    if (!cached) {
      return readTileFlagsUncached(map, x, y);
    }

    const index = y * this.#width + x;
    let flags = cached[index];
    if ((flags & BIT_CACHED) === 0) {
      flags = readTileFlagsUncached(map, x, y);
      cached[index] = flags;
    }
    return flags;
  }
}

function readCachedTileFlags(
  map: TilePassabilityMap,
  cachedFlags: Uint8Array | undefined,
  mapWidth: number,
  x: number,
  y: number,
): number {
  if (!cachedFlags) {
    return readTileFlagsUncached(map, x, y);
  }
  const index = y * mapWidth + x;
  let flags = cachedFlags[index];
  if ((flags & BIT_CACHED) === 0) {
    flags = readTileFlagsUncached(map, x, y);
    cachedFlags[index] = flags;
  }
  return flags;
}

/**
 * Convert non-passable tiles and directional blocked tile edges overlapping `bounds`
 * into pixel-space `RectShape` obstacles.
 */
export function collectTileObstacles(
  map: TilePassabilityMap,
  bounds: AABB,
  edgeThickness = DEFAULT_EDGE_THICKNESS,
  cache?: TilePassabilityCache,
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
  const cachedFlags = cache?.prepare(map);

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

      const flags = readCachedTileFlags(map, cachedFlags, mapWidth, wrappedTx, wrappedTy);
      if ((flags & 0x0f) === 0) {
        obstacles.push(createRectShape(px, py, px + tw, py + th));
        continue;
      }

      // Partially passable tile: emit thin edge barriers for directional blocks against passable neighbors.
      for (const { d, bit, reverseBit, dx, dy } of DIRECTIONS) {
        // Avoid emitting duplicate shared edges when the adjacent tile was already visited in this bounds loop.
        if ((d === 8 && ty > minTy) || (d === 4 && tx > minTx)) {
          continue;
        }
        const nx = wrapCoordinate(wrappedTx + dx, mapWidth, loopH);
        const ny = wrapCoordinate(wrappedTy + dy, mapHeight, loopV);
        if (!map.isValid(nx, ny)) {
          continue;
        }
        const neighborFlags = readCachedTileFlags(map, cachedFlags, mapWidth, nx, ny);
        if ((neighborFlags & 0x0f) === 0) {
          continue;
        }
        const blocked = (flags & bit) === 0 || (neighborFlags & reverseBit) === 0;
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
