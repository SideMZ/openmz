import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cloneNodeScript,
  defineScript,
  defineSignal,
  Game_SceneCore,
  Node,
  Node2D,
  Prop,
  ResourceManager,
} from '../../src/api.ts';
import { flushDeferredSignals } from '../../src/signal/signal.ts';
import type { JsonObject, SceneNodeData } from '../../src/api.ts';

class SwitchNode extends Node.make({
  type: 'SwitchNode',
  extends: Node2D,
  signals: {
    triggered: defineSignal<[actor: string]>({ args: ['actor'] }),
  },
}) {}

function expectInstance<T extends Node>(node: Node | undefined, ctor: new (id: string) => T): T {
  // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow node instance in unit test.
  if (!(node instanceof ctor)) {
    throw new Error(`Expected node to be instance of ${ctor.name}.`);
  }
  return node;
}

describe('node scripts (script: { source, props? })', () => {
  const tempDirs: Array<string> = [];

  afterEach(() => {
    vi.restoreAllMocks();
    ResourceManager.resourceDir = '';
    ResourceManager.clear();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('publishes script declarations before setup and rolls them back on failure', () => {
    const node = new Node2D('node');
    const hit = vi.fn();
    const def = defineScript({
      signals: { pressed: defineSignal() },
      setup(ctx) {
        ctx.connect('.', 'pressed', hit);
        ctx.emitSignal('pressed');
        return undefined;
      },
    });
    node.attachScript('working', def);
    expect(hit).toHaveBeenCalledOnce();
    expect(() =>
      node.attachScript('broken', {
        signals: { failed: {} },
        setup(ctx) {
          ctx.connect('.', 'failed', hit);
          throw new Error('failed setup');
        },
      }),
    ).toThrow('failed setup');
    expect(node.scriptSource).toBeUndefined();
    expect(node.hasSignal('pressed')).toBe(false);
    expect(node.hasSignal('failed')).toBe(false);
  });

  it('delivers lifecycle hooks with the completed state when setup activates the node', () => {
    const node = new Node('host');
    const events: Array<string> = [];
    node.attachScript('activate', {
      setup(ctx) {
        ctx.node.activateTree();
        return 'initialized';
      },
      onEnterTree(ctx) {
        events.push('enter:' + String(ctx.state));
      },
      onReady(ctx) {
        events.push('ready:' + String(ctx.state));
      },
    });
    expect(events).toEqual(['enter:initialized', 'ready:initialized']);
  });

  it('ends the script tick when the node update removes itself', () => {
    const root = new Node('root');
    const child = root.addChild(new Node('child'));
    const events: Array<string> = [];
    child.attachScript('logic', {
      onUpdate() {
        events.push('update');
      },
      onExitTree() {
        events.push('exit');
      },
    });
    child.onUpdate = () => root.removeChild(child);
    root.activateTree();
    root.updateTree(1 / 60);
    expect(events).toEqual(['exit']);
  });

  it('enters a script attached by its node enter hook once per activation', () => {
    const node = new Node('actor');
    const enter = vi.fn();
    node.onEnterTree = () => node.attachScript('replacement', { onEnterTree: enter });
    node.activateTree();
    node.deactivateTree();
    node.activateTree();
    expect(enter).toHaveBeenCalledTimes(2);
  });

  it('releases consumed script subscriptions while deferred ones can still be cancelled', () => {
    const source = new Node('source');
    const pulse = source.addUserSignal('pulse');
    const host = new Node('host');
    const listener = vi.fn();
    const connect = source.connectDynamic.bind(source);
    const cancel = vi.fn();
    vi.spyOn(source, 'connectDynamic').mockImplementation((...args) => {
      const unbind = connect(...args);
      return () => {
        cancel();
        unbind();
      };
    });
    host.attachScript('once', {
      setup(ctx) {
        for (let i = 0; i < 10; i++) {
          ctx.connect(source, 'pulse', listener, { oneShot: true });
          ctx.connect(source, 'pulse', listener, { oneShot: true });
          pulse.emit();
        }
        ctx.connect(source, 'pulse', listener, { oneShot: true, deferred: true });
        pulse.emit();
      },
    });
    expect(listener).toHaveBeenCalledTimes(10);
    host.detachScript();
    flushDeferredSignals();
    expect(cancel).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledTimes(10);
  });

  it('unbinds listeners established before a script setup failure', () => {
    const source = new Node2D('source');
    const target = new Node2D('target');
    const listener = vi.fn();
    expect(() =>
      target.attachScript('broken', {
        setup(ctx) {
          ctx.connect(source, 'propertyChanged', listener);
          throw new Error('setup failed');
        },
      }),
    ).toThrow('setup failed');
    source.x++;
    expect(listener).not.toHaveBeenCalled();
    expect(source.propertyChanged.hasConnections()).toBe(false);
  });

  it('runs lifecycle hooks, isolates setup state per instance, wires connections, and persists script.props', () => {
    const scene = new Game_SceneCore();
    scene.register(SwitchNode);

    const events: Array<string> = [];
    const doorScript = defineScript({
      target: Node2D,
      props: {
        opened: Prop.bool({ default: false }),
        label: Prop.string({ default: 'closed' }),
      },
      signals: {
        doorOpened: defineSignal<[actor: unknown]>({ args: ['actor'] }),
      },
      setup(ctx) {
        return {
          openCalls: 0,
          panel: expectInstance(ctx.getNode('panel'), Node2D),
        };
      },
      onEnterTree(ctx) {
        events.push(`enter:${ctx.node.id}`);
      },
      onReady(ctx) {
        events.push(`ready:${ctx.node.id}:${String(ctx.props.opened)}`);
        if (ctx.props.opened) {
          ctx.state.panel?.invokeAction('hide');
        }
      },
      onExitTree(ctx) {
        events.push(`exit:${ctx.node.id}`);
      },
      actions: {
        open(ctx, actor) {
          ctx.state.openCalls += 1;
          if (ctx.props.opened) {
            return;
          }
          ctx.props.opened = true;
          ctx.props.label = `opened-by-${String(actor)}`;
          ctx.state.panel?.invokeAction('hide');
          ctx.emitSignal('doorOpened', actor);
        },
      },
    });

    scene.registerScript('secretDoor', doorScript);

    const openedSpy = vi.fn();
    const mapRoot = scene.instantiate({
      type: 'Node2D',
      id: 'map',
      props: {},
      children: [
        {
          type: 'Node2D',
          id: 'door',
          props: { x: 100, y: 80 },
          script: { source: 'secretDoor', props: { opened: false } },
          children: [
            { type: 'Node2D', id: 'panel', props: { visible: true }, children: [] },
            { type: 'SwitchNode', id: 'sensor', props: {}, children: [] },
          ],
          connections: [{ from: 'sensor', signal: 'triggered', to: '.', action: 'open' }],
        },
        {
          type: 'Node2D',
          id: 'indicator',
          props: { visible: false },
          children: [],
        },
      ],
      connections: [{ from: 'door', signal: 'doorOpened', to: 'indicator', action: 'show' }],
    });

    mapRoot.activateTree();
    expect(events).toEqual(['enter:door', 'ready:door:false']);

    const door = expectInstance(mapRoot.getNode('door'), Node2D);
    const panel = expectInstance(mapRoot.getNode('door/panel'), Node2D);
    const sensor = expectInstance(mapRoot.getNode('door/sensor'), SwitchNode);
    const indicator = expectInstance(mapRoot.getNode('indicator'), Node2D);

    door.connect('propertyChanged', openedSpy);
    expect(panel.visible).toBe(true);
    expect(indicator.visible).toBe(false);

    // Triggering sensor invokes script action `open`, which hides panel and emits script signal `doorOpened` -> shows indicator.
    sensor.emitSignal('triggered', 'hero');
    expect(door.scriptProps?.opened).toBe(true);
    expect(door.scriptProps?.label).toBe('opened-by-hero');
    expect(panel.visible).toBe(false);
    expect(indicator.visible).toBe(true);

    // Serialize and restore (like MZ save/load): script.props persists and onReady syncs panel visibility.
    const saved = structuredClone(scene.serialize(mapRoot));
    expect(saved.children[0].script).toEqual({
      source: 'secretDoor',
      props: { opened: true, label: 'opened-by-hero' },
    });

    events.length = 0;
    const restored = scene.instantiate(saved);
    const restoredPanel = restored.getNode('door/panel');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored panel node.
    if (!(restoredPanel instanceof Node2D)) {
      throw new Error('Expected restored panel.');
    }
    restoredPanel.visible = true;
    restored.activateTree();
    expect(events).toEqual(['enter:door', 'ready:door:true']);
    expect(restoredPanel.visible).toBe(false);

    restored.deactivateTree();
    expect(events).toEqual(['enter:door', 'ready:door:true', 'exit:door']);
  });

  it('auto-cleans ctx.connect subscriptions on detachScript and diffs script.props on SceneInstance', () => {
    const scene = new Game_SceneCore();
    scene.register(SwitchNode);

    const hits: Array<string> = [];
    scene.registerScript(
      'listener',
      defineScript({
        props: {
          tag: Prop.string({ default: 'default' }),
        },
        setup(ctx) {
          ctx.connect('btn', 'triggered', (actor) => {
            hits.push(`${ctx.props.tag}:${String(actor)}`);
          });
          return {};
        },
      }),
    );

    scene.registerScene('res://prefabs/panel.json', {
      type: 'Node2D',
      id: 'panel',
      props: {},
      script: { source: 'listener', props: { tag: 'base' } },
      children: [{ type: 'SwitchNode', id: 'btn', props: {}, children: [] }],
    });

    const root = scene.instantiate(
      {
        type: 'Node2D',
        id: 'map',
        props: {},
        children: [
          { id: 'p1', scene: 'res://prefabs/panel.json', script: { source: 'listener', props: { tag: 'custom' } } },
          { id: 'p2', scene: 'res://prefabs/panel.json' },
        ],
      },
      { trackInstance: true },
    );

    const p1 = root.getNode('p1');
    const btn1 = root.getNode('p1/btn');
    const btn2 = root.getNode('p2/btn');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow nodes in unit test.
    if (!p1 || !(btn1 instanceof SwitchNode) || !(btn2 instanceof SwitchNode)) {
      throw new Error('Expected prefab instances.');
    }

    btn1.emitSignal('triggered', 'a');
    btn2.emitSignal('triggered', 'b');
    expect(hits).toEqual(['custom:a', 'base:b']);

    // preserveInstances keeps only changed script.props on p1, and omits unchanged script on p2.
    const preserved = scene.serialize(root, { preserveInstances: true });
    expect(preserved.children?.[0]).toEqual({
      id: 'p1',
      scene: 'res://prefabs/panel.json',
      script: { source: 'listener', props: { tag: 'custom' } },
    });
    expect(preserved.children?.[1]).toEqual({
      id: 'p2',
      scene: 'res://prefabs/panel.json',
    });

    // Detaching script automatically disconnects ctx.connect listeners.
    expect(p1.detachScript()).toBe(true);
    btn1.emitSignal('triggered', 'c');
    expect(hits).toEqual(['custom:a', 'base:b']);
  });

  it('loads real res:// ESM scripts through the owning scene core', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openmz-script-'));
    tempDirs.push(dir);
    const scriptFile = join(dir, 'toggle-script.mjs');
    writeFileSync(
      scriptFile,
      [
        'export default {',
        '  actions: {',
        '    mark(ctx, value) {',
        '      ctx.node.invokeAction("setProp", "visible", Boolean(value));',
        '    },',
        '  },',
        '};',
      ].join('\n'),
      'utf8',
    );

    const fileUrl = pathToFileURL(scriptFile).href;
    vi.spyOn(ResourceManager, 'resolve').mockImplementation((uri) => {
      if (uri === 'res://scripts/toggle-script.mjs') {
        return fileUrl;
      }
      return uri;
    });

    const scene = new Game_SceneCore();
    scene.register(SwitchNode);

    const sceneData: SceneNodeData = {
      type: 'Node2D',
      id: 'map',
      props: {},
      children: [
        { type: 'SwitchNode', id: 'btn', props: {}, children: [] },
        {
          type: 'Node2D',
          id: 'target',
          props: { visible: true },
          script: { source: 'res://scripts/toggle-script.mjs' },
          children: [],
        },
      ],
      connections: [{ from: 'btn', signal: 'triggered', to: 'target', action: 'mark', args: [false] }],
    };

    await scene.preloadSceneRefs(sceneData);
    const root = scene.instantiate(sceneData);
    const btn = root.getNode('btn');
    const target = root.getNode('target');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow nodes in unit test.
    if (!(btn instanceof SwitchNode) || !(target instanceof Node2D)) {
      throw new Error('Expected scene nodes.');
    }

    expect(target.visible).toBe(true);
    btn.emitSignal('triggered', 'player');
    expect(target.visible).toBe(false);

    ResourceManager.clear();
    const pending = scene.loadScript('res://scripts/toggle-script.mjs');
    ResourceManager.clear();
    await pending;
    expect(scene.getScript('res://scripts/toggle-script.mjs')).toBeUndefined();
  });

  it('restores the local script registration when a file override is unloaded', async () => {
    const game = new Game_SceneCore();
    const preview = new Game_SceneCore();
    const uri = 'res://light.js';
    const manual = game.registerScript(uri, {});
    const fromFile = { actions: { brighten() {} } };
    const loadModule = vi.spyOn(ResourceManager, 'loadModule').mockResolvedValue({ default: fromFile });
    expect(await game.loadScript(uri)).toBe(manual);
    expect(await preview.loadScript(uri)).toBe(fromFile);
    expect(await game.loadScript(uri, { reload: true })).toBe(fromFile);
    expect(loadModule).toHaveBeenCalledTimes(2);

    ResourceManager.unload(uri);
    expect(game.getScript(uri)).toBe(manual);
    expect(preview.getScript(uri)).toBeUndefined();
    let finish!: (module: { default: typeof fromFile }) => void;
    loadModule.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = preview.loadScript(uri);
    const replacement = preview.registerScript(uri, {});
    finish({ default: fromFile });
    await pending;
    expect(preview.getScript(uri)).toBe(replacement);
    preview.unloadScript(uri);
    expect(preview.getScript(uri)).toBeUndefined();
    expect(game.getScript(uri)).toBe(manual);
  });

  it('enforces script target class, schema validation, and loaded checks', () => {
    const scene = new Game_SceneCore();
    scene.registerScript(
      'only2d',
      defineScript({
        target: Node2D,
        props: { count: Prop.int({ default: 0, min: 0 }) },
      }),
    );

    expect(() =>
      scene.instantiate({
        type: 'Node',
        id: 'plain',
        props: {},
        script: { source: 'only2d' },
        children: [],
      }),
    ).toThrow(/requires target Node2D/);

    expect(() =>
      scene.instantiate({
        type: 'Node2D',
        id: 'badProp',
        props: {},
        script: { source: 'only2d', props: { count: -1 } },
        children: [],
      }),
    ).toThrow();

    expect(() =>
      scene.instantiate({
        type: 'Node2D',
        id: 'missing',
        props: {},
        script: { source: 'res://scripts/unloaded.js' },
        children: [],
      }),
    ).toThrow(/is not loaded/);
  });

  it('ticks onUpdate(ctx, dt) only when active and safely handles child removal during updateTree', () => {
    const scene = new Game_SceneCore();
    const ticks: Array<string> = [];

    scene.registerScript(
      'stepper',
      defineScript({
        props: {
          elapsed: Prop.number({ default: 0 }),
        },
        onUpdate(ctx, dt) {
          ctx.props.elapsed += dt;
          ticks.push(`${ctx.node.id}:${dt}`);
          if (ctx.props.elapsed >= 0.5) {
            ctx.node.invokeAction('removeSelf');
          }
        },
      }),
    );

    const root = scene.instantiate({
      type: 'Node2D',
      id: 'map',
      props: {},
      children: [
        { type: 'Node2D', id: 'a', props: {}, script: { source: 'stepper' }, children: [] },
        { type: 'Node2D', id: 'b', props: {}, script: { source: 'stepper' }, children: [] },
      ],
    });

    // Inactive tree does not tick.
    root.updateTree(0.25);
    expect(ticks).toEqual([]);

    root.activateTree();
    root.updateTree(0.25);
    expect(ticks).toEqual(['a:0.25', 'b:0.25']);

    // Second tick reaches 0.5 and removes both nodes safely during iteration.
    root.updateTree(0.25);
    expect(ticks).toEqual(['a:0.25', 'b:0.25', 'a:0.25', 'b:0.25']);
    expect(root.children).toHaveLength(0);

    root.updateTree(0.25);
    expect(ticks).toHaveLength(4);
  });

  it('calls onReady for scripts attached while a previously readied node is out of the tree', () => {
    const events: Array<string> = [];
    const scene = new Game_SceneCore();
    const scriptDef = defineScript({
      onEnterTree: () => events.push('enter'),
      onReady: () => events.push('ready'),
      onExitTree: () => events.push('exit'),
    });
    scene.registerScript('reattach', scriptDef);

    const root = new Node2D('root');
    const child = new Node2D('child');
    root.addChild(child);
    root.activateTree();
    root.removeChild(child);

    child.attachScript('reattach', scriptDef);
    expect(events).toEqual([]);

    root.addChild(child);
    expect(events).toEqual(['enter', 'ready']);
  });

  it('handles lifecycle reentrancy in attachScript, detachScript, and #syncTree without crashes or stale events', () => {
    const root = new Node2D('root');
    root.activateTree();

    // 1. onEnterTree detaching itself must not throw or call onReady or emit stale scriptChanged.
    const nodeA = root.addChild(new Node2D('a'));
    const readyA = vi.fn();
    const changesA: Array<string | undefined> = [];
    nodeA.scriptChanged.connect((src) => changesA.push(src));
    nodeA.attachScript(
      'selfDetach',
      defineScript({
        onEnterTree(ctx) {
          ctx.node.detachScript();
        },
        onReady: readyA,
      }),
    );
    expect(readyA).not.toHaveBeenCalled();
    expect(nodeA.scriptSource).toBeUndefined();
    expect(changesA).toEqual([undefined]);

    // 2. onEnterTree removing node from tree must not call onReady on detached node.
    const nodeB = root.addChild(new Node2D('b'));
    const readyB = vi.fn();
    nodeB.attachScript(
      'selfRemove',
      defineScript({
        onEnterTree(ctx) {
          ctx.node.parent?.removeChild(ctx.node);
        },
        onReady: readyB,
      }),
    );
    expect(readyB).not.toHaveBeenCalled();
    expect(nodeB.parent).toBeUndefined();

    // 3. onEnterTree replacing itself with another script must not emit stale outer scriptChanged.
    const nodeC = root.addChild(new Node2D('c'));
    const readyOld = vi.fn();
    const readyNew = vi.fn();
    const changesC: Array<string | undefined> = [];
    nodeC.scriptChanged.connect((src) => changesC.push(src));
    const replacement = defineScript({ onReady: readyNew });
    nodeC.attachScript(
      'first',
      defineScript({
        onEnterTree(ctx) {
          ctx.node.attachScript('second', replacement);
        },
        onReady: readyOld,
      }),
    );
    expect(readyOld).not.toHaveBeenCalled();
    expect(readyNew).toHaveBeenCalledOnce();
    expect(nodeC.scriptSource).toBe('second');
    expect(changesC).toEqual(['second']);

    // 4. onExitTree reentering detachScript must not recurse infinitely or double-emit.
    const nodeD = root.addChild(new Node2D('d'));
    const exitCalls = vi.fn();
    const changesD: Array<string | undefined> = [];
    nodeD.scriptChanged.connect((src) => changesD.push(src));
    nodeD.attachScript(
      'reentrantExit',
      defineScript({
        onExitTree(ctx) {
          exitCalls();
          ctx.node.detachScript();
        },
      }),
    );
    expect(nodeD.detachScript()).toBe(true);
    expect(exitCalls).toHaveBeenCalledOnce();
    expect(changesD).toEqual(['reentrantExit', undefined]);

    // 5. #syncTree: node hooks changing tree membership guard subsequent script hooks.
    const nodeE = new Node2D('e');
    const scriptEnterE = vi.fn();
    const scriptReadyE = vi.fn();
    nodeE.onEnterTree = () => root.removeChild(nodeE);
    nodeE.attachScript('guarded', defineScript({ onEnterTree: scriptEnterE, onReady: scriptReadyE }));
    root.addChild(nodeE);
    expect(scriptEnterE).not.toHaveBeenCalled();
    expect(scriptReadyE).not.toHaveBeenCalled();

    const nodeF = new Node2D('f');
    const scriptReadyF = vi.fn();
    nodeF.onReady = () => root.removeChild(nodeF);
    nodeF.attachScript('guardedReady', defineScript({ onReady: scriptReadyF }));
    root.addChild(nodeF);
    expect(scriptReadyF).not.toHaveBeenCalled();
  });

  it('reports script-specific error messages when cloneNodeScript receives invalid props', () => {
    expect(() => cloneNodeScript({ source: 'valid', props: 123 })).toThrow(/script object/i);
    expect(() => cloneNodeScript({ source: 'valid', props: 123 })).not.toThrow(/scene node/i);
    expect(() => cloneNodeScript({ source: 'valid', props: { bad: Number.NaN } })).toThrow(/script object/i);
  });

  it('preserves Object.keys, in, getOwnPropertyDescriptor, undeclared write TypeError, and no-double-normalize on script props', () => {
    const normalizeTag = vi.fn((value: string) => value.trim());
    const scene = new Game_SceneCore();

    let emptyPropsRef: Readonly<JsonObject> | undefined;
    scene.registerScript(
      'noProps',
      defineScript({
        setup(ctx) {
          emptyPropsRef = ctx.props;
          return undefined;
        },
      }),
    );

    const setupCalls = vi.fn();
    scene.registerScript(
      'withProps',
      defineScript({
        props: {
          tag: Prop.string({ default: 'init', normalize: normalizeTag }),
          nested: Prop.object({ count: Prop.int({ default: 1 }) }, { default: { count: 1 } }),
        },
        setup(ctx) {
          setupCalls(ctx.props.tag, ctx.props.nested);
          return undefined;
        },
      }),
    );

    const emptyNode = scene.instantiate({
      type: 'Node2D',
      id: 'empty',
      props: {},
      script: { source: 'noProps' },
      children: [],
    });
    if (!emptyPropsRef) {
      throw new Error('Expected emptyPropsRef to be captured.');
    }
    const capturedEmptyProps: JsonObject = emptyPropsRef;
    expect(Object.keys(capturedEmptyProps)).toEqual([]);
    expect('foo' in capturedEmptyProps).toBe(false);
    expect('constructor' in capturedEmptyProps).toBe(false);
    expect('toString' in capturedEmptyProps).toBe(false);
    expect(Object.getOwnPropertyDescriptor(capturedEmptyProps, 'foo')).toBeUndefined();
    expect(() => {
      capturedEmptyProps.foo = 1;
    }).toThrow(TypeError);
    expect(() => {
      runInNewContext('p.undeclared = 1', { p: capturedEmptyProps });
    }).toThrow(TypeError);
    expect(emptyNode.getScriptData()).toEqual({ source: 'noProps' });

    // Warm up compiled script prop defaults once before counting per-instance normalize calls.
    scene.instantiate({ type: 'Node2D', id: 'warmup', props: {}, script: { source: 'withProps' }, children: [] });
    setupCalls.mockClear();
    normalizeTag.mockClear();
    scene.registerScene('res://prefabs/scripted.json', {
      type: 'Node2D',
      id: 'base',
      props: {},
      script: { source: 'withProps', props: { tag: '  base  ', nested: { count: 5 } } },
      children: [],
    });

    const inst = scene.instantiate({
      id: 'inst',
      scene: 'res://prefabs/scripted.json',
      script: { source: 'withProps', props: { tag: '  custom  ' } },
    });
    // Non-tracked SceneInstance overriding script.props for the same script runs setup once and merges props.
    expect(setupCalls).toHaveBeenCalledTimes(1);
    expect(setupCalls).toHaveBeenCalledWith('custom', { count: 5 });
    expect(normalizeTag).toHaveBeenCalledTimes(1);

    const props = inst.scriptProps;
    if (!props) {
      throw new Error('Expected inst.scriptProps to be defined.');
    }
    expect(Object.keys(props)).toEqual(['tag', 'nested']);
    expect('tag' in props).toBe(true);
    expect('missing' in props).toBe(false);
    expect('constructor' in props).toBe(false);
    expect('toString' in props).toBe(false);
    expect(Object.getOwnPropertyDescriptor(props, 'tag')).toBeDefined();
    expect(Object.getOwnPropertyDescriptor(props, 'missing')).toBeUndefined();
    const mutableProps: JsonObject = props;
    expect(() => {
      mutableProps.undeclared = 123;
    }).toThrow(TypeError);
    expect(() => {
      runInNewContext('p.undeclared = 123', { p: mutableProps });
    }).toThrow(TypeError);

    // serializeProps() / serialize() must not re-run normalize or leak mutable references.
    const serialized = scene.serialize(inst);
    expect(serialized.script).toEqual({
      source: 'withProps',
      normalized: true,
      props: { tag: 'custom', nested: { count: 5 } },
    });
    expect(normalizeTag).toHaveBeenCalledTimes(1);
    const serializedNested = serialized.script?.props?.nested;
    if (serializedNested && typeof serializedNested === 'object' && !Array.isArray(serializedNested)) {
      serializedNested.count = 99;
    }
    expect(inst.scriptProps?.nested).toEqual({ count: 5 });
  });
});
