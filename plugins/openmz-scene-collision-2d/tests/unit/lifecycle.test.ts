import { Game_SceneCore, Node2D } from '@openmz/plugin-scene-core';
import type { Node } from '@openmz/plugin-scene-core';
import { describe, expect, it, vi } from 'vitest';
import { SolidBody2D, TriggerArea2D } from '../../src/collision/collision-object.ts';
import { RectShape2D } from '../../src/collision/shape-nodes.ts';
import { createCircleShape } from '../../src/collision/shapes.ts';
import { MapCollisionWorld } from '../../src/collision/world.ts';

describe('collision lifecycle and save/load persistence', () => {
  it('preserves runtime SolidBody2D mutations across JSON serialize/instantiate round-trips', () => {
    const scene = new Game_SceneCore();
    scene.register(SolidBody2D);
    scene.register(RectShape2D);

    const root = new Node2D('map001');
    const door = new Node2D('door');
    door.x = 120;
    door.y = 100;
    const doorBody = new SolidBody2D('blocker');
    const doorBox = new RectShape2D('box');
    doorBox.width = 48;
    doorBox.height = 24;
    doorBody.addChild(doorBox);
    door.addChild(doorBody);
    root.addChild(door);

    const world = new MapCollisionWorld();
    world.setRoot(root);

    const player = createCircleShape(120, 90, 10);
    expect(world.testOverlap(player)).toBe(true);

    // Open the door at runtime by disabling its SolidBody2D, then serialize like a save file.
    doorBody.disabled = true;
    expect(world.testOverlap(player)).toBe(false);

    const savedJson = JSON.stringify(scene.serialize(root));
    const restoredRoot = scene.instantiate(JSON.parse(savedJson));

    const loadedWorld = new MapCollisionWorld();
    loadedWorld.setRoot(restoredRoot);
    expect(loadedWorld.activeColliderCount).toBe(0);
    expect(loadedWorld.testOverlap(player)).toBe(false);

    // Re-enabling after load restores the exact world-space blocking shape.
    const restoredBody = restoredRoot.getNode('door/blocker');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored node to SolidBody2D.
    expect(restoredBody instanceof SolidBody2D).toBe(true);
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored node to SolidBody2D.
    if (restoredBody instanceof SolidBody2D) {
      restoredBody.disabled = false;
    }
    expect(loadedWorld.activeColliderCount).toBe(1);
    expect(loadedWorld.testOverlap(player)).toBe(true);

    world.dispose();
    loadedWorld.dispose();
  });

  it('clears trigger state on map switch and re-emits enter when returning to the map', () => {
    const map1 = new Node2D('map1');
    const zone1 = new TriggerArea2D('zone1');
    zone1.x = 100;
    zone1.y = 100;
    const zone1Box = new RectShape2D('box');
    zone1Box.width = 40;
    zone1Box.height = 40;
    zone1Box.anchorX = 0.5;
    zone1Box.anchorY = 0.5;
    zone1.addChild(zone1Box);
    map1.addChild(zone1);

    const map2 = new Node2D('map2');
    let currentRoot: Node | undefined = map1;

    const world = new MapCollisionWorld({ rootProvider: () => currentRoot });
    const entered = vi.fn();
    zone1.bodyEntered.connect(entered);

    const body = { id: 'player' };
    const inside = createCircleShape(100, 100, 10);

    world.updateBodyTriggers(body, inside);
    expect(entered).toHaveBeenCalledTimes(1);
    expect(world.activeTriggersFor(body)).toEqual([zone1]);

    // Switch to map2 -> active triggers clear cleanly.
    currentRoot = map2;
    world.sync();
    expect(world.activeTriggersFor(body)).toEqual([]);

    // Return to map1 -> entering zone1 emits bodyEntered again.
    currentRoot = map1;
    world.updateBodyTriggers(body, inside);
    expect(entered).toHaveBeenCalledTimes(2);

    // Verify forEachActiveCollider visits active collision owners accurately.
    const visited: Array<string> = [];
    world.forEachActiveCollider((owner) => {
      visited.push(owner.id);
    });
    expect(visited).toEqual(['zone1']);

    world.dispose();
  });

  it('persists declarative TriggerArea2D -> SolidBody2D/Node2D signal connections across save/load', () => {
    const scene = new Game_SceneCore();
    scene.register(SolidBody2D);
    scene.register(TriggerArea2D);
    scene.register(RectShape2D);

    const mapData = {
      type: 'Node2D',
      id: 'map001',
      props: {},
      children: [
        {
          type: 'Node2D',
          id: 'roof',
          props: { visible: true },
          children: [],
        },
        {
          type: 'SolidBody2D',
          id: 'gate',
          props: { x: 200, y: 100, disabled: false },
          children: [{ type: 'RectShape2D', id: 'box', props: { width: 32, height: 32 }, children: [] }],
        },
        {
          type: 'TriggerArea2D',
          id: 'sensor',
          props: { x: 100, y: 100 },
          children: [
            {
              type: 'RectShape2D',
              id: 'box',
              props: { width: 40, height: 40, anchorX: 0.5, anchorY: 0.5 },
              children: [],
            },
          ],
        },
      ],
      connections: [
        { from: 'sensor', signal: 'bodyEntered', to: 'roof', action: 'hide' },
        { from: 'sensor', signal: 'bodyExited', to: 'roof', action: 'show' },
        { from: 'sensor', signal: 'bodyEntered', to: 'gate', action: 'disable', oneShot: true },
      ],
    };

    const root = scene.instantiate(mapData);
    // Round-trip through JSON like an MZ save file before triggering.
    const saved = JSON.stringify(scene.serialize(root));
    const restored = scene.instantiate(JSON.parse(saved));

    const world = new MapCollisionWorld();
    world.setRoot(restored);

    const roof = restored.getNode('roof');
    const gate = restored.getNode('gate');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored nodes for property assertions.
    if (!(roof instanceof Node2D) || !(gate instanceof SolidBody2D)) {
      throw new Error('Expected restored roof and gate nodes.');
    }
    const player = { id: 'player' };

    expect(roof.visible).toBe(true);
    expect(gate.disabled).toBe(false);

    // Step inside sensor: hides roof and disables gate (oneShot).
    world.updateBodyTriggers(player, createCircleShape(100, 100, 8));
    expect(roof.visible).toBe(false);
    expect(gate.disabled).toBe(true);

    // Step outside sensor: shows roof again; oneShot connection is no longer serialized.
    world.updateBodyTriggers(player, createCircleShape(300, 300, 8));
    expect(roof.visible).toBe(true);
    expect(restored.connections).toHaveLength(2);

    // Re-enable gate and re-enter sensor: oneShot connection does not re-fire.
    gate.disabled = false;
    world.updateBodyTriggers(player, createCircleShape(100, 100, 8));
    expect(roof.visible).toBe(false);
    expect(gate.disabled).toBe(false);

    world.dispose();
  });
});
