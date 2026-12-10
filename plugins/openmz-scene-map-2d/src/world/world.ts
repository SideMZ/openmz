import { SceneTree2D } from '@openmz/plugin-scene-core';
import type { Node } from '@openmz/plugin-scene-core';
import { computeOverlap } from '../geometry/overlap.ts';
import { raycastShape } from '../geometry/raycast.ts';
import { aabbIntersects, expandAabb, shapeBounds, translateShape, unionAabb } from '../geometry/shapes.ts';
import type { AABB, CollisionShape } from '../geometry/shapes.ts';
import { SolidBody2D, TriggerArea2D } from '../node/collision-object.ts';
import type { CollisionObject2D } from '../node/collision-object.ts';
import { CollisionShapeNode2D } from '../node/shape-nodes.ts';
import { collectTileObstacles, TilePassabilityCache } from '../tile/passability.ts';
import type { TileObstacle } from '../tile/passability.ts';
import { TileCollisionRegistry } from '../tile/registry.ts';
import type { TileCollisionMappingConfig, TilePassabilityMap } from '../tile/registry.ts';
import { SpatialHash } from './spatial-hash.ts';
import { TriggerTracker } from './triggers.ts';
import type { TriggerBody, TriggerUpdateResult } from './triggers.ts';

const ALL_LAYERS = 2_147_483_647;
const DEFAULT_MAX_STEP = 8;
const DEFAULT_SOLVER_ITERATIONS = 4;
const EPSILON = 1e-6;
const ZERO_LOOP_OFFSETS: ReadonlyArray<{ readonly ox: number; readonly oy: number }> = Object.freeze([
  { ox: 0, oy: 0 },
]);

function translateAabb(bounds: AABB, dx: number, dy: number): AABB {
  if (dx === 0 && dy === 0) {
    return bounds;
  }
  return {
    minX: bounds.minX + dx,
    minY: bounds.minY + dy,
    maxX: bounds.maxX + dx,
    maxY: bounds.maxY + dy,
  };
}

const COLLISION_PROPS = new Set([
  'layer',
  'mask',
  'width',
  'height',
  'radius',
  'anchorX',
  'anchorY',
  'angle',
  'points',
  'closed',
  'thickness',
]);

export interface CollisionQueryOptions {
  readonly mask?: number;
  readonly layer?: number;
  readonly includeTriggers?: boolean;
  readonly includeTiles?: boolean;
  readonly exclude?: ReadonlySet<CollisionObject2D>;
  readonly extraObstacles?: ReadonlyArray<CollisionShape>;
}

export interface MoveOptions extends CollisionQueryOptions {
  readonly cornerNudge?: number;
  readonly maxStep?: number;
  readonly solverIterations?: number;
  readonly includeTriggers?: boolean;
}

export interface SweepOptions extends CollisionQueryOptions {
  readonly maxStep?: number;
  readonly skipSync?: boolean;
}

export interface RaycastOptions extends CollisionQueryOptions {
  readonly skipSync?: boolean;
}

export interface RaycastHit {
  readonly distance: number;
  readonly x: number;
  readonly y: number;
  readonly normalX: number;
  readonly normalY: number;
  readonly collider?: CollisionObject2D;
  readonly shapeNode?: CollisionShapeNode2D;
  readonly isTile: boolean;
}

export interface MoveResult {
  readonly x: number;
  readonly y: number;
  readonly shape: CollisionShape;
  readonly hitX: boolean;
  readonly hitY: boolean;
  readonly collided: boolean;
  readonly hitColliders: ReadonlyArray<SolidBody2D>;
  readonly hitTile: boolean;
  readonly triggers: ReadonlyArray<TriggerArea2D>;
}

interface IndexedShapeEntry {
  owner: CollisionObject2D;
  readonly shapeNode: CollisionShapeNode2D;
  shape: CollisionShape;
  bounds: AABB;
}

interface ShapeBinding {
  readonly node: CollisionShapeNode2D;
  owner?: CollisionObject2D;
  readonly entries: Array<IndexedShapeEntry>;
}

interface ResolvedObstacle {
  readonly shape: CollisionShape;
  readonly bounds: AABB;
  readonly collider?: CollisionObject2D;
  readonly shapeNode?: CollisionShapeNode2D;
  readonly isTile: boolean;
}

export interface MapCollisionWorldOptions {
  readonly cellSize?: number;
  readonly actionReach?: number;
  readonly rootProvider?: () => Node | undefined;
  readonly tileMapProvider?: () => TilePassabilityMap | undefined;
  readonly tileCollisions?: ReadonlyArray<TileCollisionMappingConfig>;
  readonly tileCollisionRegistry?: TileCollisionRegistry;
}

export class MapCollisionWorld {
  readonly #spatialHash: SpatialHash<IndexedShapeEntry>;
  readonly #triggers = new TriggerTracker();
  readonly #tileCache = new TilePassabilityCache();
  readonly #tileRegistry: TileCollisionRegistry;
  readonly #ownerActiveCounts = new Map<CollisionObject2D, number>();
  #cachedLoopMapW = 0;
  #cachedLoopMapH = 0;
  #cachedLoopOffsets: ReadonlyArray<{ readonly ox: number; readonly oy: number }> = ZERO_LOOP_OFFSETS;
  readonly #tree = new SceneTree2D<ShapeBinding>({
    properties: COLLISION_PROPS,
    trackOrder: false,
    trackRenderOrder: false,
    subtreeProperties: new Set(['disabled']),
    bind(node) {
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only *Shape2D leaves enter the spatial hash.
      if (!(node instanceof CollisionShapeNode2D)) {
        return undefined;
      }
      return { node, entries: [] };
    },
    update: (binding, { worldX, worldY, worldVisible }) => {
      const owner = binding.node.findCollisionOwner();
      if (!owner || !worldVisible || owner.disabled) {
        this.#clearBinding(binding);
        return;
      }
      const nextShapes = binding.node.getWorldShapes(worldX, worldY);
      if (nextShapes.length === 0) {
        this.#clearBinding(binding);
        return;
      }

      if (binding.owner && binding.owner !== owner) {
        this.#clearBinding(binding);
      }
      const wasActive = binding.entries.length > 0;
      binding.owner = owner;

      // Update existing entries in place when segment count matches, or rebuild on count change.
      if (binding.entries.length === nextShapes.length) {
        for (let i = 0; i < nextShapes.length; i++) {
          const entry = binding.entries[i];
          entry.owner = owner;
          entry.shape = nextShapes[i];
          entry.bounds = shapeBounds(entry.shape);
          this.#spatialHash.update(entry, entry.bounds);
        }
      } else {
        for (const entry of binding.entries) {
          this.#spatialHash.remove(entry);
        }
        binding.entries.length = 0;
        for (const shape of nextShapes) {
          const bounds = shapeBounds(shape);
          const entry: IndexedShapeEntry = { owner, shapeNode: binding.node, shape, bounds };
          binding.entries.push(entry);
          this.#spatialHash.insert(entry, bounds);
        }
      }

      if (!wasActive) {
        this.#ownerActiveCounts.set(owner, (this.#ownerActiveCounts.get(owner) ?? 0) + 1);
      }
    },
    release: (binding) => this.#clearBinding(binding),
  });
  readonly #rootProvider?: () => Node | undefined;
  readonly #tileMapProvider?: () => TilePassabilityMap | undefined;

  readonly actionReach: number;

  #root?: Node;
  #tileMap?: TilePassabilityMap;
  constructor(options: MapCollisionWorldOptions = {}) {
    this.#spatialHash = new SpatialHash<IndexedShapeEntry>(options.cellSize ?? 96);
    this.actionReach = options.actionReach ?? 16;
    this.#rootProvider = options.rootProvider;
    this.#tileMapProvider = options.tileMapProvider;
    this.#tileRegistry = options.tileCollisionRegistry ?? new TileCollisionRegistry(options.tileCollisions);
  }

  get tileCollisionRegistry(): TileCollisionRegistry {
    return this.#tileRegistry;
  }

  /** Number of active `CollisionObject2D` containers (`SolidBody2D` / `TriggerArea2D`) currently indexed. */
  get activeColliderCount(): number {
    this.sync();
    return this.#ownerActiveCounts.size;
  }

  /** Number of active primitive shapes currently indexed in the spatial hash. */
  get activeShapeCount(): number {
    this.sync();
    return this.#spatialHash.size;
  }

  forEachActiveCollider(
    visitor: (owner: CollisionObject2D, shape: CollisionShape, shapeNode: CollisionShapeNode2D) => void,
  ): void {
    this.sync();
    this.#tree.forEach((binding) => {
      for (const entry of binding.entries) {
        visitor(entry.owner, entry.shape, entry.shapeNode);
      }
    });
  }

  setRoot(root: Node | undefined): void {
    if (root === this.#root) {
      return;
    }
    this.#unmount();
    this.#root = root;
  }

  setTileMap(tileMap: TilePassabilityMap | undefined): void {
    if (tileMap !== this.#tileMap) {
      this.#tileMap = tileMap;
      this.#tileCache.invalidate();
      this.#tileRegistry.invalidateCompiled();
    }
  }

  invalidateTileCache(): void {
    this.#tileCache.invalidate();
    this.#tileRegistry.invalidateCompiled();
  }

  prepareTileCollisions(): Promise<void> {
    const tileMap = this.#tileMap ?? this.#tileMapProvider?.();
    return this.#tileRegistry.prepareForTileMap(tileMap);
  }

  isTileCollisionsReady(): boolean {
    const tileMap = this.#tileMap ?? this.#tileMapProvider?.();
    return this.#tileRegistry.isReady(tileMap);
  }

  collectTileObstaclesInBounds(bounds: AABB): Array<TileObstacle> {
    const tileMap = this.#tileMap ?? this.#tileMapProvider?.();
    if (!tileMap) {
      return [];
    }
    const rules = this.#tileRegistry.getCompiledRules(tileMap);
    return collectTileObstacles(tileMap, bounds, undefined, this.#tileCache, rules);
  }

  sync(): void {
    if (this.#rootProvider) {
      const provided = this.#rootProvider();
      if (provided !== this.#root) {
        this.setRoot(provided);
      }
    }
    if (this.#root) {
      this.#tree.sync(this.#root);
    }
  }

  queryColliders(shape: CollisionShape, options: CollisionQueryOptions = {}): Array<CollisionObject2D> {
    this.sync();
    const mask = options.mask ?? ALL_LAYERS;
    const layer = options.layer ?? ALL_LAYERS;
    const includeTriggers = options.includeTriggers ?? false;
    const exclude = options.exclude;
    const bounds = shapeBounds(shape);
    const offsets = this.#loopOffsets();
    const seen = new Set<CollisionObject2D>();
    const hits: Array<CollisionObject2D> = [];

    for (const { ox, oy } of offsets) {
      const queryBounds = translateAabb(bounds, -ox, -oy);
      const queryShape = translateShape(shape, -ox, -oy);
      this.#spatialHash.forEachInBounds(queryBounds, (entry) => {
        const { owner } = entry;
        if (exclude?.has(owner) || seen.has(owner)) {
          return;
        }
        if (!includeTriggers && owner.isTrigger) {
          return;
        }
        if (!owner.matches(mask, layer)) {
          return;
        }
        if (!aabbIntersects(queryBounds, entry.bounds)) {
          return;
        }
        if (computeOverlap(queryShape, entry.shape)) {
          seen.add(owner);
          hits.push(owner);
        }
      });
    }
    return hits;
  }

  queryTriggers(
    shape: CollisionShape,
    options: Omit<CollisionQueryOptions, 'includeTriggers'> = {},
  ): Array<TriggerArea2D> {
    this.sync();
    const mask = options.mask ?? ALL_LAYERS;
    const layer = options.layer ?? ALL_LAYERS;
    const exclude = options.exclude;
    const bounds = shapeBounds(shape);
    const offsets = this.#loopOffsets();
    const seen = new Set<TriggerArea2D>();
    const hits: Array<TriggerArea2D> = [];

    for (const { ox, oy } of offsets) {
      const queryBounds = translateAabb(bounds, -ox, -oy);
      const queryShape = translateShape(shape, -ox, -oy);
      this.#spatialHash.forEachInBounds(queryBounds, (entry) => {
        const { owner } = entry;
        // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow trigger container to TriggerArea2D.
        if (!(owner instanceof TriggerArea2D)) {
          return;
        }
        if (exclude?.has(owner) || seen.has(owner) || !owner.matches(mask, layer)) {
          return;
        }
        if (!aabbIntersects(queryBounds, entry.bounds)) {
          return;
        }
        if (computeOverlap(queryShape, entry.shape)) {
          seen.add(owner);
          hits.push(owner);
        }
      });
    }
    return hits;
  }

  updateBodyTriggers(
    body: TriggerBody,
    shape: CollisionShape,
    options: Omit<CollisionQueryOptions, 'includeTriggers'> = {},
  ): TriggerUpdateResult {
    const overlapping = this.queryTriggers(shape, options);
    return this.#triggers.update(body, overlapping);
  }

  syncBodyTriggers(body: TriggerBody, overlapping: ReadonlyArray<TriggerArea2D>): TriggerUpdateResult {
    return this.#triggers.update(body, overlapping);
  }

  activeTriggersFor(body: TriggerBody): ReadonlyArray<TriggerArea2D> {
    return this.#triggers.activeTriggersFor(body);
  }

  removeBodyTriggers(body: TriggerBody): void {
    this.#triggers.removeBody(body);
  }

  testOverlap(shape: CollisionShape, options: CollisionQueryOptions = {}): boolean {
    this.sync();
    const bounds = shapeBounds(shape);
    const obstacles = this.#collectSolidObstacles(bounds, options);
    return this.#overlapsAny(shape, obstacles);
  }

  /**
   * Lightweight swept collision probe without trigger queries or slide resolution.
   * Returns `true` when `shape` can move by `(dx, dy)` without hitting any solid obstacle.
   */
  canSweep(shape: CollisionShape, dx: number, dy: number, options: SweepOptions = {}): boolean {
    if (!options.skipSync) {
      this.sync();
    }
    const startBounds = shapeBounds(shape);
    const endShape = translateShape(shape, dx, dy);
    const sweptBounds = unionAabb(startBounds, shapeBounds(endShape));
    const obstacles = this.#collectSolidObstacles(sweptBounds, options);
    if (obstacles.length === 0) {
      return true;
    }

    const distance = Math.hypot(dx, dy);
    if (distance <= EPSILON) {
      return !this.#overlapsAny(shape, obstacles);
    }

    const maxStep = Math.max(1, options.maxStep ?? DEFAULT_MAX_STEP);
    const steps = distance > maxStep ? Math.ceil(distance / maxStep) : 1;
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      const candidate = step === steps ? endShape : translateShape(shape, dx * t, dy * t);
      if (this.#overlapsAny(candidate, obstacles)) {
        return false;
      }
    }
    return true;
  }

  /**
   * Cast a ray from `(originX, originY)` along `(dirX, dirY)` up to `maxDistance` pixels.
   * Returns the nearest hit (solid body, tile obstacle, extra obstacle, or trigger area if `includeTriggers` is true).
   */
  raycast(
    originX: number,
    originY: number,
    dirX: number,
    dirY: number,
    maxDistance: number,
    options: RaycastOptions = {},
  ): RaycastHit | undefined {
    if (maxDistance < 0) {
      return undefined;
    }
    const len = Math.hypot(dirX, dirY);
    if (len <= EPSILON) {
      return undefined;
    }
    if (!options.skipSync) {
      this.sync();
    }
    const ndx = dirX / len;
    const ndy = dirY / len;
    const endX = originX + ndx * maxDistance;
    const endY = originY + ndy * maxDistance;
    const rayBounds: AABB = {
      minX: Math.min(originX, endX),
      minY: Math.min(originY, endY),
      maxX: Math.max(originX, endX),
      maxY: Math.max(originY, endY),
    };

    const obstacles = this.#collectObstacles(rayBounds, options, options.includeTriggers ?? false);
    let best: RaycastHit | undefined;
    let bestDist = maxDistance;

    for (const obstacle of obstacles) {
      if (!aabbIntersects(rayBounds, obstacle.bounds)) {
        continue;
      }
      const hit = raycastShape(originX, originY, ndx, ndy, bestDist, obstacle.shape);
      if (hit && (!best || hit.distance < bestDist)) {
        bestDist = hit.distance;
        best = {
          distance: hit.distance,
          x: hit.x,
          y: hit.y,
          normalX: hit.normalX,
          normalY: hit.normalY,
          collider: obstacle.collider,
          shapeNode: obstacle.shapeNode,
          isTile: obstacle.isTile,
        };
      }
    }

    return best;
  }

  moveAndSlide(shape: CollisionShape, dx: number, dy: number, options: MoveOptions = {}): MoveResult {
    this.sync();
    const maxStep = Math.max(1, options.maxStep ?? DEFAULT_MAX_STEP);
    const solverIterations = Math.max(1, options.solverIterations ?? DEFAULT_SOLVER_ITERATIONS);
    const cornerNudge = Math.max(0, options.cornerNudge ?? 0);

    const hitColliderSet = new Set<SolidBody2D>();
    let hitTile = false;
    let hitX = false;
    let hitY = false;

    let current = shape;
    let totalX = 0;
    let totalY = 0;

    // Pre-collect all candidate solid obstacles across the full swept motion envelope once.
    const startBounds = shapeBounds(shape);
    const endBounds = shapeBounds(translateShape(shape, dx, dy));
    const sweepMargin = Math.max(cornerNudge, maxStep) + 2;
    const obstacles = this.#collectSolidObstacles(expandAabb(unionAabb(startBounds, endBounds), sweepMargin), options);

    if (obstacles.length === 0) {
      current = translateShape(shape, dx, dy);
      totalX = dx;
      totalY = dy;
    } else {
      const distance = Math.hypot(dx, dy);
      const steps = distance > maxStep ? Math.ceil(distance / maxStep) : 1;
      const stepX = dx / steps;
      const stepY = dy / steps;

      for (let step = 0; step < steps; step++) {
        if (Math.abs(stepX) > EPSILON) {
          const attempted = translateShape(current, stepX, 0);
          const res = this.#resolvePosition(attempted, obstacles, solverIterations, hitColliderSet);
          if (res.hitTile) {
            hitTile = true;
          }
          const movedX = stepX + res.pushX;
          const blockedX = res.collided && Math.abs(movedX) < Math.abs(stepX) - EPSILON;
          if (blockedX && cornerNudge > 0 && Math.abs(dy) <= EPSILON) {
            const nudged = this.#tryCornerNudge(current, stepX, 0, cornerNudge, obstacles);
            if (nudged) {
              current = translateShape(current, nudged.dx, nudged.dy);
              totalX += nudged.dx;
              totalY += nudged.dy;
            } else {
              current = res.shape;
              totalX += movedX;
              totalY += res.pushY;
              hitX = true;
            }
          } else {
            current = res.shape;
            totalX += movedX;
            totalY += res.pushY;
            if (blockedX) {
              hitX = true;
            }
          }
        }

        if (Math.abs(stepY) > EPSILON) {
          const attempted = translateShape(current, 0, stepY);
          const res = this.#resolvePosition(attempted, obstacles, solverIterations, hitColliderSet);
          if (res.hitTile) {
            hitTile = true;
          }
          const movedY = stepY + res.pushY;
          const blockedY = res.collided && Math.abs(movedY) < Math.abs(stepY) - EPSILON;
          if (blockedY && cornerNudge > 0 && Math.abs(dx) <= EPSILON) {
            const nudged = this.#tryCornerNudge(current, 0, stepY, cornerNudge, obstacles);
            if (nudged) {
              current = translateShape(current, nudged.dx, nudged.dy);
              totalX += nudged.dx;
              totalY += nudged.dy;
            } else {
              current = res.shape;
              totalX += res.pushX;
              totalY += movedY;
              hitY = true;
            }
          } else {
            current = res.shape;
            totalX += res.pushX;
            totalY += movedY;
            if (blockedY) {
              hitY = true;
            }
          }
        }
      }
    }

    const triggers = options.includeTriggers === false ? [] : this.queryTriggers(current, options);
    return {
      x: totalX,
      y: totalY,
      shape: current,
      hitX,
      hitY,
      collided: hitX || hitY,
      hitColliders: [...hitColliderSet],
      hitTile,
      triggers,
    };
  }

  dispose(): void {
    this.#unmount();
    this.#tileCache.invalidate();
    this.#root = undefined;
    this.#tileMap = undefined;
  }

  #overlapsAny(shape: CollisionShape, obstacles: ReadonlyArray<ResolvedObstacle>): boolean {
    const bounds = shapeBounds(shape);
    for (const obstacle of obstacles) {
      if (aabbIntersects(bounds, obstacle.bounds) && computeOverlap(shape, obstacle.shape)) {
        return true;
      }
    }
    return false;
  }

  #resolvePosition(
    initial: CollisionShape,
    obstacles: ReadonlyArray<ResolvedObstacle>,
    iterations: number,
    hitColliders: Set<SolidBody2D>,
  ) {
    let current = initial;
    let pushX = 0;
    let pushY = 0;
    let collided = false;
    let hitTile = false;

    for (let iter = 0; iter < iterations; iter++) {
      const bounds = shapeBounds(current);
      let deepest: { x: number; y: number; depth: number } | undefined;

      for (const obstacle of obstacles) {
        if (!aabbIntersects(bounds, obstacle.bounds)) {
          continue;
        }
        const overlap = computeOverlap(current, obstacle.shape);
        if (!overlap) {
          continue;
        }
        // oxlint-disable-next-line @nkzw/no-instanceof -- Record hit SolidBody2D owners.
        if (obstacle.collider instanceof SolidBody2D) {
          hitColliders.add(obstacle.collider);
        }
        if (obstacle.isTile) {
          hitTile = true;
        }
        if (!deepest || overlap.depth > deepest.depth) {
          deepest = { x: overlap.x, y: overlap.y, depth: overlap.depth };
        }
      }

      if (!deepest) {
        break;
      }
      collided = true;
      current = translateShape(current, deepest.x, deepest.y);
      pushX += deepest.x;
      pushY += deepest.y;
    }

    return { shape: current, pushX, pushY, collided, hitTile };
  }

  #tryCornerNudge(
    current: CollisionShape,
    stepX: number,
    stepY: number,
    maxNudge: number,
    obstacles: ReadonlyArray<ResolvedObstacle>,
  ): { dx: number; dy: number } | undefined {
    const moveAlongX = Math.abs(stepX) > EPSILON;
    const stepMag = moveAlongX ? Math.abs(stepX) : Math.abs(stepY);

    for (let offset = 1; offset <= maxNudge; offset++) {
      const posTest = moveAlongX ? translateShape(current, stepX, offset) : translateShape(current, offset, stepY);
      const negTest = moveAlongX ? translateShape(current, stepX, -offset) : translateShape(current, -offset, stepY);

      const posClear = !this.#overlapsAny(posTest, obstacles);
      const negClear = !this.#overlapsAny(negTest, obstacles);

      if (posClear && !negClear) {
        if (offset <= stepMag) {
          return moveAlongX ? { dx: stepX, dy: offset } : { dx: offset, dy: stepY };
        }
        const sideTest = moveAlongX ? translateShape(current, 0, stepMag) : translateShape(current, stepMag, 0);
        if (!this.#overlapsAny(sideTest, obstacles)) {
          return moveAlongX ? { dx: 0, dy: stepMag } : { dx: stepMag, dy: 0 };
        }
        return undefined;
      }
      if (negClear && !posClear) {
        if (offset <= stepMag) {
          return moveAlongX ? { dx: stepX, dy: -offset } : { dx: -offset, dy: stepY };
        }
        const sideTest = moveAlongX ? translateShape(current, 0, -stepMag) : translateShape(current, -stepMag, 0);
        if (!this.#overlapsAny(sideTest, obstacles)) {
          return moveAlongX ? { dx: 0, dy: -stepMag } : { dx: -stepMag, dy: 0 };
        }
        return undefined;
      }
    }
    return undefined;
  }

  #loopOffsets(): ReadonlyArray<{ readonly ox: number; readonly oy: number }> {
    const tileMap = this.#tileMap ?? this.#tileMapProvider?.();
    if (!tileMap) {
      return ZERO_LOOP_OFFSETS;
    }
    const loopH = tileMap.isLoopHorizontal?.() ?? false;
    const loopV = tileMap.isLoopVertical?.() ?? false;
    if (!loopH && !loopV) {
      return ZERO_LOOP_OFFSETS;
    }
    const mapW = loopH ? tileMap.width() * tileMap.tileWidth() : 0;
    const mapH = loopV ? tileMap.height() * tileMap.tileHeight() : 0;
    if (mapW === 0 && mapH === 0) {
      return ZERO_LOOP_OFFSETS;
    }
    if (mapW === this.#cachedLoopMapW && mapH === this.#cachedLoopMapH) {
      return this.#cachedLoopOffsets;
    }
    const xs = mapW > 0 ? [-mapW, 0, mapW] : [0];
    const ys = mapH > 0 ? [-mapH, 0, mapH] : [0];
    const offsets: Array<{ readonly ox: number; readonly oy: number }> = [];
    for (const oy of ys) {
      for (const ox of xs) {
        offsets.push({ ox, oy });
      }
    }
    this.#cachedLoopMapW = mapW;
    this.#cachedLoopMapH = mapH;
    this.#cachedLoopOffsets = offsets;
    return offsets;
  }

  #collectSolidObstacles(bounds: AABB, options: CollisionQueryOptions): Array<ResolvedObstacle> {
    return this.#collectObstacles(bounds, options, false);
  }

  #collectObstacles(bounds: AABB, options: CollisionQueryOptions, includeTriggers: boolean): Array<ResolvedObstacle> {
    const mask = options.mask ?? ALL_LAYERS;
    const layer = options.layer ?? ALL_LAYERS;
    const includeTiles = options.includeTiles ?? true;
    const exclude = options.exclude;
    const searchBounds = expandAabb(bounds, 1);
    const obstacles: Array<ResolvedObstacle> = [];

    for (const { ox, oy } of this.#loopOffsets()) {
      const queryBounds = translateAabb(searchBounds, -ox, -oy);
      this.#spatialHash.forEachInBounds(queryBounds, (entry) => {
        const { owner } = entry;
        if ((!includeTriggers && owner.isTrigger) || exclude?.has(owner) || !owner.matches(mask, layer)) {
          return;
        }
        obstacles.push({
          shape: translateShape(entry.shape, ox, oy),
          bounds: translateAabb(entry.bounds, ox, oy),
          collider: owner,
          shapeNode: entry.shapeNode,
          isTile: false,
        });
      });
    }

    const tileMap = this.#tileMap ?? this.#tileMapProvider?.();
    if (includeTiles && tileMap) {
      const rules = this.#tileRegistry.getCompiledRules(tileMap);
      for (const tileObstacle of collectTileObstacles(tileMap, searchBounds, undefined, this.#tileCache, rules)) {
        if ((tileObstacle.layer & mask) === 0 || (tileObstacle.mask & layer) === 0) {
          continue;
        }
        obstacles.push({
          shape: tileObstacle.shape,
          bounds: tileObstacle.bounds,
          isTile: true,
        });
      }
    }

    if (options.extraObstacles) {
      for (const extra of options.extraObstacles) {
        const extraBounds = shapeBounds(extra);
        if (!aabbIntersects(searchBounds, extraBounds)) {
          continue;
        }
        obstacles.push({
          shape: extra,
          bounds: extraBounds,
          isTile: false,
        });
      }
    }

    return obstacles;
  }

  #clearBinding(binding: ShapeBinding): void {
    const hadEntries = binding.entries.length > 0;
    for (const entry of binding.entries) {
      this.#spatialHash.remove(entry);
    }
    binding.entries.length = 0;

    const owner = binding.owner;
    binding.owner = undefined;
    if (hadEntries && owner) {
      const nextCount = (this.#ownerActiveCounts.get(owner) ?? 1) - 1;
      if (nextCount <= 0) {
        this.#ownerActiveCounts.delete(owner);
        // oxlint-disable-next-line @nkzw/no-instanceof -- Emit triggerExited when all shapes of a TriggerArea2D deactivate.
        if (owner instanceof TriggerArea2D) {
          this.#triggers.removeArea(owner);
        }
      } else {
        this.#ownerActiveCounts.set(owner, nextCount);
      }
    }
  }

  #unmount(): void {
    this.#triggers.clear();
    this.#tree.clear();
    this.#ownerActiveCounts.clear();
  }
}
