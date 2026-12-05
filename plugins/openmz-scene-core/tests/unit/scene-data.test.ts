import { Check } from 'typebox/value';
import { assert, describe, expect, it, vi } from 'vitest';
import { Node } from '../../src/core/node';
import { Node2D } from '../../src/core/node-2d';
import { Game_SceneCore } from '../../src/core/scene';
import { material2DSchema } from '../../src/core/scene-data';
import type { Material2D } from '../../src/core/scene-data';

describe('offline scene data', () => {
  it('derives world pixels and visibility through logical groups, including after moving and reparenting', () => {
    const tree = new Node2D('tree');
    const group = tree.addChild(new Node('parts'));
    const sign = group.addChild(new Node2D('sign'));
    tree.x = 137;
    tree.y = 92;
    sign.x = -4;
    sign.y = 2;
    expect([sign.worldX, sign.worldY, sign.worldVisible]).toEqual([133, 94, true]);
    tree.x += 10;
    tree.visible = false;
    expect([sign.worldX, sign.visible, sign.worldVisible]).toEqual([143, true, false]);
    tree.removeChild(group);
    const other = new Node2D('other');
    other.y = -20;
    other.addChild(group);
    expect([sign.worldX, sign.worldY, sign.worldVisible]).toEqual([-4, -18, true]);
    expect([sign.x, sign.y]).toEqual([-4, 2]);
    sign.visible = false;
    expect(sign.worldVisible).toBe(false);
    expect(() => {
      sign.y = 0.5;
    }).toThrow(/integer pixels/);
    expect(() => {
      // @ts-expect-error -- Verify runtime rejection for non-boolean visible values.
      sign.visible = 0;
    }).toThrow(/boolean/);
    expect(sign.y).toBe(2);
  });

  it('restores registered subclasses in order without entering or readying them', () => {
    const entered = vi.fn();
    const ready = vi.fn();
    class Sign extends Node2D {
      static override readonly type = 'Sign';
      onEnterTree = entered;
      onReady = ready;
    }
    const scene = new Game_SceneCore();
    scene.register(Sign);
    const root = scene.instantiate({
      type: 'Node',
      id: 'root',
      props: {},
      children: [
        { type: 'Sign', id: 'a', props: { x: -3, visible: false }, children: [] },
        { type: 'Sign', id: 'b', props: {}, children: [] },
      ],
    });
    expect(root.children.map((node) => node.id)).toEqual(['a', 'b']);
    const first = root.children[0];
    assert.instanceOf(first, Sign);
    expect(first.parent).toBe(root);
    expect([first.x, first.y, first.visible]).toEqual([-3, 0, false]);
    expect(entered).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    root.activateTree();
    expect(entered).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenCalledTimes(2);
  });

  it('round-trips declared fields and unknown material models by value, without any renderer', () => {
    class Surface extends Node2D {
      static override readonly type = 'Surface';
      static override readonly exports = [...super.exports, 'material'];
      material: Material2D = { textures: {} };
      temporary = 'runtime only';
    }
    const scene = new Game_SceneCore();
    scene.register(Surface);
    const data = {
      type: 'Surface',
      id: 'oak',
      props: {
        x: 137,
        y: 92,
        visible: true,
        material: {
          model: 'unknown/lit',
          textures: { baseColor: 'res://oak.png', normal: 'res://oak.normal.png' },
          params: { strength: 0.8, flags: [true, null] },
        },
      },
      children: [{ type: 'Node2D', id: 'sign', props: { x: 12, y: 3, visible: false }, children: [] }],
    };
    expect(Check(material2DSchema, data.props.material)).toBe(true);
    expect(Check(material2DSchema, { textures: { normal: 123 } })).toBe(false);
    const first = scene.instantiate(data);
    const second = scene.instantiate(data);
    assert.instanceOf(first, Surface);
    expect(scene.serialize(first)).toEqual(data);
    first.x++;
    first.material.textures.normal = 'res://other.png';
    const saved = scene.serialize(first);
    first.material.textures.normal = 'res://latest.png';
    expect(scene.serialize(second)).toEqual(data);
    expect(data.props.material.textures.normal).toBe('res://oak.normal.png');
    const json = JSON.stringify(saved);
    const restored = scene.instantiate(JSON.parse(json));
    assert.instanceOf(restored, Surface);
    expect(restored.x).toBe(138);
    expect(restored.material.textures.normal).toBe('res://other.png');
    expect(scene.serialize(restored)).toEqual(saved);
  });

  it('rejects malformed nodes, duplicate sibling ids, unknown types, undeclared fields and invalid setter values', () => {
    const scene = new Game_SceneCore();
    const root = { type: 'Node2D', id: 'root', props: {}, children: [] };
    expect(() => scene.instantiate({ ...root, children: {} })).toThrow(/expected a scene node/i);
    expect(() => scene.instantiate({ ...root, children: [{ ...root, type: 'Missing', id: 'leaf' }] })).toThrow(
      '$.children[0]: unknown node type "Missing" for "leaf"',
    );
    expect(() =>
      scene.instantiate({
        ...root,
        children: [
          { type: 'Node', id: 'dup', props: {}, children: [] },
          { type: 'Node', id: 'dup', props: {}, children: [] },
        ],
      }),
    ).toThrow(/Duplicate sibling node id "dup"/);
    expect(() => scene.instantiate({ ...root, props: { worldX: 1 } })).toThrow(/worldX: not exported/);
    expect(() => scene.instantiate({ ...root, props: { x: 0.5 } })).toThrow(/integer pixels/);
  });

  it('does not silently drop or coerce non-JSON exports', () => {
    class Custom extends Node {
      static override readonly type = 'Custom';
      static override readonly exports = ['value'];
      value: unknown;
    }
    const scene = new Game_SceneCore();
    scene.register(Custom);
    const node = new Custom('node');
    for (const invalid of [undefined, Infinity, new Map()]) {
      node.value = invalid;
      expect(() => scene.serialize(node)).toThrow(/node.props.value/);
    }
    const cyclic: Array<unknown> = [];
    cyclic.push(cyclic);
    node.value = cyclic;
    expect(() => scene.serialize(node)).toThrow(/circular JSON/);
  });
});
