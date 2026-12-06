import { Node2D } from '@openmz/plugin-scene-core';
import { describe, expect, it, vi } from 'vitest';
import { TriggerArea2D } from '../../src/collision/collision-object.ts';
import { RectShape2D } from '../../src/collision/shape-nodes.ts';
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
  it('parses circle, rect, capsule, and none hitbox tags from notes', () => {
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

    const capsule = parseHitboxNote('<hitbox:capsule width=28 height=14 offsetY=-2>');
    expect(capsule?.kind).toBe('config');
    if (capsule?.kind === 'config') {
      expect(capsule.config.shape).toBe('capsule');
      expect(capsule.config.width).toBe(28);
      expect(capsule.config.height).toBe(14);
      expect(capsule.config.offsetY).toBe(-2);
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

  it('tracks composite TriggerArea2D enter/exit signals without duplicate emissions across child shapes', () => {
    const root = new Node2D('map');
    const zoneA = new TriggerArea2D('zoneA');
    zoneA.x = 100;
    zoneA.y = 100;

    const part1 = new RectShape2D('part1');
    part1.width = 40;
    part1.height = 40;
    part1.anchorX = 0;
    part1.anchorY = 0;

    const part2 = new RectShape2D('part2');
    part2.x = 40;
    part2.width = 40;
    part2.height = 40;
    part2.anchorX = 0;
    part2.anchorY = 0;

    zoneA.addChild(part1);
    zoneA.addChild(part2);
    root.addChild(zoneA);

    const world = new MapCollisionWorld();
    world.setRoot(root);

    const entered = vi.fn();
    const exited = vi.fn();
    zoneA.bodyEntered.connect(entered);
    zoneA.bodyExited.connect(exited);

    const body = { id: 'player' };

    // Step 1: enter part1 of zoneA
    const enterRes = world.updateBodyTriggers(body, createCircleShape(110, 110, 10));
    expect(enterRes.entered).toEqual([zoneA]);
    expect(enterRes.exited).toEqual([]);
    expect(entered).toHaveBeenCalledTimes(1);
    expect(entered).toHaveBeenCalledWith(body);
    expect(world.activeTriggersFor(body)).toEqual([zoneA]);

    // Step 2: walk from part1 into part2 of the same TriggerArea2D -> no duplicate enter or exit!
    const stayRes = world.updateBodyTriggers(body, createCircleShape(160, 110, 10));
    expect(stayRes.entered).toEqual([]);
    expect(stayRes.exited).toEqual([]);
    expect(entered).toHaveBeenCalledTimes(1);
    expect(exited).toHaveBeenCalledTimes(0);

    // Step 3: leave both child shapes -> single exit signal emitted
    const exitRes = world.updateBodyTriggers(body, createCircleShape(250, 110, 10));
    expect(exitRes.entered).toEqual([]);
    expect(exitRes.exited).toEqual([zoneA]);
    expect(exited).toHaveBeenCalledTimes(1);
    expect(exited).toHaveBeenCalledWith(body);
    expect(world.activeTriggersFor(body)).toEqual([]);

    // TriggerTracker standalone removeBody emits bodyExited directly on the TriggerArea2D node
    const tracker = new TriggerTracker();
    const standaloneExit = vi.fn();
    const unbindStandalone = zoneA.bodyExited.connect(standaloneExit);
    tracker.update(body, [zoneA]);
    tracker.removeBody(body);
    expect(standaloneExit).toHaveBeenCalledWith(body);
    unbindStandalone();

    // Disabling an active TriggerArea2D emits bodyExited on sync
    exited.mockClear();
    world.updateBodyTriggers(body, createCircleShape(110, 110, 10));
    expect(world.activeTriggersFor(body)).toEqual([zoneA]);
    zoneA.disabled = true;
    world.sync();
    expect(exited).toHaveBeenCalledTimes(1);
    expect(exited).toHaveBeenCalledWith(body);
    expect(world.activeTriggersFor(body)).toEqual([]);

    world.dispose();
  });
});
