import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import { Node } from '../../src/node/node.ts';
import { Node2D } from '../../src/node/node-2d.ts';
import { ResourceNotFoundError } from '../../src/resource/uri.ts';
import { ResourceManager } from '../../src/resource/manager.ts';
import { Game_SceneCore, PackedScene } from '../../src/scene/scene.ts';
import { isSceneInstanceData, material2DSchema } from '../../src/schema/schema.ts';
import type { InlineSceneNodeData, JsonValue, SceneNodeData } from '../../src/schema/schema.ts';
import { Prop } from '../../src/script/props.ts';
import { defineScript } from '../../src/script/script.ts';

class PropSprite extends Node.make({
  type: 'PropSprite',
  extends: Node2D,
  exports: {
    texture: Prop.resource({ default: '', kind: 'texture' }),
    opacity: Prop.int({ min: 0, max: 255, default: 255 }),
  },
}) {}

class PropCollider extends Node.make({
  type: 'PropCollider',
  extends: Node2D,
  exports: {
    disabled: Prop.bool({ default: false }),
    isTrigger: Prop.bool({ default: false }),
  },
}) {}

function createSceneCore(): Game_SceneCore {
  const scene = new Game_SceneCore();
  scene.register(PropSprite);
  scene.register(PropCollider);
  return scene;
}

const oakPrefab = {
  type: 'Node2D',
  id: 'oak_tree',
  props: { x: 0, y: 0, visible: true },
  children: [
    {
      type: 'PropSprite',
      id: 'trunk',
      props: { x: 0, y: 0, visible: true, texture: 'res://img/oak.png', opacity: 255 },
      children: [],
    },
    {
      type: 'PropCollider',
      id: 'collider',
      props: { x: 0, y: 0, visible: true, disabled: false, isTrigger: false },
      children: [],
    },
  ],
} satisfies InlineSceneNodeData;

afterEach(() => {
  ResourceManager.clear();
  vi.restoreAllMocks();
});

describe('reusable scenes / prefabs', () => {
  it('runs inherited setup with placed props, descendant overrides and extra children', () => {
    const scene = new Game_SceneCore();
    const states: Array<[number, number, boolean]> = [];
    scene.registerScript(
      'inspect',
      defineScript<Node2D>({
        target: Node2D,
        setup(ctx) {
          const child = ctx.getNode('child');
          assert.instanceOf(child, Node2D);
          states.push([ctx.node.x, child.x, Boolean(ctx.getNode('extra'))]);
          return undefined;
        },
      }),
    );
    const template = {
      type: 'Node2D',
      id: 'base',
      props: { x: 1 },
      children: [{ type: 'Node2D', id: 'child', props: {}, children: [] }],
      script: { source: 'inspect' },
    };
    scene.registerScene('res://base.json', template);
    scene.registerScene('res://alias.json', { scene: 'res://base.json', id: 'alias' });
    const placement = {
      scene: 'res://alias.json',
      id: 'placed',
      props: { x: 80 },
      overrides: { child: { x: 7 } },
      children: [{ type: 'Node', id: 'extra', props: {}, children: [] }],
    };
    const root = scene.instantiate(placement, { trackInstance: true });
    const editor = scene.serialize(root, { preserveInstances: true });
    expect(editor).toEqual(placement);
    scene.instantiate(editor);
    scene.instantiate(scene.serialize(root));
    expect(states).toEqual([
      [80, 7, true],
      [80, 7, true],
      [80, 7, true],
    ]);
  });

  it('prunes inherited wires to replaced script members and preserves shared members', () => {
    const scene = new Game_SceneCore();
    const originalSetup = vi.fn();
    scene.registerScript('original', {
      setup: originalSetup,
      signals: { alarm: {}, shared: {} },
      actions: { reset() {} },
    });
    scene.registerScript('replacement', { signals: { shared: {} } });
    const uri = 'res://sensor.json';
    const removed = { from: '.', signal: 'alarm', to: '.', action: 'hide' };
    const shared = { ...removed, signal: 'shared' };
    scene.registerScene(uri, {
      type: 'Node2D',
      id: 'base',
      props: {},
      script: { source: 'original' },
      children: [
        {
          type: 'Node2D',
          id: 'child',
          props: {},
          children: [],
          connections: [{ from: '.', signal: 'childAdded', to: '..', action: 'reset' }],
        },
      ],
      connections: [removed, shared],
    });
    const placement = { id: 'placed', scene: uri, script: { source: 'replacement' } };
    const root = scene.instantiate(placement, { trackInstance: true });
    expect(originalSetup).not.toHaveBeenCalled();
    expect(root.connections).toEqual([shared]);
    expect(root.getChild('child')?.connections).toEqual([]);
    expect(scene.serialize(root, { preserveInstances: true })).toEqual(placement);
    expect(() => scene.instantiate({ ...placement, connections: [removed] })).toThrow(/unknown signal "alarm"/);
  });

  it('preserves a nested unpack while keeping unrelated instance references', () => {
    const scene = new Game_SceneCore();
    const inner = 'res://inner.json';
    const outer = 'res://outer.json';
    scene.registerScene(inner, { type: 'Node2D', id: 'inner', props: {}, children: [] });
    scene.registerScene(outer, {
      type: 'Node',
      id: 'outer',
      props: {},
      children: [
        { id: 'first', scene: inner },
        { id: 'second', scene: inner },
      ],
    });
    const root = scene.instantiate({ id: 'root', scene: outer }, { trackInstance: true });
    const first = root.getChild('first');
    assert.isDefined(first);
    expect(scene.detachInstance(first)).toBe(true);
    const saved = scene.serialize(root, { preserveInstances: true });
    expect(saved.children?.[1]).toEqual({ id: 'second', scene: inner });
    const restored = scene.instantiate(saved, { trackInstance: true });
    const unpacked = restored.getChild('first');
    assert.isDefined(unpacked);
    expect(scene.getInstanceScene(unpacked)).toBeUndefined();
    expect(scene.serialize(restored)).toEqual(scene.serialize(root));
  });

  it('uses the current template consistently across packed handles, reload and unload', async () => {
    const scene = new Game_SceneCore();
    const uri = 'res://live.json';
    const template = { type: 'Node2D', id: 'old', props: { x: 1 }, children: [] };
    scene.registerScene(uri, template);
    const packed = await scene.loadScene(uri);
    scene.registerScene(uri, { ...template, id: 'new', props: { x: 2 } });
    const node = packed.instantiate();
    assert.instanceOf(node, Node2D);
    expect([packed.data.id, node.id, node.x]).toEqual(['new', 'new', 2]);
    scene.unloadScene(uri);
    expect(() => packed.data).toThrow(/not loaded/);
    expect(() => packed.instantiate()).toThrow(/not loaded/);
  });

  it('shares nested editor baselines and keeps placement overrides local to each prefab', () => {
    const scene = new Game_SceneCore();
    const depth = 32;
    const uris = Array.from({ length: depth }, (_, index) => `res://nested${index}.json`);
    for (let i = depth - 1; i >= 0; i--) {
      scene.registerScene(uris[i], {
        type: 'Node2D',
        id: 'root',
        props: {},
        children: i + 1 === depth ? [] : [{ scene: uris[i + 1], id: 'child', props: { x: i + 1 } }],
      });
    }
    const lookups = vi.spyOn(scene.nodeRegistry, 'get');
    const root = scene.instantiate({ id: 'top', scene: uris[0] }, { trackInstance: true });
    expect(lookups.mock.calls.length).toBeLessThanOrEqual(depth * 3);
    expect(scene.serialize(root, { preserveInstances: true })).toEqual({ id: 'top', scene: uris[0] });
    const leaf = root.getNode('child/child');
    assert.instanceOf(leaf, Node2D);
    leaf.x = 90;
    expect(scene.serialize(root, { preserveInstances: true })).toEqual({
      id: 'top',
      scene: uris[0],
      overrides: { 'child/child': { x: 90 } },
    });
  });

  it('isolates loaded scene data and custom resolver templates from callers and other instances', async () => {
    const scene = new Game_SceneCore();
    const uri = 'res://surface.json';
    const Surface = Node.make({
      type: 'Surface',
      exports: { material: Prop.meta(material2DSchema, { default: { textures: {} } }) },
    });
    scene.register(Surface);
    const template = {
      type: 'Surface',
      id: 'surface',
      children: [],
      props: { material: { textures: { base: 'oak' } } },
    };
    scene.registerScene(uri, template);
    for (const data of [(await scene.loadScene(uri)).data, (await scene.loadOptionalScene(uri))?.data]) {
      assert.isDefined(data);
      data.id = 'edited';
    }
    expect(scene.getScene(uri)?.id).toBe('surface');
    const resolver = { resolveScene: () => template };
    const first = scene.instantiate({ id: 'a', scene: uri }, resolver);
    const second = scene.instantiate({ id: 'b', scene: uri }, resolver);
    assert.instanceOf(first, Surface);
    assert.instanceOf(second, Surface);
    first.material.textures.base = 'pine';
    expect(second.material.textures.base).toBe('oak');
    expect(template.props.material.textures.base).toBe('oak');
  });

  it('waits for dependencies when a public load joins a nested template read', async () => {
    const scene = new Game_SceneCore();
    const outer = 'res://outer.json';
    const middle = 'res://middle.json';
    const leaf = 'res://leaf.json';
    scene.registerScene(outer, { id: 'outer', scene: middle });
    const missing = new Error('missing leaf');
    const read = vi.spyOn(ResourceManager, 'loadJson').mockImplementation(async (uri) => {
      if (uri === middle) {
        return { id: 'middle', scene: leaf };
      }
      throw missing;
    });
    const results = await Promise.allSettled([scene.loadScene(outer), scene.loadScene(middle)]);
    expect(results).toEqual(Array.from({ length: 2 }, () => ({ status: 'rejected', reason: missing })));
    expect(read.mock.calls.filter(([uri]) => uri === middle)).toHaveLength(1);

    read.mockResolvedValue({ type: 'Node2D', id: 'leaf', props: {}, children: [] });
    expect((await scene.loadScene(middle)).instantiate().type).toBe('Node2D');
  });

  it('runs inherited script setup once with the final props and preserves the alias baseline', () => {
    const scene = new Game_SceneCore();
    const labels: Array<string> = [];
    const script = defineScript({
      props: { label: Prop.string({ default: 'unnamed' }), count: Prop.int({ default: 2 }) },
      setup(ctx) {
        labels.push(ctx.props.label);
        if (!ctx.getNode('label')) {
          ctx.node.addChild(new Node2D('label'));
        }
        expect(ctx.getNode('extra')).toBeDefined();
        return undefined;
      },
      actions: { ping() {} },
    });
    scene.registerScript('ui', script);
    scene.registerScene('res://base.json', {
      type: 'Node',
      id: 'view',
      props: {},
      children: [],
      script: { source: 'ui' },
      connections: [{ from: 'label', signal: 'propertyChanged', to: '.', action: 'ping' }],
    });
    scene.registerScene('res://alias.json', {
      id: 'alias',
      scene: 'res://base.json',
      script: { source: 'ui', props: { label: 'alias' } },
    });
    const data = {
      id: 'view',
      scene: 'res://alias.json',
      script: { source: 'ui', props: { label: 'custom' } },
      children: [{ id: 'extra', type: 'Node', props: {}, children: [] }],
    };
    const tracked = scene.instantiate(data, { trackInstance: true });
    const live = scene.instantiate(data);
    expect(labels).toEqual(['custom', 'custom']);
    expect(scene.serialize(tracked)).toEqual(scene.serialize(live));
    expect(tracked.connections).toHaveLength(1);
    expect(scene.serialize(tracked, { preserveInstances: true })).toEqual(data);
    const label = tracked.getNode('label');
    assert.instanceOf(label, Node2D);
    label.x = 14;
    const saved = scene.serialize(tracked, { preserveInstances: true });
    const restored = scene.instantiate(saved, { trackInstance: true });
    expect(scene.serialize(restored, { preserveInstances: true })).toEqual(saved);
    const expanded = scene.serialize(tracked);
    expect(scene.serialize(restored)).toEqual(expanded);
    scene.clearScenes();
    expect(scene.serialize(scene.instantiate(expanded))).toEqual(expanded);
  });

  it('round-trips edits to prefab structure by expanding the edited instance', () => {
    const scene = createSceneCore();
    const uri = 'res://oak.json';
    scene.registerScene(uri, oakPrefab);
    const root = scene.instantiate(
      {
        type: 'Node',
        id: 'root',
        props: {},
        children: [
          { id: 'edited', scene: uri },
          { id: 'clean', scene: uri },
        ],
      },
      { trackInstance: true },
    );
    const edited = root.getChild('edited')!;
    const trunk = edited.getChild('trunk')!;
    edited.removeChild(trunk);
    edited.getChild('collider')!.addChild(trunk);
    const saved = scene.serialize(root, { preserveInstances: true });
    expect(saved.children?.[1]).toEqual({ id: 'clean', scene: uri });
    expect(scene.serialize(scene.instantiate(saved))).toEqual(scene.serialize(root));
    edited.getChild('collider')!.removeChild(trunk);
    expect(scene.serialize(scene.instantiate(scene.serialize(root, { preserveInstances: true })))).toEqual(
      scene.serialize(root),
    );
  });

  it('keeps registered templates, scripts and packed handles with their owning core', async () => {
    const game = createSceneCore();
    const preview = new Game_SceneCore();
    const uri = 'res://lamp.json';
    const runGame = vi.fn();
    const runPreview = vi.fn();
    const lamp = { type: 'PropSprite', id: 'lamp', props: {}, children: [], script: { source: 'light' } };
    game.registerScript('light', { onReady: runGame });
    game.registerScene(uri, lamp);
    const gameHandle = await game.loadScene(uri);
    expect(preview.getScene(uri)).toBeUndefined();
    expect(preview.getScript('light')).toBeUndefined();
    expect(() => preview.instantiate({ id: 'preview', scene: uri })).toThrow(/not loaded/);

    preview.registerScene(uri, { ...lamp, type: 'Node', id: 'preview' });
    preview.registerScript('light', { onReady: runPreview });
    const previewHandle = await preview.loadScene(uri);
    previewHandle.instantiate().activateTree();
    const root = gameHandle.instantiate(undefined, { trackInstance: true });
    expect(root).toBeInstanceOf(PropSprite);
    const saved = game.serialize(root);
    const editorData = game.serialize(root, { preserveInstances: true });
    expect(editorData).toEqual({ id: 'lamp', scene: uri });

    ResourceManager.unload(uri);
    ResourceManager.clear();
    expect([gameHandle.data.id, previewHandle.data.id]).toEqual(['lamp', 'preview']);
    preview.clearScenes();
    preview.clearScripts();
    expect(() => previewHandle.instantiate()).toThrow(/not loaded/);
    expect(preview.getScript('light')).toBeUndefined();
    game.instantiate(saved).activateTree();
    game.instantiate(editorData).activateTree();
    expect(runGame).toHaveBeenCalledTimes(2);
    expect(runPreview).toHaveBeenCalledOnce();

    game.unloadScript('light');
    expect(() => game.instantiate(saved)).toThrow(/script "light" is not loaded/);
    root.activateTree();
    expect(runGame).toHaveBeenCalledTimes(3);
  });

  it.each(['unload', 'directory'])('invalidates both cores and discards in-flight reads on %s', async (change) => {
    const game = createSceneCore();
    const preview = createSceneCore();
    const dir = ResourceManager.resourceDir;
    const uri = 'res://map.json';
    let finishRead!: (value: JsonValue) => void;
    const pendingRead = new Promise<JsonValue>((resolve) => {
      finishRead = resolve;
    });
    const read = vi
      .spyOn(ResourceManager, 'loadJson')
      .mockImplementation(async () => ({ ...oakPrefab, id: ResourceManager.resourceDir }));
    try {
      ResourceManager.resourceDir = 'first';
      game.registerScene('res://memory.json', oakPrefab);
      const first = await game.loadScene(uri);
      expect(first.data.id).toBe('first');
      expect(preview.getScene(uri)).toBeUndefined();
      await preview.loadScene(uri);
      read.mockReturnValueOnce(pendingRead);
      const obsolete = game.loadScene(uri, { reload: true });
      if (change === 'unload') {
        ResourceManager.unload(uri);
      } else {
        ResourceManager.resourceDir = 'second';
      }
      expect(game.getScene(uri)).toBeUndefined();
      expect(preview.getScene(uri)).toBeUndefined();
      const current = await game.loadScene(uri);
      finishRead({ id: 'old', scene: 'res://obsolete-child.json' });
      await obsolete;
      expect(first.data.id).toBe(ResourceManager.resourceDir);
      expect(current.instantiate().id).toBe(ResourceManager.resourceDir);
      expect(game.getScene('res://memory.json')?.id).toBe(oakPrefab.id);
      expect(read).toHaveBeenCalledTimes(4);
      expect(read).not.toHaveBeenCalledWith('res://obsolete-child.json');
    } finally {
      ResourceManager.resourceDir = dir;
    }
  });

  it('instantiates registered prefabs with root props, descendant overrides and extra children', () => {
    const scene = createSceneCore();
    scene.registerScene('res://data/prefabs/oak.json', oakPrefab);

    const mapData: SceneNodeData = {
      type: 'Node',
      id: 'map',
      props: {},
      children: [
        {
          id: 'oak_01',
          scene: 'res://data/prefabs/oak.json',
          props: { x: 144, y: 96 },
        },
        {
          id: 'oak_secret',
          scene: 'res://data/prefabs/oak.json',
          props: { x: 320, y: 160 },
          overrides: {
            trunk: { opacity: 180 },
            collider: { disabled: true },
          },
          children: [
            {
              type: 'PropCollider',
              id: 'secret_trigger',
              props: { x: 0, y: 16, visible: true, disabled: false, isTrigger: true },
              children: [],
            },
          ],
        },
      ],
    };

    const root = scene.instantiate(mapData);
    const oak1 = root.getNode('oak_01');
    assert.instanceOf(oak1, Node2D);
    expect([oak1.x, oak1.y, oak1.visible]).toEqual([144, 96, true]);
    expect(scene.getInstanceScene(oak1)).toBe('res://data/prefabs/oak.json');

    const oak1Trunk = oak1.getNode('trunk');
    assert.instanceOf(oak1Trunk, PropSprite);
    expect([oak1Trunk.opacity, oak1Trunk.worldX, oak1Trunk.worldY]).toEqual([255, 144, 96]);

    const secret = root.getNode('oak_secret');
    assert.instanceOf(secret, Node2D);
    const secretTrunk = secret.getNode('trunk');
    const secretCollider = secret.getNode('collider');
    const extraTrigger = secret.getNode('secret_trigger');
    assert.instanceOf(secretTrunk, PropSprite);
    assert.instanceOf(secretCollider, PropCollider);
    assert.instanceOf(extraTrigger, PropCollider);
    expect(secretTrunk.opacity).toBe(180);
    expect(secretCollider.disabled).toBe(true);
    expect([extraTrigger.isTrigger, extraTrigger.worldX, extraTrigger.worldY]).toEqual([true, 320, 176]);
  });

  it('supports nested prefabs, aliased root prefabs and layered overrides', async () => {
    const scene = createSceneCore();
    const files = new Map<string, JsonValue>([
      ['res://data/prefabs/oak.json', oakPrefab],
      [
        'res://data/prefabs/camp.json',
        {
          type: 'Node2D',
          id: 'camp',
          props: { x: 0, y: 0, visible: true },
          children: [
            {
              id: 'oak_01',
              scene: 'res://data/prefabs/oak.json',
              props: { x: 24, y: 12 },
              overrides: { trunk: { opacity: 220 } },
            },
          ],
        },
      ],
      [
        'res://data/prefabs/dim_oak.json',
        {
          id: 'dim_oak',
          scene: 'res://data/prefabs/oak.json',
          overrides: { trunk: { opacity: 128 } },
        },
      ],
    ]);

    const loadSpy = vi.spyOn(ResourceManager, 'loadJson').mockImplementation((uri: string) => {
      const value = files.get(uri);
      if (!value) {
        return Promise.reject(new Error(`Missing ${uri}`));
      }
      return Promise.resolve(structuredClone(value));
    });

    const campPacked = await scene.loadScene('res://data/prefabs/camp.json');
    expect(campPacked).toBeInstanceOf(PackedScene);
    expect(loadSpy).toHaveBeenCalledTimes(2);

    const camp = campPacked.instantiate('forest_camp', {
      props: { x: 480, y: 240 },
      overrides: {
        'oak_01/collider': { disabled: true },
      },
    });
    assert.instanceOf(camp, Node2D);
    expect(scene.getInstanceScene(camp)).toBe('res://data/prefabs/camp.json');

    const oakTrunk = camp.getNode('oak_01/trunk');
    const oakCollider = camp.getNode('oak_01/collider');
    assert.instanceOf(oakTrunk, PropSprite);
    assert.instanceOf(oakCollider, PropCollider);
    expect([oakTrunk.opacity, oakTrunk.worldX, oakTrunk.worldY]).toEqual([220, 504, 252]);
    expect(oakCollider.disabled).toBe(true);

    // Aliased root prefab preserves the outer prefab URI and baseline when trackInstance is enabled.
    const dimPacked = await scene.loadScene('res://data/prefabs/dim_oak.json');
    const dimOak = dimPacked.instantiate('dim_01', { props: { x: 10 }, trackInstance: true });
    expect(scene.getInstanceScene(dimOak)).toBe('res://data/prefabs/dim_oak.json');
    const dimTrunk = dimOak.getNode('trunk');
    assert.instanceOf(dimTrunk, PropSprite);
    expect(dimTrunk.opacity).toBe(128);
    expect(scene.serialize(dimOak, { preserveInstances: true })).toEqual({
      id: 'dim_01',
      scene: 'res://data/prefabs/dim_oak.json',
      props: { x: 10 },
    });
  });

  it('serializes expanded trees by default and diffed scene instances when preserveInstances is enabled', () => {
    const scene = createSceneCore();
    scene.registerScene('res://data/prefabs/oak.json', oakPrefab);

    const mapData: SceneNodeData = {
      type: 'Node',
      id: 'map',
      props: {},
      children: [
        {
          id: 'oak_01',
          scene: 'res://data/prefabs/oak.json',
          props: { x: 144, y: 96 },
          overrides: { trunk: { opacity: 180 } },
          children: [
            {
              type: 'PropCollider',
              id: 'trigger',
              props: { x: 0, y: 0, visible: true, disabled: false, isTrigger: true },
              children: [],
            },
          ],
        },
      ],
    };

    const root = scene.instantiate(mapData, { trackInstance: true });
    const expanded = scene.serialize(root);
    expect(expanded.type).toBe('Node');
    expect(expanded.children[0].type).toBe('Node2D');
    expect(expanded.children[0].children.map((child) => child.id)).toEqual(['trunk', 'collider', 'trigger']);

    // Mutate collider at runtime and verify preserveInstances captures the new diff.
    const collider = root.getNode('oak_01/collider');
    assert.instanceOf(collider, PropCollider);
    collider.disabled = true;

    const preserved = scene.serialize(root, { preserveInstances: true });
    expect(isSceneInstanceData(preserved)).toBe(false);
    if (!isSceneInstanceData(preserved)) {
      expect(preserved.children[0]).toEqual({
        id: 'oak_01',
        scene: 'res://data/prefabs/oak.json',
        props: { x: 144, y: 96 },
        overrides: {
          trunk: { opacity: 180 },
          collider: { disabled: true },
        },
        children: [
          {
            type: 'PropCollider',
            id: 'trigger',
            props: {
              x: 0,
              y: 0,
              visible: true,
              renderLayer: 'inherit',
              zIndex: 0,
              zAsRelative: true,
              ySort: false,
              disabled: false,
              isTrigger: true,
            },
            children: [],
          },
        ],
      });
    }

    // Round-trip the preserved form back into a fresh scene tree.
    const restored = scene.instantiate(preserved);
    expect(scene.serialize(restored)).toEqual(scene.serialize(root));

    // Detaching turns the instance into a normal inline node.
    const oak1 = root.getNode('oak_01');
    assert.isDefined(oak1);
    expect(scene.detachInstance(oak1)).toBe(true);
    expect(scene.getInstanceScene(oak1)).toBeUndefined();
    const afterDetach = scene.serialize(root, { preserveInstances: true });
    if (!isSceneInstanceData(afterDetach)) {
      expect(isSceneInstanceData(afterDetach.children[0])).toBe(false);
    }
  });

  it('expands shared scene references once and detects cycles between sibling branches', async () => {
    const scene = createSceneCore();
    const root: SceneNodeData = {
      id: 'root',
      type: 'Node',
      props: {},
      children: [
        { id: 'left', scene: 'res://left.json' },
        { id: 'right', scene: 'res://right.json' },
      ],
    };
    const shared = { id: 'shared', scene: 'res://shared.json' };
    scene.registerScene('res://left.json', shared);
    scene.registerScene('res://right.json', shared);
    scene.registerScene('res://shared.json', { ...oakPrefab, script: { source: 'res://leaf.js' } });
    const loadModule = vi.spyOn(ResourceManager, 'loadModule').mockResolvedValue({ default: {} });
    await scene.preloadSceneRefs(root);
    expect(loadModule).toHaveBeenCalledExactlyOnceWith('res://leaf.js', undefined);

    scene.registerScene('res://shared.json', { id: 'right', scene: 'res://right.json' });
    await expect(scene.preloadSceneRefs(root)).rejects.toThrow(/Circular scene reference/);
  });

  it('rejects circular references, missing scenes, malformed instance objects and invalid override paths', async () => {
    const scene = createSceneCore();
    const cyclicFiles = new Map<string, JsonValue>([
      ['res://a.json', { type: 'Node', id: 'a', props: {}, children: [{ id: 'b', scene: 'res://b.json' }] }],
      ['res://b.json', { type: 'Node', id: 'b', props: {}, children: [{ id: 'a', scene: 'res://a.json' }] }],
    ]);
    vi.spyOn(ResourceManager, 'loadJson').mockImplementation((uri: string) => {
      const value = cyclicFiles.get(uri);
      return value ? Promise.resolve(structuredClone(value)) : Promise.reject(new Error(`Missing ${uri}`));
    });

    await expect(scene.loadScene('res://a.json')).rejects.toThrow(/Circular scene reference/);

    // Sync cycle detection when templates are registered directly.
    scene.clearScenes();
    scene.registerScene('res://a.json', cyclicFiles.get('res://a.json'));
    scene.registerScene('res://b.json', cyclicFiles.get('res://b.json'));
    expect(() => scene.instantiate({ id: 'root', scene: 'res://a.json' })).toThrow(/circular scene reference/i);

    // Unloaded scene throws a clear error.
    expect(() => scene.instantiate({ id: 'root', scene: 'res://missing.json' })).toThrow(/is not loaded/);

    // Mixed type + scene is rejected by schema.
    expect(() =>
      scene.instantiate({
        type: 'Node2D',
        id: 'mixed',
        scene: 'res://data/prefabs/oak.json',
        props: {},
        children: [],
      }),
    ).toThrow(/expected a scene node/i);

    // Invalid override paths and missing targets.
    scene.registerScene('res://data/prefabs/oak.json', oakPrefab);
    expect(() =>
      scene.instantiate({
        id: 'oak',
        scene: 'res://data/prefabs/oak.json',
        overrides: { '.': { x: 1 } },
      }),
    ).toThrow(/use "props"/i);
    expect(() =>
      scene.instantiate({
        id: 'oak',
        scene: 'res://data/prefabs/oak.json',
        overrides: { '../escape': { x: 1 } },
      }),
    ).toThrow(/invalid descendant path/i);
    expect(() =>
      scene.instantiate({
        id: 'oak',
        scene: 'res://data/prefabs/oak.json',
        overrides: { missing_child: { x: 1 } },
      }),
    ).toThrow(/target node not found/i);

    const missingPaths: Array<[string, string]> = [];
    const tolerant = scene.instantiate(
      {
        id: 'oak',
        scene: 'res://data/prefabs/oak.json',
        overrides: { missing_child: { x: 1 }, trunk: { opacity: 200 } },
      },
      { onMissingOverride: (path, uri) => missingPaths.push([path, uri]) },
    );
    expect(missingPaths).toEqual([['missing_child', 'res://data/prefabs/oak.json']]);
    const trunk = tolerant.getNode('trunk');
    assert.instanceOf(trunk, PropSprite);
    expect(trunk.opacity).toBe(200);
  });

  it('caches optional loaded scenes so PackedScene.instantiate succeeds and returns undefined when missing', async () => {
    const scene = createSceneCore();
    const loadOptionalSpy = vi.spyOn(ResourceManager, 'loadJson').mockImplementation((uri: string) => {
      if (uri === 'res://data/prefabs/oak.json') {
        return Promise.resolve(structuredClone(oakPrefab));
      }
      return Promise.reject(new ResourceNotFoundError(uri, uri));
    });

    scene.registerScene('res://parent.json', { id: 'child', scene: 'res://missing-child.json' });
    await expect(scene.loadOptionalScene('res://parent.json')).rejects.toThrow('res://missing-child.json');
    loadOptionalSpy.mockClear();
    const missing = await scene.loadOptionalScene('res://data/prefabs/missing.json');
    expect(missing).toBeUndefined();

    const packed = await scene.loadOptionalScene('res://data/prefabs/oak.json');
    assert.isDefined(packed);
    expect(packed).toBeInstanceOf(PackedScene);

    const oak = packed.instantiate('oak_optional', { props: { x: 64, y: 32 } });
    assert.instanceOf(oak, Node2D);
    expect([oak.x, oak.y]).toEqual([64, 32]);
    expect(scene.getInstanceScene(oak)).toBe('res://data/prefabs/oak.json');

    // Subsequent call without reload hits the scene cache.
    const cached = await scene.loadOptionalScene('res://data/prefabs/oak.json');
    assert.isDefined(cached);
    expect(loadOptionalSpy).toHaveBeenCalledTimes(2);
  });

  it('skips diff snapshots by default while keeping getInstanceScene, and isolates mutable object props from cached templates', () => {
    class LitSurface extends Node.make({
      type: 'LitSurface',
      extends: Node2D,
      exports: {
        material: Prop.meta(material2DSchema, { default: { textures: {} } }),
      },
    }) {}

    const scene = createSceneCore();
    scene.register(LitSurface);
    scene.registerScript(
      'matConfig',
      defineScript({
        props: {
          config: Prop.meta(material2DSchema, { default: { textures: {} } }),
        },
      }),
    );

    const uri = 'res://data/prefabs/lit.json';
    scene.registerScene(uri, {
      type: 'LitSurface',
      id: 'lit',
      props: {
        x: 10,
        material: {
          model: 'pbr',
          textures: { baseColor: 'res://img/a.png' },
          params: { nested: { level: 1 } },
        },
      },
      script: {
        source: 'matConfig',
        props: {
          config: {
            textures: { mask: 'res://img/mask.png' },
            params: { intensity: 1 },
          },
        },
      },
      children: [],
    });

    const first = scene.instantiate({ id: 'first', scene: uri });
    const second = scene.instantiate({ id: 'second', scene: uri });
    assert.instanceOf(first, LitSurface);
    assert.instanceOf(second, LitSurface);

    // Default trackInstance: false still records the lightweight URI for getInstanceScene / debug inspection,
    // while preserveInstances falls back to inline expansion.
    expect(scene.getInstanceScene(first)).toBe(uri);
    expect(isSceneInstanceData(scene.serialize(first, { preserveInstances: true }))).toBe(false);
    expect(scene.detachInstance(first)).toBe(true);
    expect(scene.getInstanceScene(first)).toBeUndefined();

    // Mutating nested objects on first instance must not leak into second instance or cached template.
    first.material.textures.baseColor = 'res://img/mutated.png';
    const firstNested = first.material.params?.nested;
    if (firstNested && typeof firstNested === 'object' && !Array.isArray(firstNested)) {
      firstNested.level = 99;
    }
    const firstScriptConfig = first.scriptProps?.config;
    if (firstScriptConfig && typeof firstScriptConfig === 'object' && !Array.isArray(firstScriptConfig)) {
      const textures = firstScriptConfig.textures;
      if (textures && typeof textures === 'object' && !Array.isArray(textures)) {
        textures.mask = 'res://img/mutated-mask.png';
      }
    }

    expect(second.material.textures.baseColor).toBe('res://img/a.png');
    expect(second.material.params).toEqual({ nested: { level: 1 } });
    expect(second.scriptProps?.config).toEqual({
      textures: { mask: 'res://img/mask.png' },
      params: { intensity: 1 },
    });

    const cachedTemplate = scene.getScene(uri);
    assert.isDefined(cachedTemplate);
    expect(isSceneInstanceData(cachedTemplate)).toBe(false);
    if (!isSceneInstanceData(cachedTemplate)) {
      expect(cachedTemplate.props.material).toEqual({
        model: 'pbr',
        textures: { baseColor: 'res://img/a.png' },
        params: { nested: { level: 1 } },
      });
    }
  });

  it('rejects falsy invalid options in PackedScene.instantiate instead of silently ignoring them', () => {
    const scene = createSceneCore();
    scene.registerScene('res://data/prefabs/oak.json', oakPrefab);
    const packed = new PackedScene(scene.serializer, 'res://data/prefabs/oak.json');

    // @ts-expect-error -- Verify runtime rejection for null id.
    expect(() => packed.instantiate(null)).toThrow(TypeError);
    // @ts-expect-error -- Verify runtime rejection for falsy invalid props.
    expect(() => packed.instantiate('oak_1', { props: null })).toThrow(TypeError);
    // @ts-expect-error -- Verify runtime rejection for falsy invalid overrides.
    expect(() => packed.instantiate('oak_1', { overrides: false })).toThrow(TypeError);
    // @ts-expect-error -- Verify runtime rejection for falsy invalid children.
    expect(() => packed.instantiate('oak_1', { children: '' })).toThrow(TypeError);
    // @ts-expect-error -- Verify runtime rejection for falsy invalid script.
    expect(() => packed.instantiate('oak_1', { script: 0 })).toThrow(TypeError);
    // @ts-expect-error -- Verify runtime rejection for falsy invalid connections.
    expect(() => packed.instantiate('oak_1', { connections: '' })).toThrow(TypeError);
  });

  it('preserves nested prefab instances when an outer tracked instance falls back to inline serialization', () => {
    const scene = createSceneCore();
    const uri = 'res://oak.json';
    scene.registerScene(uri, oakPrefab);

    const nested = Array.from({ length: 128 }, (_, i) => ({ id: `nested${i}`, scene: uri, props: { x: i + 1 } }));
    const outer = scene.instantiate({ id: 'outer', scene: uri, children: nested }, { trackInstance: true });

    // Mutate outer's owned structure so outer itself must expand inline.
    const trunk = outer.getChild('trunk')!;
    outer.removeChild(trunk);

    const saved = scene.serialize(outer, { preserveInstances: true });
    expect(isSceneInstanceData(saved)).toBe(false);
    if (!isSceneInstanceData(saved)) {
      expect(saved.children[0]?.id).toBe('collider');
      expect(saved.children.slice(1)).toEqual(nested);
      expect(scene.serialize(scene.instantiate(saved))).toEqual(scene.serialize(outer));
    }
  });
});
