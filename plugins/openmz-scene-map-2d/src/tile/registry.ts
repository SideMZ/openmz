import { Node2D } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node } from '@openmz/plugin-scene-core';
import type { CollisionShape } from '../geometry/shapes.ts';
import { SolidBody2D } from '../node/collision-object.ts';
import { CollisionShapeNode2D } from '../node/shape-nodes.ts';
import { TileCollider2D } from '../node/tile-collider.ts';
import {
  autotileShapeCount,
  buildAutotileEdgeShapes,
  decodeAutotileExposedEdges,
  resolveAutotileTableKind,
} from './autotile.ts';
import type { AutotileEdgeConfig } from './autotile.ts';
import { normalizeTilesetImageName, parseTileSelectors, TILESET_SLOT_SPECS } from './selector.ts';
import type { TileCollisionMode } from './selector.ts';
import type { TileYSortRegistry } from './ysort.ts';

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
const TILE_COLLISION_YSORT_SOURCE = 'tile-collision';

export class TileCollisionRegistry {
  readonly #bakedByUri = new Map<string, BakedResourceTemplate>();
  readonly #pendingByUri = new Map<string, Promise<void>>();
  readonly #sceneProvider: () => Game_SceneCore | undefined;
  readonly #tileYSortProvider: () => TileYSortRegistry | undefined;
  #mappings: ReadonlyArray<TileCollisionMappingConfig> = [];
  #compiledKey = '';
  #compiled?: CompiledTilesetRules;

  constructor(
    mappings: ReadonlyArray<TileCollisionMappingConfig> = [],
    sceneProvider: () => Game_SceneCore | undefined = () => globalThis.$gameScene,
    tileYSortProvider: () => TileYSortRegistry | undefined = () => globalThis.$gameMapScenes?.tileYSort,
  ) {
    this.#sceneProvider = sceneProvider;
    this.#tileYSortProvider = tileYSortProvider;
    this.setMappings(mappings);
  }

  get hasMappings(): boolean {
    return this.#mappings.length > 0;
  }

  setMappings(mappings: ReadonlyArray<TileCollisionMappingConfig>): void {
    const normalized: Array<TileCollisionMappingConfig> = [];
    for (const entry of mappings) {
      const image = normalizeTilesetImageName(entry.image);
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
    this.#tileYSortProvider()?.clearExternalMappings(TILE_COLLISION_YSORT_SOURCE);
  }

  /** Return all mapping configs matching any image in `tilesetNames`. */
  #matchingMappings(tilesetNames: ReadonlyArray<string>): Array<TileCollisionMappingConfig> {
    if (this.#mappings.length === 0 || tilesetNames.length === 0) {
      return [];
    }
    const activeImages = new Set<string>();
    for (const rawName of tilesetNames) {
      const normalized = normalizeTilesetImageName(rawName);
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
      const imageName = normalizeTilesetImageName(tilesetNames[slot] ?? '');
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
                ySort: template.prefabEntry.ySort,
                sortOffsetY: template.prefabEntry.sortOffsetY,
                sortRowOffset: template.prefabEntry.sortRowOffset,
              },
            ]
          : template.sheetEntries;

        for (const entry of entries) {
          // A ySort-only TileCollider2D (no SolidBody2D shapes and no autotileEdge)
          // only declares Tilemap ySort metadata and must not clear vanilla passability
          // or overwrite earlier collision rules on the same tiles.
          if (entry.ySort && entry.shapes.length === 0 && !entry.autotileEdge) {
            continue;
          }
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
    const target = this.#tileYSortProvider();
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
    target.setExternalMappings(TILE_COLLISION_YSORT_SOURCE, rules);
  }
}
