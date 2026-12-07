import { translateShape } from '../collision/shapes.ts';
import type { MapCollisionWorld, MoveOptions, MoveResult } from '../collision/world.ts';
import { getCharacterCollisionShape, vectorToFacingDirection } from './character-hitbox.ts';
import type { CharacterHitboxConfig } from './character-hitbox.ts';

/** Structural subset of `Game_CharacterBase` needed by the pure pixel-movement stepper. */
export interface PixelMovableCharacter {
  _x: number;
  _y: number;
  _realX: number;
  _realY: number;
  _direction: RMMZ.Direction;
  _pixelMoving?: boolean;
  _pixelStepAccum?: number;
  isThrough(): boolean;
  isDebugThrough(): boolean;
  setDirection(d?: RMMZ.Direction | 0): void;
  setMovementSuccess(success: boolean): void;
  resetStopCount(): void;
  refreshBushDepth(): void;
}

export interface PixelMapMetrics {
  tileWidth(): number;
  tileHeight(): number;
  roundX(x: number): number;
  roundY(y: number): number;
}

export interface PixelStepContext {
  readonly world: MapCollisionWorld;
  readonly map: PixelMapMetrics;
  readonly hitbox: CharacterHitboxConfig;
  readonly moveOptions?: MoveOptions;
  readonly onTileChange?: (x: number, y: number) => void;
  readonly onStep?: () => void;
}

export const PIXEL_MOVEMENT_EPSILON = 1e-6;

function syncLogicalTile(character: PixelMovableCharacter, map: PixelMapMetrics): boolean {
  const nextX = map.roundX(Math.floor(character._realX + 0.5));
  const nextY = map.roundY(Math.floor(character._realY + 0.5));
  const changed = nextX !== character._x || nextY !== character._y;
  character._x = nextX;
  character._y = nextY;
  return changed;
}

/**
 * Pure pixel-movement step for any character-like object.
 * Resolves collisions via `MapCollisionWorld.moveAndSlide`, updates `_realX/_realY/_x/_y`,
 * updates facing direction, fires `onTileChange` on logical tile transitions, and fires
 * `onStep` for each full tile of accumulated travel.
 */
export function stepCharacterPixelMove(
  character: PixelMovableCharacter,
  dxPx: number,
  dyPx: number,
  context: PixelStepContext,
): MoveResult {
  const tw = context.map.tileWidth();
  const th = context.map.tileHeight();
  const shape = getCharacterCollisionShape(character._realX, character._realY, tw, th, context.hitbox);

  const includeTriggers = context.moveOptions?.includeTriggers ?? true;
  if (Math.abs(dxPx) <= PIXEL_MOVEMENT_EPSILON && Math.abs(dyPx) <= PIXEL_MOVEMENT_EPSILON) {
    character._pixelMoving = false;
    return {
      x: 0,
      y: 0,
      shape,
      hitX: false,
      hitY: false,
      collided: false,
      hitColliders: [],
      hitTile: false,
      triggers: includeTriggers
        ? context.world.queryTriggers(shape, { mask: context.hitbox.mask, layer: context.hitbox.layer })
        : [],
    };
  }

  const nextDir = vectorToFacingDirection(dxPx, dyPx, character._direction);
  character.setDirection(nextDir);

  const bypassCollision = character.isThrough() || character.isDebugThrough();
  const result: MoveResult = bypassCollision
    ? (() => {
        const movedShape = translateShape(shape, dxPx, dyPx);
        return {
          x: dxPx,
          y: dyPx,
          shape: movedShape,
          hitX: false,
          hitY: false,
          collided: false,
          hitColliders: [],
          hitTile: false,
          triggers: includeTriggers
            ? context.world.queryTriggers(movedShape, { mask: context.hitbox.mask, layer: context.hitbox.layer })
            : [],
        };
      })()
    : context.world.moveAndSlide(shape, dxPx, dyPx, {
        mask: context.hitbox.mask,
        layer: context.hitbox.layer,
        ...context.moveOptions,
      });

  const movedDistPx = Math.hypot(result.x, result.y);
  const moved = movedDistPx > PIXEL_MOVEMENT_EPSILON;
  character.setMovementSuccess(moved);
  character._pixelMoving = moved;

  if (moved) {
    character._realX = context.map.roundX(character._realX + result.x / tw);
    character._realY = context.map.roundY(character._realY + result.y / th);
    const tileChanged = syncLogicalTile(character, context.map);
    character.resetStopCount();
    if (tileChanged) {
      character.refreshBushDepth();
      context.onTileChange?.(character._x, character._y);
    }

    const tileDist = Math.hypot(result.x / tw, result.y / th);
    let accum = (character._pixelStepAccum ?? 0) + tileDist;
    while (accum >= 1) {
      accum -= 1;
      context.onStep?.();
    }
    character._pixelStepAccum = accum;
  }

  return result;
}
