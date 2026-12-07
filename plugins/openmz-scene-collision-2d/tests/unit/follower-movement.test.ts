import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { Node2D } from '@openmz/plugin-scene-core';
import { afterEach, expect, it, vi } from 'vitest';
import { SolidBody2D, TriggerArea2D } from '../../src/collision/collision-object.ts';
import { RectShape2D } from '../../src/collision/shape-nodes.ts';
import { installEventCollisionAndTriggers } from '../../src/movement/event.ts';
import { installPixelMoveTasks } from '../../src/movement/pixel-move-task.ts';
import { defaultPixelMovementOptions } from '../../src/movement/options.ts';
import { installPlayerPixelMovement } from '../../src/movement/player.ts';
import { MapCollisionWorld } from '../../src/collision/world.ts';

const objects = readFileSync(new URL('../../../../vendor/js/rmmz_objects.js', import.meta.url), 'utf8');

afterEach(() => vi.unstubAllGlobals());

const xWithDirection = (x: number, d: number) => x + (d === 6 ? 1 : d === 4 ? -1 : 0);
const yWithDirection = (y: number, d: number) => y + (d === 2 ? 1 : d === 8 ? -1 : 0);

function createParty(loop = false, pixelInput = true, overrides: Partial<typeof defaultPixelMovementOptions> = {}) {
  const roundX = (x: number) => (loop ? ((x % 10) + 10) % 10 : x);
  const vehicle = { isThrough: () => true, pos: () => false, posNt: () => false };
  const events: Array<
    Pick<
      Game_Event,
      | '_realX'
      | '_realY'
      | '_erased'
      | '_pageIndex'
      | 'isThrough'
      | 'isNormalPriority'
      | 'isTriggerIn'
      | 'pos'
      | 'start'
    >
  > = [];
  let destination: { x: number; y: number } | undefined;
  const globals = {
    Input: { dir8: 0, isPressed: () => false, isTriggered: () => false },
    TouchInput: { isLongPressed: () => false, isTriggered: () => false },
    $dataMap: { events: [null, { x: 1, y: 2, pages: [] }] },
    Graphics: { width: 816, height: 624 },
    ImageManager: { isObjectCharacter: () => false },
    $dataSystem: { optFollowers: true, optTransparent: false },
    $gameMessage: { isBusy: () => false },
    $gameTemp: {
      setDestination(x: number, y: number) {
        destination = { x, y };
      },
      clearDestination() {
        destination = undefined;
      },
      destinationX: () => destination?.x ?? null,
      destinationY: () => destination?.y ?? null,
      isDestinationValid: () => destination !== undefined,
      isPlaytest: () => false,
    },
    $gameParty: {
      maxBattleMembers: () => 3,
      battleMembers: () => [{}, {}, {}],
      increaseSteps() {},
      onPlayerWalk() {},
      hasEncounterNone: () => true,
    },
    $gameMapCollision: new MapCollisionWorld(),
    $gameMap: {
      tileWidth: () => 48,
      tileHeight: () => 48,
      adjustX: (x: number) => x,
      adjustY: (y: number) => y,
      isLadder: () => false,
      isBush: () => false,
      isCounter: () => false,
      width: () => 10,
      height: () => 10,
      isLoopHorizontal: () => loop,
      isPassable: () => true,
      isValid: (x: number, y: number) => x >= 0 && x < 10 && y >= 0 && y < 10,
      isEventRunning: () => false,
      isDashDisabled: () => true,
      setupStartingEvent: () => false,
      events: () => events,
      eventsXy: (x: number, y: number) => events.filter((event) => event.pos(x, y)),
      eventsXyNt: (x: number, y: number) => events.filter((event) => event.pos(x, y) && !event.isThrough()),
      vehicle: () => null,
      boat: () => vehicle,
      ship: () => vehicle,
      airship: () => vehicle,
      deltaX(x1: number, x2: number) {
        const dx = x1 - x2;
        return loop && Math.abs(dx) > 5 ? dx - Math.sign(dx) * 10 : dx;
      },
      deltaY: (y1: number, y2: number) => y1 - y2,
      xWithDirection,
      yWithDirection,
      roundX,
      roundY: (y: number) => y,
      roundXWithDirection: (x: number, d: number) => roundX(xWithDirection(x, d)),
      roundYWithDirection: yWithDirection,
    },
  };
  const world = globals.$gameMapCollision;
  world.setTileMap(globals.$gameMap);
  const context = createContext({ ...globals });
  runInContext('Array.prototype.clone = function () { return this.slice(); };', context);
  runInContext(objects, context);
  for (const [key, value] of Object.entries(globals)) {
    vi.stubGlobal(key, value);
  }
  for (const key of [
    'Game_CharacterBase',
    'Game_Player',
    'Game_Follower',
    'Game_Followers',
    'Game_Event',
    'Game_Interpreter',
  ]) {
    vi.stubGlobal(key, context[key]);
  }
  const options = { ...defaultPixelMovementOptions, enabled: pixelInput, ...overrides };
  installPlayerPixelMovement(options);
  installEventCollisionAndTriggers(options);
  installPixelMoveTasks();

  const player = new Game_Player();
  vi.stubGlobal('$gamePlayer', player);
  Object.assign(context, { $gamePlayer: player });
  player.updateScroll = () => {};
  player.setThrough(true);
  const followers = player.followers();
  const [first, second] = followers.data();

  function walk(direction: number, frames: number): void {
    globals.Input.dir8 = direction;
    for (let frame = 0; frame < frames; frame++) {
      player.update(true);
    }
  }
  return { player, followers, first, second, walk, world, events, temp: globals.$gameTemp };
}

it('runs event pixel tasks and preserves grid movement with player pixel input disabled', () => {
  const { player } = createParty(false, false);
  player.setThrough(false);
  player.setPosition(2, 2);
  const event = new Game_Event(1, 1);
  event.setThrough(false);
  event.setPriorityType(1);
  event._trigger = 2;
  const start = vi.spyOn(event, 'start').mockImplementation(() => {});
  event.startPixelMoveBy(48, 0);
  for (let frame = 0; frame < 32 && event.hasActivePixelMoveTask(); frame++) {
    event.update();
  }
  expect(event.hasActivePixelMoveTask()).toBe(false);
  expect(event._realX).toBeCloseTo(1.5);
  expect(start).toHaveBeenCalled();

  start.mockClear();
  const options = { extraObstacles: [player.getCollisionShape()] };
  event.setPriorityType(0);
  expect(event.moveTowardPixel(120, 144, options).collided).toBe(true);
  event.setPriorityType(1);
  event._jumpCount = 1;
  expect(event.moveTowardPixel(120, 144, options).collided).toBe(true);
  expect(start).not.toHaveBeenCalled();

  player.setPixelPosition(120, 144);
  player.setThrough(true);
  player.executeMove(6);
  expect(player.isMoving()).toBe(true);
  player.updateMove();
  expect(player._realX).toBeGreaterThan(2);
});

it('follows the player through a turn one tile apart and stops with the player', () => {
  const { player, first, second, walk } = createParty();
  player.setPixelPosition(120, 144);
  walk(6, 32);
  walk(2, 12);

  expect(player._realY).toBeCloseTo(2.75);
  expect(first._realX).toBeCloseTo(3.75);
  expect(second._realX).toBeCloseTo(2.75);
  expect(first._realY).toBeCloseTo(2);
  expect(second._realY).toBeCloseTo(2);

  walk(0, 6);
  expect(first._realX).toBeCloseTo(3.75);
  expect(first.isMoving()).toBe(false);
  expect(second.isMoving()).toBe(false);

  player.forceMoveRoute({
    list: [
      { code: 3, parameters: [] },
      { code: 0, parameters: [] },
    ],
    repeat: false,
    skippable: false,
    wait: false,
  });
  walk(0, 20);
  expect(first.isMoving()).toBe(false);
  expect(first._realY).toBe(player.y);
});

it('follows across the horizontal seam, gathers at fractional coordinates, and resets on teleport', () => {
  const { player, followers, first, second, walk } = createParty(true);
  player.setPixelPosition(492, 126);
  walk(6, 32);

  expect(player._realX).toBeCloseTo(1.75);
  expect(first._realX).toBeCloseTo(0.75);
  expect(second._realX).toBeCloseTo(9.75);

  player.gatherFollowers();
  walk(0, 31);
  expect(followers.areGathering()).toBe(true);
  walk(0, 2);
  expect(followers.areGathering()).toBe(false);
  expect(first._realX).toBeCloseTo(player._realX);
  expect(second._realX).toBeCloseTo(player._realX);
  expect(first._realY).toBeCloseTo(player._realY);

  walk(6, 20);
  player.setPixelPosition(228, 120);
  walk(0, 1);
  expect(first._realX).toBeCloseTo(4.25);
  expect(second._realX).toBeCloseTo(4.25);
  expect(first._realY).toBeCloseTo(1.5);
});

it('starts a diagonal click route at the real position and lets directional input cancel it', () => {
  const { player, first, temp, walk } = createParty();
  player.setThrough(false);
  player.setPixelPosition(132, 150);
  temp.setDestination(5, 5);
  const { _realX: startX, _realY: startY } = player;
  walk(0, 1);

  expect(player._realX).toBeGreaterThan(startX);
  expect(player._realY).toBeGreaterThan(startY);
  expect(Math.hypot(player._realX - startX, player._realY - startY)).toBeCloseTo(player.distancePerFrame());
  walk(0, 24);
  expect(first._realX).toBeGreaterThan(startX);
  expect(first._realY).toBeGreaterThan(startY);

  walk(4, 1);
  expect(temp.isDestinationValid()).toBe(false);
  const { _realX: stoppedX, _realY: stoppedY } = player;
  walk(0, 10);
  expect(player._realX).toBe(stoppedX);
  expect(player._realY).toBe(stoppedY);
});

it('takes the short click route across a looping map seam', () => {
  const { player, temp, walk } = createParty(true);
  player.setThrough(false);
  player.setPixelPosition(492, 144);
  temp.setDestination(1, 2);
  walk(0, 21);

  expect(player._realX).toBeCloseTo(1);
  expect(player._realY).toBeCloseTo(2);
  expect(temp.isDestinationValid()).toBe(false);
});

it('replans a click route when a scene collider blocks it mid-walk', () => {
  const { player, world, temp, walk } = createParty();
  player.setThrough(false);
  player.setPixelPosition(120, 144);
  temp.setDestination(6, 2);
  walk(0, 6);

  const root = new Node2D('map');
  const wall = new SolidBody2D('wall');
  wall.x = 168;
  wall.y = 72;
  const wallShape = new RectShape2D('box');
  wallShape.width = 24;
  wallShape.height = 132;
  wallShape.anchorX = 0;
  wallShape.anchorY = 0;
  wall.addChild(wallShape);
  root.addChild(wall);
  world.setRoot(root);

  let detour = 0;
  for (let frame = 0; frame < 160 && temp.isDestinationValid(); frame++) {
    walk(0, 1);
    detour = Math.max(detour, Math.abs(player._realY - 2));
    expect(world.testOverlap(player.getCollisionShape())).toBe(false);
  }
  expect(detour).toBeGreaterThan(1);
  expect(player._realX).toBeCloseTo(6);
  expect(player._realY).toBeCloseTo(2);
  expect(temp.isDestinationValid()).toBe(false);
});

it('stops in interaction range of a clicked solid event and activates it', () => {
  const { player, events, temp, walk } = createParty();
  const start = vi.fn();
  events.push({
    _realX: 4,
    _realY: 2,
    _erased: false,
    _pageIndex: 0,
    isThrough: () => false,
    isNormalPriority: () => true,
    isTriggerIn: (triggers) => triggers.includes(0),
    pos: (x, y) => x === 4 && y === 2,
    start,
  });
  player.setThrough(false);
  player.setPixelPosition(120, 144);
  temp.setDestination(4, 2);
  walk(0, 48);

  expect(player._realX).toBeCloseTo(3.5);
  expect(player._realY).toBeCloseTo(2);
  expect(start).toHaveBeenCalledTimes(1);
  expect(temp.isDestinationValid()).toBe(false);
});

it('updates player trigger enter/exit on setPixelPosition, MoveToPixel, and dynamic trigger motion', () => {
  const { player, world, walk } = createParty();
  const root = new Node2D('map');
  const zone = new TriggerArea2D('zone');
  zone.x = 200;
  zone.y = 120;
  const zoneShape = new RectShape2D('box');
  zoneShape.width = 48;
  zoneShape.height = 48;
  zoneShape.anchorX = 0;
  zoneShape.anchorY = 0;
  zone.addChild(zoneShape);
  root.addChild(zone);
  world.setRoot(root);

  const entered = vi.fn();
  const exited = vi.fn();
  zone.bodyEntered.connect(entered);
  zone.bodyExited.connect(exited);

  // Teleport directly inside via setPixelPosition.
  player.setPixelPosition(224, 150);
  expect(entered).toHaveBeenCalledTimes(1);
  expect(entered).toHaveBeenCalledWith(player);

  // Move out via MoveToPixel task.
  player.startPixelMoveTo(100, 150);
  for (let frame = 0; frame < 60 && player.hasActivePixelMoveTask(); frame++) {
    walk(0, 1);
  }
  expect(exited).toHaveBeenCalledTimes(1);

  // Player stands still while the trigger zone moves onto the player.
  zone.x = 80;
  walk(0, 1);
  expect(entered).toHaveBeenCalledTimes(2);
});

it('prevents grid-based canPass from tunneling through thin SolidBody2D walls', () => {
  const { player, world } = createParty(false, false);
  player.setThrough(false);
  player.setPosition(2, 2);

  const root = new Node2D('map');
  const thinWall = new SolidBody2D('thin');
  // Tile 2 center is x=120, tile 3 center is x=168; place a 2px thin wall right at the seam x=144.
  thinWall.x = 143;
  thinWall.y = 96;
  const thinShape = new RectShape2D('box');
  thinShape.width = 2;
  thinShape.height = 48;
  thinShape.anchorX = 0;
  thinShape.anchorY = 0;
  thinWall.addChild(thinShape);
  root.addChild(thinWall);
  world.setRoot(root);

  expect(player.canPass(2, 2, 6)).toBe(false);
});

it('takes the shortest path across a looping seam for MoveToPixel and collides with seam events', () => {
  const { player, events, walk } = createParty(true);
  player.setThrough(false);
  // Map width = 10 tiles = 480px. Start near right seam at foot x = 468 (tile 9.25).
  player.setPixelPosition(468, 144);

  // Move to foot x = 24 (tile 0) should travel +36px across the seam, not -444px left.
  player.startPixelMoveTo(24, 144);
  walk(0, 2);
  expect(player._direction).toBe(6);
  for (let frame = 0; frame < 20 && player.hasActivePixelMoveTask(); frame++) {
    walk(0, 1);
  }
  expect(player._realX).toBeCloseTo(0, 2);

  // Place a solid event at tile (0, 2) and walk right from tile (9.25, 2) across the seam.
  events.push({
    _realX: 0,
    _realY: 2,
    _erased: false,
    _pageIndex: 0,
    isThrough: () => false,
    isNormalPriority: () => true,
    isTriggerIn: () => false,
    pos: (x, y) => x === 0 && y === 2,
    start: vi.fn(),
  });
  player.setPixelPosition(468, 144);
  walk(6, 12);
  expect(player._realX).toBeGreaterThan(9);
});

it('respects custom followerSpacing and default eventHitbox options', () => {
  const { player, first, second, walk } = createParty(false, true, {
    followerSpacing: 0.5,
    eventHitbox: {
      shape: 'rect',
      radius: 12,
      width: 30,
      height: 18,
      offsetX: 2,
      offsetY: -4,
      mask: 3,
    },
  });
  player.setPixelPosition(120, 144);
  walk(6, 32);

  expect(player._realX).toBeCloseTo(4);
  expect(first._realX).toBeCloseTo(3.5);
  expect(second._realX).toBeCloseTo(3);

  const event = new Game_Event(1, 1);
  expect(event.pixelHitbox()).toMatchObject({
    shape: 'rect',
    width: 30,
    height: 18,
    offsetX: 2,
    offsetY: -4,
    mask: 3,
  });
});

it('ignores player input during an active pixel move task, collides followers with events, and honors character layer', () => {
  const { player, events, walk, world } = createParty(false, true);
  player.setThrough(false);
  player.setPixelPosition(120, 144);
  player.startPixelMoveTo(168, 144);
  walk(4, 1);
  // Task moves player right (+x), ignoring left input (dir8=4).
  expect(player._realX).toBeGreaterThan(2);
  player.stopPixelMove();

  // Follower collides with a normal-priority event blocking its path.
  const followerEnv = createParty(false, true);
  followerEnv.player.setThrough(false);
  followerEnv.player.setPixelPosition(120, 144);
  followerEnv.first.setPixelPosition(72, 144);
  followerEnv.events.push({
    _realX: 2,
    _realY: 3,
    _erased: false,
    _pageIndex: 0,
    isThrough: () => false,
    isNormalPriority: () => true,
    isTriggerIn: () => false,
    pos: (x, y) => x === 2 && y === 3,
    start: vi.fn(),
  });
  followerEnv.walk(6, 12);
  expect(followerEnv.first._realX).toBeLessThan(2);

  // SolidBody2D.mask filters movement when character hitbox specifies layer.
  const root = new Node2D('root');
  const body = new SolidBody2D('body');
  body.mask = 0b01;
  const rect = new RectShape2D('rect');
  rect.width = 48;
  rect.height = 48;
  body.addChild(rect);
  body.x = 168;
  body.y = 144;
  root.addChild(body);
  root.activateTree();
  world.setRoot(root);
  events.splice(0, events.length);
  player.setPixelHitbox({ ...player.pixelHitbox(), layer: 0b10 });
  player.setPixelPosition(120, 144);
  walk(6, 20);
  expect(player._realX).toBeGreaterThan(3);
});
