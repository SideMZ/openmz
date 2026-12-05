import { Node2D } from '@openmz/plugin-scene-core';
import type { Node } from '@openmz/plugin-scene-core';
import { Collider2D } from './collider-2d.ts';
import { aabbIntersects, computeOverlap, expandAabb, shapeBounds, translateShape } from './shapes.ts';
import type { AABB, CollisionShape } from './shapes.ts';
import { SpatialHash } from './spatial-hash.ts';
import { collectTileObstacles } from './tile-collider.ts';
import type { TilePassabilityMap } from './tile-collider.ts';
import { TriggerTracker } from './triggers.ts';
import type { TriggerBody, TriggerUpdateResult } from './triggers.ts';

const ALL_LAYERS = 2_147_483_647;
const DEFAULT_MAX_STEP = 8;
const DEFAULT_SOLVER_ITERATIONS = 4;
const EPSILON = 1e-6;

const COLLIDER_PROPS = new Set([
  'x',
  'y',
  'visible',
  'shape',
  'width',
  'height',
  'radius',
  'anchorX',
  'anchorY',
  'layer',
  'mask',
  'disabled',
  'isTrigger',
]);

export interface CollisionQueryOptions {
  readonly mask?: number;
  readonly includeTriggers?: boolean;
  readonly includeTiles?: boolean;
  readonly exclude?: ReadonlySet<Collider2D>;
  readonly extraObstacles?: ReadonlyArray<CollisionShape>;
}

export interface MoveOptions extends CollisionQueryOptions {
  readonly cornerNudge?: number;
  readonly maxStep?: number;
  readonly solverIterations?: number;
}

export interface MoveResult {
  readonly x: number;
  readonly y: number;
  readonly shape: CollisionShape;
  readonly hitX: boolean;
  readonly hitY: boolean;
  readonly collided: boolean;
  readonly hitColliders: ReadonlyArray<Collider2D>;
  readonly hitTile: boolean;
  readonly triggers: ReadonlyArray<Collider2D>;
}

interface NodeBinding {
  readonly disconnectAdded: () => void;
  readonly disconnectRemoved: () => void;
  transform?: SpatialTransform;
}

interface ColliderEntry {
  readonly node: Collider2D;
  shape: CollisionShape;
  bounds: AABB;
  indexed: boolean;
}

interface SpatialTransform {
  readonly node: Node2D;
  readonly collider?: ColliderEntry;
  parent?: SpatialTransform;
  index: number;
  subtreeEnd: number;
  worldX: number;
  worldY: number;
  worldVisible: boolean;
  dirty: boolean;
  disconnect?: () => void;
}

interface ResolvedObstacle {
  readonly shape: CollisionShape;
  readonly bounds: AABB;
  readonly collider?: Collider2D;
  readonly isTile: boolean;
}

export interface MapCollisionWorldOptions {
  readonly cellSize?: number;
  readonly actionReach?: number;
  readonly rootProvider?: () => Node | undefined;
  readonly tileMapProvider?: () => TilePassabilityMap | undefined;
}

export class MapCollisionWorld {
  readonly #spatialHash: SpatialHash<ColliderEntry>;
  readonly #triggers = new TriggerTracker();
  readonly #bindings = new Map<Node, NodeBinding>();
  readonly #transforms: Array<SpatialTransform> = [];
  readonly #rootProvider?: () => Node | undefined;
  readonly #tileMapProvider?: () => TilePassabilityMap | undefined;

  readonly triggerEntered = this.#triggers.entered;
  readonly triggerExited = this.#triggers.exited;
  readonly actionReach: number;

  #root?: Node;
  #tileMap?: TilePassabilityMap;
  #treeChanged = false;
  #firstDirty = Infinity;
  #dirtyEnd = 0;

  constructor(options: MapCollisionWorldOptions = {}) {
    this.#spatialHash = new SpatialHash<ColliderEntry>(options.cellSize ?? 96);
    this.actionReach = options.actionReach ?? 16;
    this.#rootProvider = options.rootProvider;
    this.#tileMapProvider = options.tileMapProvider;
  }

  get activeColliderCount(): number {
    this.sync();
    return this.#spatialHash.size;
  }

  forEachActiveCollider(visitor: (node: Collider2D, shape: CollisionShape) => void): void {
    this.sync();
    for (const transform of this.#transforms) {
      const collider = transform.collider;
      if (collider?.indexed) {
        visitor(collider.node, collider.shape);
      }
    }
  }

  setRoot(root: Node | undefined): void {
    if (root === this.#root) {
      return;
    }
    this.#unmount();
    this.#root = root;
    if (root) {
      this.#treeChanged = true;
    }
  }

  setTileMap(tileMap: TilePassabilityMap | undefined): void {
    this.#tileMap = tileMap;
  }

  sync(): void {
    if (this.#rootProvider) {
      const provided = this.#rootProvider();
      if (provided !== this.#root) {
        this.setRoot(provided);
      }
    }
    if (!this.#root) {
      return;
    }
    if (this.#treeChanged) {
      this.#treeChanged = false;
      const removed = new Map(this.#bindings);
      this.#transforms.length = 0;
      this.#visit(this.#root, removed);
      this.#release(removed);
      this.#firstDirty = 0;
      this.#dirtyEnd = this.#transforms.length;
    }
    this.#syncTransforms();
  }

  queryColliders(shape: CollisionShape, options: CollisionQueryOptions = {}): Array<Collider2D> {
    this.sync();
    const mask = options.mask ?? ALL_LAYERS;
    const includeTriggers = options.includeTriggers ?? false;
    const exclude = options.exclude;
    const bounds = shapeBounds(shape);
    const candidates = this.#spatialHash.query(bounds);
    const hits: Array<Collider2D> = [];

    for (const entry of candidates) {
      const { node } = entry;
      if (exclude?.has(node)) {
        continue;
      }
      if (!includeTriggers && node.isTrigger) {
        continue;
      }
      if (!node.matchesMask(mask)) {
        continue;
      }
      if (!aabbIntersects(bounds, entry.bounds)) {
        continue;
      }
      if (computeOverlap(shape, entry.shape)) {
        hits.push(node);
      }
    }
    return hits;
  }

  queryTriggers(shape: CollisionShape, options: Omit<CollisionQueryOptions, 'includeTriggers'> = {}): Array<Collider2D> {
    this.sync();
    const mask = options.mask ?? ALL_LAYERS;
    const exclude = options.exclude;
    const bounds = shapeBounds(shape);
    const candidates = this.#spatialHash.query(bounds);
    const hits: Array<Collider2D> = [];

    for (const entry of candidates) {
      const { node } = entry;
      if (!node.isTrigger || exclude?.has(node) || !node.matchesMask(mask)) {
        continue;
      }
      if (!aabbIntersects(bounds, entry.bounds)) {
        continue;
      }
      if (computeOverlap(shape, entry.shape)) {
        hits.push(node);
      }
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

  activeTriggersFor(body: TriggerBody): ReadonlyArray<Collider2D> {
    return this.#triggers.activeTriggersFor(body);
  }

  removeBodyTriggers(body: TriggerBody): void {
    this.#triggers.removeBody(body);
  }

  testOverlap(shape: CollisionShape, options: CollisionQueryOptions = {}): boolean {
    this.sync();
    const bounds = shapeBounds(shape);
    const obstacles = this.#collectSolidObstacles(bounds, options);
    for (const obstacle of obstacles) {
      if (aabbIntersects(bounds, obstacle.bounds) && computeOverlap(shape, obstacle.shape)) {
        return true;
      }
    }
    return false;
  }

  moveAndSlide(shape: CollisionShape, dx: number, dy: number, options: MoveOptions = {}): MoveResult {
    this.sync();
    const maxStep = Math.max(1, options.maxStep ?? DEFAULT_MAX_STEP);
    const solverIterations = Math.max(1, options.solverIterations ?? DEFAULT_SOLVER_ITERATIONS);
    const cornerNudge = Math.max(0, options.cornerNudge ?? 0);

    const hitColliderSet = new Set<Collider2D>();
    let hitTile = false;
    let hitX = false;
    let hitY = false;

    let current = shape;
    let totalX = 0;
    let totalY = 0;

    const distance = Math.hypot(dx, dy);
    const steps = distance > maxStep ? Math.ceil(distance / maxStep) : 1;
    const stepX = dx / steps;
    const stepY = dy / steps;

    for (let step = 0; step < steps; step++) {
      if (Math.abs(stepX) > EPSILON) {
        const attempted = translateShape(current, stepX, 0);
        const res = this.#resolvePosition(attempted, options, solverIterations, hitColliderSet);
        if (res.hitTile) {
          hitTile = true;
        }
        const movedX = stepX + res.pushX;
        const blockedX = res.collided && Math.abs(movedX) < Math.abs(stepX) - EPSILON;
        if (blockedX && cornerNudge > 0 && Math.abs(dy) <= EPSILON) {
          const nudged = this.#tryCornerNudge(current, stepX, 0, cornerNudge, options);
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
        const res = this.#resolvePosition(attempted, options, solverIterations, hitColliderSet);
        if (res.hitTile) {
          hitTile = true;
        }
        const movedY = stepY + res.pushY;
        const blockedY = res.collided && Math.abs(movedY) < Math.abs(stepY) - EPSILON;
        if (blockedY && cornerNudge > 0 && Math.abs(dx) <= EPSILON) {
          const nudged = this.#tryCornerNudge(current, 0, stepY, cornerNudge, options);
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

    const triggers = this.queryTriggers(current, options);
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
    this.#root = undefined;
    this.#tileMap = undefined;
  }

  #resolvePosition(
    initial: CollisionShape,
    options: CollisionQueryOptions,
    iterations: number,
    hitColliders: Set<Collider2D>,
  ) {
    let current = initial;
    let pushX = 0;
    let pushY = 0;
    let collided = false;
    let hitTile = false;

    for (let iter = 0; iter < iterations; iter++) {
      const bounds = shapeBounds(current);
      const obstacles = this.#collectSolidObstacles(bounds, options);
      let deepest: { x: number; y: number; depth: number } | undefined;

      for (const obstacle of obstacles) {
        if (!aabbIntersects(bounds, obstacle.bounds)) {
          continue;
        }
        const overlap = computeOverlap(current, obstacle.shape);
        if (!overlap) {
          continue;
        }
        if (obstacle.collider) {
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
    options: CollisionQueryOptions,
  ): { dx: number; dy: number } | undefined {
    const moveAlongX = Math.abs(stepX) > EPSILON;
    const stepMag = moveAlongX ? Math.abs(stepX) : Math.abs(stepY);

    for (let offset = 1; offset <= maxNudge; offset++) {
      const posTest = moveAlongX
        ? translateShape(current, stepX, offset)
        : translateShape(current, offset, stepY);
      const negTest = moveAlongX
        ? translateShape(current, stepX, -offset)
        : translateShape(current, -offset, stepY);

      const posClear = !this.testOverlap(posTest, options);
      const negClear = !this.testOverlap(negTest, options);

      if (posClear && !negClear) {
        const nudge = Math.min(offset, stepMag);
        return moveAlongX ? { dx: 0, dy: nudge } : { dx: nudge, dy: 0 };
      }
      if (negClear && !posClear) {
        const nudge = Math.min(offset, stepMag);
        return moveAlongX ? { dx: 0, dy: -nudge } : { dx: -nudge, dy: 0 };
      }
    }
    return undefined;
  }

  #collectSolidObstacles(bounds: AABB, options: CollisionQueryOptions): Array<ResolvedObstacle> {
    const mask = options.mask ?? ALL_LAYERS;
    const includeTiles = options.includeTiles ?? true;
    const exclude = options.exclude;
    const searchBounds = expandAabb(bounds, 1);
    const obstacles: Array<ResolvedObstacle> = [];

    for (const entry of this.#spatialHash.query(searchBounds)) {
      const { node } = entry;
      if (node.isTrigger || exclude?.has(node) || !node.matchesMask(mask)) {
        continue;
      }
      obstacles.push({
        shape: entry.shape,
        bounds: entry.bounds,
        collider: node,
        isTile: false,
      });
    }

    const tileMap = this.#tileMap ?? this.#tileMapProvider?.();
    if (includeTiles && tileMap) {
      for (const rect of collectTileObstacles(tileMap, searchBounds)) {
        obstacles.push({
          shape: rect,
          bounds: shapeBounds(rect),
          isTile: true,
        });
      }
    }

    if (options.extraObstacles) {
      for (const extra of options.extraObstacles) {
        obstacles.push({
          shape: extra,
          bounds: shapeBounds(extra),
          isTile: false,
        });
      }
    }

    return obstacles;
  }

  #invalidateTree = (): void => {
    this.#treeChanged = true;
  };

  #visit(node: Node, removed: Map<Node, NodeBinding>, parent?: SpatialTransform): void {
    removed.delete(node);
    const binding = this.#bindings.get(node) ?? this.#bind(node);
    // oxlint-disable-next-line @nkzw/no-instanceof -- Logical Node groups pass through the nearest spatial ancestor.
    if (!(node instanceof Node2D)) {
      for (const child of node.children) {
        this.#visit(child, removed, parent);
      }
      return;
    }

    // oxlint-disable-next-line @nkzw/no-instanceof -- Only Collider2D nodes are indexed into the spatial hash.
    const isCollider = node instanceof Collider2D;
    const existingTransform = binding.transform;
    const colliderEntry: ColliderEntry | undefined =
      existingTransform?.collider ??
      (isCollider
        ? {
            node,
            shape: node.getWorldShape(0, 0),
            bounds: node.getWorldBounds(0, 0),
            indexed: false,
          }
        : undefined);

    const transform: SpatialTransform = existingTransform ?? {
      node,
      collider: colliderEntry,
      index: 0,
      subtreeEnd: 0,
      worldX: 0,
      worldY: 0,
      worldVisible: true,
      dirty: true,
    };

    transform.parent = parent;
    transform.index = this.#transforms.length;
    transform.dirty = true;
    this.#transforms.push(transform);

    for (const child of node.children) {
      this.#visit(child, removed, transform);
    }

    transform.subtreeEnd = this.#transforms.length;
    if (!transform.collider && transform.subtreeEnd === transform.index + 1) {
      this.#transforms.pop();
      transform.disconnect?.();
      binding.transform = undefined;
      return;
    }

    binding.transform = transform;
    transform.disconnect ??= node.propertyChanged.connect((property) => {
      if (COLLIDER_PROPS.has(property)) {
        transform.dirty = true;
        this.#firstDirty = Math.min(this.#firstDirty, transform.index);
        this.#dirtyEnd = Math.max(this.#dirtyEnd, transform.subtreeEnd);
      }
    });
  }

  #bind(node: Node): NodeBinding {
    const binding: NodeBinding = {
      disconnectAdded: node.childAdded.connect(this.#invalidateTree),
      disconnectRemoved: node.childRemoved.connect(this.#invalidateTree),
    };
    this.#bindings.set(node, binding);
    return binding;
  }

  #syncTransforms(): void {
    const start = this.#firstDirty;
    const end = this.#dirtyEnd;
    if (start >= end) {
      return;
    }
    this.#firstDirty = Infinity;
    this.#dirtyEnd = 0;

    let changedEnd = 0;
    for (let i = start; i < end; i++) {
      const transform = this.#transforms[i];
      if (transform.dirty) {
        changedEnd = Math.max(changedEnd, transform.subtreeEnd);
        transform.dirty = false;
      }
      if (i >= changedEnd) {
        continue;
      }
      const { node, parent, collider } = transform;
      transform.worldX = (parent?.worldX ?? 0) + node.x;
      transform.worldY = (parent?.worldY ?? 0) + node.y;
      transform.worldVisible = (parent?.worldVisible ?? true) && node.visible;

      if (!collider) {
        continue;
      }
      if (!transform.worldVisible || collider.node.disabled) {
        if (collider.indexed) {
          this.#spatialHash.remove(collider);
          collider.indexed = false;
        }
        continue;
      }

      const nextShape = collider.node.getWorldShape(transform.worldX, transform.worldY);
      const nextBounds = shapeBounds(nextShape);
      collider.shape = nextShape;
      collider.bounds = nextBounds;
      if (collider.indexed) {
        this.#spatialHash.update(collider, nextBounds);
      } else {
        this.#spatialHash.insert(collider, nextBounds);
        collider.indexed = true;
      }
    }
  }

  #release(nodes: Map<Node, NodeBinding>): void {
    for (const [node, binding] of nodes) {
      this.#bindings.delete(node);
      binding.disconnectAdded();
      binding.disconnectRemoved();
      binding.transform?.disconnect?.();
      const collider = binding.transform?.collider;
      if (collider?.indexed) {
        this.#spatialHash.remove(collider);
        collider.indexed = false;
      }
    }
  }

  #unmount(): void {
    this.#release(this.#bindings);
    this.#transforms.length = 0;
    this.#spatialHash.clear();
    this.#triggers.clear();
    this.#firstDirty = Infinity;
    this.#dirtyEnd = 0;
    this.#treeChanged = false;
  }
}
