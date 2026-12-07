import { defaultCharacterHitbox } from './character-hitbox.ts';
import type { CharacterHitboxConfig, Vec2 } from './character-hitbox.ts';
import { collectCharacterDynamicObstacles } from './player.ts';

const EPSILON = 1e-6;

type TrailPoint = Vec2 & { distance: number };

function isPixelFollowing(): boolean {
  return Boolean($gamePlayer._pixelMoveActive) && !$gamePlayer.isJumping() && !$gamePlayer.isInVehicle();
}

function moveFollowerTo(
  follower: Game_Follower,
  x: number,
  y: number,
  eventHitbox: CharacterHitboxConfig,
  maxDistance = Infinity,
): void {
  const dx = $gameMap.deltaX(x, follower._realX);
  const dy = $gameMap.deltaY(y, follower._realY);
  const distance = Math.hypot(dx, dy);
  follower._pixelMoveActive = true;
  if (distance <= EPSILON) {
    follower._pixelMoving = false;
    return;
  }
  const scale = Math.min(1, maxDistance / distance);
  follower.moveByPixelVector(dx * scale * $gameMap.tileWidth(), dy * scale * $gameMap.tileHeight(), {
    extraObstacles: collectCharacterDynamicObstacles(follower, eventHitbox),
  });
}

function followTrail(
  followers: ReadonlyArray<Game_Follower>,
  trail: Array<TrailPoint>,
  spacing: number,
  eventHitbox: CharacterHitboxConfig,
): void {
  let end = trail.length - 1;
  const last = trail[end];
  const x = $gamePlayer._realX;
  const y = $gamePlayer._realY;
  const distance = last.distance + Math.hypot($gameMap.deltaX(x, last.x), $gameMap.deltaY(y, last.y));
  if (distance - last.distance > EPSILON) {
    trail.push({ x, y, distance });
    end++;
  }

  const headDistance = trail[end].distance;
  for (const [index, follower] of followers.entries()) {
    const targetDistance = headDistance - (index + 1) * spacing;
    while (end > 1 && trail[end - 1].distance > targetDistance) {
      end--;
    }
    const from = trail[end - 1];
    const to = trail[end];
    const span = to.distance - from.distance;
    const rawProgress = span > EPSILON ? (targetDistance - from.distance) / span : 1;
    const progress = Math.max(0, Math.min(1, rawProgress));
    const targetX = $gameMap.roundX(from.x + $gameMap.deltaX(to.x, from.x) * progress);
    const targetY = $gameMap.roundY(from.y + $gameMap.deltaY(to.y, from.y) * progress);
    moveFollowerTo(follower, targetX, targetY, eventHitbox);
  }
  trail.splice(0, end - 1);
}

export function installFollowerPixelMovement(
  followerSpacing = 1,
  eventHitbox: CharacterHitboxConfig = defaultCharacterHitbox,
): void {
  const spacing = Number.isFinite(followerSpacing) && followerSpacing > 0 ? followerSpacing : 1;
  const trails = new WeakMap<Game_Followers, Array<TrailPoint>>();
  let frameStart: Vec2 | undefined;
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_Player.update.
  const updatePlayer = Game_Player.prototype.update;
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_Followers prototype methods.
  const { update, synchronize } = Game_Followers.prototype;
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_Follower prototype methods.
  const { chaseCharacter, isGathered } = Game_Follower.prototype;

  Game_Follower.prototype.chaseCharacter = function (character) {
    this._pixelMoveActive = false;
    this._pixelMoving = false;
    chaseCharacter.call(this, character);
  };

  Game_Follower.prototype.isGathered = function () {
    if (!isPixelFollowing()) {
      return isGathered.call(this);
    }
    const dx = $gameMap.deltaX($gamePlayer._realX, this._realX);
    const dy = $gameMap.deltaY($gamePlayer._realY, this._realY);
    return Math.hypot(dx, dy) <= EPSILON;
  };

  Game_Player.prototype.update = function (sceneActive) {
    frameStart = { x: this._realX, y: this._realY };
    updatePlayer.call(this, sceneActive);
    frameStart = undefined;
  };

  Game_Followers.prototype.synchronize = function (x, y, direction) {
    frameStart = undefined;
    trails.delete(this);
    synchronize.call(this, x, y, direction);
  };

  Game_Followers.prototype.update = function () {
    const followers = this._data;
    if (!isPixelFollowing() || followers.length === 0) {
      trails.delete(this);
      for (const follower of followers) {
        follower._pixelMoving = false;
      }
      update.call(this);
      return;
    }

    if (this.areGathering()) {
      trails.delete(this);
      const speed = $gamePlayer.distancePerFrame();
      for (const follower of followers) {
        moveFollowerTo(follower, $gamePlayer._realX, $gamePlayer._realY, eventHitbox, speed);
        follower.update();
      }
      if (this.areGathered()) {
        this._gathering = false;
      }
      return;
    }

    let trail = trails.get(this);
    if (!trail) {
      // Seed trail points spaced per follower from the current formation after grid movement or a transfer.
      trail = followers
        .map((follower, index) => ({ x: follower._realX, y: follower._realY, distance: -(index + 1) * spacing }))
        .reverse();
      const start = frameStart ?? { x: $gamePlayer._realX, y: $gamePlayer._realY };
      trail.push({ ...start, distance: 0 });
      trails.set(this, trail);
    }
    followTrail(followers, trail, spacing, eventHitbox);
    update.call(this);
  };
}
