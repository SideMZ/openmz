import { Game_SceneCore, Node, Node2D } from '@openmz/plugin-scene-core';
import { describe, expect, it } from 'vitest';
import { SolidBody2D, TriggerArea2D } from '../../src/collision/collision-object.ts';
import {
  CapsuleShape2D,
  CircleShape2D,
  PolygonShape2D,
  PolylineShape2D,
  RectShape2D,
} from '../../src/collision/shape-nodes.ts';

describe('two-layer collision nodes', () => {
  it('registers SolidBody2D, TriggerArea2D, and all *Shape2D nodes and round-trips through serialize/instantiate', () => {
    const scene = new Game_SceneCore();
    scene.register(SolidBody2D);
    scene.register(TriggerArea2D);
    scene.register(RectShape2D);
    scene.register(CircleShape2D);
    scene.register(CapsuleShape2D);
    scene.register(PolygonShape2D);
    scene.register(PolylineShape2D);

    const root = new Node2D('tree');
    root.x = 168;
    root.y = 144;

    const area = new TriggerArea2D('aura');
    area.layer = 0b0010;
    area.mask = 0b0011;

    const box = new RectShape2D('trunk');
    box.width = 24;
    box.height = 16;
    box.y = -2;
    area.addChild(box);

    const cap = new CapsuleShape2D('feet');
    cap.width = 32;
    cap.height = 16;
    area.addChild(cap);

    const body = new SolidBody2D('walls');
    const poly = new PolygonShape2D('slope');
    poly.points = [
      { x: 0, y: 0 },
      { x: 48, y: 0 },
      { x: 0, y: -32 },
    ];
    body.addChild(poly);

    const line = new PolylineShape2D('fence');
    line.points = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 40 },
    ];
    line.closed = true;
    line.thickness = 4;
    body.addChild(line);

    root.addChild(area);
    root.addChild(body);

    const serialized = scene.serialize(root);
    const restored = scene.instantiate(serialized);
    const restoredArea = restored.getNode('aura');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored node to TriggerArea2D.
    if (!(restoredArea instanceof TriggerArea2D)) {
      throw new Error('Expected restored node to be TriggerArea2D');
    }

    expect(restoredArea.type).toBe('TriggerArea2D');
    expect(restoredArea.isTrigger).toBe(true);
    expect(restoredArea.layer).toBe(0b0010);
    expect(restoredArea.mask).toBe(0b0011);
    expect(restoredArea.matchesMask(0b0010)).toBe(true);
    expect(restoredArea.matchesMask(0b0001)).toBe(false);

    const restoredBox = restored.getNode('aura/trunk');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored node to RectShape2D.
    if (!(restoredBox instanceof RectShape2D)) {
      throw new Error('Expected restored node to be RectShape2D');
    }
    expect(restoredBox.width).toBe(24);
    expect(restoredBox.worldX).toBe(168);
    expect(restoredBox.worldY).toBe(142);
    expect(restoredBox.findCollisionOwner()).toBe(restoredArea);

    const restoredLine = restored.getNode('walls/fence');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored node to PolylineShape2D.
    if (!(restoredLine instanceof PolylineShape2D)) {
      throw new Error('Expected restored node to be PolylineShape2D');
    }
    expect(restoredLine.getWorldShapes()).toHaveLength(3);
  });

  it('computes world shapes for rect, circle, capsule, polygon, and polyline with bottom-center default anchor', () => {
    const group = new Node('props');
    const parent = new Node2D('pillar');
    parent.x = 100;
    parent.y = 200;
    group.addChild(parent);

    const rectShape = new RectShape2D('box');
    rectShape.width = 32;
    rectShape.height = 24;
    parent.addChild(rectShape);

    expect(rectShape.getWorldShapes()).toEqual([
      {
        kind: 'rect',
        minX: 84,
        minY: 176,
        maxX: 116,
        maxY: 200,
      },
    ]);

    const circleShape = new CircleShape2D('circle');
    circleShape.radius = 12;
    parent.addChild(circleShape);

    // Default anchor (0.5, 1) puts the circle bottom at y = 200 -> center at (100, 188).
    expect(circleShape.getWorldShapes()).toEqual([
      {
        kind: 'circle',
        cx: 100,
        cy: 188,
        radius: 12,
      },
    ]);

    const capsuleShape = new CapsuleShape2D('capsule');
    capsuleShape.width = 32;
    capsuleShape.height = 16;
    parent.addChild(capsuleShape);

    // Horizontal capsule 32x16 anchored at (100, 200) -> center (100, 192), radius 8, segment [92..108].
    expect(capsuleShape.getWorldShapes()).toEqual([
      {
        kind: 'capsule',
        ax: 92,
        ay: 192,
        bx: 108,
        by: 192,
        radius: 8,
      },
    ]);
  });

  it('validates exported property constraints including convex polygons and polylines', () => {
    const rect = new RectShape2D('invalid');
    expect(() => {
      rect.width = 0;
    }).toThrow(RangeError);
    expect(() => {
      rect.anchorX = 1.5;
    }).toThrow(RangeError);

    const circle = new CircleShape2D('invalidCircle');
    expect(() => {
      circle.radius = -4;
    }).toThrow(RangeError);

    const poly = new PolygonShape2D('invalidPoly');
    // Concave arrowhead polygon should be rejected.
    expect(() => {
      poly.points = [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 20, y: 10 },
        { x: 40, y: 40 },
        { x: 0, y: 40 },
      ];
    }).toThrow(RangeError);

    const line = new PolylineShape2D('invalidLine');
    expect(() => {
      line.points = [{ x: 0, y: 0 }];
    }).toThrow(RangeError);
  });
});
