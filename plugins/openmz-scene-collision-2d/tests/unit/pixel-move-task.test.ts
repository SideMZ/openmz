import { describe, expect, it } from 'vitest';
import { createCircleShape } from '../../src/collision/shapes.ts';
import {
  createMoveToPixelTask,
  createMoveTowardCharacterTask,
  stepPixelMoveTask,
} from '../../src/movement/pixel-move-task.ts';
import type { PixelMoveTask, PixelTaskActor } from '../../src/movement/pixel-move-task.ts';

function createMockTaskActor(options: {
  x?: number;
  y?: number;
  speed?: number;
  blocked?: boolean;
  targetX?: number;
  targetY?: number;
}) {
  let x = options.x ?? 0;
  let y = options.y ?? 0;
  const speed = options.speed ?? 4;
  let blocked = options.blocked ?? false;
  let targetX = options.targetX ?? 100;
  let targetY = options.targetY ?? 0;

  const actor: PixelTaskActor = {
    getFootPosition: () => ({ x, y }),
    getStepSpeedPx: () => speed,
    moveByStep: (dxPx, dyPx, ignoreCollision) => {
      if (blocked && !ignoreCollision) {
        return {
          x: 0,
          y: 0,
          shape: createCircleShape(x, y, 12),
          hitX: true,
          hitY: false,
          collided: true,
          hitColliders: [],
          hitTile: true,
          triggers: [],
        };
      }
      x += dxPx;
      y += dyPx;
      return {
        x: dxPx,
        y: dyPx,
        shape: createCircleShape(x, y, 12),
        hitX: false,
        hitY: false,
        collided: false,
        hitColliders: [],
        hitTile: false,
        triggers: [],
      };
    },
    resolveTargetFoot: () => ({ x: targetX, y: targetY }),
  };

  return {
    actor,
    getPos: () => ({ x, y }),
    setBlocked: (value: boolean) => {
      blocked = value;
    },
    setTarget: (nx: number, ny: number) => {
      targetX = nx;
      targetY = ny;
    },
  };
}

describe('pixel-move-task', () => {
  it('advances a toPixel task over multiple frames until arrival', () => {
    const mock = createMockTaskActor({ x: 0, y: 0, speed: 5 });
    let task: PixelMoveTask | undefined = createMoveToPixelTask(12, 0);

    let frames = 0;
    while (task && frames < 10) {
      const outcome = stepPixelMoveTask(task, mock.actor);
      frames++;
      task = outcome.done ? undefined : outcome.nextTask;
    }

    expect(frames).toBe(3);
    expect(mock.getPos().x).toBeCloseTo(12, 4);
    expect(mock.getPos().y).toBeCloseTo(0, 4);
  });

  it('respects skippable and ignoreCollision when blocked', () => {
    const mock = createMockTaskActor({ x: 0, y: 0, speed: 4, blocked: true });

    const skippableOutcome = stepPixelMoveTask(createMoveToPixelTask(20, 0, { skippable: true }), mock.actor);
    expect(skippableOutcome.done).toBe(true);
    expect(skippableOutcome.moved).toBe(false);

    const persistentOutcome = stepPixelMoveTask(createMoveToPixelTask(20, 0, { skippable: false }), mock.actor);
    expect(persistentOutcome.done).toBe(false);
    expect(persistentOutcome.nextTask).toBeDefined();

    const ghostOutcome = stepPixelMoveTask(
      createMoveToPixelTask(20, 0, { ignoreCollision: true, skippable: true }),
      mock.actor,
    );
    expect(ghostOutcome.done).toBe(false);
    expect(ghostOutcome.moved).toBe(true);
    expect(mock.getPos().x).toBeCloseTo(4, 4);
  });

  it('tracks a moving target character and stops at stopDistance or maxDistance', () => {
    const mock = createMockTaskActor({ x: 0, y: 0, speed: 10, targetX: 40, targetY: 0 });
    let task: PixelMoveTask | undefined = createMoveTowardCharacterTask(-1, { stopDistance: 15 });

    let frames = 0;
    while (task && frames < 10) {
      const outcome = stepPixelMoveTask(task, mock.actor);
      frames++;
      task = outcome.done ? undefined : outcome.nextTask;
    }

    expect(frames).toBe(3);
    expect(mock.getPos().x).toBeCloseTo(25, 4);

    // Max travel budget caps total distance even if target is far away.
    const budgetMock = createMockTaskActor({ x: 0, y: 0, speed: 8, targetX: 200, targetY: 0 });
    let budgetTask: PixelMoveTask | undefined = createMoveTowardCharacterTask(-1, {
      stopDistance: 10,
      maxDistance: 20,
    });
    let budgetFrames = 0;
    while (budgetTask && budgetFrames < 10) {
      const outcome = stepPixelMoveTask(budgetTask, budgetMock.actor);
      budgetFrames++;
      budgetTask = outcome.done ? undefined : outcome.nextTask;
    }

    expect(budgetFrames).toBe(3);
    expect(budgetMock.getPos().x).toBeCloseTo(20, 4);
  });

  it('uses exact actor speed below 0.5px without clamping up', () => {
    const mock = createMockTaskActor({ x: 0, y: 0, speed: 0.375 });
    const outcome = stepPixelMoveTask(createMoveToPixelTask(20, 0), mock.actor);
    expect(outcome.done).toBe(false);
    expect(outcome.moved).toBe(true);
    expect(mock.getPos().x).toBeCloseTo(0.375, 5);
  });
});
