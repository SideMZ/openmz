import { computeOverlap } from '../collision/shapes.ts';
import type { CollisionShape } from '../collision/shapes.ts';
import { buildActionProbeShape, buildTouchProbeShape, findOverlappingEvents } from '../collision/triggers.ts';
import type { TriggerEventCandidate } from '../collision/triggers.ts';
import type { MoveOptions, MoveResult } from '../collision/world.ts';
import { characterFootPosition, defaultCharacterHitbox, getCharacterCollisionShape } from './character-hitbox.ts';
import type { CharacterHitboxConfig } from './character-hitbox.ts';
import { extractPageComments, resolveEventHitbox } from './event-hitbox.ts';
import type { PixelMovementOptions } from './options.ts';
import { stepCharacterPixelMove } from './pixel-step.ts';

export interface EventIntegrationOptions {
  readonly enabled: boolean;
  readonly eventHitbox: CharacterHitboxConfig;
  readonly playerHitbox: CharacterHitboxConfig;
  readonly cornerNudge: number;
  readonly actionReach: number;
  readonly touchExpand: number;
}

declare global {
  interface Game_CharacterBase {
    _pixelNoHitbox?: boolean;
    hasPixelHitbox(): boolean;
    moveTowardPixel(targetX: number, targetY: number, options?: MoveOptions): MoveResult;
    moveTowardCharacterPixel(target: Game_CharacterBase, options?: MoveOptions): MoveResult;
  }
}

function relativeRealPosition(origin: Game_CharacterBase, target: Game_CharacterBase) {
  return {
    x: origin._realX + $gameMap.deltaX(target._realX, origin._realX),
    y: origin._realY + $gameMap.deltaY(target._realY, origin._realY),
  };
}

function collectEventCandidates(
  origin: Game_CharacterBase,
  triggers: Array<number>,
  defaultEventHitbox: CharacterHitboxConfig,
  normalPriorityFilter?: boolean,
): Array<TriggerEventCandidate<Game_Event>> {
  const tw = $gameMap.tileWidth();
  const th = $gameMap.tileHeight();
  const candidates: Array<TriggerEventCandidate<Game_Event>> = [];

  for (const event of $gameMap.events()) {
    if (event._erased || event._pageIndex < 0 || !event.isTriggerIn(triggers)) {
      continue;
    }
    const normalPriority = event.isNormalPriority();
    if (normalPriorityFilter !== undefined && normalPriority !== normalPriorityFilter) {
      continue;
    }
    const hitbox = event._pixelHitbox ?? defaultEventHitbox;
    const pos = relativeRealPosition(origin, event);
    candidates.push({
      event,
      shape: getCharacterCollisionShape(pos.x, pos.y, tw, th, hitbox),
      normalPriority,
      matchesTrigger: true,
    });
  }

  return candidates;
}

function collectObstaclesForCharacter(
  self: Game_CharacterBase,
  playerHitbox: CharacterHitboxConfig,
  eventHitbox: CharacterHitboxConfig,
): Array<CollisionShape> {
  const tw = $gameMap.tileWidth();
  const th = $gameMap.tileHeight();
  const obstacles: Array<CollisionShape> = [];

  for (const event of $gameMap.events()) {
    if (event === self || event._erased || event._pageIndex < 0) {
      continue;
    }
    if (!event.isThrough() && event.isNormalPriority() && event.hasPixelHitbox()) {
      const pos = relativeRealPosition(self, event);
      obstacles.push(getCharacterCollisionShape(pos.x, pos.y, tw, th, event._pixelHitbox ?? eventHitbox));
    }
  }

  if (self !== $gamePlayer && !$gamePlayer.isThrough() && self.isNormalPriority()) {
    const pos = relativeRealPosition(self, $gamePlayer);
    obstacles.push(getCharacterCollisionShape(pos.x, pos.y, tw, th, $gamePlayer._pixelHitbox ?? playerHitbox));
  }

  for (const vehicle of [$gameMap.boat(), $gameMap.ship()]) {
    if (vehicle && vehicle !== self && !vehicle.isThrough() && vehicle._mapId === $gameMap.mapId()) {
      const pos = relativeRealPosition(self, vehicle);
      obstacles.push(getCharacterCollisionShape(pos.x, pos.y, tw, th, eventHitbox));
    }
  }

  return obstacles;
}

function findFrontEvent(
  player: Game_Player,
  candidates: ReadonlyArray<TriggerEventCandidate<Game_Event>>,
  actionReach: number,
): Game_Event | undefined {
  const playerShape = player.getCollisionShape();
  const direction = player.direction();
  const probe = buildActionProbeShape(playerShape, direction, actionReach);
  const [target] = findOverlappingEvents(probe, playerShape, candidates, true);
  if (target) {
    return target;
  }

  const x2 = $gameMap.roundXWithDirection(player.x, direction);
  const y2 = $gameMap.roundYWithDirection(player.y, direction);
  if ($gameMap.isCounter(x2, y2)) {
    const reach = actionReach + Math.max($gameMap.tileWidth(), $gameMap.tileHeight());
    const extendedProbe = buildActionProbeShape(playerShape, direction, reach);
    return findOverlappingEvents(extendedProbe, playerShape, candidates, true)[0];
  }
  return undefined;
}

export function installEventCollisionAndTriggers(
  movementOptions: PixelMovementOptions,
  actionReach = 16,
  touchExpand = 2,
): void {
  const eventHitbox = movementOptions.eventHitbox ?? defaultCharacterHitbox;
  const playerHitbox = movementOptions.playerHitbox ?? defaultCharacterHitbox;

  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_CharacterBase.canPass.
  const { canPass } = Game_CharacterBase.prototype;

  Game_CharacterBase.prototype.hasPixelHitbox = function () {
    return !this._pixelNoHitbox;
  };

  // Ensure grid-based move routes & autonomous movement respect Collider2D nodes (including thin walls).
  Game_CharacterBase.prototype.canPass = function (x, y, d) {
    if (!canPass.call(this, x, y, d)) {
      return false;
    }
    if (this.isThrough() || this.isDebugThrough() || !this.hasPixelHitbox()) {
      return true;
    }
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const dx = ($gameMap.xWithDirection(x, d) - x) * tw;
    const dy = ($gameMap.yWithDirection(y, d) - y) * th;
    const hitbox = this.pixelHitbox();
    const startShape = getCharacterCollisionShape(x, y, tw, th, hitbox);
    return $gameMapCollision.canSweep(startShape, dx, dy, {
      includeTiles: false,
      mask: hitbox.mask,
    });
  };

  Game_CharacterBase.prototype.moveTowardPixel = function (targetX, targetY, moveOptions) {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const foot = characterFootPosition(this._realX, this._realY, tw, th);
    const dx = $gameMap.deltaX(targetX / tw, foot.x / tw) * tw;
    const dy = $gameMap.deltaY(targetY / th, foot.y / th) * th;
    const dist = Math.hypot(dx, dy);
    const maxSpeedPx = this.distancePerFrame() * tw;
    const stepDist = Math.min(dist, maxSpeedPx);
    const stepX = dist > 1e-6 ? (dx / dist) * stepDist : 0;
    const stepY = dist > 1e-6 ? (dy / dist) * stepDist : 0;

    this._pixelMoveActive = true;
    const hitbox = this.pixelHitbox();
    const extraObstacles = moveOptions?.extraObstacles ?? collectObstaclesForCharacter(this, playerHitbox, eventHitbox);

    return stepCharacterPixelMove(this, stepX, stepY, {
      world: $gameMapCollision,
      map: $gameMap,
      hitbox,
      moveOptions: {
        cornerNudge: movementOptions.cornerNudge,
        ...moveOptions,
        extraObstacles,
      },
    });
  };

  Game_Event.prototype.moveTowardPixel = function (x, y, options) {
    const result = Game_CharacterBase.prototype.moveTowardPixel.call(this, x, y, options);
    if (
      result.collided &&
      !this.isJumping() &&
      this.isNormalPriority() &&
      this.isTriggerIn([2]) &&
      !$gameMap.isEventRunning()
    ) {
      const probe = buildTouchProbeShape(result.shape, touchExpand);
      if (computeOverlap(probe, $gamePlayer.getCollisionShape())) {
        this.start();
      }
    }
    return result;
  };

  Game_CharacterBase.prototype.moveTowardCharacterPixel = function (target, moveOptions) {
    const foot = characterFootPosition(target._realX, target._realY, $gameMap.tileWidth(), $gameMap.tileHeight());
    return this.moveTowardPixel(foot.x, foot.y, moveOptions);
  };

  // Parse <hitbox:...> tags whenever an event page activates.
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_Event.setupPageSettings.
  const { setupPageSettings } = Game_Event.prototype;
  Game_Event.prototype.setupPageSettings = function () {
    setupPageSettings.call(this);
    const note = this.event()?.note ?? '';
    const comments = extractPageComments(this.list());
    const parsed = resolveEventHitbox(note, comments, eventHitbox);
    if (!parsed) {
      this._pixelHitbox = undefined;
      this._pixelNoHitbox = false;
    } else if (parsed.kind === 'none') {
      this._pixelHitbox = undefined;
      this._pixelNoHitbox = true;
    } else {
      this._pixelHitbox = parsed.config;
      this._pixelNoHitbox = false;
    }
  };

  if (!movementOptions.enabled) {
    return;
  }

  // Hook player event trigger checks for pixel-accurate Here / Touch / Action triggers.
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_Player trigger methods.
  const { checkEventTriggerHere, checkEventTriggerThere, checkEventTriggerTouch, triggerTouchAction } =
    Game_Player.prototype;

  Game_Player.prototype.checkEventTriggerHere = function (triggers) {
    if (!this._pixelMoveActive) {
      checkEventTriggerHere.call(this, triggers);
      return;
    }
    if (!this.canStartLocalEvents() || $gameMap.isEventRunning()) {
      return;
    }
    const playerShape = this.getCollisionShape();
    const candidates = collectEventCandidates(this, triggers, eventHitbox, false);
    const hits = findOverlappingEvents(playerShape, playerShape, candidates, false);
    for (const event of hits) {
      event.start();
    }
  };

  Game_Player.prototype.checkEventTriggerThere = function (triggers) {
    if (!this._pixelMoveActive) {
      checkEventTriggerThere.call(this, triggers);
      return;
    }
    if (!this.canStartLocalEvents() || $gameMap.isEventRunning()) {
      return;
    }
    const candidates = collectEventCandidates(this, triggers, eventHitbox);
    findFrontEvent(this, candidates, actionReach)?.start();
  };

  Game_Player.prototype.triggerTouchAction = function () {
    const x = $gameTemp.destinationX();
    const y = $gameTemp.destinationY();
    if (
      !this._pixelMoveActive ||
      x === null ||
      y === null ||
      !this.canStartLocalEvents() ||
      $gameMap.isEventRunning()
    ) {
      return triggerTouchAction.call(this);
    }

    const candidates = collectEventCandidates(this, [0, 1, 2], eventHitbox).filter(({ event }) => event.pos(x, y));
    if (candidates.length === 0) {
      return triggerTouchAction.call(this);
    }
    const playerShape = this.getCollisionShape();
    const [here] = findOverlappingEvents(playerShape, playerShape, candidates, false);
    const target = here ?? findFrontEvent(this, candidates, actionReach);
    if (!target) {
      return false;
    }
    target.start();
    return $gameMap.setupStartingEvent();
  };

  Game_Player.prototype.checkEventTriggerTouch = function (x, y) {
    if (!this._pixelMoveActive) {
      checkEventTriggerTouch.call(this, x, y);
      return;
    }
    if (!this.canStartLocalEvents() || $gameMap.isEventRunning()) {
      return;
    }
    const playerShape = this.getCollisionShape();
    const touchProbe = buildTouchProbeShape(playerShape, touchExpand);
    const candidates = collectEventCandidates(this, [1, 2], eventHitbox, true);
    const hits = findOverlappingEvents(touchProbe, playerShape, candidates, true);
    if (hits.length > 0) {
      hits[0].start();
    }
  };
}
