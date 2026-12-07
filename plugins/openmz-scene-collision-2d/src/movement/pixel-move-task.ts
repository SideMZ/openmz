import { characterFootPosition, footPositionToRealTile } from './character-hitbox.ts';
import type { Vec2 } from './character-hitbox.ts';
import type { MoveResult } from '../collision/world.ts';

export type PixelMoveTask =
  | {
      readonly kind: 'toPixel';
      readonly targetX: number;
      readonly targetY: number;
      readonly ignoreCollision: boolean;
      readonly skippable: boolean;
    }
  | {
      readonly kind: 'towardCharacter';
      readonly targetId: number;
      readonly stopDistance: number;
      readonly remainingDistance: number;
      readonly skippable: boolean;
    };

export interface PixelTaskStepOutcome {
  readonly done: boolean;
  readonly moved: boolean;
  readonly nextTask?: PixelMoveTask;
}

export interface PixelTaskActor {
  getFootPosition(): Vec2;
  getStepSpeedPx(): number;
  moveByStep(dxPx: number, dyPx: number, ignoreCollision: boolean): MoveResult;
  resolveTargetFoot(targetId: number): Vec2 | undefined;
  deltaPosition?(from: Vec2, to: Vec2): Vec2;
}

const ARRIVE_EPSILON = 0.5;
const MOVE_EPSILON = 1e-4;

export function createMoveToPixelTask(
  targetX: number,
  targetY: number,
  options: { readonly ignoreCollision?: boolean; readonly skippable?: boolean } = {},
): PixelMoveTask {
  return {
    kind: 'toPixel',
    targetX,
    targetY,
    ignoreCollision: options.ignoreCollision ?? false,
    skippable: options.skippable ?? true,
  };
}

export function createMoveTowardCharacterTask(
  targetId: number,
  options: { readonly stopDistance?: number; readonly maxDistance?: number; readonly skippable?: boolean } = {},
): PixelMoveTask {
  return {
    kind: 'towardCharacter',
    targetId,
    stopDistance: Math.max(0, options.stopDistance ?? 24),
    remainingDistance: Math.max(0, options.maxDistance ?? 0),
    skippable: options.skippable ?? true,
  };
}

/**
 * Pure per-frame step for an active `PixelMoveTask`.
 * Returns whether the task completed and the updated task state (if continuing).
 */
export function stepPixelMoveTask(task: PixelMoveTask, actor: PixelTaskActor): PixelTaskStepOutcome {
  const foot = actor.getFootPosition();
  const maxStep = actor.getStepSpeedPx();
  if (maxStep <= 0) {
    return { done: false, moved: false, nextTask: task };
  }
  const deltaOf = (from: Vec2, to: Vec2): Vec2 =>
    actor.deltaPosition ? actor.deltaPosition(from, to) : { x: to.x - from.x, y: to.y - from.y };

  if (task.kind === 'toPixel') {
    const target = { x: task.targetX, y: task.targetY };
    const { x: dx, y: dy } = deltaOf(foot, target);
    const dist = Math.hypot(dx, dy);
    if (dist <= ARRIVE_EPSILON) {
      return { done: true, moved: false };
    }

    const stepDist = Math.min(dist, maxStep);
    const result = actor.moveByStep((dx / dist) * stepDist, (dy / dist) * stepDist, task.ignoreCollision);
    const movedDist = Math.hypot(result.x, result.y);
    const moved = movedDist > MOVE_EPSILON;

    const after = actor.getFootPosition();
    const afterDelta = deltaOf(after, target);
    if (Math.hypot(afterDelta.x, afterDelta.y) <= ARRIVE_EPSILON) {
      return { done: true, moved };
    }
    if (!moved && task.skippable) {
      return { done: true, moved: false };
    }
    return { done: false, moved, nextTask: task };
  }

  const targetFoot = actor.resolveTargetFoot(task.targetId);
  if (!targetFoot) {
    return { done: true, moved: false };
  }

  const { x: dx, y: dy } = deltaOf(foot, targetFoot);
  const dist = Math.hypot(dx, dy);
  const gap = dist - task.stopDistance;
  if (gap <= ARRIVE_EPSILON) {
    return { done: true, moved: false };
  }

  const budgetCap = task.remainingDistance > 0 ? Math.min(gap, task.remainingDistance) : gap;
  const stepDist = Math.min(budgetCap, maxStep);
  const result = actor.moveByStep((dx / dist) * stepDist, (dy / dist) * stepDist, false);
  const movedDist = Math.hypot(result.x, result.y);
  const moved = movedDist > MOVE_EPSILON;

  if (!moved) {
    if (task.skippable) {
      return { done: true, moved: false };
    }
    return { done: false, moved: false, nextTask: task };
  }

  if (task.remainingDistance > 0) {
    const nextRemaining = task.remainingDistance - movedDist;
    if (nextRemaining <= ARRIVE_EPSILON) {
      return { done: true, moved: true };
    }
    return {
      done: false,
      moved: true,
      nextTask: { ...task, remainingDistance: nextRemaining },
    };
  }

  const after = actor.getFootPosition();
  const afterDelta = deltaOf(after, targetFoot);
  if (Math.hypot(afterDelta.x, afterDelta.y) - task.stopDistance <= ARRIVE_EPSILON) {
    return { done: true, moved: true };
  }
  return { done: false, moved: true, nextTask: task };
}

declare global {
  interface Game_CharacterBase {
    _pixelMoveTask?: PixelMoveTask;
    pixelMoveTarget(targetId: number): Game_CharacterBase | undefined;
    hasActivePixelMoveTask(): boolean;
    startPixelMoveTo(
      targetX: number,
      targetY: number,
      options?: { readonly ignoreCollision?: boolean; readonly skippable?: boolean },
    ): void;
    startPixelMoveBy(
      dx: number,
      dy: number,
      options?: { readonly ignoreCollision?: boolean; readonly skippable?: boolean },
    ): void;
    startPixelMoveTowardCharacter(
      targetId: number,
      options?: { readonly stopDistance?: number; readonly maxDistance?: number; readonly skippable?: boolean },
    ): void;
    stopPixelMove(): void;
    setPixelPosition(footX: number, footY: number): void;
  }

  interface Game_Interpreter {
    _pixelMoveCharacterId?: number;
  }
}

const taskActors = new WeakMap<Game_CharacterBase, PixelTaskActor>();

function getOrCreateTaskActor(character: Game_CharacterBase): PixelTaskActor {
  let actor = taskActors.get(character);
  if (!actor) {
    actor = {
      getFootPosition: () =>
        characterFootPosition(character._realX, character._realY, $gameMap.tileWidth(), $gameMap.tileHeight()),
      getStepSpeedPx: () => character.distancePerFrame() * $gameMap.tileWidth(),
      deltaPosition: (from, to) => {
        const tw = $gameMap.tileWidth();
        const th = $gameMap.tileHeight();
        return {
          x: $gameMap.deltaX(to.x / tw, from.x / tw) * tw,
          y: $gameMap.deltaY(to.y / th, from.y / th) * th,
        };
      },
      moveByStep: (dxPx, dyPx, ignoreCollision) => {
        const prevThrough = character.isThrough();
        if (ignoreCollision) {
          character.setThrough(true);
        }
        try {
          const foot = characterFootPosition(
            character._realX,
            character._realY,
            $gameMap.tileWidth(),
            $gameMap.tileHeight(),
          );
          return character.moveTowardPixel(foot.x + dxPx, foot.y + dyPx);
        } finally {
          if (ignoreCollision) {
            character.setThrough(prevThrough);
          }
        }
      },
      resolveTargetFoot: (targetId) => {
        const target = character.pixelMoveTarget(targetId);
        return target
          ? characterFootPosition(target._realX, target._realY, $gameMap.tileWidth(), $gameMap.tileHeight())
          : undefined;
      },
    };
    taskActors.set(character, actor);
  }
  return actor;
}

export function installPixelMoveTasks(): void {
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_CharacterBase prototype methods.
  const { update, setPosition } = Game_CharacterBase.prototype;

  Game_CharacterBase.prototype.pixelMoveTarget = function (id) {
    if (id < 0) {
      return $gamePlayer;
    }
    return id > 0 ? $gameMap.event(id) : undefined;
  };
  Game_Event.prototype.pixelMoveTarget = function (id) {
    return id === 0 ? this : Game_CharacterBase.prototype.pixelMoveTarget.call(this, id);
  };

  Game_CharacterBase.prototype.hasActivePixelMoveTask = function () {
    return this._pixelMoveTask !== undefined;
  };

  Game_CharacterBase.prototype.startPixelMoveTo = function (targetX, targetY, options) {
    this._pixelMoveTask = createMoveToPixelTask(targetX, targetY, options);
    this._pixelMoveActive = true;
    this._pixelMoving = true;
  };

  Game_CharacterBase.prototype.startPixelMoveBy = function (dx, dy, options) {
    const foot = characterFootPosition(this._realX, this._realY, $gameMap.tileWidth(), $gameMap.tileHeight());
    this.startPixelMoveTo(foot.x + dx, foot.y + dy, options);
  };

  Game_CharacterBase.prototype.startPixelMoveTowardCharacter = function (targetId, options) {
    this._pixelMoveTask = createMoveTowardCharacterTask(targetId, options);
    this._pixelMoveActive = true;
    this._pixelMoving = true;
  };

  Game_CharacterBase.prototype.stopPixelMove = function () {
    this._pixelMoveTask = undefined;
    this._pixelMoving = false;
  };

  Game_CharacterBase.prototype.setPixelPosition = function (footX, footY) {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const real = footPositionToRealTile(footX, footY, tw, th);
    this._pixelMoveTask = undefined;
    this._pixelMoving = false;
    this._pixelMoveActive = true;
    this._realX = $gameMap.roundX(real.x);
    this._realY = $gameMap.roundY(real.y);
    this._x = $gameMap.roundX(Math.floor(this._realX + 0.5));
    this._y = $gameMap.roundY(Math.floor(this._realY + 0.5));
    this.refreshBushDepth();
  };
  Game_Player.prototype.setPixelPosition = function (footX, footY) {
    Game_CharacterBase.prototype.setPixelPosition.call(this, footX, footY);
    const followers = this.followers();
    followers.synchronize(this._x, this._y, this.direction());
    for (const follower of followers.data()) {
      follower.setPixelPosition(footX, footY);
    }
    const hitbox = this.pixelHitbox();
    $gameMapCollision.updateBodyTriggers(this, this.getCollisionShape(), {
      mask: hitbox.mask,
      layer: hitbox.layer,
    });
  };

  Game_CharacterBase.prototype.setPosition = function (x, y) {
    this._pixelMoveTask = undefined;
    setPosition.call(this, x, y);
  };

  Game_CharacterBase.prototype.update = function () {
    const task = this._pixelMoveTask;
    if (task && !this.isJumping()) {
      const outcome = stepPixelMoveTask(task, getOrCreateTaskActor(this));

      if (outcome.done) {
        this._pixelMoveTask = undefined;
        this._pixelMoving = false;
      } else {
        this._pixelMoveTask = outcome.nextTask;
        this._pixelMoving = outcome.moved;
      }
    }

    update.call(this);
  };

  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_Interpreter prototype methods.
  const { clear, updateWaitMode } = Game_Interpreter.prototype;
  Game_Interpreter.prototype.clear = function () {
    clear.call(this);
    this._pixelMoveCharacterId = undefined;
  };
  Game_Interpreter.prototype.updateWaitMode = function () {
    if (this._pixelMoveCharacterId !== undefined) {
      const character = this.character(this._pixelMoveCharacterId);
      if (character?.hasActivePixelMoveTask()) {
        return true;
      }
      this._pixelMoveCharacterId = undefined;
      return false;
    }
    return updateWaitMode.call(this);
  };
}
