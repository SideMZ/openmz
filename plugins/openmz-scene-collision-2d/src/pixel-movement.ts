import {
  defaultCharacterHitbox,
  direction8ToVector,
  getCharacterCollisionShape,
  vectorToFacingDirection,
} from './character-hitbox.ts';
import type { CharacterHitboxConfig, Vec2 } from './character-hitbox.ts';
import { findClickPath } from './click-pathfinding.ts';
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
const CLICK_EPSILON = 1e-5;

interface ClickRoute {
  readonly goal: Vec2;
  readonly points: ReadonlyArray<Vec2>;
  readonly retried: boolean;
  readonly continueSearch: boolean;
  next: number;
  needsReplan: boolean;
}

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
  interface Game_Player {
    nextPixelRouteStep(goal: Vec2, speedPx: number, moveOptions: MoveOptions): Vec2 | undefined;
    executePixelMove(dx: number, dy: number, moveOptions: MoveOptions): MoveResult;
  }

  interface Game_CharacterBase {
    _pixelMoving?: boolean;
    _pixelMoveActive?: boolean;
    _pixelStepAccum?: number;
    _pixelHitbox?: CharacterHitboxConfig;
    pixelHitbox(): CharacterHitboxConfig;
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

function installCharacterPixelMovement(options: PixelMovementOptions): void {
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the engine's grid movement methods.
  const { initMembers, isMoving, updateMove, setPosition, moveStraight, moveDiagonally } = Game_CharacterBase.prototype;

  Game_CharacterBase.prototype.moveStraight = function (direction) {
    this._pixelMoveActive = false;
    this._pixelMoving = false;
    moveStraight.call(this, direction);
  };
  Game_CharacterBase.prototype.moveDiagonally = function (horizontal, vertical) {
    this._pixelMoveActive = false;
    this._pixelMoving = false;
    moveDiagonally.call(this, horizontal, vertical);
  };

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

  Game_CharacterBase.prototype.pixelHitbox = function () {
    return this._pixelHitbox ?? options.eventHitbox;
  };
  Game_Player.prototype.pixelHitbox = function () {
    return this._pixelHitbox ?? options.playerHitbox;
  };

  Game_CharacterBase.prototype.getCollisionShape = function () {
    const config = this.pixelHitbox();
    return getCharacterCollisionShape(this._realX, this._realY, $gameMap.tileWidth(), $gameMap.tileHeight(), config);
  };

  Game_CharacterBase.prototype.moveByPixelVector = function (dxPx, dyPx, moveOptions) {
    this._pixelMoveActive = true;
    const hitbox = this.pixelHitbox();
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
}

export function installPlayerPixelMovement(options: PixelMovementOptions = defaultPixelMovementOptions): void {
  installCharacterPixelMovement(options);
  if (!options.enabled) {
    return;
  }
  const clickRoutes = new WeakMap<Game_Player, ClickRoute>();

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
      if (!sceneActive || !clickRoutes.get(this)?.needsReplan) {
        updateNonmoving.call(this, false, sceneActive);
      }
      return;
    }
    updateNonmoving.call(this, wasMoving, sceneActive);
  };

  Game_Player.prototype.moveByInput = function () {
    if (!this.canMove() || this.isInVehicle() || this.isJumping() || this.isMoveRouteForcing()) {
      clickRoutes.delete(this);
      this._pixelMoving = false;
      moveByInput.call(this);
      return;
    }

    const dir8 = Input.dir8;
    const goalX = $gameTemp.destinationX();
    const goalY = $gameTemp.destinationY();
    const goal = dir8 <= 0 && goalX !== null && goalY !== null ? { x: goalX, y: goalY } : undefined;
    const cached = clickRoutes.get(this);
    if (!goal && dir8 <= 0) {
      if (cached && (cached.next < cached.points.length || !TouchInput.isLongPressed())) {
        clickRoutes.delete(this);
      }
      this._pixelMoving = false;
      return;
    }

    const speedPx = this.distancePerFrame() * $gameMap.tileWidth();
    const moveOptions: MoveOptions = {
      cornerNudge: dir8 > 0 ? options.cornerNudge : 0,
      extraObstacles: collectPlayerDynamicObstacles(options.eventHitbox),
    };
    let step: Vec2 | undefined;
    if (goal) {
      step = this.nextPixelRouteStep(goal, speedPx, moveOptions);
      if (!step) {
        return;
      }
    } else {
      $gameTemp.clearDestination();
      clickRoutes.delete(this);
      const vector = direction8ToVector(dir8, options.normalizeDiagonal);
      step = { x: vector.x * speedPx, y: vector.y * speedPx };
    }
    const { x: dx, y: dy } = step;
    const route = clickRoutes.get(this);
    const result = this.executePixelMove(dx, dy, moveOptions);
    if (route && Math.hypot(result.x - dx, result.y - dy) > CLICK_EPSILON) {
      if (route.retried && !this._pixelMoving) {
        route.next = route.points.length;
      } else {
        route.needsReplan = true;
      }
    }
  };

  Game_Player.prototype.nextPixelRouteStep = function (goal, speedPx, moveOptions) {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const cached = clickRoutes.get(this);
    let route: ClickRoute;
    const sameGoal = cached?.goal.x === goal.x && cached.goal.y === goal.y;
    const reuse = sameGoal && (cached.next < cached.points.length || TouchInput.isLongPressed());
    if (this._pixelMoveActive && reuse && !cached.needsReplan) {
      route = cached;
    } else {
      const start = { x: this._realX, y: this._realY };
      const path =
        this.isThrough() || this.isDebugThrough()
          ? { points: [goal], continueSearch: false }
          : findClickPath(start, goal, {
              map: $gameMap,
              world: $gameMapCollision,
              hitbox: this.pixelHitbox(),
              moveOptions,
            });
      route = { ...path, goal, next: 0, retried: Boolean(sameGoal && cached.needsReplan), needsReplan: false };
      clickRoutes.set(this, route);
    }

    this._pixelMoveActive = true;
    let point = route.points[route.next];
    while (point) {
      const offsetX = $gameMap.deltaX(point.x, this._realX) * tw;
      const offsetY = $gameMap.deltaY(point.y, this._realY) * th;
      if (Math.hypot(offsetX, offsetY) > CLICK_EPSILON) {
        break;
      }
      point = route.points[++route.next];
    }
    const target = point ?? goal;
    const dx = $gameMap.deltaX(target.x, this._realX) * tw;
    const dy = $gameMap.deltaY(target.y, this._realY) * th;
    const distance = Math.hypot(dx, dy);
    if (!point) {
      if (distance > CLICK_EPSILON) {
        this.setDirection(vectorToFacingDirection(dx, dy, this._direction));
      }
      this._pixelMoving = false;
      route.needsReplan = route.continueSearch;
      return undefined;
    }
    const scale = Math.min(1, speedPx / distance);
    return { x: dx * scale, y: dy * scale };
  };

  Game_Player.prototype.executePixelMove = function (dx, dy, moveOptions) {
    const hitbox = this.pixelHitbox();
    this._pixelMoveActive = true;
    const result = stepCharacterPixelMove(this, dx, dy, {
      world: $gameMapCollision,
      map: $gameMap,
      hitbox,
      moveOptions,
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
    return result;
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
