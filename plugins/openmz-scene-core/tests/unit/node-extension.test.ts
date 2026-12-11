import { assert, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { Node } from '../../src/node/node.ts';
import { Node2D } from '../../src/node/node-2d.ts';
import { Game_SceneCore } from '../../src/scene/scene.ts';
import { material2DSchema } from '../../src/schema/schema.ts';
import type { Material2D } from '../../src/schema/schema.ts';
import { Prop } from '../../src/script/props.ts';
import { createLightingTree, installLighting } from '../fixtures/lighting.ts';
import type { LitSpriteView } from '../fixtures/lighting.ts';
import { Surface as PluginSurface } from '../fixtures/surface.ts';

describe('third-party node extensions', () => {
  it('adds per-node accessors, methods and typed view channels without changing the type or JSON format', () => {
    const scene = new Game_SceneCore();
    scene.register(PluginSurface);
    const oak = new PluginSurface('oak');
    expect('normalMap' in oak).toBe(false);
    installLighting(scene);
    expectTypeOf(oak.normalMap).toEqualTypeOf<string>();
    expectTypeOf(oak.clearNormalMap).toEqualTypeOf<() => void>();

    const tree = createLightingTree(scene);
    tree.sync(oak);
    const bound: Array<LitSpriteView> = [];
    tree.forEach(({ view }) => bound.push(view));
    const [view] = bound;
    const changed = vi.fn();
    oak.propertyChanged.connect(changed);
    oak.normalMap = 'res://oak.normal.png';
    tree.sync(oak);
    expect(view.normalTexture).toBe('res://oak.normal.png');
    oak.clearNormalMap();
    tree.sync(oak);
    expect(view.normalTexture).toBe('');
    oak.clearNormalMap();
    oak.normalMap = 'res://oak.normal.png';
    oak.normalMap = 'res://oak.normal.png';
    tree.sync(oak);
    expect(view.normalTexture).toBe('res://oak.normal.png');
    tree.forEach((binding) => expect(binding.view).toBe(view));
    expect(changed.mock.calls).toEqual([['material'], ['material'], ['material']]);
    expect(oak.material.textures.normal).toBe(oak.normalMap);
    expect(new PluginSurface('birch').normalMap).toBe('');
    expectTypeOf<Parameters<typeof scene.bindNodeView<'lighting/2d'>>[2]>().toEqualTypeOf<LitSpriteView>();
    tree.clear();
    expect(view.normalTexture).toBe('');

    const data = scene.serialize(oak);
    expect(data.type).toBe('Surface');
    expect(data.props).toEqual({
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      x: 0,
      y: 0,
      visible: true,
      renderLayer: 'inherit',
      zIndex: 0,
      zAsRelative: true,
      ySort: false,
      material: { textures: { normal: oak.normalMap } },
    });
    const restored = scene.instantiate(data);
    assert.instanceOf(restored, PluginSurface);
    expect(restored.normalMap).toBe('res://oak.normal.png');
    restored.clearNormalMap();
    expect(restored.normalMap).toBe('');
    expect(oak.normalMap).toBe('res://oak.normal.png');
  });

  it('resolves inherited hooks on the scene instance before allocating a view and isolates view hooks across instances', () => {
    class Surface extends Node2D {
      static override readonly type = 'Surface';
    }
    class Tree extends Surface {}
    const sceneA = new Game_SceneCore();
    const sceneB = new Game_SceneCore();
    sceneA.register(Surface);
    sceneB.register(Surface);
    const tree = new Tree('oak');
    expect(sceneA.resolveNodeView(tree, 'lighting/2d')).toBeUndefined();
    const active = new Set<LitSpriteView>();
    sceneA.extendNode('Surface', {
      views: {
        'lighting/2d'(_node, view) {
          active.add(view);
          return () => {
            active.delete(view);
          };
        },
      },
    });
    expect(sceneB.resolveNodeView(tree, 'lighting/2d')).toBeUndefined();
    const bind = sceneA.resolveNodeView(tree, 'lighting/2d');
    assert.isDefined(bind);
    expect(active.size).toBe(0);
    const first = { normalTexture: 'a' };
    const second = { normalTexture: 'b' };
    const releaseFirst = bind(first);
    const releaseSecond = bind(second);
    releaseFirst();
    expect([...active]).toEqual([second]);
    releaseSecond();
    expect(active.size).toBe(0);
  });

  it('isolates view channels while keeping base-to-derived binding and reverse release order', () => {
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
      scene.extendNode<Surface, { 'render/2d': { id: string } }>(type, {
        views: {
          'render/2d'(node, view) {
            expectTypeOf(view).toEqualTypeOf<{ id: string }>();
            const key = `${node.id}/${view.id}/${plugin}`;
            log.push(`+${key}`);
            return () => log.push(`-${key}`);
          },
        },
      });
    }
    scene.extendNode<Surface>('Surface', {
      views: {
        'debug/bounds'(node, view: { tag: string }) {
          log.push(`+debug:${node.id}/${view.tag}`);
          return () => log.push(`-debug:${node.id}/${view.tag}`);
        },
      },
    });

    const tree = new Tree('oak');
    tree.activateTree();
    scene.bindNodeView(new Node('other'), 'render/2d', {})();
    scene.bindNodeView(tree, 'unknown/channel', {})();
    expect(log).toEqual([]);

    const releaseRender = scene.bindNodeView(tree, 'render/2d', { id: 'first' });
    const releaseDebug = scene.bindNodeView(tree, 'debug/bounds', { tag: 'box' });
    releaseRender();
    releaseRender();
    releaseDebug();
    const releaseNext = scene.bindNodeView(tree, 'render/2d', { id: 'next' });
    releaseNext();

    expect(log).toEqual([
      '+oak/first/light',
      '+oak/first/outline',
      '+oak/first/wind',
      '+debug:oak/box',
      '-oak/first/wind',
      '-oak/first/outline',
      '-oak/first/light',
      '-debug:oak/box',
      '+oak/next/light',
      '+oak/next/outline',
      '+oak/next/wind',
      '-oak/next/wind',
      '-oak/next/outline',
      '-oak/next/light',
    ]);
  });

  it('rejects invalid channels, view binders and member conflicts without partial installation', () => {
    class Surface extends Node2D {
      static override readonly type = 'Surface';
      static override readonly exports = { ...super.exports, material: material2DSchema };
      material: Material2D = { textures: {} };
    }
    const scene = new Game_SceneCore();
    expect(() => scene.extendNode('Surface', {})).toThrow(/Register it first/);
    scene.register(Surface);
    scene.extendNode('Surface', { members: { drawNormal() {} } });
    const hook = vi.fn();
    for (const key of ['x', 'visible', 'id', 'onReady', 'material', 'drawNormal']) {
      expect(() =>
        scene.extendNode('Surface', { members: { fresh() {}, [key]() {} }, views: { 'render/2d': hook } }),
      ).toThrow(/already exists/);
    }
    expect(() => scene.extendNode('Surface', { members: { config: {} } })).toThrow(/accessor or method/);

    const getterCalled = vi.fn();
    const getterViews = Object.defineProperty({}, 'render/2d', {
      get() {
        getterCalled();
        return hook;
      },
      enumerable: true,
    });
    expect(() => scene.extendNode('Surface', { members: { fresh() {} }, views: getterViews })).toThrow(
      /view binder function/,
    );
    expect(getterCalled).not.toHaveBeenCalled();

    for (const invalidViews of [
      { '': hook },
      { '   ': hook },
      { [Symbol('ch')]: hook },
      { 'render/2d': hook, 'bad/view': 123 },
      'not-an-object',
      [],
    ]) {
      expect(() =>
        // @ts-expect-error -- Verify runtime rejection for invalid JS plugin inputs.
        scene.extendNode('Surface', { members: { fresh() {} }, views: invalidViews }),
      ).toThrow(TypeError);
    }

    const node = new Surface('oak');
    expect('fresh' in node).toBe(false);
    scene.bindNodeView(node, 'render/2d', {})();
    expect(hook).not.toHaveBeenCalled();

    expect(() => scene.bindNodeView(node, '', {})).toThrow(/non-empty string/);
    expect(() => scene.bindNodeView(node, '   ', {})).toThrow(/non-empty string/);
    // @ts-expect-error -- Verify runtime rejection when JS plugins pass a non-object view.
    expect(() => scene.bindNodeView(node, 'render/2d', null)).toThrow(/view object/);
    // @ts-expect-error -- Verify runtime rejection when JS plugins omit the view argument.
    expect(() => scene.bindNodeView(node, 'render/2d', undefined)).toThrow(/view object/);
  });

  it('releases earlier bindings on bind failure and aggregates cleanup errors on unbind', () => {
    class Surface extends Node {
      static override readonly type = 'Surface';
    }
    const scene = new Game_SceneCore();
    scene.register(Surface);
    const cleanup = vi.fn();
    const otherChannelHook = vi.fn();
    scene.extendNode('Surface', {
      views: {
        'render/2d': () => cleanup,
        'other/channel': otherChannelHook,
      },
    });
    scene.extendNode('Surface', {
      views: {
        'render/2d'() {
          throw new Error('test bind failed');
        },
      },
    });
    expect(() => scene.bindNodeView(new Surface('oak'), 'render/2d', {})).toThrow('test bind failed');
    expect(cleanup).toHaveBeenCalledOnce();
    expect(otherChannelHook).not.toHaveBeenCalled();

    class Fragile extends Node {
      static override readonly type = 'Fragile';
    }
    scene.register(Fragile);
    const cleaned = vi.fn();
    scene.extendNode('Fragile', {
      views: {
        'render/2d': () => () => {
          cleaned();
          throw new Error('first cleanup failed');
        },
      },
    });
    scene.extendNode('Fragile', {
      views: {
        'render/2d': () => () => {
          throw new Error('second cleanup failed');
        },
      },
    });
    const unbind = scene.bindNodeView(new Fragile('f'), 'render/2d', {});
    expect(() => unbind()).toThrow(AggregateError);
    expect(cleaned).toHaveBeenCalledOnce();
  });

  it('rejects conflicts between base extensions and registered subclasses in either order', () => {
    class Surface extends Node2D {
      static override readonly type: string = 'Surface';
    }
    class Tree extends Surface {
      static override readonly type = 'Tree';
      static override readonly exports = { ...super.exports, foliage: Prop.string({ default: 'dense' }) };
      foliage = 'dense';
      sway() {}
    }

    const scene = new Game_SceneCore();
    scene.register(Surface);
    scene.register(Tree);
    scene.extendNode('Tree', { members: { rustle() {} } });

    const hook = vi.fn();
    for (const key of ['foliage', 'sway', 'rustle']) {
      expect(() =>
        scene.extendNode('Surface', { members: { fresh() {}, [key]() {} }, views: { 'render/2d': hook } }),
      ).toThrow(/conflicts with subclass Tree/);
    }
    expect('fresh' in new Surface('oak')).toBe(false);
    scene.bindNodeView(new Surface('oak'), 'render/2d', {})();
    expect(hook).not.toHaveBeenCalled();

    scene.extendNode('Surface', {
      members: {
        get glow(): number {
          return 1;
        },
        highlight() {},
      },
    });

    class ConflictingExport extends Surface {
      static override readonly type = 'ConflictingExport';
      static override readonly exports = { ...super.exports, glow: Prop.number({ default: 0 }) };
      glow = 0;
    }
    class ConflictingMethod extends Surface {
      static override readonly type = 'ConflictingMethod';
      highlight() {}
    }
    class Intermediate extends Surface {
      highlight() {}
    }
    class ConflictingGrandchild extends Intermediate {
      static override readonly type = 'ConflictingGrandchild';
    }
    class ReservedExport extends Node2D {
      static override readonly type = 'ReservedExport';
      static override readonly exports = { ...super.exports, id: Prop.string() };
    }
    class ValidTree extends Surface {
      static override readonly type = 'ValidTree';
      static override readonly exports = { ...super.exports, canopy: Prop.int({ default: 2 }) };
      #canopy = 2;
      get canopy(): number {
        return this.#canopy;
      }
      set canopy(value: number) {
        this.#canopy = value;
      }
    }

    expect(() => scene.register(ConflictingExport)).toThrow(/exported field "glow" conflicts/);
    expect(() => scene.register(ConflictingMethod)).toThrow(/member "highlight" conflicts/);
    expect(() => scene.register(ConflictingGrandchild)).toThrow(/member "highlight" conflicts/);
    expect(() => scene.register(ReservedExport)).toThrow(/reserved Node member/);
    expect(scene.registry.has('ConflictingExport')).toBe(false);
    expect(scene.registry.has('ConflictingMethod')).toBe(false);
    expect(scene.registry.has('ConflictingGrandchild')).toBe(false);
    expect(scene.registry.has('ReservedExport')).toBe(false);

    scene.register(ValidTree);
    expect(scene.registry.get('ValidTree')).toBe(ValidTree);
    expect(scene.serialize(new ValidTree('pine')).props).toEqual({
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      x: 0,
      y: 0,
      visible: true,
      renderLayer: 'inherit',
      zIndex: 0,
      zAsRelative: true,
      ySort: false,
      canopy: 2,
    });
  });

  it('collects string resource fields while ignoring non-resource nodes and non-string inherited members', () => {
    class TextureNode extends Node2D {
      static override readonly type = 'TextureNode';
      static override readonly exports = {
        ...super.exports,
        icon: Prop.resource({ default: '', kind: 'texture' }),
        sheet: Prop.resource({ default: '', kind: 'atlas' }),
      };
      icon = '';
      sheet(): void {}
    }

    const scene = new Game_SceneCore();
    scene.register(TextureNode);
    const root = new Node('root');
    const plain = root.addChild(new Node2D('plain'));
    const child = plain.addChild(new TextureNode('textured'));
    child.icon = 'res://img/icon.png';

    expect(scene.collectNodeResources(root)).toEqual({
      textures: ['res://img/icon.png'],
      atlases: [],
    });
  });
});
