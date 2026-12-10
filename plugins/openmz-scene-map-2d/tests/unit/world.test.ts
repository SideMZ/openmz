import { Node, Node2D } from '@openmz/plugin-scene-core';
import { describe, expect, it, vi } from 'vitest';
import { SolidBody2D, TriggerArea2D } from '../../src/node/collision-object.ts';
import {
  CapsuleShape2D,
  CircleShape2D,
  PolygonShape2D,
  PolylineShape2D,
  RectShape2D,
} from '../../src/node/shape-nodes.ts';
import { createCircleShape, createRectShape } from '../../src/geometry/shapes.ts';
import { SpatialHash } from '../../src/world/spatial-hash.ts';
import { collectTileObstacles } from '../../src/tile/passability.ts';
import type { TilePassabilityMap } from '../../src/tile/registry.ts';
import { MapCollisionWorld } from '../../src/world/world.ts';

function createMockTileMap(options: {
  width: number;
  height: number;
  tileSize?: number;
  blockedTiles?: ReadonlyArray<readonly [number, number]>;
  blockedEdges?: ReadonlyArray<{ x: number; y: number; d: number }>;
}): TilePassabilityMap {
  const tileSize = options.tileSize ?? 48;
  const blocked = new Set((options.blockedTiles ?? []).map(([x, y]) => `${x},${y}`));
  const edges = new Set((options.blockedEdges ?? []).map(({ x, y, d }) => `${x},${y},${d}`));
  return {
    tileWidth: () => tileSize,
    tileHeight: () => tileSize,
    width: () => options.width,
    height: () => options.height,
    isValid: (x, y) => x >= 0 && y >= 0 && x < options.width && y < options.height,
    isPassable: (x, y, d) => {
      if (blocked.has(`${x},${y}`)) {
        return false;
      }
      return !edges.has(`${x},${y},${d}`);
    },
  };
}

function makeSolidRect(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  anchorX = 0,
  anchorY = 0,
): SolidBody2D {
  const body = new SolidBody2D(id);
  body.x = x;
  body.y = y;
  const shape = new RectShape2D('shape');
  shape.width = width;
  shape.height = height;
  shape.anchorX = anchorX;
  shape.anchorY = anchorY;
  body.addChild(shape);
  return body;
}

function makeTriggerRect(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  anchorX = 0,
  anchorY = 0,
): TriggerArea2D {
  const area = new TriggerArea2D(id);
  area.x = x;
  area.y = y;
  const shape = new RectShape2D('shape');
  shape.width = width;
  shape.height = height;
  shape.anchorX = anchorX;
  shape.anchorY = anchorY;
  area.addChild(shape);
  return area;
}

describe('SpatialHash', () => {
  it('inserts, updates, deduplicates across cells, and removes entries', () => {
    const hash = new SpatialHash<string>(32);
    hash.insert('wide', { minX: 10, minY: 10, maxX: 80, maxY: 40 });
    hash.insert('far', { minX: 200, minY: 200, maxX: 220, maxY: 220 });

    expect(hash.size).toBe(2);
    expect(hash.query({ minX: 0, minY: 0, maxX: 90, maxY: 50 })).toEqual(['wide']);

    hash.update('wide', { minX: 190, minY: 190, maxX: 210, maxY: 210 });
    expect(hash.query({ minX: 0, minY: 0, maxX: 90, maxY: 50 })).toEqual([]);
    expect(new Set(hash.query({ minX: 185, minY: 185, maxX: 225, maxY: 225 }))).toEqual(new Set(['wide', 'far']));

    hash.remove('wide');
    expect(hash.size).toBe(1);
  });

  it('handles negative coordinates and deduplicates in forEachInBounds', () => {
    const hash = new SpatialHash<string>(32);
    hash.insert('neg', { minX: -50, minY: -50, maxX: -10, maxY: -10 });
    hash.insert('origin', { minX: -4, minY: -4, maxX: 4, maxY: 4 });

    const visited: Array<string> = [];
    hash.forEachInBounds({ minX: -60, minY: -60, maxX: 10, maxY: 10 }, (item) => visited.push(item));
    expect(new Set(visited)).toEqual(new Set(['neg', 'origin']));
    expect(visited).toHaveLength(2);

    // Single-cell fast path.
    const single: Array<string> = [];
    hash.forEachInBounds({ minX: -45, minY: -45, maxX: -40, maxY: -40 }, (item) => single.push(item));
    expect(single).toEqual(['neg']);
  });
});

describe('MapCollisionWorld', () => {
  it('tracks dynamic scene tree additions, parent movement, visibility, and disabled state', () => {
    const root = new Node('map');
    const prop = new Node2D('crate');
    prop.x = 100;
    prop.y = 100;
    const body = makeSolidRect('body', 0, 0, 40, 40, 0.5, 0.5);
    prop.addChild(body);
    root.addChild(prop);

    const world = new MapCollisionWorld();
    world.setRoot(root);
    expect(world.activeColliderCount).toBe(1);

    const probe = createRectShape(90, 90, 110, 110);
    expect(world.queryColliders(probe)).toEqual([body]);

    const shapes = vi.spyOn(RectShape2D.prototype, 'getWorldShapes');
    prop.zIndex++;
    prop.ySort = true;
    prop.renderLayer = 'above';
    world.sync();
    expect(shapes).not.toHaveBeenCalled();
    shapes.mockRestore();

    // Move parent node -> collider world bounds update incrementally.
    prop.x = 300;
    expect(world.queryColliders(probe)).toEqual([]);
    expect(world.queryColliders(createRectShape(290, 90, 310, 110))).toEqual([body]);

    // Hide parent -> removed from spatial index.
    prop.visible = false;
    expect(world.activeColliderCount).toBe(0);
    expect(world.queryColliders(createRectShape(290, 90, 310, 110))).toEqual([]);

    prop.visible = true;
    expect(world.activeColliderCount).toBe(1);

    // Disable SolidBody2D -> all child shapes removed from spatial index.
    body.disabled = true;
    expect(world.activeColliderCount).toBe(0);

    body.disabled = false;
    root.removeChild(prop);
    expect(world.activeColliderCount).toBe(0);
    world.dispose();
  });

  it('filters by layer mask and separates TriggerArea2D from SolidBody2D obstacles', () => {
    const root = new Node2D('root');
    const wall = makeSolidRect('wall', 50, 50, 20, 20, 0.5, 0.5);
    wall.layer = 0b0001;

    const sensor = makeTriggerRect('sensor', 50, 50, 30, 30, 0.5, 0.5);
    sensor.layer = 0b0010;

    root.addChild(wall);
    root.addChild(sensor);

    const world = new MapCollisionWorld();
    world.setRoot(root);

    const probe = createRectShape(45, 45, 55, 55);
    expect(world.queryColliders(probe)).toEqual([wall]);
    expect(world.queryColliders(probe, { mask: 0b0010, includeTriggers: true })).toEqual([sensor]);
    expect(world.queryTriggers(probe)).toEqual([sensor]);
    expect(world.testOverlap(probe, { mask: 0b0010 })).toBe(false);
    expect(world.testOverlap(probe, { mask: 0b0001 })).toBe(true);
    world.dispose();
  });

  it('slides diagonally along SolidBody2D obstacles and detects TriggerArea2D at resting position', () => {
    const root = new Node2D('root');
    const wall = makeSolidRect('wall', 100, 100, 20, 100);
    const trigger = makeTriggerRect('zone', 60, 130, 40, 40);

    root.addChild(wall);
    root.addChild(trigger);

    const world = new MapCollisionWorld();
    world.setRoot(root);

    // Player starts at x=[70..90], y=[110..130], moves (+25, +20):
    // X stops flush at x=80..100 (+10), Y slides full +20 to y=130..150 and enters trigger.
    const player = createRectShape(70, 110, 90, 130);
    const result = world.moveAndSlide(player, 25, 20);

    expect(result.hitX).toBe(true);
    expect(result.hitY).toBe(false);
    expect(result.collided).toBe(true);
    expect(result.x).toBeCloseTo(10, 5);
    expect(result.y).toBeCloseTo(20, 5);
    expect(result.hitColliders).toEqual([wall]);
    expect(result.triggers).toEqual([trigger]);
    world.dispose();
  });

  it('supports composite SolidBody2D with capsule, convex polygon, and polyline shapes', () => {
    const root = new Node2D('root');
    const terrain = new SolidBody2D('terrain');

    const slope = new PolygonShape2D('slope');
    slope.points = [
      { x: 100, y: 100 },
      { x: 160, y: 100 },
      { x: 160, y: 160 },
    ];
    terrain.addChild(slope);

    const fence = new PolylineShape2D('fence');
    fence.points = [
      { x: 0, y: 200 },
      { x: 120, y: 200 },
    ];
    fence.thickness = 4;
    terrain.addChild(fence);

    const table = new CapsuleShape2D('table');
    table.x = 60;
    table.y = 80;
    table.width = 48;
    table.height = 24;
    table.anchorX = 0.5;
    table.anchorY = 0.5;
    terrain.addChild(table);

    root.addChild(terrain);

    const world = new MapCollisionWorld();
    world.setRoot(root);

    expect(world.activeColliderCount).toBe(1);
    expect(world.activeShapeCount).toBe(3);

    // Slide against the polyline fence at y = 200.
    const actor = createCircleShape(60, 184, 10);
    const hitFence = world.moveAndSlide(actor, 0, 30);
    expect(hitFence.hitY).toBe(true);
    expect(hitFence.hitColliders).toEqual([terrain]);
    expect(hitFence.shape.kind === 'circle' ? hitFence.shape.cy : 0).toBeCloseTo(188, 3);

    // Disabling the single parent SolidBody2D disables all 3 child shapes at once.
    terrain.disabled = true;
    expect(world.activeColliderCount).toBe(0);
    expect(world.activeShapeCount).toBe(0);
    world.dispose();
  });

  it('prevents tunneling through thin walls via substepping', () => {
    const root = new Node2D('root');
    root.addChild(makeSolidRect('thin', 60, 0, 4, 100));

    const world = new MapCollisionWorld();
    world.setRoot(root);

    const bullet = createRectShape(20, 40, 30, 50);
    const result = world.moveAndSlide(bullet, 100, 0, { maxStep: 4 });

    expect(result.hitX).toBe(true);
    expect(result.x).toBeCloseTo(30, 5);
    expect(result.shape.kind === 'rect' ? result.shape.maxX : 0).toBeCloseTo(60, 5);
    world.dispose();
  });

  it('supports corner nudging when grazed by a doorway edge', () => {
    const root = new Node2D('root');
    root.addChild(makeSolidRect('doorframe', 100, 0, 20, 50));

    const world = new MapCollisionWorld();
    world.setRoot(root);

    // Player top edge is at y = 47, grazing the bottom of the doorframe (y = 50) by 3px.
    const player = createRectShape(80, 47, 100, 67);
    const result = world.moveAndSlide(player, 4, 0, { cornerNudge: 6 });

    expect(result.y).toBeGreaterThan(0);
    world.dispose();
  });

  it('resolves collisions against blocked tiles, map bounds, and directional tile edges', () => {
    const tileMap = createMockTileMap({
      width: 5,
      height: 5,
      tileSize: 48,
      blockedTiles: [[2, 1]],
      blockedEdges: [{ x: 1, y: 2, d: 2 }],
    });

    const world = new MapCollisionWorld();
    world.setTileMap(tileMap);

    // Tile (2, 1) spans x=[96..144], y=[48..96]. Circle starts to its left and moves right.
    const actor = createCircleShape(80, 72, 12);
    const hitBlocked = world.moveAndSlide(actor, 30, 0);
    expect(hitBlocked.hitX).toBe(true);
    expect(hitBlocked.hitTile).toBe(true);
    expect(hitBlocked.shape.kind === 'circle' ? hitBlocked.shape.cx : 0).toBeCloseTo(84, 4);

    // Moving past the left map boundary (x < 0) is blocked.
    const leftEdge = createCircleShape(14, 72, 12);
    const hitBoundary = world.moveAndSlide(leftEdge, -10, 0);
    expect(hitBoundary.hitX).toBe(true);
    expect(hitBoundary.hitTile).toBe(true);
    expect(hitBoundary.shape.kind === 'circle' ? hitBoundary.shape.cx : 0).toBeCloseTo(12, 4);

    // Directional blocked bottom edge of tile (1, 2) at y = 144 blocks moving down.
    const ledgeActor = createRectShape(60, 120, 80, 140);
    const hitLedge = world.moveAndSlide(ledgeActor, 0, 20);
    expect(hitLedge.hitY).toBe(true);
    expect(hitLedge.hitTile).toBe(true);
    expect(hitLedge.shape.kind === 'rect' ? hitLedge.shape.maxY : 0).toBeLessThanOrEqual(144);

    world.dispose();
  });

  it('tracks root switches lazily via rootProvider', () => {
    const mapA = new Node2D('mapA');
    mapA.addChild(makeSolidRect('boxA', 20, 20, 32, 24));

    const mapB = new Node2D('mapB');
    let currentRoot: Node | undefined = mapA;
    const world = new MapCollisionWorld({ rootProvider: () => currentRoot });

    expect(world.activeColliderCount).toBe(1);
    currentRoot = mapB;
    expect(world.activeColliderCount).toBe(0);
    world.dispose();
  });

  it('honors CollisionObject2D.mask against query layer', () => {
    const root = new Node2D('root');
    const playerOnly = makeSolidRect('playerOnly', 50, 50, 20, 20, 0.5, 0.5);
    playerOnly.layer = 0b0001;
    playerOnly.mask = 0b0010;
    root.addChild(playerOnly);

    const world = new MapCollisionWorld();
    world.setRoot(root);

    const probe = createRectShape(45, 45, 55, 55);
    expect(world.queryColliders(probe, { mask: 0b0001, layer: 0b0010 })).toEqual([playerOnly]);
    expect(world.queryColliders(probe, { mask: 0b0001, layer: 0b0100 })).toEqual([]);
    expect(world.testOverlap(probe, { mask: 0b0001, layer: 0b0100 })).toBe(false);
    world.dispose();
  });

  it('deduplicates shared directional blocked edges between adjacent passable tiles', () => {
    const tileMap = createMockTileMap({
      width: 4,
      height: 4,
      tileSize: 48,
      blockedEdges: [
        { x: 1, y: 1, d: 6 },
        { x: 2, y: 1, d: 4 },
      ],
    });
    const obstacles = collectTileObstacles(tileMap, { minX: 48, minY: 48, maxX: 144, maxY: 96 });
    expect(obstacles).toHaveLength(1);
  });

  it('wraps SolidBody2D obstacles and TriggerArea2D sensors across looping map seams', () => {
    const tileMap: TilePassabilityMap = {
      ...createMockTileMap({ width: 10, height: 10, tileSize: 48 }),
      isLoopHorizontal: () => true,
      isLoopVertical: () => false,
    };
    const root = new Node2D('root');
    const wall = makeSolidRect('seamWall', 4, 100, 16, 48);
    const zone = makeTriggerRect('seamZone', 0, 200, 20, 48);

    root.addChild(wall);
    root.addChild(zone);

    const world = new MapCollisionWorld();
    world.setTileMap(tileMap);
    world.setRoot(root);

    // Map width is 480px. Actor near right edge (x = 472) moves right across seam into wall at x = [4..20].
    const mover = createCircleShape(472, 124, 10);
    const res = world.moveAndSlide(mover, 20, 0);
    expect(res.hitX).toBe(true);
    expect(res.hitColliders).toEqual([wall]);

    // Trigger query near right seam (x = 475, radius = 10 -> extends to 485 = 5px wrapped) hits zone at [0..20].
    expect(world.queryTriggers(createCircleShape(475, 224, 10))).toEqual([zone]);
    world.dispose();
  });

  it('does not clip into an adjacent wall during corner nudge', () => {
    const root = new Node2D('root');
    root.addChild(makeSolidRect('doorframe', 100, 0, 20, 50));
    root.addChild(makeSolidRect('floorWall', 70, 68, 25, 20));

    const world = new MapCollisionWorld();
    world.setRoot(root);

    // Player is at y=[45..67], grazing doorframe by 5px (> stepX=2). Floor wall at y=68 blocks +2 nudge.
    const player = createRectShape(80, 45, 100, 67);
    const result = world.moveAndSlide(player, 2, 0, { cornerNudge: 6 });
    expect(world.testOverlap(result.shape)).toBe(false);
    world.dispose();
  });

  it('detects thin walls and open paths via lightweight canSweep', () => {
    const root = new Node2D('root');
    root.addChild(makeSolidRect('thin', 60, 0, 4, 100));

    const world = new MapCollisionWorld();
    world.setRoot(root);

    const actor = createRectShape(20, 40, 30, 50);
    expect(world.canSweep(actor, 25, 0, { maxStep: 4 })).toBe(true);
    expect(world.canSweep(actor, 80, 0, { maxStep: 4 })).toBe(false);
    world.dispose();
  });

  it('casts rays against SolidBody2D, TriggerArea2D, and blocked tiles returning the closest hit', () => {
    const tileMap = createMockTileMap({
      width: 10,
      height: 5,
      tileSize: 48,
      blockedTiles: [[4, 1]],
    });
    const root = new Node2D('root');
    const trigger = makeTriggerRect('sensor', 80, 50, 20, 40);

    const pillar = new SolidBody2D('pillar');
    pillar.x = 140;
    pillar.y = 72;
    const pillarShape = new CircleShape2D('circle');
    pillarShape.radius = 12;
    pillarShape.anchorX = 0.5;
    pillarShape.anchorY = 0.5;
    pillar.addChild(pillarShape);

    root.addChild(trigger);
    root.addChild(pillar);

    const world = new MapCollisionWorld();
    world.setTileMap(tileMap);
    world.setRoot(root);

    // Default ray ignores triggers and hits the closer pillar before the blocked tile at x=192.
    const hitSolid = world.raycast(20, 72, 1, 0, 300);
    expect(hitSolid?.collider).toBe(pillar);
    expect(hitSolid?.shapeNode).toBe(pillarShape);
    expect(hitSolid?.isTile).toBe(false);
    expect(hitSolid?.distance).toBeCloseTo(108, 4);

    // With includeTriggers, the closer trigger at x=80 is hit first.
    const hitTrigger = world.raycast(20, 72, 1, 0, 300, { includeTriggers: true });
    expect(hitTrigger?.collider).toBe(trigger);
    expect(hitTrigger?.distance).toBeCloseTo(60, 4);

    // Excluding the pillar hits the blocked tile (4, 1) at x=192.
    const hitTile = world.raycast(20, 72, 1, 0, 300, { exclude: new Set([pillar]) });
    expect(hitTile?.isTile).toBe(true);
    expect(hitTile?.collider).toBeUndefined();
    expect(hitTile?.distance).toBeCloseTo(172, 4);
    world.dispose();
  });

  it('caches tile passability lookups and refreshes on invalidateTileCache or tileset change', () => {
    let tilesetId = 1;
    let blocked = false;
    const isPassable = vi.fn((x: number, y: number) => !(blocked && x === 2 && y === 1));
    const tileMap: TilePassabilityMap = {
      tileWidth: () => 48,
      tileHeight: () => 48,
      width: () => 5,
      height: () => 5,
      isValid: (x, y) => x >= 0 && y >= 0 && x < 5 && y < 5,
      isPassable,
      mapId: () => 1,
      tilesetId: () => tilesetId,
    };

    const world = new MapCollisionWorld();
    world.setTileMap(tileMap);

    const probe = createCircleShape(120, 72, 10);
    expect(world.testOverlap(probe)).toBe(false);
    const firstCount = isPassable.mock.calls.length;
    expect(firstCount).toBeGreaterThan(0);

    // Second query on the same region hits the cache without calling isPassable again.
    expect(world.testOverlap(probe)).toBe(false);
    expect(isPassable.mock.calls.length).toBe(firstCount);

    // Manual invalidation picks up mutated passability.
    blocked = true;
    world.invalidateTileCache();
    expect(world.testOverlap(probe)).toBe(true);

    // Tileset ID change auto-invalidates cache.
    blocked = false;
    tilesetId = 2;
    expect(world.testOverlap(probe)).toBe(false);
    world.dispose();
  });
});
