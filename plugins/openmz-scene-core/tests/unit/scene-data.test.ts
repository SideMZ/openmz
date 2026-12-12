import { Type } from 'typebox';
import { Check } from 'typebox/value';
import { assert, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { Node } from '../../src/node/node.ts';
import { Node2D } from '../../src/node/node-2d.ts';
import { Sprite2D, sprite2DRegionSchema } from '../../src/node/sprite-2d.ts';
import { Game_SceneCore } from '../../src/scene/scene.ts';
import {
  cloneSignalConnection,
  isJsonValue,
  material2DSchema,
  readParsedSceneData,
  readSceneData,
} from '../../src/schema/schema.ts';
import type { JsonObject, Material2D } from '../../src/schema/schema.ts';
import { defineInternalProp, getEditorMeta, Prop } from '../../src/script/props.ts';
import type { ExportedProps } from '../../src/script/props.ts';

describe('offline scene data', () => {
  it('validates parsed JSON in place and copies caller-owned scene data', () => {
    const input = {
      type: 'Node',
      id: 'root',
      props: { list: [1] },
      children: [{ id: 'child', scene: 'res://child.json', overrides: { target: { x: 1 } } }],
      connections: [{ from: '.', signal: 'childAdded', to: '.', action: 'removeSelf', args: [{ order: 1 }] }],
    };
    const parsed = readParsedSceneData(input);
    expect(parsed).toBe(input);
    const copy = readSceneData(input);
    expect(copy.children?.[0]).not.toBe(input.children[0]);
    expect(() => readParsedSceneData({ ...input, props: { invalid: Infinity } })).toThrow(TypeError);
  });

  it('round-trips normalized node, nested and script values through JSON and prefab overrides', () => {
    const field = Prop.int({ default: 0, normalize: (n) => n + 1 });
    const Counter = Node.make({
      type: 'Counter',
      exports: { n: field, list: Prop.array(Prop.nullable(field), { default: [] }) },
    });
    const scene = new Game_SceneCore();
    scene.register(Counter);
    scene.registerScript('counting', { props: { a: field, b: field } });
    const base = {
      type: 'Counter',
      id: 'base',
      props: { n: 10, list: [2, null] },
      children: [],
      script: { source: 'counting', props: { a: 1, b: 2 } },
    };
    const uri = 'res://counter.json';
    scene.registerScene(uri, base);
    const node = scene.instantiate({ scene: uri, id: 'c' }, { trackInstance: true });
    assert.instanceOf(node, Counter);
    expect([node.n, node.list, node.scriptProps]).toEqual([11, [3, null], { a: 2, b: 3 }]);
    node.n = 20;
    node.list = [4];
    node.list.push(7);
    expect(node.list).toEqual([5, 7]);
    const scriptProps: JsonObject | undefined = node.scriptProps;
    assert.isDefined(scriptProps);
    scriptProps.a = 10;
    const expanded = scene.serialize(node);
    const delta = scene.serialize(node, { preserveInstances: true });
    for (const data of [expanded, delta]) {
      expect(structuredClone(data)).toEqual(data);
      const restored = scene.instantiate(JSON.parse(JSON.stringify(data)));
      expect(scene.serialize(restored)).toEqual(expanded);
    }
    expect(() => scene.instantiate({ ...expanded, props: { n: 'invalid' } })).toThrow(/integer/);
    scene.clearScenes();
    scene.clearScripts();
  });

  it('normalizes each write once and checks numeric multiples on every write path', () => {
    const normalize = vi.fn((value: number) => value + 1);
    const Counter = Node.make({
      type: 'Counter',
      exports: {
        amount: Prop.number({ default: 0, normalize }),
        step: Prop.int({ default: 0, multipleOf: 2 }),
        rate: Prop.number({ default: 0, multipleOf: 0.25 }),
        whole: Prop.number({ default: 0, multipleOf: 1 }),
        tenth: Prop.number({ default: 0, multipleOf: 0.1 }),
      },
    });
    const scene = new Game_SceneCore();
    scene.register(Counter);
    normalize.mockClear();
    const node = scene.instantiate({ type: 'Counter', id: 'c', props: { amount: 10 }, children: [] });
    assert.instanceOf(node, Counter);
    expect(node.amount).toBe(11);
    node.invokeAction('setProp', 'amount', 20);
    expect(node.amount).toBe(21);
    expect(normalize).toHaveBeenCalledTimes(2);
    expect(() => {
      node.step = 3;
    }).toThrow(RangeError);
    expect(() => {
      node.rate = 0.2;
    }).toThrow(RangeError);
    node.rate = 0.75;
    expect(node.rate).toBe(0.75);
    expect(() => {
      node.whole = 1e12 + 0.5;
    }).toThrow(RangeError);
    expect(() => {
      node.rate = 1e12 + 0.125;
    }).toThrow(RangeError);
    node.tenth = 0.3;
    expect(node.tenth).toBe(0.3);
  });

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
    sign.y = 0.5;
    expect(sign.worldY).toBe(-19.5);
    expect(() => {
      // @ts-expect-error -- Verify runtime rejection for non-boolean visible values.
      sign.visible = 0;
    }).toThrow(/boolean/);

    // Ordering properties cascade through logical Node groups.
    expect([tree.worldRenderLayer, tree.worldZIndex, tree.worldYSort]).toEqual(['same', 0, false]);
    other.renderLayer = 'below';
    other.zIndex = 10;
    other.ySort = true;
    sign.zIndex = 5;
    expect([sign.worldRenderLayer, sign.worldZIndex, sign.worldYSort]).toEqual(['below', 15, true]);
    sign.renderLayer = 'above';
    sign.zAsRelative = false;
    expect([sign.worldRenderLayer, sign.worldZIndex]).toEqual(['above', 5]);
    expect(() => {
      sign.zIndex = 5000;
    }).toThrow(RangeError);
    expect(() => {
      // @ts-expect-error -- Verify runtime rejection for invalid renderLayer enum.
      sign.renderLayer = 'top';
    }).toThrow(TypeError);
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

  it('composes nested rotations and nonuniform scales and round-trips local points and scene data', () => {
    const root = new Node2D('root');
    root.x = 25;
    root.y = -10;
    root.rotation = Math.PI / 2;
    root.scaleX = 2;
    root.scaleY = 3;
    const sprite = root.addChild(new Node('group')).addChild(new Sprite2D('sprite'));
    sprite.x = 4;
    sprite.y = 1;
    sprite.rotation = Math.PI / 4;
    sprite.scaleX = -2;
    const point = { x: 2, y: 1 };
    const s = Math.SQRT1_2;
    expect(sprite.localTransform).toEqual({
      a: expect.closeTo(-2 * s),
      b: expect.closeTo(-2 * s),
      c: expect.closeTo(-s),
      d: expect.closeTo(s),
      tx: 4,
      ty: 1,
    });
    expect(sprite.worldX).toBeCloseTo(22);
    expect(sprite.worldY).toBeCloseTo(-2);
    const global = sprite.toGlobal(point);
    expect(global.x).toBeCloseTo(22 + 9 * s);
    expect(global.y).toBeCloseTo(-2 - 10 * s);
    expect(sprite.toLocal(global)).toEqual({ x: expect.closeTo(2), y: expect.closeTo(1) });

    const scene = new Game_SceneCore();
    const saved = scene.serialize(root);
    expect(saved.props).toMatchObject({ rotation: root.rotation, scaleX: 2, scaleY: 3 });
    expect(saved.children[0].children[0].props).toMatchObject({ rotation: sprite.rotation, scaleX: -2, scaleY: 1 });
    const restored = scene.instantiate(saved).getNode('group/sprite');
    assert.instanceOf(restored, Sprite2D);
    expect(restored.worldTransform).toEqual(sprite.worldTransform);

    root.scaleX = 0;
    expect(() => sprite.toLocal(global)).toThrow(RangeError);
  });

  it('round-trips declared fields and unknown material models by value, without any renderer', () => {
    class Surface extends Node.make({
      type: 'Surface',
      extends: Node2D,
      exports: {
        material: Prop.meta(material2DSchema, { default: { textures: {} }, group: 'Rendering' }),
      },
    }) {
      temporary = 'runtime only';
    }
    const scene = new Game_SceneCore();
    scene.register(Surface);
    const data = {
      type: 'Surface',
      id: 'oak',
      props: {
        x: 137.25,
        y: -92.5,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        renderLayer: 'inherit',
        zIndex: 0,
        zAsRelative: true,
        ySort: false,
        material: {
          model: 'unknown/lit',
          textures: { baseColor: 'res://oak.png', normal: 'res://oak.normal.png' },
          params: { strength: 0.8, flags: [true, null] },
        },
      },
      children: [
        {
          type: 'Node2D',
          id: 'sign',
          props: {
            x: 12,
            y: 3,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: false,
            renderLayer: 'inherit',
            zIndex: 0,
            zAsRelative: true,
            ySort: false,
          },
          children: [],
        },
      ],
    };
    expect(Check(material2DSchema, data.props.material)).toBe(true);
    expect(Check(material2DSchema, { textures: { normal: 123 } })).toBe(false);
    const first = scene.instantiate(data);
    const second = scene.instantiate(data);
    assert.instanceOf(first, Surface);
    expectTypeOf(first.material).toEqualTypeOf<Material2D>();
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
    expect([restored.x, restored.y]).toEqual([138.25, -92.5]);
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
    expect(() => scene.instantiate({ ...root, props: { x: '0.5' } })).toThrow(/finite number/);
  });

  it('does not silently drop or coerce non-JSON exports', () => {
    class Custom extends Node {
      static override readonly type = 'Custom';
      static override readonly exports = { value: Type.Any() };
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

  it('auto-generates typed accessors, isolated defaults, editor metadata and propertyChanged signals via Node.make', () => {
    const PropNode = Node.make({
      type: 'PropNode',
      extends: Node2D,
      exports: {
        tint: Prop.color({ default: '#ffffff', group: 'Visual', title: 'Tint Color' }),
        blend: Prop.enum(['normal', 'add', 'multiply'], { default: 'normal', group: 'Visual' }),
        intensity: Prop.number({ min: 0, max: 1, default: 0.5, widget: 'slider', step: 0.05 }),
        icon: Prop.resource({ default: '', kind: 'texture', accept: ['.png'] }),
        tags: Prop.array(Prop.string(), { default: ['default'] }),
      },
    });

    type PropNodeProps = ExportedProps<typeof PropNode.exports>;
    expectTypeOf<PropNodeProps['blend']>().toEqualTypeOf<'normal' | 'add' | 'multiply'>();
    expectTypeOf<PropNodeProps['x']>().toEqualTypeOf<number>();

    const scene = new Game_SceneCore();
    scene.register(PropNode);
    const schema = scene.getNodeSchema('PropNode');
    assert.isDefined(schema);
    expect(
      Check(schema, {
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        renderLayer: 'inherit',
        zIndex: 0,
        zAsRelative: true,
        ySort: false,
        tint: '#fff',
        blend: 'add',
        intensity: 0.8,
        icon: '',
        tags: [],
      }),
    ).toBe(true);
    expect(getEditorMeta(PropNode.exports.intensity)).toEqual({ widget: 'slider', step: 0.05 });
    expect(getEditorMeta(PropNode.exports.icon)).toEqual({
      widget: 'resource',
      resource: { kind: 'texture', accept: ['.png'] },
    });

    const a = new PropNode('a');
    const b = new PropNode('b');
    // Defaults are deep-cloned per instance.
    a.tags.push('hero');
    expect(b.tags).toEqual(['default']);

    const changed: Array<string> = [];
    const disconnect = a.propertyChanged.connect((prop) => changed.push(prop));
    a.x = 10;
    a.x = 10;
    a.blend = 'add';
    a.intensity = 1;
    a.tags = ['one'];
    a.tags = ['one'];
    disconnect();
    a.y = 20;
    expect(changed).toEqual(['x', 'blend', 'intensity', 'tags']);

    expect(() => {
      a.intensity = 1.5;
    }).toThrow(RangeError);
    expect(() => {
      // @ts-expect-error -- Verify runtime rejection for invalid enum value.
      a.blend = 'screen';
    }).toThrow(TypeError);
    expect(() => {
      a.icon = 'not-res.png';
    }).toThrow(/res:\/\//);
  });

  it('validates Sprite2D.frame with TypeError for invalid types/floats and RangeError for out-of-range integers', () => {
    const sprite = new Sprite2D('hero');
    sprite.frame = 0;
    sprite.frame = 12;
    sprite.frame = 'walk_0';
    expect(sprite.frame).toBe('walk_0');

    expect(() => {
      // @ts-expect-error -- Verify runtime TypeError for non-number/non-string frame.
      sprite.frame = null;
    }).toThrow(TypeError);
    expect(() => {
      sprite.frame = 1.5;
    }).toThrow(TypeError);
    expect(() => {
      sprite.frame = Number.NaN;
    }).toThrow(TypeError);
    expect(() => {
      sprite.frame = Number.POSITIVE_INFINITY;
    }).toThrow(TypeError);
    expect(() => {
      sprite.frame = -1;
    }).toThrow(RangeError);
    expect(() => {
      sprite.frame = Number.MAX_SAFE_INTEGER + 1;
    }).toThrow(RangeError);
  });

  it('reports a scene node error (not script error) when SceneInstance.props is invalid', () => {
    const scene = new Game_SceneCore();
    expect(() =>
      scene.instantiate({
        id: 'inst',
        scene: 'res://prefab.json',
        props: { bad: Number.NaN },
      }),
    ).toThrow(/Expected a scene node/);
  });

  it('serializes normalized values and validates in-place edits', () => {
    const normalizeNumber = vi.fn((value: number) => value + 1);
    const normalizeRegion = vi.fn((value: { x: number }) => ({ x: value.x * 2 }));
    const NormNode = Node.make({
      type: 'NormNode',
      extends: Sprite2D,
      exports: {
        amount: Prop.number({ default: 0, normalize: normalizeNumber }),
        box: Prop.object({ x: Prop.int() }, { default: { x: 1 }, normalize: normalizeRegion }),
      },
    });
    const scene = new Game_SceneCore();
    scene.register(NormNode);
    normalizeNumber.mockClear();
    normalizeRegion.mockClear();

    const node = scene.instantiate({
      type: 'NormNode',
      id: 'n',
      props: {
        amount: 5,
        box: { x: 4 },
        region: { x: 1, y: 2, width: 16, height: 24 },
      },
      children: [],
    });
    assert.instanceOf(node, NormNode);
    expect(node.amount).toBe(6);
    expect(node.box).toEqual({ x: 8 });
    expect(Object.isFrozen(node.region)).toBe(true);
    expect(normalizeNumber).toHaveBeenCalledTimes(1);
    expect(normalizeRegion).toHaveBeenCalledTimes(1);

    const saved = scene.serialize(node);
    expect(saved.props.amount).toBe(6);
    expect(saved.props.box).toEqual({ x: 8 });
    expect(saved.props.region).toEqual({ x: 1, y: 2, width: 16, height: 24 });
    expect(normalizeNumber).toHaveBeenCalledTimes(1);
    expect(normalizeRegion).toHaveBeenCalledTimes(1);

    const changed = vi.fn();
    node.propertyChanged.connect(changed);
    expect(() => {
      node.box.x = 1.5;
    }).toThrow(/integer/);
    expect(node.box.x).toBe(8);
    expect(changed).not.toHaveBeenCalled();
    node.box.x = 3;
    expect(changed.mock.calls).toEqual([['box']]);
    expect(scene.serialize(node).props.box).toEqual({ x: 3 });
    expect(normalizeRegion).toHaveBeenCalledTimes(1);

    // Verify sprite2DRegionSchema remains usable directly as a standalone Prop schema.
    expect(Check(sprite2DRegionSchema, { x: 0, y: 0, width: 8, height: 8 })).toBe(true);
  });

  it('validates optional object fields and rejects invalid, extra and undefined keys', () => {
    const ConfigNode = Node.make({
      type: 'ConfigNode',
      exports: {
        config: Prop.object(
          {
            name: Prop.string(),
            tag: Type.Optional(Prop.string()),
            count: Type.Optional(Prop.int({ min: 1 })),
          },
          { default: { name: 'init' } },
        ),
      },
    });
    const scene = new Game_SceneCore();
    scene.register(ConfigNode);
    const node = new ConfigNode('cfg');
    expect(node.config).toEqual({ name: 'init' });

    node.config = { name: 'hero', tag: 'player' };
    expect(scene.serialize(node).props.config).toEqual({ name: 'hero', tag: 'player' });

    node.config = { name: 'minimal' };
    expect(scene.serialize(node).props.config).toEqual({ name: 'minimal' });

    expect(() => {
      node.config = { name: 'bad', count: 0 };
    }).toThrow(RangeError);
    expect(() => {
      // @ts-expect-error -- Verify runtime rejection for unknown extra property.
      node.config = { name: 'bad', extra: true };
    }).toThrow(TypeError);
    expect(() => {
      node.config = { name: 'bad', tag: undefined };
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error -- Verify runtime rejection for missing required property.
      node.config = { tag: 'only-optional' };
    }).toThrow(TypeError);
  });

  it('rejects self-referential args in cloneSignalConnection immediately at $.args.0', () => {
    const args: Array<unknown> = [];
    args.push(args);
    expect(() =>
      cloneSignalConnection({
        from: 'a',
        signal: 'ping',
        to: 'b',
        action: 'pong',
        args,
      }),
    ).toThrow('$.args.0: circular JSON value.');
  });

  it('clones non-primitive fastCheck schemas without serializeCheck during serialize()', () => {
    const baseFastCheckSchema = defineInternalProp(Type.Object({ x: Type.Integer() }), {
      fastCheck(value) {
        if (!isJsonValue(value) || typeof value !== 'object' || value === null || Array.isArray(value)) {
          throw new TypeError('Expected JSON object.');
        }
        return value;
      },
    });
    const validatedSchema = Prop.meta(baseFastCheckSchema, {
      default: { x: 1 },
      validate(value) {
        if (value.x < 0) {
          throw new RangeError('x must be non-negative.');
        }
      },
    });
    const plainSchema = Prop.meta(baseFastCheckSchema, { default: { x: 2 } });

    class FastCheckNode extends Node.make({
      type: 'FastCheckNode',
      exports: {
        plain: plainSchema,
        checked: validatedSchema,
      },
    }) {}

    const scene = new Game_SceneCore();
    scene.register(FastCheckNode);
    const node = new FastCheckNode('fc');
    const saved = scene.serialize(node);
    expect(saved.props.plain).toEqual({ x: 2 });
    expect(saved.props.checked).toEqual({ x: 1 });
    expect(saved.props.plain).not.toBe(node.plain);
    expect(saved.props.checked).not.toBe(node.checked);

    expect(() => {
      node.checked.x = -1;
    }).toThrow(RangeError);
    expect(node.checked.x).toBe(1);
  });

  it('isolates mutable inputs and detaches handles when their branch or property is replaced', () => {
    const Model = Node.make({
      type: 'Model',
      exports: { material: Prop.meta(material2DSchema, { default: { textures: {} } }) },
    });
    const node = new Model('model');
    const input = { textures: { normal: 'a' } };
    node.material = input;
    const material = node.material;
    const textures = material.textures;
    const changed = vi.fn();
    node.propertyChanged.connect(changed);
    input.textures.normal = 'external';
    expect(textures.normal).toBe('a');
    expect(node.material).toBe(material);
    expect(node.material.textures).toBe(textures);
    expect(() => Reflect.deleteProperty(material, 'textures')).toThrow(TypeError);
    const nextTextures = { normal: 'b' };
    material.textures = nextTextures;
    nextTextures.normal = 'external';
    textures.normal = 'detached';
    expect(material.textures.normal).toBe('b');
    expect(changed.mock.calls).toEqual([['material']]);
    node.material = { textures: {} };
    material.textures.normal = 'old';
    expect(node.material.textures).toEqual({});
    expect(changed.mock.calls).toEqual([['material'], ['material']]);
  });

  it('validates array edits atomically while keeping handles to surviving elements', () => {
    const ItemList = Node.make({
      type: 'ItemList',
      exports: {
        items: Prop.array(Prop.object({ n: Prop.int() }), {
          default: [{ n: 1 }, { n: 2 }],
          validate(items) {
            if (items.length !== 2) {
              throw new RangeError('Expected two items.');
            }
          },
        }),
      },
    });
    const node = new ItemList('list');
    const items = node.items;
    const [first, second] = items;
    const changed = vi.fn();
    node.propertyChanged.connect(changed);
    expect(() => items.pop()).toThrow(RangeError);
    expect(() => items.splice(0, 1, { n: 1.5 })).toThrow(/integer/);
    expect(() => Reflect.deleteProperty(items, '0')).toThrow(TypeError);
    expect(items[0]).toBe(first);
    expect(changed).not.toHaveBeenCalled();
    expect(items.reverse()).toBe(items);
    expect(items[1]).toBe(first);
    first.n = 3;
    const inserted = { n: 7 };
    const [removed] = items.splice(0, 1, inserted);
    expect(removed).toBe(second);
    inserted.n = 8;
    removed.n = 9;
    expect(items).toEqual([{ n: 7 }, { n: 3 }]);
    expect(items[1]).toBe(first);
    expect(changed.mock.calls).toEqual([['items'], ['items'], ['items']]);
  });
});
