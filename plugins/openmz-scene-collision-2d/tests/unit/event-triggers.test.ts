import { Node2D } from '@openmz/plugin-scene-core';
import { describe, expect, it, vi } from 'vitest';
import { Collider2D } from '../../src/collision/collider-2d.ts';
import { createCircleShape, createRectShape } from '../../src/collision/shapes.ts';
import {
  buildActionProbeShape,
  buildTouchProbeShape,
  findOverlappingEvents,
  TriggerTracker,
} from '../../src/collision/triggers.ts';
import type { TriggerEventCandidate } from '../../src/collision/triggers.ts';
import { MapCollisionWorld } from '../../src/collision/world.ts';
import { extractPageComments, parseHitboxNote, resolveEventHitbox } from '../../src/movement/event-hitbox.ts';

describe('event-hitbox parser', () => {
  it('parses circle, rect, and none hitbox tags from notes', () => {
    const circle = parseHitboxNote('<hitbox:circle radius=18 offsetX=2 offsetY=-4 mask=3>');
    expect(circle).toEqual({
      kind: 'config',
      config: {
        shape: 'circle',
        radius: 18,
        width: 24,
        height: 16,
        offsetX: 2,
        offsetY: -4,
        mask: 3,
      },
    });

    const rect = parseHitboxNote('<hitbox shape="rect" width="36" height="20" />');
    expect(rect?.kind).toBe('config');
    if (rect?.kind === 'config') {
      expect(rect.config.shape).toBe('rect');
      expect(rect.config.width).toBe(36);
      expect(rect.config.height).toBe(20);
    }

    expect(parseHitboxNote('some note\n<hitbox:none>')).toEqual({ kind: 'none' });
    expect(parseHitboxNote('plain note without tags')).toBeUndefined();
  });

  it('extracts page comments and lets page comments override event notes', () => {
    const comments = extractPageComments([
      { code: 108, parameters: ['<hitbox:rect width=40 height=28>'] },
      { code: 408, parameters: ['extra line'] },
      { code: 101, parameters: ['ignored dialog'] },
    ]);
    expect(comments).toBe('<hitbox:rect width=40 height=28>\nextra line');

    const resolved = resolveEventHitbox('<hitbox:circle radius=10>', comments);
    expect(resolved?.kind).toBe('config');
    if (resolved?.kind === 'config') {
      expect(resolved.config.shape).toBe('rect');
      expect(resolved.config.width).toBe(40);
      expect(resolved.config.height).toBe(28);
    }

    const fallback = resolveEventHitbox('<hitbox:circle radius=10>', '');
    expect(fallback?.kind).toBe('config');
    if (fallback?.kind === 'config') {
      expect(fallback.config.radius).toBe(10);
    }
  });
});

describe('pixel event triggers', () => {
  it('builds directional action probe rectangles and expanded touch probes', () => {
    const player = createRectShape(100, 100, 124, 116);
    expect(buildActionProbeShape(player, 8, 16)).toEqual(createRectShape(100, 84, 124, 100));
    expect(buildActionProbeShape(player, 2, 16)).toEqual(createRectShape(100, 116, 124, 132));
    expect(buildActionProbeShape(player, 4, 16)).toEqual(createRectShape(84, 100, 100, 116));
    expect(buildActionProbeShape(player, 6, 16)).toEqual(createRectShape(124, 100, 140, 116));

    expect(buildTouchProbeShape(player, 2)).toEqual(createRectShape(98, 98, 126, 118));
  });

  it('finds overlapping events filtered by priority/trigger and sorted nearest-first', () => {
    const player = createCircleShape(100, 100, 12);
    const probe = buildActionProbeShape(player, 6, 30);

    const candidates: Array<TriggerEventCandidate<string>> = [
      { event: 'far', shape: createRectShape(128, 92, 148, 108), normalPriority: true, matchesTrigger: true },
      { event: 'near', shape: createRectShape(114, 92, 134, 108), normalPriority: true, matchesTrigger: true },
      { event: 'floor', shape: createRectShape(114, 92, 134, 108), normalPriority: false, matchesTrigger: true },
      {
        event: 'wrong-trigger',
        shape: createRectShape(114, 92, 134, 108),
        normalPriority: true,
        matchesTrigger: false,
      },
    ];

    expect(findOverlappingEvents(probe, player, candidates, true)).toEqual(['near', 'far']);
    expect(findOverlappingEvents(probe, player, candidates, false)).toEqual(['floor']);
  });

  it('tracks trigger zone enter/exit signals on TriggerTracker and MapCollisionWorld', () => {
    const root = new Node2D('map');
    const zoneA = new Collider2D('zoneA');
    zoneA.x = 100;
    zoneA.y = 100;
    zoneA.width = 40;
    zoneA.height = 40;
    zoneA.anchorX = 0;
    zoneA.anchorY = 0;
    zoneA.isTrigger = true;
    root.addChild(zoneA);

    const world = new MapCollisionWorld();
    world.setRoot(root);

    const entered = vi.fn();
    const exited = vi.fn();
    world.triggerEntered.connect(entered);
    world.triggerExited.connect(exited);

    const body = { id: 'player' };

    // Step 1: enter zoneA
    const enterRes = world.updateBodyTriggers(body, createCircleShape(110, 110, 10));
    expect(enterRes.entered).toEqual([zoneA]);
    expect(enterRes.exited).toEqual([]);
    expect(entered).toHaveBeenCalledTimes(1);
    expect(entered).toHaveBeenCalledWith(zoneA, body);
    expect(world.activeTriggersFor(body)).toEqual([zoneA]);

    // Step 2: stay inside zoneA -> no duplicate enter
    const stayRes = world.updateBodyTriggers(body, createCircleShape(120, 120, 10));
    expect(stayRes.entered).toEqual([]);
    expect(stayRes.exited).toEqual([]);
    expect(entered).toHaveBeenCalledTimes(1);

    // Step 3: leave zoneA -> exit signal emitted
    const exitRes = world.updateBodyTriggers(body, createCircleShape(200, 200, 10));
    expect(exitRes.entered).toEqual([]);
    expect(exitRes.exited).toEqual([zoneA]);
    expect(exited).toHaveBeenCalledTimes(1);
    expect(exited).toHaveBeenCalledWith(zoneA, body);
    expect(world.activeTriggersFor(body)).toEqual([]);

    // TriggerTracker standalone removeBody emits exit
    const tracker = new TriggerTracker();
    const standaloneExit = vi.fn();
    tracker.exited.connect(standaloneExit);
    tracker.update(body, [zoneA]);
    tracker.removeBody(body);
    expect(standaloneExit).toHaveBeenCalledWith(zoneA, body);

    // Disabling or removing an active trigger zone emits triggerExited on sync
    exited.mockClear();
    world.updateBodyTriggers(body, createCircleShape(110, 110, 10));
    expect(world.activeTriggersFor(body)).toEqual([zoneA]);
    zoneA.disabled = true;
    world.sync();
    expect(exited).toHaveBeenCalledTimes(1);
    expect(exited).toHaveBeenCalledWith(zoneA, body);
    expect(world.activeTriggersFor(body)).toEqual([]);

    // Toggling isTrigger to false also emits triggerExited
    zoneA.disabled = false;
    world.updateBodyTriggers(body, createCircleShape(110, 110, 10));
    exited.mockClear();
    zoneA.isTrigger = false;
    world.sync();
    expect(exited).toHaveBeenCalledTimes(1);
    expect(world.activeTriggersFor(body)).toEqual([]);

    world.dispose();
  });
});
