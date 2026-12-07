import { createRectShape, shapeBounds, translateShape } from '../geometry/shapes.ts';
import type { AABB, CollisionShape } from '../geometry/shapes.ts';
import type { BakedTileRule, BakedTileShape, CompiledTilesetRules, TilePassabilityMap } from './registry.ts';

const ALL_LAYERS = 2_147_483_647;
const TILE_ID_A1 = 2048;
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

export interface TileObstacle {
  readonly shape: CollisionShape;
  readonly bounds: AABB;
  readonly layer: number;
  readonly mask: number;
  readonly source: 'passability' | 'custom';
}

function isAutotileId(tileId: number): boolean {
  return tileId >= TILE_ID_A1;
}

function getAutotileKind(tileId: number): number {
  return Math.floor((tileId - TILE_ID_A1) / 48);
}

function getAutotileShape(tileId: number): number {
  return (tileId - TILE_ID_A1) % 48;
}

function wrapCoordinate(value: number, size: number, loop: boolean): number {
  if (!loop || size <= 0) {
    return value;
  }
  const mod = value % size;
  return mod < 0 ? mod + size : mod;
}

function lookupTileRule(rules: CompiledTilesetRules, tileId: number): BakedTileRule | undefined {
  if (tileId <= 0) {
    return undefined;
  }
  if (isAutotileId(tileId)) {
    const kind = getAutotileKind(tileId);
    const entry = rules.byAutotileKind.get(kind);
    if (!entry) {
      return undefined;
    }
    const shape = getAutotileShape(tileId);
    return entry.explicitByShape?.[shape] ?? entry.edgeByShape?.[shape] ?? entry.defaultRule;
  }
  return rules.byTileId.get(tileId);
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

function checkPassageSkippingReplaced(
  tiles: ReadonlyArray<number>,
  tilesetFlags: ReadonlyArray<number>,
  replacedMask: number,
  bit: number,
): boolean {
  let sawUnreplacedNonStar = false;
  for (let i = 0; i < tiles.length; i++) {
    if ((replacedMask & (1 << i)) !== 0) {
      continue;
    }
    const tileId = tiles[i];
    const flag = tilesetFlags[tileId] ?? 0;
    if ((flag & 0x10) !== 0) {
      continue;
    }
    sawUnreplacedNonStar = true;
    if ((flag & bit) === 0) {
      return true;
    }
    if ((flag & bit) === bit) {
      return false;
    }
  }
  // If every non-star layer on this cell was replaced by custom shapes, do not emit a fallback vanilla block.
  return !sawUnreplacedNonStar && replacedMask !== 0;
}

interface EffectiveTileFlags {
  readonly flags: number;
  readonly customShapes?: Array<BakedTileShape>;
}

function computeEffectiveVanillaFlags(
  map: TilePassabilityMap,
  cachedFlags: Uint8Array | undefined,
  mapWidth: number,
  x: number,
  y: number,
  rules: CompiledTilesetRules | undefined,
): EffectiveTileFlags {
  if (!rules || !map.allTiles) {
    return { flags: readCachedTileFlags(map, cachedFlags, mapWidth, x, y) };
  }

  const tiles = map.allTiles(x, y);
  const tilesetFlags = map.tilesetFlags?.();
  let replacedMask = 0;
  let occludedByReplacedCustom = false;
  let customShapes: Array<BakedTileShape> | undefined;

  for (let i = 0; i < tiles.length; i++) {
    const tileId = tiles[i];
    if (tileId <= 0) {
      continue;
    }
    const tileFlag = tilesetFlags ? (tilesetFlags[tileId] ?? 0) : 0;
    const isStar = (tileFlag & 0x10) !== 0;
    const rule = lookupTileRule(rules, tileId);

    if (rule) {
      if (rule.mode === 'replace') {
        replacedMask |= 1 << i;
      }
      if (rule.shapes.length > 0) {
        customShapes ??= [];
        for (const s of rule.shapes) {
          customShapes.push(s);
        }
        // A non-star tile with custom solid shapes occludes all lower layers (e.g. bridge railing over water).
        if (!isStar && tilesetFlags) {
          occludedByReplacedCustom = rule.mode === 'replace';
          break;
        }
      }
      continue;
    }

    // Match RMMZ checkPassage: the topmost non-star tile determines cell passability and occludes lower layers
    // (e.g. a passable wooden bridge placed over custom-collision water).
    if (!isStar && tilesetFlags) {
      break;
    }
  }

  if (replacedMask === 0) {
    return { flags: readCachedTileFlags(map, cachedFlags, mapWidth, x, y), customShapes };
  }

  if (occludedByReplacedCustom || !tilesetFlags) {
    return { flags: BIT_CACHED | 0x0f, customShapes };
  }

  let flags = BIT_CACHED;
  if (checkPassageSkippingReplaced(tiles, tilesetFlags, replacedMask, BIT_DOWN)) {
    flags |= BIT_DOWN;
  }
  if (checkPassageSkippingReplaced(tiles, tilesetFlags, replacedMask, BIT_LEFT)) {
    flags |= BIT_LEFT;
  }
  if (checkPassageSkippingReplaced(tiles, tilesetFlags, replacedMask, BIT_RIGHT)) {
    flags |= BIT_RIGHT;
  }
  if (checkPassageSkippingReplaced(tiles, tilesetFlags, replacedMask, BIT_UP)) {
    flags |= BIT_UP;
  }
  return { flags, customShapes };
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

function makePassabilityObstacle(minX: number, minY: number, maxX: number, maxY: number): TileObstacle {
  const rect = createRectShape(minX, minY, maxX, maxY);
  return { shape: rect, bounds: rect, layer: 1, mask: ALL_LAYERS, source: 'passability' };
}

/**
 * Convert non-passable tiles, directional blocked tile edges, and custom node-mapped tile shapes
 * overlapping `bounds` into pixel-space `TileObstacle` entries.
 */
export function collectTileObstacles(
  map: TilePassabilityMap,
  bounds: AABB,
  edgeThickness = DEFAULT_EDGE_THICKNESS,
  cache?: TilePassabilityCache,
  rules?: CompiledTilesetRules,
): Array<TileObstacle> {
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
  const obstacles: Array<TileObstacle> = [];
  const cachedFlags = cache?.prepare(map);

  for (let ty = minTy; ty <= maxTy; ty++) {
    const wrappedTy = wrapCoordinate(ty, mapHeight, loopV);
    for (let tx = minTx; tx <= maxTx; tx++) {
      const wrappedTx = wrapCoordinate(tx, mapWidth, loopH);
      const px = tx * tw;
      const py = ty * th;

      if (!map.isValid(wrappedTx, wrappedTy)) {
        obstacles.push(makePassabilityObstacle(px, py, px + tw, py + th));
        continue;
      }

      const { flags, customShapes } = computeEffectiveVanillaFlags(
        map,
        cachedFlags,
        mapWidth,
        wrappedTx,
        wrappedTy,
        rules,
      );

      if (customShapes) {
        for (const item of customShapes) {
          const translated = translateShape(item.shape, px, py);
          obstacles.push({
            shape: translated,
            bounds: shapeBounds(translated),
            layer: item.layer,
            mask: item.mask,
            source: 'custom',
          });
        }
      }

      if ((flags & 0x0f) === 0) {
        obstacles.push(makePassabilityObstacle(px, py, px + tw, py + th));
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
        const neighbor = computeEffectiveVanillaFlags(map, cachedFlags, mapWidth, nx, ny, rules);
        if ((neighbor.flags & 0x0f) === 0) {
          continue;
        }
        const blocked = (flags & bit) === 0 || (neighbor.flags & reverseBit) === 0;
        if (!blocked) {
          continue;
        }
        if (d === 8) {
          obstacles.push(makePassabilityObstacle(px, py - halfEdge, px + tw, py + halfEdge));
        } else if (d === 2) {
          obstacles.push(makePassabilityObstacle(px, py + th - halfEdge, px + tw, py + th + halfEdge));
        } else if (d === 4) {
          obstacles.push(makePassabilityObstacle(px - halfEdge, py, px + halfEdge, py + th));
        } else {
          obstacles.push(makePassabilityObstacle(px + tw - halfEdge, py, px + tw + halfEdge, py + th));
        }
      }
    }
  }

  return obstacles;
}
