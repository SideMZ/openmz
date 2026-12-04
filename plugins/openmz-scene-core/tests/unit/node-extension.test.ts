import { assert, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { Node } from '../../src/core/node';
import { Node2D } from '../../src/core/node-2d';
import { Game_SceneCore } from '../../src/core/scene';
import type { Material2D } from '../../src/core/scene-data';
import { installLighting } from '../fixtures/lighting';
import { Surface as PluginSurface } from '../fixtures/surface';

describe('third-party node extensions', () => {
  it('adds per-node accessors and methods without changing the type or JSON format', () => {
    const scene = new Game_SceneCore();
    scene.register(PluginSurface);
    const oak = new PluginSurface('oak');
    expect('normalMap' in oak).toBe(false);
    installLighting(scene);
    expectTypeOf(oak.normalMap).toEqualTypeOf<string>();
    expectTypeOf(oak.clearNormalMap).toEqualTypeOf<() => void>();

    oak.normalMap = 'res://oak.normal.png';
    expect(oak.material.textures.normal).toBe(oak.normalMap);
    expect(new PluginSurface('birch').normalMap).toBe('');
    const data = scene.serialize(oak);
    expect(data.type).toBe('Surface');
    expect(data.props).toEqual({ x: 0, y: 0, material: { textures: { normal: oak.normalMap } } });
    const restored = scene.instantiate(data);
    assert.instanceOf(restored, PluginSurface);
    expect(restored.normalMap).toBe('res://oak.normal.png');
    restored.clearNormalMap();
    expect(restored.normalMap).toBe('');
    expect(oak.normalMap).toBe('res://oak.normal.png');
  });

  it('binds each new view in base-to-derived order and releases it independently in reverse order', () => {
    class Surface extends Node {
      static override readonly type: string = 'Surface';
    }
    class Tree extends Surface {
      static override readonly type = 'Tree';
    }
    const scene = new Game_SceneCore();
    scene.register(Surface);
    scene.register(Tree);
    const log: Array<string> = [];
    for (const [type, plugin] of [
      ['Tree', 'wind'],
      ['Surface', 'light'],
      ['Surface', 'outline'],
    ]) {
      scene.extendNode<Surface, { id: string }>(type, {
        bindView(node, view) {
          const key = `${node.id}/${view.id}/${plugin}`;
          log.push(`+${key}`);
          return () => log.push(`-${key}`);
        },
      });
    }
    const tree = new Tree('oak');
    tree.activateTree();
    scene.bindNodeView(new Node('other'), {})();
    expect(log).toEqual([]);
    const release = scene.bindNodeView(tree, { id: 'first' });
    release();
    release();
    const releaseNext = scene.bindNodeView(tree, { id: 'next' });
    releaseNext();
    expect(log).toEqual(
      ['first', 'next'].flatMap((id) => [
        `+oak/${id}/light`,
        `+oak/${id}/outline`,
        `+oak/${id}/wind`,
        `-oak/${id}/wind`,
        `-oak/${id}/outline`,
        `-oak/${id}/light`,
      ]),
    );
  });

  it('rejects unknown targets, shared data fields and member conflicts without partial installation', () => {
    class Surface extends Node2D {
      static override readonly type = 'Surface';
      static override readonly exports = [...super.exports, 'material'];
      material: Material2D = { textures: {} };
    }
    const scene = new Game_SceneCore();
    expect(() => scene.extendNode('Surface', {})).toThrow(/Register it first/);
    scene.register(Surface);
    scene.extendNode('Surface', { members: { drawNormal() {} } });
    const hook = vi.fn();
    for (const key of ['x', 'id', 'onReady', 'material', 'drawNormal']) {
      expect(() => scene.extendNode('Surface', { members: { fresh() {}, [key]() {} }, bindView: hook })).toThrow(
        /already exists/,
      );
    }
    expect(() => scene.extendNode('Surface', { members: { config: {} } })).toThrow(/accessor or method/);
    const node = new Surface('oak');
    expect('fresh' in node).toBe(false);
    scene.bindNodeView(node, {})();
    expect(hook).not.toHaveBeenCalled();
  });

  it('releases earlier bindings when a later plugin fails to bind', () => {
    class Surface extends Node {
      static override readonly type = 'Surface';
    }
    const scene = new Game_SceneCore();
    scene.register(Surface);
    const cleanup = vi.fn();
    scene.extendNode('Surface', { bindView: () => cleanup });
    scene.extendNode('Surface', {
      bindView() {
        throw new Error('test bind failed');
      },
    });
    expect(() => scene.bindNodeView(new Surface('oak'), {})).toThrow('test bind failed');
    expect(cleanup).toHaveBeenCalledOnce();
  });
});
