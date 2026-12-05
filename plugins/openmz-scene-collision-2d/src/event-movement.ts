import { characterFootPosition, defaultCharacterHitbox, getCharacterCollisionShape } from './character-hitbox.ts';
import type { CharacterHitboxConfig } from './character-hitbox.ts';
import { extractPageComments, resolveEventHitbox } from './event-hitbox.ts';
import { stepCharacterPixelMove } from './pixel-movement.ts';
import type { PixelMovementOptions } from './pixel-movement.ts';
import { computeOverlap } from './shapes.ts';
import type { CollisionShape } from './shapes.ts';
import { buildActionProbeShape, buildTouchProbeShape, findOverlappingEvents } from './triggers.ts';
import type { TriggerEventCandidate } from './triggers.ts';
import type { MoveOptions, MoveResult } from './world.ts';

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

function collectEventCandidates(
  triggers: Array<number>,
  defaultEventHitbox: CharacterHitboxConfig,
): Array<TriggerEventCandidate<Game_Event>> {
  const tw = $gameMap.tileWidth();
  const th = $gameMap.tileHeight();
  const candidates: Array<TriggerEventCandidate<Game_Event>> = [];

  for (const event of $gameMap.events()) {
    if (event._erased || event._pageIndex < 0) {
      continue;
    }
    const hitbox = event._pixelHitbox ?? defaultEventHitbox;
    candidates.push({
      event,
      shape: getCharacterCollisionShape(event._realX, event._realY, tw, th, hitbox),
      normalPriority: event.isNormalPriority(),
      matchesTrigger: event.isTriggerIn(triggers),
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
      obstacles.push(getCharacterCollisionShape(event._realX, event._realY, tw, th, event._pixelHitbox ?? eventHitbox));
    }
  }

  if (self !== $gamePlayer && !$gamePlayer.isThrough() && self.isNormalPriority()) {
    obstacles.push(
      getCharacterCollisionShape(
        $gamePlayer._realX,
        $gamePlayer._realY,
        tw,
        th,
        $gamePlayer._pixelHitbox ?? playerHitbox,
      ),
    );
  }

  for (const vehicle of [$gameMap.boat(), $gameMap.ship()]) {
    if (vehicle && vehicle !== self && !vehicle.isThrough() && vehicle._mapId === $gameMap.mapId()) {
      obstacles.push(getCharacterCollisionShape(vehicle._realX, vehicle._realY, tw, th, eventHitbox));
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

  // Ensure grid-based move routes & autonomous movement respect Collider2D nodes.
  Game_CharacterBase.prototype.canPass = function (x, y, d) {
    if (!canPass.call(this, x, y, d)) {
      return false;
    }
    if (this.isThrough() || this.isDebugThrough() || !this.hasPixelHitbox()) {
      return true;
    }
    const x2 = $gameMap.roundXWithDirection(x, d);
    const y2 = $gameMap.roundYWithDirection(y, d);
    const hitbox = this._pixelHitbox ?? (this === $gamePlayer ? playerHitbox : eventHitbox);
    const targetShape = getCharacterCollisionShape(x2, y2, $gameMap.tileWidth(), $gameMap.tileHeight(), hitbox);
    return !$gameMapCollision.testOverlap(targetShape, {
      includeTiles: false,
      mask: hitbox.mask,
    });
  };

  Game_CharacterBase.prototype.moveTowardPixel = function (targetX, targetY, moveOptions) {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const foot = characterFootPosition(this._realX, this._realY, tw, th);
    const dx = targetX - foot.x;
    const dy = targetY - foot.y;
    const dist = Math.hypot(dx, dy);
    const maxSpeedPx = this.distancePerFrame() * tw;
    const stepDist = Math.min(dist, maxSpeedPx);
    const stepX = dist > 1e-6 ? (dx / dist) * stepDist : 0;
    const stepY = dist > 1e-6 ? (dy / dist) * stepDist : 0;

    this._pixelMoveActive = true;
    const hitbox = this._pixelHitbox ?? (this === $gamePlayer ? playerHitbox : eventHitbox);
    const extraObstacles = moveOptions?.extraObstacles ?? collectObstaclesForCharacter(this, playerHitbox, eventHitbox);

    const result = stepCharacterPixelMove(this, stepX, stepY, {
      world: $gameMapCollision,
      map: $gameMap,
      hitbox,
      moveOptions: {
        cornerNudge: movementOptions.cornerNudge,
        ...moveOptions,
        extraObstacles,
      },
    });

    // If an Event Touch event bumps into the player during pixel movement, start it.
    if (
      // oxlint-disable-next-line @nkzw/no-instanceof -- Only Game_Event triggers Event Touch on player contact.
      this instanceof Game_Event &&
      result.collided &&
      !$gameMap.isEventRunning() &&
      this.isTriggerIn([2])
    ) {
      const touchProbe = buildTouchProbeShape(result.shape, touchExpand);
      const playerShape = $gamePlayer.getCollisionShape();
      if (computeOverlap(touchProbe, playerShape)) {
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
    const candidates = collectEventCandidates(triggers, eventHitbox);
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
    const candidates = collectEventCandidates(triggers, eventHitbox);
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

    const candidates = collectEventCandidates([0, 1, 2], eventHitbox).filter(({ event }) => event.pos(x, y));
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
    const candidates = collectEventCandidates([1, 2], eventHitbox);
    const hits = findOverlappingEvents(touchProbe, playerShape, candidates, true);
    if (hits.length > 0) {
      hits[0].start();
    }
  };
}
