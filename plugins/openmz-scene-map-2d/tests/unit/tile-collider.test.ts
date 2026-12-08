import { Game_SceneCore } from '@openmz/plugin-scene-core';
import { describe, expect, it, vi } from 'vitest';
import { createCircleShape, isConvexPolygon } from '../../src/geometry/shapes.ts';
import { SolidBody2D } from '../../src/node/collision-object.ts';
import {
  CapsuleShape2D,
  CircleShape2D,
  PolygonShape2D,
  PolylineShape2D,
  RectShape2D,
} from '../../src/node/shape-nodes.ts';
import { TileCollider2D } from '../../src/node/tile-collider.ts';
import {
  autotileShapeCount,
  buildAutotileEdgeShape,
  buildAutotileEdgeShapes,
  decodeAutotileExposedEdges,
  resolveAutotileTableKind,
} from '../../src/tile/autotile.ts';
import { collectTileObstacles } from '../../src/tile/passability.ts';
import { TileCollisionRegistry } from '../../src/tile/registry.ts';
import type { TilePassabilityMap } from '../../src/tile/registry.ts';
import { parseTileSelectors } from '../../src/tile/selector.ts';
import { TileYSortRegistry } from '../../src/tile/ysort.ts';
import { MapCollisionWorld } from '../../src/world/world.ts';

function createSceneCore(): Game_SceneCore {
  const scene = new Game_SceneCore();
  scene.register(SolidBody2D);
  scene.register(RectShape2D);
  scene.register(CircleShape2D);
  scene.register(CapsuleShape2D);
  scene.register(PolygonShape2D);
  scene.register(PolylineShape2D);
  scene.register(TileCollider2D);
  return scene;
}

function createLayeredTileMap(options: {
  width: number;
  height: number;
  tileSize?: number;
  tilesetNames: ReadonlyArray<string>;
  tileLayers: Record<string, ReadonlyArray<number>>;
  flags: Record<number, number>;
}): TilePassabilityMap {
  const tileSize = options.tileSize ?? 48;
  const flagsArray: Array<number> = [];
  for (const [id, flag] of Object.entries(options.flags)) {
    flagsArray[Number(id)] = flag;
  }

  const checkPassage = (x: number, y: number, bit: number): boolean => {
    const tiles = options.tileLayers[`${x},${y}`] ?? [0];
    for (const tileId of tiles) {
      const flag = flagsArray[tileId] ?? 0;
      if ((flag & 0x10) !== 0) {
        continue;
      }
      if ((flag & bit) === 0) {
        return true;
      }
      if ((flag & bit) === bit) {
        return false;
      }
    }
    return false;
  };

  return {
    tileWidth: () => tileSize,
    tileHeight: () => tileSize,
    width: () => options.width,
    height: () => options.height,
    isValid: (x, y) => x >= 0 && y >= 0 && x < options.width && y < options.height,
    isPassable: (x, y, d) => checkPassage(x, y, (1 << (d / 2 - 1)) & 0x0f),
    tileset: () => ({ tilesetNames: options.tilesetNames }),
    tilesetFlags: () => flagsArray,
    allTiles: (x, y) => options.tileLayers[`${x},${y}`] ?? [0],
  };
}

describe('parseTileSelectors', () => {
  it('parses single coords, normalized rect ranges, mixed lists, direct indices, and autotile shapes', () => {
    expect(parseTileSelectors('2,3')).toEqual([{ localIndex: 26 }]);
    expect(parseTileSelectors('5,3..2,3')).toEqual([
      { localIndex: 26 },
      { localIndex: 27 },
      { localIndex: 28 },
      { localIndex: 29 },
    ]);
    expect(parseTileSelectors('0,0; 2,3..3,3 0,0')).toEqual([
      { localIndex: 0 },
      { localIndex: 26 },
      { localIndex: 27 },
    ]);
    expect(parseTileSelectors('#26..28')).toEqual([{ localIndex: 26 }, { localIndex: 27 }, { localIndex: 28 }]);
    expect(parseTileSelectors('0,1#46; 0,1#47 0,1#16..18')).toEqual([{ localIndex: 8, shapes: [16, 17, 18, 46, 47] }]);
  });

  it('throws on invalid syntax or out-of-bounds columns/shapes', () => {
    expect(() => parseTileSelectors('8,0')).toThrow(RangeError);
    expect(() => parseTileSelectors('0,0#48')).toThrow(RangeError);
    expect(() => parseTileSelectors('bad-token')).toThrow(SyntaxError);
  });
});

describe('autotile edge decoding & shape generation', () => {
  it('identifies MZ autotile table kinds across A1-A4 slots', () => {
    expect(resolveAutotileTableKind(0, 0)).toBe('floor');
    expect(resolveAutotileTableKind(0, 5)).toBe('waterfall');
    expect(resolveAutotileTableKind(1, 3)).toBe('floor');
    expect(resolveAutotileTableKind(2, 1)).toBe('wall');
    expect(resolveAutotileTableKind(3, 0)).toBe('floor'); // A4 row 0 (top)
    expect(resolveAutotileTableKind(3, 8)).toBe('wall'); // A4 row 1 (wall)
    expect(autotileShapeCount('floor')).toBe(48);
    expect(autotileShapeCount('wall')).toBe(16);
    expect(autotileShapeCount('waterfall')).toBe(4);
  });

  it('insets only exposed edges and chamfers exposed outer corners into a convex polygon', () => {
    const config = {
      insetTop: 10,
      insetBottom: 6,
      insetLeft: 8,
      insetRight: 8,
      cornerCut: 6,
      layer: 2,
      mask: 1,
    };

    // Interior floor tile (shape 0): no exposed edges -> full 48x48 rect
    const interior = buildAutotileEdgeShape(48, 48, decodeAutotileExposedEdges('floor', 0), config);
    expect(interior).toEqual({ kind: 'rect', minX: 0, minY: 0, maxX: 48, maxY: 48 });

    // Top-left outer corner (shape 34): top & left exposed -> chamfered 5-vertex convex polygon
    const corner = buildAutotileEdgeShape(48, 48, decodeAutotileExposedEdges('floor', 34), config);
    expect(corner?.kind).toBe('polygon');
    if (corner?.kind === 'polygon') {
      expect(corner.vertices).toHaveLength(5);
      expect(isConvexPolygon(corner.vertices)).toBe(true);
      expect(corner.vertices[0]).toEqual({ x: 8, y: 16 });
      expect(corner.vertices[1]).toEqual({ x: 14, y: 10 });
      expect(corner.vertices[2]).toEqual({ x: 48, y: 10 });
      expect(corner.vertices[3]).toEqual({ x: 48, y: 48 });
      expect(corner.vertices[4]).toEqual({ x: 8, y: 48 });
    }

    // Isolated waterfall (shape 3): left & right exposed, top & bottom flush
    const wf = buildAutotileEdgeShape(48, 48, decodeAutotileExposedEdges('waterfall', 3), config);
    expect(wf).toEqual({ kind: 'rect', minX: 8, minY: 0, maxX: 40, maxY: 48 });
  });

  it('builds clean L/T/+ arm rects in cross style without blocking inner corner pockets', () => {
    const fenceConfig = {
      style: 'cross' as const,
      insetTop: 24,
      insetBottom: 8,
      insetLeft: 14,
      insetRight: 14,
      cornerCut: 0,
      layer: 1,
      mask: 1,
    };

    // Shape 38: right & bottom exposed (connected left + top -> L-corner)
    const lCorner = buildAutotileEdgeShapes(48, 48, decodeAutotileExposedEdges('floor', 38), fenceConfig);
    expect(lCorner).toEqual([
      { kind: 'rect', minX: 0, minY: 24, maxX: 34, maxY: 40 },
      { kind: 'rect', minX: 14, minY: 0, maxX: 34, maxY: 40 },
    ]);

    // Shape 33: top & bottom exposed (straight horizontal bar)
    const horiz = buildAutotileEdgeShapes(48, 48, decodeAutotileExposedEdges('floor', 33), fenceConfig);
    expect(horiz).toEqual([{ kind: 'rect', minX: 0, minY: 24, maxX: 48, maxY: 40 }]);

    // Shape 32: left & right exposed (straight vertical bar)
    const vert = buildAutotileEdgeShapes(48, 48, decodeAutotileExposedEdges('floor', 32), fenceConfig);
    expect(vert).toEqual([{ kind: 'rect', minX: 14, minY: 0, maxX: 34, maxY: 48 }]);
  });
});

describe('TileCollisionRegistry & multi-layer tile collisions', () => {
  it('reuses a tileset image resource across different slots (B vs C) without changing the JSON', async () => {
    const scene = createSceneCore();
    const loadSpy = vi.spyOn(scene, 'loadScene');

    scene.registerScene('res://data/tilesets/Outside_B.json', {
      type: 'Node',
      id: 'Outside_B',
      props: {},
      children: [
        {
          type: 'TileCollider2D',
          id: 'half-fence',
          props: { tiles: '2,3', mode: 'replace' },
          children: [
            {
              type: 'SolidBody2D',
              id: 'body',
              props: { layer: 2, mask: 1 },
              children: [
                {
                  type: 'RectShape2D',
                  id: 'rect',
                  props: { x: 24, y: 48, width: 48, height: 24, anchorX: 0.5, anchorY: 1 },
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    });

    const registry = new TileCollisionRegistry(
      [{ image: 'Outside_B', resource: 'res://data/tilesets/Outside_B.json' }],
      () => scene,
    );

    // Mounted in slot B (index 5 -> baseId 0 -> localIndex 26 => tileId 26)
    const mapInSlotB = createLayeredTileMap({
      width: 4,
      height: 4,
      tilesetNames: ['', '', '', '', '', 'Outside_B', '', '', ''],
      tileLayers: { '1,1': [26, 0] },
      flags: { 0: 0, 26: 0x0f },
    });

    await registry.prepareForTileMap(mapInSlotB);
    expect(registry.isReady(mapInSlotB)).toBe(true);
    expect(loadSpy).toHaveBeenCalledTimes(1);

    const rulesB = registry.getCompiledRules(mapInSlotB);
    const obsB = collectTileObstacles(
      mapInSlotB,
      { minX: 48, minY: 48, maxX: 96, maxY: 96 },
      undefined,
      undefined,
      rulesB,
    );
    expect(obsB).toHaveLength(1);
    expect(obsB[0].source).toBe('custom');
    expect(obsB[0].layer).toBe(2);
    expect(obsB[0].shape).toEqual({ kind: 'rect', minX: 48, minY: 72, maxX: 96, maxY: 96 });

    // Same image mounted in slot C (index 6 -> baseId 256 -> tileId 282), reusing baked URI cache!
    const mapInSlotC = createLayeredTileMap({
      width: 4,
      height: 4,
      tilesetNames: ['', '', '', '', '', '', 'Outside_B', '', ''],
      tileLayers: { '1,1': [282, 0] },
      flags: { 0: 0, 282: 0x0f },
    });

    await registry.prepareForTileMap(mapInSlotC);
    expect(loadSpy).toHaveBeenCalledTimes(1); // URI cache hit!
    const rulesC = registry.getCompiledRules(mapInSlotC);
    const obsC = collectTileObstacles(
      mapInSlotC,
      { minX: 48, minY: 48, maxX: 96, maxY: 96 },
      undefined,
      undefined,
      rulesC,
    );
    expect(obsC).toHaveLength(1);
    expect(obsC[0].source).toBe('custom');
    expect(obsC[0].shape).toEqual({ kind: 'rect', minX: 48, minY: 72, maxX: 96, maxY: 96 });
  });

  it('supports single-tile prefab mappings, empty replace to clear vanilla blocks, and multi-layer preservation', async () => {
    const scene = createSceneCore();
    scene.registerScene('res://data/prefabs/slope.json', {
      type: 'SolidBody2D',
      id: 'slope',
      props: { layer: 1, mask: 1 },
      children: [
        {
          type: 'PolygonShape2D',
          id: 'poly',
          props: {
            points: [
              { x: 0, y: 48 },
              { x: 48, y: 0 },
              { x: 48, y: 48 },
            ],
          },
          children: [],
        },
      ],
    });
    scene.registerScene('res://data/prefabs/empty.json', {
      type: 'Node',
      id: 'empty',
      props: {},
      children: [],
    });

    const registry = new TileCollisionRegistry(
      [
        { image: 'Outside_B', resource: 'res://data/prefabs/slope.json', tiles: '1,0', mode: 'replace' },
        { image: 'Outside_B', resource: 'res://data/prefabs/empty.json', tiles: '2,0', mode: 'replace' },
      ],
      () => scene,
    );

    // Cell (1,1): top tile 1 (slope, replace) over passable grass 0 -> only slope polygon
    // Cell (2,1): top tile 2 (empty, replace) over impassable wall 3 -> wall 3 below STILL blocks!
    // Cell (3,1): only tile 2 (empty, replace) -> completely passable (no fallback block)
    const map = createLayeredTileMap({
      width: 5,
      height: 3,
      tilesetNames: ['', '', '', '', '', 'Outside_B', '', '', ''],
      tileLayers: {
        '1,1': [1, 0],
        '2,1': [2, 3],
        '3,1': [2],
      },
      flags: { 0: 0, 1: 0x0f, 2: 0x0f, 3: 0x0f },
    });

    await registry.prepareForTileMap(map);
    const rules = registry.getCompiledRules(map);

    const slopeObs = collectTileObstacles(map, { minX: 48, minY: 48, maxX: 96, maxY: 96 }, undefined, undefined, rules);
    expect(slopeObs).toHaveLength(1);
    expect(slopeObs[0].shape.kind).toBe('polygon');

    const wallUnderEmpty = collectTileObstacles(
      map,
      { minX: 96, minY: 48, maxX: 144, maxY: 96 },
      undefined,
      undefined,
      rules,
    );
    expect(wallUnderEmpty).toHaveLength(1);
    expect(wallUnderEmpty[0].source).toBe('passability');

    const clearedCell = collectTileObstacles(
      map,
      { minX: 144, minY: 48, maxX: 192, maxY: 96 },
      undefined,
      undefined,
      rules,
    );
    expect(clearedCell).toHaveLength(0);
  });

  it('supports three-tier autotile rules (edge inset + #shape override) and layer/mask filtering in MapCollisionWorld', async () => {
    const scene = createSceneCore();
    scene.registerScene('res://data/tilesets/Outside_A2.json', {
      type: 'Node',
      id: 'Outside_A2',
      props: {},
      children: [
        {
          type: 'TileCollider2D',
          id: 'water-edge',
          props: {
            tiles: '0,0',
            mode: 'replace',
            autotileEdge: {
              insetTop: 12,
              insetBottom: 12,
              insetLeft: 12,
              insetRight: 12,
              cornerCut: 0,
              layer: 2,
              mask: 1,
            },
          },
          children: [],
        },
        {
          type: 'TileCollider2D',
          id: 'isolated-post',
          props: { tiles: '0,0#47', mode: 'replace' },
          children: [
            {
              type: 'SolidBody2D',
              id: 'body',
              props: { layer: 2, mask: 1 },
              children: [
                {
                  type: 'CircleShape2D',
                  id: 'circle',
                  props: { x: 24, y: 24, radius: 10, anchorX: 0.5, anchorY: 0.5 },
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    });

    // A2 localIndex 0 -> kind = 16 -> TILE_ID_A1 (2048) + 16 * 48 = 2816
    const tileLeftEdge = 2816 + 16; // shape 16: left exposed -> insetLeft = 12
    const tileIsolated = 2816 + 47; // shape 47: overridden by CircleShape2D

    const map = createLayeredTileMap({
      width: 4,
      height: 4,
      tilesetNames: ['', 'Outside_A2', '', '', '', '', '', '', ''],
      tileLayers: {
        '1,1': [tileLeftEdge],
        '2,1': [tileIsolated],
      },
      flags: { 0: 0, [tileLeftEdge]: 0x0f, [tileIsolated]: 0x0f },
    });

    const registry = new TileCollisionRegistry(
      [{ image: 'Outside_A2', resource: 'res://data/tilesets/Outside_A2.json' }],
      () => scene,
    );
    const world = new MapCollisionWorld({
      tileMapProvider: () => map,
      tileCollisionRegistry: registry,
    });
    await world.prepareTileCollisions();

    // Cell (1,1) has left inset of 12px -> minX = 48 + 12 = 60.
    // A player with mask=3 (layers 1 & 2) stops at x = 60 - radius(8) = 52;
    // a projectile with mask=1 (layer 1 only) passes right through layer 2 water!
    const startCircle = createCircleShape(40, 72, 8);
    const playerMove = world.moveAndSlide(startCircle, 20, 0, { mask: 3, layer: 1 });
    expect(playerMove.hitTile).toBe(true);
    expect(playerMove.x).toBeCloseTo(12, 3); // stops at x = 52 (touching minX = 60)

    const projectileMove = world.moveAndSlide(startCircle, 20, 0, { mask: 1, layer: 1 });
    expect(projectileMove.hitTile).toBe(false);
    expect(projectileMove.x).toBeCloseTo(20, 3);

    // Cell (2,1) uses #47 CircleShape2D override
    const cell2 = world.collectTileObstaclesInBounds({ minX: 96, minY: 48, maxX: 144, maxY: 96 });
    expect(cell2).toHaveLength(1);
    expect(cell2[0].shape).toEqual({ kind: 'circle', cx: 120, cy: 72, radius: 10 });
  });

  it('occludes lower-layer custom collisions when a passable non-star tile (such as a bridge) sits above them', async () => {
    const scene = createSceneCore();
    scene.registerScene('res://data/tilesets/Outside_A1.json', {
      type: 'Node',
      id: 'Outside_A1',
      props: {},
      children: [
        {
          type: 'TileCollider2D',
          id: 'water',
          props: {
            tiles: '0,0',
            mode: 'replace',
            autotileEdge: {
              insetTop: 8,
              insetBottom: 6,
              insetLeft: 8,
              insetRight: 8,
              cornerCut: 0,
              layer: 1,
              mask: 1,
            },
          },
          children: [],
        },
      ],
    });

    const waterTile = 2048 + 32; // A1 water (kind 0, shape 32)
    const bridgeTile = 10; // B passable bridge (flag 0x00, non-star)
    const starDecorTile = 11; // B star tile (flag 0x10)

    const map = createLayeredTileMap({
      width: 4,
      height: 2,
      tilesetNames: ['Outside_A1', '', '', '', '', 'Outside_B', '', '', ''],
      tileLayers: {
        '0,0': [0, bridgeTile, 0, waterTile], // passable bridge over water -> walkable!
        '1,0': [0, starDecorTile, 0, waterTile], // star decor over water -> water still blocks!
        '2,0': [0, 0, 0, waterTile], // open water -> water blocks!
      },
      flags: { 0: 0x10, [waterTile]: 0x8_0f, [bridgeTile]: 0x6_00, [starDecorTile]: 0x6_10 },
    });

    const registry = new TileCollisionRegistry(
      [{ image: 'Outside_A1', resource: 'res://data/tilesets/Outside_A1.json' }],
      () => scene,
    );
    await registry.prepareForTileMap(map);
    const rules = registry.getCompiledRules(map);

    const bridgeCell = collectTileObstacles(map, { minX: 0, minY: 0, maxX: 48, maxY: 48 }, undefined, undefined, rules);
    expect(bridgeCell).toHaveLength(0);

    const starOverWater = collectTileObstacles(
      map,
      { minX: 48, minY: 0, maxX: 96, maxY: 48 },
      undefined,
      undefined,
      rules,
    );
    expect(starOverWater).toHaveLength(1);
    expect(starOverWater[0].source).toBe('custom');

    const waterCell = collectTileObstacles(
      map,
      { minX: 96, minY: 0, maxX: 144, maxY: 48 },
      undefined,
      undefined,
      rules,
    );
    expect(waterCell).toHaveLength(1);
    expect(waterCell[0].source).toBe('custom');
  });

  it('preserves vanilla passability and earlier custom shapes for ySort-only TileCollider2D declarations', async () => {
    const scene = createSceneCore();
    const tileYSort = new TileYSortRegistry();
    scene.registerScene('res://data/tilesets/Outside_B_ysort.json', {
      type: 'Node',
      id: 'Outside_B',
      props: {},
      children: [
        {
          type: 'TileCollider2D',
          id: 'pillar-base-shape',
          props: { tiles: '1,0', mode: 'replace' },
          children: [
            {
              type: 'SolidBody2D',
              id: 'body',
              props: { layer: 1, mask: 1 },
              children: [
                {
                  type: 'RectShape2D',
                  id: 'rect',
                  props: { x: 24, y: 48, width: 24, height: 16, anchorX: 0.5, anchorY: 1 },
                  children: [],
                },
              ],
            },
          ],
        },
        {
          type: 'TileCollider2D',
          id: 'pillar-ysort-only',
          props: { tiles: '1,0; 2,0', ySort: true, sortOffsetY: 6, sortRowOffset: 0 },
          children: [],
        },
      ],
    });

    const registry = new TileCollisionRegistry(
      [{ image: 'Outside_B', resource: 'res://data/tilesets/Outside_B_ysort.json' }],
      () => scene,
      () => tileYSort,
    );

    // Tile 1 has custom shape + subsequent ySort-only rule; tile 2 has only ySort-only rule over vanilla impassable tile.
    const map = createLayeredTileMap({
      width: 4,
      height: 2,
      tilesetNames: ['', '', '', '', '', 'Outside_B', '', '', ''],
      tileLayers: {
        '0,0': [1, 0],
        '1,0': [2, 0],
      },
      flags: { 0: 0, 1: 0x0f, 2: 0x0f },
    });

    await registry.prepareForTileMap(map);
    const rules = registry.getCompiledRules(map);
    const ySortRules = tileYSort.getCompiledRules(['', '', '', '', '', 'Outside_B', '', '', '']);
    expect(ySortRules).toBeDefined();
    expect(tileYSort.lookup(ySortRules!, 1)).toEqual({ sortOffsetY: 6, sortRowOffset: 0 });
    expect(tileYSort.lookup(ySortRules!, 2)).toEqual({ sortOffsetY: 6, sortRowOffset: 0 });

    // Tile 1 keeps its earlier custom shape instead of being cleared by the ySort-only entry.
    const tile1Obs = collectTileObstacles(map, { minX: 0, minY: 0, maxX: 48, maxY: 48 }, undefined, undefined, rules);
    expect(tile1Obs).toHaveLength(1);
    expect(tile1Obs[0].source).toBe('custom');
    expect(tile1Obs[0].shape).toEqual({ kind: 'rect', minX: 12, minY: 32, maxX: 36, maxY: 48 });

    // Tile 2 preserves its vanilla impassable block instead of becoming walkable.
    const tile2Obs = collectTileObstacles(map, { minX: 48, minY: 0, maxX: 96, maxY: 48 }, undefined, undefined, rules);
    expect(tile2Obs).toHaveLength(1);
    expect(tile2Obs[0].source).toBe('passability');
  });
});
