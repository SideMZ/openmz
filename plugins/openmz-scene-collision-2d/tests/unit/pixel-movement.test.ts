import { Node2D } from '@openmz/plugin-scene-core';
import { describe, expect, it, vi } from 'vitest';
import { SolidBody2D } from '../../src/collision/collision-object.ts';
import { RectShape2D } from '../../src/collision/shape-nodes.ts';
import {
  characterFootPosition,
  defaultCharacterHitbox,
  direction8ToVector,
  footPositionToRealTile,
  getCharacterCollisionShape,
  vectorToFacingDirection,
} from '../../src/movement/character-hitbox.ts';
import { stepCharacterPixelMove } from '../../src/movement/pixel-step.ts';
import type { PixelMapMetrics, PixelMovableCharacter } from '../../src/movement/pixel-step.ts';
import { createRectShape } from '../../src/collision/shapes.ts';
import type { TilePassabilityMap } from '../../src/collision/tile-collider.ts';
import { MapCollisionWorld } from '../../src/collision/world.ts';

function createMockCharacter(
  x = 2,
  y = 2,
  direction: RMMZ.Direction = 2,
): PixelMovableCharacter & {
  through: boolean;
  debugThrough: boolean;
  movementSuccess: boolean;
  stopResetCount: number;
  bushRefreshCount: number;
} {
  return {
    _x: x,
    _y: y,
    _realX: x,
    _realY: y,
    _direction: direction,
    _pixelMoving: false,
    _pixelStepAccum: 0,
    through: false,
    debugThrough: false,
    movementSuccess: true,
    stopResetCount: 0,
    bushRefreshCount: 0,
    isThrough() {
      return this.through;
    },
    isDebugThrough() {
      return this.debugThrough;
    },
    setDirection(d) {
      if (d) {
        this._direction = d;
      }
    },
    setMovementSuccess(success) {
      this.movementSuccess = success;
    },
    resetStopCount() {
      this.stopResetCount++;
    },
    refreshBushDepth() {
      this.bushRefreshCount++;
    },
  };
}

function createOpenMap(width = 10, height = 10, tileSize = 48): TilePassabilityMap & PixelMapMetrics {
  return {
    tileWidth: () => tileSize,
    tileHeight: () => tileSize,
    width: () => width,
    height: () => height,
    isValid: (x, y) => x >= 0 && y >= 0 && x < width && y < height,
    isPassable: () => true,
    roundX: (x) => x,
    roundY: (y) => y,
  };
}

describe('character-hitbox', () => {
  it('converts 8-way numpad directions to normalized vectors', () => {
    expect(direction8ToVector(0)).toEqual({ x: 0, y: 0 });
    expect(direction8ToVector(6)).toEqual({ x: 1, y: 0 });
    expect(direction8ToVector(8)).toEqual({ x: 0, y: -1 });

    const diag = direction8ToVector(9);
    expect(Math.hypot(diag.x, diag.y)).toBeCloseTo(1, 6);
    expect(diag.x).toBeGreaterThan(0);
    expect(diag.y).toBeLessThan(0);

    const unnormalized = direction8ToVector(1, false);
    expect(unnormalized).toEqual({ x: -1, y: 1 });
  });

  it('chooses facing direction stably during diagonal movement', () => {
    expect(vectorToFacingDirection(3, 0, 2)).toBe(6);
    expect(vectorToFacingDirection(0, -4, 6)).toBe(8);
    // Keep facing right when transitioning to up-right.
    expect(vectorToFacingDirection(3, -3, 6)).toBe(6);
    // Keep facing up when transitioning to up-right.
    expect(vectorToFacingDirection(3, -3, 8)).toBe(8);
    // Switch to dominant axis when facing opposite directions.
    expect(vectorToFacingDirection(4, -2, 4)).toBe(6);
  });

  it('aligns character foot position and hitbox with MapRenderer bottom-center coordinates', () => {
    const foot = characterFootPosition(2, 3, 48, 48);
    expect(foot).toEqual({ x: 120, y: 192 });
    expect(footPositionToRealTile(foot.x, foot.y, 48, 48)).toEqual({ x: 2, y: 3 });

    const circle = getCharacterCollisionShape(2, 3, 48, 48, defaultCharacterHitbox);
    expect(circle).toEqual({ kind: 'circle', cx: 120, cy: 180, radius: 12 });

    const rect = getCharacterCollisionShape(2, 3, 48, 48, {
      ...defaultCharacterHitbox,
      shape: 'rect',
      width: 24,
      height: 16,
    });
    expect(rect).toEqual(createRectShape(108, 176, 132, 192));

    const capsule = getCharacterCollisionShape(2, 3, 48, 48, {
      ...defaultCharacterHitbox,
      shape: 'capsule',
      width: 28,
      height: 14,
    });
    expect(capsule).toEqual({ kind: 'capsule', ax: 113, ay: 185, bx: 127, by: 185, radius: 7 });
  });
});

describe('stepCharacterPixelMove', () => {
  it('moves smoothly in pixels, syncs logical tile, and fires step/tile callbacks', () => {
    const map = createOpenMap();
    const world = new MapCollisionWorld();
    world.setTileMap(map);

    const player = createMockCharacter(2, 2, 2);
    const onStep = vi.fn();
    const onTileChange = vi.fn();

    // Move 6px right x 8 frames = 48px = exactly 1 full tile.
    for (let i = 0; i < 8; i++) {
      const res = stepCharacterPixelMove(player, 6, 0, {
        world,
        map,
        hitbox: defaultCharacterHitbox,
        onStep,
        onTileChange,
      });
      expect(res.collided).toBe(false);
    }

    expect(player._realX).toBeCloseTo(3, 5);
    expect(player._realY).toBeCloseTo(2, 5);
    expect(player._x).toBe(3);
    expect(player._y).toBe(2);
    expect(player._direction).toBe(6);
    expect(player._pixelMoving).toBe(true);
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onTileChange).toHaveBeenCalledWith(3, 2);
    expect(player.bushRefreshCount).toBe(1);
    world.dispose();
  });

  it('slides along SolidBody2D obstacles and stops flush against them', () => {
    const map = createOpenMap();
    const root = new Node2D('map');
    const wall = new SolidBody2D('wall');
    wall.x = 140;
    wall.y = 80;
    const wallShape = new RectShape2D('box');
    wallShape.width = 20;
    wallShape.height = 120;
    wallShape.anchorX = 0;
    wallShape.anchorY = 0;
    wall.addChild(wallShape);
    root.addChild(wall);

    const world = new MapCollisionWorld();
    world.setRoot(root);
    world.setTileMap(map);

    const player = createMockCharacter(2, 2, 6);
    const res = stepCharacterPixelMove(player, 20, 16, {
      world,
      map,
      hitbox: defaultCharacterHitbox,
    });

    expect(res.hitX).toBe(true);
    expect(res.hitY).toBe(false);
    // X moved only 8px (from 132 to 140), Y slid full 16px.
    expect(res.x).toBeCloseTo(8, 4);
    expect(res.y).toBeCloseTo(16, 4);
    expect(player._realX).toBeCloseTo(2 + 8 / 48, 4);
    expect(player._realY).toBeCloseTo(2 + 16 / 48, 4);
    world.dispose();
  });

  it('bypasses solid obstacles when through or debugThrough is enabled', () => {
    const map = createOpenMap();
    const root = new Node2D('map');
    const wall = new SolidBody2D('wall');
    wall.x = 136;
    wall.y = 80;
    const wallShape = new RectShape2D('box');
    wallShape.width = 20;
    wallShape.height = 120;
    wallShape.anchorX = 0;
    wallShape.anchorY = 0;
    wall.addChild(wallShape);
    root.addChild(wall);

    const world = new MapCollisionWorld();
    world.setRoot(root);
    world.setTileMap(map);

    const player = createMockCharacter(2, 2, 6);
    player.debugThrough = true;

    const res = stepCharacterPixelMove(player, 24, 0, {
      world,
      map,
      hitbox: defaultCharacterHitbox,
    });

    expect(res.collided).toBe(false);
    expect(res.x).toBeCloseTo(24, 5);
    expect(player._realX).toBeCloseTo(2.5, 5);
    world.dispose();
  });
});
