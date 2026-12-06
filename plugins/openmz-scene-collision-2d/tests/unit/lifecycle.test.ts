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
    world.triggerEntered.connect(entered);

    const body = { id: 'player' };
    const inside = createCircleShape(100, 100, 10);

    world.updateBodyTriggers(body, inside);
    expect(entered).toHaveBeenCalledTimes(1);
    expect(world.activeTriggersFor(body)).toEqual([zone1]);

    // Switch to map2 -> active triggers clear cleanly.
    currentRoot = map2;
    world.sync();
    expect(world.activeTriggersFor(body)).toEqual([]);

    // Return to map1 -> entering zone1 emits triggerEntered again.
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
});
