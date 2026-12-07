import { createCapsuleFromBox, createCircleShape, createRectShape } from '../collision/shapes.ts';
import type { CollisionShape } from '../collision/shapes.ts';

export type CharacterHitboxShape = 'circle' | 'rect' | 'capsule';

export interface CharacterHitboxConfig {
  readonly shape: CharacterHitboxShape;
  readonly radius: number;
  readonly width: number;
  readonly height: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly mask: number;
  readonly layer?: number;
}

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

const ALL_LAYERS = 2_147_483_647;

export const defaultCharacterHitbox: CharacterHitboxConfig = Object.freeze({
  shape: 'circle',
  radius: 12,
  width: 24,
  height: 16,
  offsetX: 0,
  offsetY: 0,
  mask: ALL_LAYERS,
});

const DIR8_VECTORS: Readonly<Record<number, Vec2>> = Object.freeze({
  1: { x: -Math.SQRT1_2, y: Math.SQRT1_2 },
  2: { x: 0, y: 1 },
  3: { x: Math.SQRT1_2, y: Math.SQRT1_2 },
  4: { x: -1, y: 0 },
  6: { x: 1, y: 0 },
  7: { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
  8: { x: 0, y: -1 },
  9: { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
});

/**
 * Convert an RMMZ 8-way numpad direction (`1..9`, excluding `5`) into a unit direction vector.
 * Returns `{ x: 0, y: 0 }` for `0` or invalid values.
 */
export function direction8ToVector(dir8: number, normalizeDiagonal = true): Vec2 {
  const vec = DIR8_VECTORS[dir8];
  if (!vec) {
    return { x: 0, y: 0 };
  }
  if (!normalizeDiagonal && vec.x !== 0 && vec.y !== 0) {
    return { x: Math.sign(vec.x), y: Math.sign(vec.y) };
  }
  return vec;
}

/**
 * Choose a 4-way RMMZ facing direction (`2 | 4 | 6 | 8`) for a pixel movement vector.
 * Preserves the current facing direction when moving diagonally along a compatible axis.
 */
export function vectorToFacingDirection(dx: number, dy: number, currentDirection: RMMZ.Direction): RMMZ.Direction {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX === 0 && absY === 0) {
    return currentDirection;
  }

  const horz: RMMZ.Direction | 0 = dx < 0 ? 4 : dx > 0 ? 6 : 0;
  const vert: RMMZ.Direction | 0 = dy < 0 ? 8 : dy > 0 ? 2 : 0;

  if (horz !== 0 && vert !== 0) {
    if (currentDirection === horz || currentDirection === vert) {
      return currentDirection;
    }
    return absX >= absY ? horz : vert;
  }
  if (horz !== 0) {
    return horz;
  }
  return dy < 0 ? 8 : 2;
}

/**
 * Convert character floating tile coordinates (`_realX`, `_realY`) to map-pixel foot position,
 * aligned with `MapRenderer` bottom-center anchor `(0.5, 1)`.
 */
export function characterFootPosition(realX: number, realY: number, tileWidth: number, tileHeight: number): Vec2 {
  return {
    x: (realX + 0.5) * tileWidth,
    y: (realY + 1) * tileHeight,
  };
}

/**
 * Convert map-pixel foot position back to RMMZ floating tile coordinates (`_realX`, `_realY`).
 */
export function footPositionToRealTile(footX: number, footY: number, tileWidth: number, tileHeight: number): Vec2 {
  return {
    x: footX / tileWidth - 0.5,
    y: footY / tileHeight - 1,
  };
}

/**
 * Build the pixel-space `CollisionShape` for a character at `(_realX, _realY)`.
 */
export function getCharacterCollisionShape(
  realX: number,
  realY: number,
  tileWidth: number,
  tileHeight: number,
  config: CharacterHitboxConfig = defaultCharacterHitbox,
): CollisionShape {
  const foot = characterFootPosition(realX, realY, tileWidth, tileHeight);
  const fx = foot.x + config.offsetX;
  const fy = foot.y + config.offsetY;

  if (config.shape === 'circle') {
    return createCircleShape(fx, fy - config.radius, config.radius);
  }
  if (config.shape === 'capsule') {
    return createCapsuleFromBox(fx, fy - config.height * 0.5, config.width, config.height, 0);
  }
  const halfW = config.width * 0.5;
  return createRectShape(fx - halfW, fy - config.height, fx + halfW, fy);
}
