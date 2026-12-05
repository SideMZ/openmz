import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { installPixelMoveTasks } from '../../src/pixel-move-task.ts';
import { installPlayerPixelMovement } from '../../src/pixel-movement.ts';
import { MapCollisionWorld } from '../../src/world.ts';

const objects = readFileSync(new URL('../../../../vendor/js/rmmz_objects.js', import.meta.url), 'utf8');

afterEach(() => vi.unstubAllGlobals());

const xWithDirection = (x: number, d: number) => x + (d === 6 ? 1 : d === 4 ? -1 : 0);
const yWithDirection = (y: number, d: number) => y + (d === 2 ? 1 : d === 8 ? -1 : 0);

function createParty(loop = false) {
  const roundX = (x: number) => (loop ? ((x % 10) + 10) % 10 : x);
  const globals = {
    Input: { dir8: 0, isTriggered: () => false },
    $dataSystem: { optFollowers: true, optTransparent: false },
    $gameMessage: { isBusy: () => false },
    $gameTemp: { clearDestination() {}, isDestinationValid: () => false, isPlaytest: () => false },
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
      isValid: (x: number, y: number) => x >= 0 && x < 10 && y >= 0 && y < 10,
      isEventRunning: () => false,
      isDashDisabled: () => true,
      setupStartingEvent: () => false,
      events: () => [],
      eventsXy: () => [],
      boat: () => undefined,
      ship: () => undefined,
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
  const context = createContext({ ...globals });
  runInContext('Array.prototype.clone = function () { return this.slice(); };', context);
  runInContext(objects, context);
  for (const [key, value] of Object.entries(globals)) {
    vi.stubGlobal(key, value);
  }
  for (const key of ['Game_CharacterBase', 'Game_Player', 'Game_Follower', 'Game_Followers', 'Game_Interpreter']) {
    vi.stubGlobal(key, context[key]);
  }
  installPlayerPixelMovement();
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
  return { player, followers, first, second, walk };
}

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
