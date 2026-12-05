import { Game_SceneCore, Node, Node2D } from '@openmz/plugin-scene-core';
import { describe, expect, it } from 'vitest';
import { Collider2D } from '../../src/collision/collider-2d.ts';

describe('Collider2D', () => {
  it('registers on Game_SceneCore and round-trips through serialize/instantiate', () => {
    const scene = new Game_SceneCore();
    scene.register(Collider2D);

    const root = new Node2D('tree');
    root.x = 168;
    root.y = 144;

    const collider = new Collider2D('trunk');
    collider.shape = 'rect';
    collider.width = 24;
    collider.height = 16;
    collider.y = -2;
    collider.layer = 0b0010;
    collider.mask = 0b0011;
    collider.isTrigger = true;
    root.addChild(collider);

    const serialized = scene.serialize(root);
    const restored = scene.instantiate(serialized);
    const restoredCollider = restored.getNode('trunk');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Verify deserialized node class.
    expect(restoredCollider instanceof Collider2D).toBe(true);
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored node to Collider2D.
    if (!(restoredCollider instanceof Collider2D)) {
      throw new Error('Expected restored node to be Collider2D');
    }

    expect(restoredCollider.type).toBe('Collider2D');
    expect(restoredCollider.width).toBe(24);
    expect(restoredCollider.height).toBe(16);
    expect(restoredCollider.worldX).toBe(168);
    expect(restoredCollider.worldY).toBe(142);
    expect(restoredCollider.layer).toBe(0b0010);
    expect(restoredCollider.mask).toBe(0b0011);
    expect(restoredCollider.isTrigger).toBe(true);
    expect(restoredCollider.matchesMask(0b0010)).toBe(true);
    expect(restoredCollider.matchesMask(0b0001)).toBe(false);
  });

  it('computes world shapes for rect and circle with bottom-center default anchor', () => {
    const group = new Node('props');
    const parent = new Node2D('pillar');
    parent.x = 100;
    parent.y = 200;
    group.addChild(parent);

    const rectCollider = new Collider2D('box');
    rectCollider.width = 32;
    rectCollider.height = 24;
    parent.addChild(rectCollider);

    expect(rectCollider.getWorldShape()).toEqual({
      kind: 'rect',
      minX: 84,
      minY: 176,
      maxX: 116,
      maxY: 200,
    });

    const circleCollider = new Collider2D('circle');
    circleCollider.shape = 'circle';
    circleCollider.radius = 12;
    parent.addChild(circleCollider);

    // Default anchor (0.5, 1) puts the circle bottom at y = 200 -> center at (100, 188).
    expect(circleCollider.getWorldShape()).toEqual({
      kind: 'circle',
      cx: 100,
      cy: 188,
      radius: 12,
    });
  });

  it('validates exported property constraints', () => {
    const collider = new Collider2D('invalid');
    expect(() => {
      collider.width = 0;
    }).toThrow(RangeError);
    expect(() => {
      collider.radius = -4;
    }).toThrow(RangeError);
    expect(() => {
      collider.anchorX = 1.5;
    }).toThrow(RangeError);
    expect(() => {
      // @ts-expect-error -- Intentional runtime validation test.
      collider.shape = 'triangle';
    }).toThrow(TypeError);
  });
});
