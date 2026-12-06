import { createSignal } from '@openmz/plugin-scene-core';
import type { Node } from '@openmz/plugin-scene-core';
import type { TriggerArea2D } from './collision-object.ts';
import { computeOverlap, createRectShape, expandAabb, shapeBounds } from './shapes.ts';
import type { CollisionShape, RectShape } from './shapes.ts';

export type TriggerBody = Game_CharacterBase | Node | { readonly id: string | number };

export interface TriggerEventCandidate<T = unknown> {
  readonly event: T;
  readonly shape: CollisionShape;
  readonly normalPriority: boolean;
  readonly matchesTrigger: boolean;
}

export interface TriggerUpdateResult {
  readonly entered: ReadonlyArray<TriggerArea2D>;
  readonly exited: ReadonlyArray<TriggerArea2D>;
}

/**
 * Build a pixel-space probe rectangle extending `reachPx` in front of `actorShape`
 * along the character's 4-way facing direction (`2 | 4 | 6 | 8`).
 */
export function buildActionProbeShape(actorShape: CollisionShape, direction: RMMZ.Direction, reachPx = 16): RectShape {
  const bounds = shapeBounds(actorShape);
  const reach = Math.max(1, reachPx);
  if (direction === 8) {
    return createRectShape(bounds.minX, bounds.minY - reach, bounds.maxX, bounds.minY);
  }
  if (direction === 2) {
    return createRectShape(bounds.minX, bounds.maxY, bounds.maxX, bounds.maxY + reach);
  }
  if (direction === 4) {
    return createRectShape(bounds.minX - reach, bounds.minY, bounds.minX, bounds.maxY);
  }
  return createRectShape(bounds.maxX, bounds.minY, bounds.maxX + reach, bounds.maxY);
}

/**
 * Build a slightly expanded rectangle around `actorShape` for flush-contact touch triggers.
 */
export function buildTouchProbeShape(actorShape: CollisionShape, expandPx = 2): RectShape {
  const expanded = expandAabb(shapeBounds(actorShape), Math.max(0, expandPx));
  return createRectShape(expanded.minX, expanded.minY, expanded.maxX, expanded.maxY);
}

function shapeCenterDistanceSq(a: CollisionShape, b: CollisionShape): number {
  const ab = shapeBounds(a);
  const bb = shapeBounds(b);
  const ax = (ab.minX + ab.maxX) * 0.5;
  const ay = (ab.minY + ab.maxY) * 0.5;
  const bx = (bb.minX + bb.maxX) * 0.5;
  const by = (bb.minY + bb.maxY) * 0.5;
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

/**
 * Find all event candidates overlapping `probeShape` matching `normalPriority`,
 * sorted from nearest to farthest relative to `originShape`.
 */
export function findOverlappingEvents<T>(
  probeShape: CollisionShape,
  originShape: CollisionShape,
  candidates: ReadonlyArray<TriggerEventCandidate<T>>,
  normalPriority: boolean,
): Array<T> {
  const matched: Array<{ readonly event: T; readonly distSq: number }> = [];
  for (const candidate of candidates) {
    if (!candidate.matchesTrigger || candidate.normalPriority !== normalPriority) {
      continue;
    }
    if (computeOverlap(probeShape, candidate.shape)) {
      matched.push({
        event: candidate.event,
        distSq: shapeCenterDistanceSq(originShape, candidate.shape),
      });
    }
  }
  matched.sort((a, b) => a.distSq - b.distSq);
  return matched.map((item) => item.event);
}

/**
 * Tracks per-body overlapping `TriggerArea2D` sensors and emits unified enter/exit signals
 * even when an area is composed of multiple child `*Shape2D` nodes.
 */
export class TriggerTracker {
  readonly #active = new Map<TriggerBody, Set<TriggerArea2D>>();
  readonly #entered = createSignal<[area: TriggerArea2D, body: TriggerBody]>();
  readonly #exited = createSignal<[area: TriggerArea2D, body: TriggerBody]>();

  readonly entered = Object.freeze({ connect: this.#entered.connect });
  readonly exited = Object.freeze({ connect: this.#exited.connect });

  activeTriggersFor(body: TriggerBody): ReadonlyArray<TriggerArea2D> {
    const set = this.#active.get(body);
    return set ? [...set] : [];
  }

  update(body: TriggerBody, overlapping: ReadonlyArray<TriggerArea2D>): TriggerUpdateResult {
    const prev = this.#active.get(body) ?? new Set<TriggerArea2D>();
    const next = new Set<TriggerArea2D>(overlapping);
    const entered: Array<TriggerArea2D> = [];
    const exited: Array<TriggerArea2D> = [];

    for (const area of next) {
      if (!prev.has(area)) {
        entered.push(area);
      }
    }
    for (const area of prev) {
      if (!next.has(area)) {
        exited.push(area);
      }
    }

    if (next.size > 0) {
      this.#active.set(body, next);
    } else {
      this.#active.delete(body);
    }

    for (const area of entered) {
      this.#entered.emit(area, body);
    }
    for (const area of exited) {
      this.#exited.emit(area, body);
    }

    return { entered, exited };
  }

  removeBody(body: TriggerBody): void {
    const prev = this.#active.get(body);
    if (!prev) {
      return;
    }
    this.#active.delete(body);
    for (const area of prev) {
      this.#exited.emit(area, body);
    }
  }

  removeArea(area: TriggerArea2D): void {
    const affected: Array<TriggerBody> = [];
    for (const [body, set] of this.#active) {
      if (set.delete(area)) {
        if (set.size === 0) {
          this.#active.delete(body);
        }
        affected.push(body);
      }
    }
    for (const body of affected) {
      this.#exited.emit(area, body);
    }
  }

  clear(): void {
    this.#active.clear();
  }
}
