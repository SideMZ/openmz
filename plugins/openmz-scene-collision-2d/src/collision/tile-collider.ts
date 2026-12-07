import { Node2D } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node } from '@openmz/plugin-scene-core';
import { SolidBody2D } from './collision-object.ts';
import { CollisionShapeNode2D } from './shape-nodes.ts';
import { createRectShape, shapeBounds, translateShape } from './shapes.ts';
import type { AABB, CollisionShape } from './shapes.ts';
import {
  autotileShapeCount,
  buildAutotileEdgeShapes,
  decodeAutotileExposedEdges,
  parseTileSelectors,
  resolveAutotileTableKind,
  TileCollider2D,
  TILESET_SLOT_SPECS,
} from './tile-collider-node.ts';
import type { AutotileEdgeConfig, TileCollisionMode } from './tile-collider-node.ts';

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
  tileset?(): { readonly tilesetNames?: ReadonlyArray<string> } | null | undefined;
  tilesetFlags?(): ReadonlyArray<number>;
  allTiles?(x: number, y: number): ReadonlyArray<number>;
  readonly _tileEvents?: ReadonlyArray<unknown>;
}

export interface TileObstacle {
  readonly shape: CollisionShape;
  readonly bounds: AABB;
  readonly layer: number;
  readonly mask: number;
  readonly source: 'passability' | 'custom';
}

export interface TileCollisionMappingConfig {
  readonly image: string;
  readonly resource: string;
  readonly tiles?: string;
  readonly mode?: TileCollisionMode;
}

export interface BakedTileShape {
  readonly shape: CollisionShape;
  readonly layer: number;
  readonly mask: number;
}

export interface BakedTileRule {
  readonly mode: TileCollisionMode;
  readonly shapes: ReadonlyArray<BakedTileShape>;
}

export interface BakedAutotileRule {
  readonly defaultRule?: BakedTileRule;
  readonly edgeByShape?: ReadonlyArray<BakedTileRule | undefined>;
  readonly explicitByShape?: ReadonlyArray<BakedTileRule | undefined>;
}

export interface CompiledTilesetRules {
  readonly byTileId: ReadonlyMap<number, BakedTileRule>;
  readonly byAutotileKind: ReadonlyMap<number, BakedAutotileRule>;
}

interface BakedTemplateEntry {
  readonly tiles: string;
  readonly mode: TileCollisionMode;
  readonly shapes: ReadonlyArray<BakedTileShape>;
  readonly autotileEdge?: AutotileEdgeConfig;
  readonly ySort?: boolean;
  readonly sortOffsetY?: number;
  readonly sortRowOffset?: number;
}

interface BakedResourceTemplate {
  readonly sheetEntries: ReadonlyArray<BakedTemplateEntry>;
  readonly prefabEntry: BakedTemplateEntry;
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

function normalizeImageName(name: string): string {
  return name.trim().replace(/\.png$/i, '');
}

function wrapCoordinate(value: number, size: number, loop: boolean): number {
  if (!loop || size <= 0) {
    return value;
  }
  const mod = value % size;
  return mod < 0 ? mod + size : mod;
}

function collectLocalSolidShapes(scopeRoot: Node): Array<BakedTileShape> {
  const originX =
    // oxlint-disable-next-line @nkzw/no-instanceof -- Spatial roots contribute a local origin offset.
    scopeRoot instanceof Node2D ? scopeRoot.worldX : 0;
  const originY =
    // oxlint-disable-next-line @nkzw/no-instanceof -- Spatial roots contribute a local origin offset.
    scopeRoot instanceof Node2D ? scopeRoot.worldY : 0;

  const shapes: Array<BakedTileShape> = [];

  const visit = (node: Node, inheritedVisible: boolean): void => {
    const visible =
      // oxlint-disable-next-line @nkzw/no-instanceof -- Respect Node2D visibility during template baking.
      inheritedVisible && (!(node instanceof Node2D) || node.visible);
    if (!visible) {
      return;
    }

    // oxlint-disable-next-line @nkzw/no-instanceof -- Only CollisionShapeNode2D leaves contribute geometry.
    if (node instanceof CollisionShapeNode2D) {
      const owner = node.findCollisionOwner();
      // oxlint-disable-next-line @nkzw/no-instanceof -- Tile collisions bake SolidBody2D obstacles only.
      if (owner instanceof SolidBody2D && !owner.disabled) {
        const localX = node.worldX - originX;
        const localY = node.worldY - originY;
        for (const shape of node.getWorldShapes(localX, localY)) {
          shapes.push({ shape, layer: owner.layer, mask: owner.mask });
        }
      }
      return;
    }

    for (const child of node.children) {
      // Do not bleed nested TileCollider2D children into an outer TileCollider2D.
      // oxlint-disable-next-line @nkzw/no-instanceof -- Nested TileCollider2D nodes are baked independently.
      if (node !== scopeRoot && child instanceof TileCollider2D) {
        continue;
      }
      visit(child, visible);
    }
  };

  visit(scopeRoot, true);
  return shapes;
}

/** Bake an instantiated scene node tree into a reusable tile collision template. */
export function bakeTileCollisionNode(root: Node): BakedResourceTemplate {
  const sheetEntries: Array<BakedTemplateEntry> = [];

  const collectTileColliders = (node: Node, inheritedVisible: boolean): void => {
    const visible =
      // oxlint-disable-next-line @nkzw/no-instanceof -- Respect Node2D visibility during template baking.
      inheritedVisible && (!(node instanceof Node2D) || node.visible);
    if (!visible) {
      return;
    }
    // oxlint-disable-next-line @nkzw/no-instanceof -- Collect TileCollider2D declarations from full-sheet resources.
    if (node instanceof TileCollider2D) {
      sheetEntries.push({
        tiles: node.tiles,
        mode: node.mode,
        shapes: collectLocalSolidShapes(node),
        autotileEdge: node.autotileEdge ? { ...node.autotileEdge, style: node.autotileStyle } : undefined,
        ySort: node.ySort,
        sortOffsetY: node.sortOffsetY,
        sortRowOffset: node.sortRowOffset,
      });
    }
    for (const child of node.children) {
      collectTileColliders(child, visible);
    }
  };

  collectTileColliders(root, true);

  // oxlint-disable-next-line @nkzw/no-instanceof -- Support TileCollider2D or SolidBody2D as single-tile prefab root.
  const isTileColliderRoot = root instanceof TileCollider2D;
  const prefabEntry: BakedTemplateEntry = isTileColliderRoot
    ? {
        tiles: root.tiles,
        mode: root.mode,
        shapes: collectLocalSolidShapes(root),
        autotileEdge: root.autotileEdge ? { ...root.autotileEdge, style: root.autotileStyle } : undefined,
        ySort: root.ySort,
        sortOffsetY: root.sortOffsetY,
        sortRowOffset: root.sortRowOffset,
      }
    : {
        tiles: '',
        mode: 'replace',
        shapes: collectLocalSolidShapes(root),
      };

  return { sheetEntries, prefabEntry };
}

interface MutableAutotileRule {
  defaultRule?: BakedTileRule;
  edgeByShape?: Array<BakedTileRule | undefined>;
  explicitByShape?: Array<BakedTileRule | undefined>;
}

/**
 * Manages tileset image -> node JSON resource mappings, asynchronous loading,
 * URI-level template baking cache, and per-tileset O(1) rule assembly.
 */
export class TileCollisionRegistry {
  readonly #bakedByUri = new Map<string, BakedResourceTemplate>();
  readonly #pendingByUri = new Map<string, Promise<void>>();
  readonly #sceneProvider: () => Game_SceneCore | undefined;
  #mappings: ReadonlyArray<TileCollisionMappingConfig> = [];
  #compiledKey = '';
  #compiled?: CompiledTilesetRules;

  constructor(
    mappings: ReadonlyArray<TileCollisionMappingConfig> = [],
    sceneProvider: () => Game_SceneCore | undefined = () => globalThis.$gameScene,
  ) {
    this.#sceneProvider = sceneProvider;
    this.setMappings(mappings);
  }

  get hasMappings(): boolean {
    return this.#mappings.length > 0;
  }

  setMappings(mappings: ReadonlyArray<TileCollisionMappingConfig>): void {
    const normalized: Array<TileCollisionMappingConfig> = [];
    for (const entry of mappings) {
      const image = normalizeImageName(entry.image);
      const resource = entry.resource.trim();
      if (!image || !resource) {
        continue;
      }
      const tiles = entry.tiles?.trim() ?? '';
      const mode: TileCollisionMode = entry.mode === 'add' ? 'add' : 'replace';
      normalized.push({ image, resource, tiles, mode });
    }
    this.#mappings = normalized;
    this.#compiledKey = '';
    this.#compiled = undefined;
  }

  /** Register a pre-instantiated template node for a resource URI (useful in tests and scripts). */
  registerTemplateNode(uri: string, root: Node): void {
    this.#bakedByUri.set(uri.trim(), bakeTileCollisionNode(root));
    this.#compiledKey = '';
    this.#compiled = undefined;
    this.#syncYSortRules();
  }

  invalidateCompiled(): void {
    this.#compiledKey = '';
    this.#compiled = undefined;
  }

  clear(): void {
    this.#bakedByUri.clear();
    this.#pendingByUri.clear();
    this.#compiledKey = '';
    this.#compiled = undefined;
    globalThis.$gameMapScenes?.tileYSort.clearExternalMappings('openmz-scene-collision-2d');
  }

  /** Return all mapping configs matching any image in `tilesetNames`. */
  #matchingMappings(tilesetNames: ReadonlyArray<string>): Array<TileCollisionMappingConfig> {
    if (this.#mappings.length === 0 || tilesetNames.length === 0) {
      return [];
    }
    const activeImages = new Set<string>();
    for (const rawName of tilesetNames) {
      const normalized = normalizeImageName(rawName);
      if (normalized) {
        activeImages.add(normalized);
      }
    }
    if (activeImages.size === 0) {
      return [];
    }
    return this.#mappings.filter((mapping) => activeImages.has(mapping.image));
  }

  /** Load and bake all node JSON resources required for `tileMap`'s current tileset. */
  async prepareForTileMap(tileMap: TilePassabilityMap | undefined): Promise<void> {
    const tilesetNames = tileMap?.tileset?.()?.tilesetNames;
    if (!tilesetNames || tilesetNames.length === 0) {
      return;
    }
    const matched = this.#matchingMappings(tilesetNames);
    if (matched.length === 0) {
      return;
    }
    const uris = new Set(matched.map((m) => m.resource));
    const tasks: Array<Promise<void>> = [];
    for (const uri of uris) {
      tasks.push(this.#ensureLoaded(uri));
    }
    await Promise.all(tasks);
    this.#compiledKey = '';
    this.#compiled = undefined;
    this.#syncYSortRules();
  }

  /** Returns `true` when all custom tile collision resources needed by `tileMap` are loaded. */
  isReady(tileMap: TilePassabilityMap | undefined): boolean {
    const tilesetNames = tileMap?.tileset?.()?.tilesetNames;
    if (!tilesetNames || tilesetNames.length === 0) {
      return true;
    }
    const matched = this.#matchingMappings(tilesetNames);
    for (const mapping of matched) {
      if (this.#pendingByUri.has(mapping.resource)) {
        return false;
      }
    }
    return true;
  }

  /** Synchronously resolve O(1) compiled rules for `tileMap`'s current tileset, or `undefined` when none apply. */
  getCompiledRules(tileMap: TilePassabilityMap): CompiledTilesetRules | undefined {
    if (this.#mappings.length === 0) {
      return undefined;
    }
    const tilesetNames = tileMap.tileset?.()?.tilesetNames;
    if (!tilesetNames || tilesetNames.length === 0) {
      return undefined;
    }
    const tw = tileMap.tileWidth();
    const th = tileMap.tileHeight();
    const key = `${tw}x${th}|${tilesetNames.join('|')}`;
    if (this.#compiledKey === key) {
      return this.#compiled;
    }

    const byTileId = new Map<number, BakedTileRule>();
    const byAutotileKind = new Map<number, MutableAutotileRule>();

    for (let slot = 0; slot < Math.min(tilesetNames.length, TILESET_SLOT_SPECS.length); slot++) {
      const imageName = normalizeImageName(tilesetNames[slot] ?? '');
      if (!imageName) {
        continue;
      }
      const spec = TILESET_SLOT_SPECS[slot];

      for (const mapping of this.#mappings) {
        if (mapping.image !== imageName) {
          continue;
        }
        const template = this.#bakedByUri.get(mapping.resource);
        if (!template) {
          continue;
        }

        const isPrefab = Boolean(mapping.tiles);
        const entries: ReadonlyArray<BakedTemplateEntry> = isPrefab
          ? [
              {
                tiles: mapping.tiles ?? '',
                mode: mapping.mode ?? template.prefabEntry.mode,
                shapes: template.prefabEntry.shapes,
                autotileEdge: template.prefabEntry.autotileEdge,
              },
            ]
          : template.sheetEntries;

        for (const entry of entries) {
          const selectors = parseTileSelectors(entry.tiles);
          const mode = isPrefab ? (mapping.mode ?? entry.mode) : entry.mode;
          for (const selector of selectors) {
            if (selector.localIndex < 0 || selector.localIndex >= spec.maxEntries) {
              throw new RangeError(
                `Tile index ${selector.localIndex} in "${mapping.resource}" exceeds slot ${slot} capacity (${spec.maxEntries}).`,
              );
            }

            if (!spec.isAutotile) {
              const tileId = spec.baseId + selector.localIndex;
              byTileId.set(tileId, { mode, shapes: entry.shapes });
              continue;
            }

            const kind = spec.baseId + selector.localIndex;
            const tableKind = resolveAutotileTableKind(slot, selector.localIndex);
            const shapeCount = autotileShapeCount(tableKind);
            let autotileRule = byAutotileKind.get(kind);
            if (!autotileRule) {
              autotileRule = {};
              byAutotileKind.set(kind, autotileRule);
            }

            if (selector.shapes && selector.shapes.length > 0) {
              autotileRule.explicitByShape ??= Array.from({ length: shapeCount });
              for (const s of selector.shapes) {
                if (s >= shapeCount) {
                  throw new RangeError(
                    `Autotile shape ${s} in "${mapping.resource}" exceeds ${tableKind} shape count (${shapeCount}).`,
                  );
                }
                autotileRule.explicitByShape[s] = { mode, shapes: entry.shapes };
              }
            } else if (entry.autotileEdge) {
              const edgeConfig = entry.autotileEdge;
              const expanded: Array<BakedTileRule | undefined> = Array.from({ length: shapeCount });
              for (let s = 0; s < shapeCount; s++) {
                const edges = decodeAutotileExposedEdges(tableKind, s);
                const edgeShapes = buildAutotileEdgeShapes(tw, th, edges, edgeConfig).map((shape) => ({
                  shape,
                  layer: edgeConfig.layer,
                  mask: edgeConfig.mask,
                }));
                expanded[s] = { mode, shapes: [...edgeShapes, ...entry.shapes] };
              }
              autotileRule.edgeByShape = expanded;
            } else {
              autotileRule.edgeByShape = undefined;
              autotileRule.defaultRule = { mode, shapes: entry.shapes };
            }
          }
        }
      }
    }

    this.#compiledKey = key;
    this.#compiled = byTileId.size > 0 || byAutotileKind.size > 0 ? { byTileId, byAutotileKind } : undefined;
    return this.#compiled;
  }

  #ensureLoaded(uri: string): Promise<void> {
    if (this.#bakedByUri.has(uri)) {
      return Promise.resolve();
    }
    const existing = this.#pendingByUri.get(uri);
    if (existing) {
      return existing;
    }

    const scene = this.#sceneProvider();
    if (!scene) {
      return Promise.resolve();
    }

    const task = (async () => {
      const packed = await scene.loadScene(uri);
      const instance = packed.instantiate();
      this.#bakedByUri.set(uri, bakeTileCollisionNode(instance));
    })().finally(() => {
      this.#pendingByUri.delete(uri);
    });

    this.#pendingByUri.set(uri, task);
    return task;
  }

  #syncYSortRules(): void {
    const target = globalThis.$gameMapScenes?.tileYSort;
    if (!target) {
      return;
    }
    const rules: Array<{ image: string; tiles: string; sortOffsetY: number; sortRowOffset: number }> = [];
    for (const mapping of this.#mappings) {
      const template = this.#bakedByUri.get(mapping.resource);
      if (!template) {
        continue;
      }
      if (mapping.tiles) {
        const entry = template.prefabEntry;
        if (entry.ySort) {
          rules.push({
            image: mapping.image,
            tiles: mapping.tiles,
            sortOffsetY: entry.sortOffsetY ?? 0,
            sortRowOffset: entry.sortRowOffset ?? 0,
          });
        }
        continue;
      }
      for (const entry of template.sheetEntries) {
        if (entry.ySort && entry.tiles) {
          rules.push({
            image: mapping.image,
            tiles: entry.tiles,
            sortOffsetY: entry.sortOffsetY ?? 0,
            sortRowOffset: entry.sortRowOffset ?? 0,
          });
        }
      }
    }
    target.setExternalMappings('openmz-scene-collision-2d', rules);
  }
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
