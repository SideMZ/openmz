import {
  defaultCharacterHitbox,
  direction8ToVector,
  getCharacterCollisionShape,
  vectorToFacingDirection,
} from './character-hitbox.ts';
import type { CharacterHitboxConfig } from './character-hitbox.ts';
import { installFollowerPixelMovement } from './follower-movement.ts';
import { translateShape } from './shapes.ts';
import type { CollisionShape } from './shapes.ts';
import type { MapCollisionWorld, MoveOptions, MoveResult } from './world.ts';

export interface PixelMovementOptions {
  readonly enabled: boolean;
  readonly playerHitbox: CharacterHitboxConfig;
  readonly eventHitbox: CharacterHitboxConfig;
  readonly cornerNudge: number;
  readonly normalizeDiagonal: boolean;
}

export const defaultPixelMovementOptions: PixelMovementOptions = Object.freeze({
  enabled: true,
  playerHitbox: defaultCharacterHitbox,
  eventHitbox: defaultCharacterHitbox,
  cornerNudge: 6,
  normalizeDiagonal: true,
});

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

const EPSILON = 1e-6;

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

  if (Math.abs(dxPx) <= EPSILON && Math.abs(dyPx) <= EPSILON) {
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
      triggers: context.world.queryTriggers(shape, { mask: context.hitbox.mask }),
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
          triggers: context.world.queryTriggers(movedShape, { mask: context.hitbox.mask }),
        };
      })()
    : context.world.moveAndSlide(shape, dxPx, dyPx, {
        mask: context.hitbox.mask,
        ...context.moveOptions,
      });

  const movedDistPx = Math.hypot(result.x, result.y);
  const moved = movedDistPx > EPSILON;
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

declare global {
  interface Game_CharacterBase {
    _pixelMoving?: boolean;
    _pixelMoveActive?: boolean;
    _pixelStepAccum?: number;
    _pixelHitbox?: CharacterHitboxConfig;
    getCollisionShape(): CollisionShape;
    setPixelHitbox(config: CharacterHitboxConfig | undefined): void;
    moveByPixelVector(dxPx: number, dyPx: number, options?: MoveOptions): MoveResult;
  }
}

function collectPlayerDynamicObstacles(eventHitbox: CharacterHitboxConfig): Array<CollisionShape> {
  const tw = $gameMap.tileWidth();
  const th = $gameMap.tileHeight();
  const obstacles: Array<CollisionShape> = [];

  for (const event of $gameMap.events()) {
    if (event._erased || event._pageIndex < 0) {
      continue;
    }
    if (!event.isThrough() && event.isNormalPriority() && !event._pixelNoHitbox) {
      obstacles.push(getCharacterCollisionShape(event._realX, event._realY, tw, th, event._pixelHitbox ?? eventHitbox));
    }
  }

  for (const vehicle of [$gameMap.boat(), $gameMap.ship()]) {
    if (vehicle && !vehicle.isThrough() && vehicle._mapId === $gameMap.mapId()) {
      obstacles.push(getCharacterCollisionShape(vehicle._realX, vehicle._realY, tw, th, eventHitbox));
    }
  }

  return obstacles;
}

export function installPlayerPixelMovement(options: PixelMovementOptions = defaultPixelMovementOptions): void {
  if (!options.enabled) {
    return;
  }

  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_CharacterBase prototype methods.
  const { initMembers, isMoving, updateMove, setPosition } = Game_CharacterBase.prototype;

  Game_CharacterBase.prototype.initMembers = function () {
    initMembers.call(this);
    this._pixelMoving = false;
    this._pixelMoveActive = false;
    this._pixelStepAccum = 0;
  };

  Game_CharacterBase.prototype.isMoving = function () {
    if (this._pixelMoveActive) {
      return Boolean(this._pixelMoving);
    }
    return isMoving.call(this);
  };

  Game_CharacterBase.prototype.updateMove = function () {
    if (this._pixelMoveActive) {
      return;
    }
    updateMove.call(this);
  };

  Game_CharacterBase.prototype.setPosition = function (x, y) {
    setPosition.call(this, x, y);
    this._pixelMoving = false;
    this._pixelMoveActive = false;
  };

  Game_CharacterBase.prototype.setPixelHitbox = function (config) {
    this._pixelHitbox = config;
  };

  Game_CharacterBase.prototype.getCollisionShape = function () {
    const config = this._pixelHitbox ?? (this === $gamePlayer ? options.playerHitbox : options.eventHitbox);
    return getCharacterCollisionShape(this._realX, this._realY, $gameMap.tileWidth(), $gameMap.tileHeight(), config);
  };

  Game_CharacterBase.prototype.moveByPixelVector = function (dxPx, dyPx, moveOptions) {
    this._pixelMoveActive = true;
    const hitbox = this._pixelHitbox ?? (this === $gamePlayer ? options.playerHitbox : options.eventHitbox);
    return stepCharacterPixelMove(this, dxPx, dyPx, {
      world: $gameMapCollision,
      map: $gameMap,
      hitbox,
      moveOptions: {
        cornerNudge: options.cornerNudge,
        ...moveOptions,
      },
    });
  };

  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_Player prototype methods.
  const { moveByInput, update, updateDashing, updateNonmoving } = Game_Player.prototype;

  Game_Player.prototype.updateDashing = function () {
    if (this._pixelMoveActive && !this.isInVehicle() && !this.isMoveRouteForcing()) {
      if (this.canMove() && !$gameMap.isDashDisabled()) {
        this._dashing = this.isDashButtonPressed() || $gameTemp.isDestinationValid();
      } else {
        this._dashing = false;
      }
      return;
    }
    updateDashing.call(this);
  };

  Game_Player.prototype.updateNonmoving = function (wasMoving, sceneActive) {
    if (this._pixelMoveActive) {
      updateNonmoving.call(this, false, sceneActive);
      return;
    }
    updateNonmoving.call(this, wasMoving, sceneActive);
  };

  Game_Player.prototype.moveByInput = function () {
    if (!this.canMove() || this.isInVehicle() || this.isJumping() || this.isMoveRouteForcing()) {
      this._pixelMoving = false;
      moveByInput.call(this);
      return;
    }

    const dir8 = Input.dir8;
    if (dir8 > 0) {
      $gameTemp.clearDestination();
      const vec = direction8ToVector(dir8, options.normalizeDiagonal);
      const speedPx = this.distancePerFrame() * $gameMap.tileWidth();
      this._pixelMoveActive = true;
      const hitbox = this._pixelHitbox ?? options.playerHitbox;
      const result = stepCharacterPixelMove(this, vec.x * speedPx, vec.y * speedPx, {
        world: $gameMapCollision,
        map: $gameMap,
        hitbox,
        moveOptions: {
          cornerNudge: options.cornerNudge,
          extraObstacles: collectPlayerDynamicObstacles(options.eventHitbox),
        },
        onStep: () => {
          this.increaseSteps();
          $gameParty.onPlayerWalk();
          this.updateEncounterCount();
        },
      });
      $gameMapCollision.updateBodyTriggers(this, result.shape, { mask: hitbox.mask });
      if (!$gameMap.isEventRunning()) {
        if (Math.hypot(result.x, result.y) > EPSILON) {
          this.checkEventTriggerHere([1, 2]);
        }
        if (result.collided && !$gameMap.isEventRunning()) {
          this.checkEventTriggerTouch(this.x, this.y);
        }
      }
      return;
    }

    if ($gameTemp.isDestinationValid()) {
      this._pixelMoveActive = false;
      this._pixelMoving = false;
      moveByInput.call(this);
      return;
    }

    this._pixelMoving = false;
  };

  Game_Player.prototype.update = function (sceneActive) {
    if (!sceneActive && this._pixelMoveActive) {
      this._pixelMoving = false;
    }
    if (this._pixelMoveActive && (this.isMoveRouteForcing() || this.isJumping() || this.isInVehicle())) {
      this._pixelMoveActive = false;
      this._pixelMoving = false;
    }
    const wasPixelMoving = Boolean(this._pixelMoving);
    update.call(this, sceneActive);
    // Allow OK button interaction even while walking continuously in pixel-movement mode.
    if (sceneActive && this._pixelMoveActive && wasPixelMoving && this.isMoving()) {
      this.triggerButtonAction();
    }
  };

  installFollowerPixelMovement();
}
