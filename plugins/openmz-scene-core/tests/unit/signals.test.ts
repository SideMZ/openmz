import { describe, expect, it, vi } from 'vitest';
import {
  createSignal,
  defineScript,
  defineSignal,
  flushDeferredSignals,
  Game_SceneCore,
  Node,
  Node2D,
  Prop,
} from '../../src/api.ts';
import type { ConnectionChangeKind, SignalConnectionData } from '../../src/api.ts';
import { GET_CHILDREN_INTERNAL } from '../../src/node/node.ts';
import { NodeConnectionGraph } from '../../src/signal/connection-graph.ts';

class ButtonNode extends Node.make({
  type: 'ButtonNode',
  extends: Node2D,
  exports: {
    pressedCount: Prop.int({ default: 0 }),
  },
  signals: {
    pressed: defineSignal<[actor: string]>({ args: ['actor'] }),
  },
  actions: {
    press: {
      params: ['actor'],
      invoke(target, actor: string) {
        target.pressedCount += 1;
        target.emitSignal('pressed', actor);
      },
    },
  },
}) {}

class LampNode extends Node.make({
  type: 'LampNode',
  extends: Node2D,
  exports: {
    lit: Prop.bool({ default: false }),
    label: Prop.string({ default: 'off' }),
  },
  actions: {
    setLabelWithActor: {
      params: ['prefix', 'actor'],
      invoke(target, prefix: string, actor: string) {
        target.label = `${prefix}:${actor}`;
      },
    },
  },
}) {}

describe('Godot-style signal system', () => {
  it('keeps runtime signal wires out of saves and rejects explicit persistence atomically', () => {
    const scene = new Game_SceneCore();
    const node = new Node2D('lamp');
    const signal = node.addUserSignal('alarm');
    const wire = { from: '.', signal: 'alarm', to: '.', action: 'hide' };
    const regular = { ...wire, signal: 'childAdded' };
    node.connectAction(wire);
    signal.emit();
    expect(node.visible).toBe(false);
    expect(node.connections).toEqual([]);
    node.connectAction(regular);
    expect(() => node.replaceConnection(regular, wire, { persistent: true })).toThrow(/runtime user signal/);
    expect(node.connections).toEqual([regular]);
    node.replaceConnection(regular, wire);
    expect(scene.instantiate(scene.serialize(node)).connections).toEqual([]);
    scene.registerScript(
      'runtime-alarm',
      defineScript({
        setup(ctx) {
          ctx.node.addUserSignal('alarm');
          return undefined;
        },
      }),
    );
    expect(() =>
      scene.instantiate({
        type: 'Node2D',
        id: 'lamp',
        props: {},
        children: [],
        script: { source: 'runtime-alarm' },
        connections: [wire],
      }),
    ).toThrow(/connections\[0\].*runtime user signal/);
    scene.clearScripts();
  });

  it.each(['script', 'user'] as const)('finishes removing %s signal wires when observers throw', (kind) => {
    const scene = new Game_SceneCore();
    const root = new Node2D('root');
    const source = root.addChild(new Node2D('source'));
    if (kind === 'script') {
      source.attachScript('sensor', { signals: { hit: {} } });
    } else {
      source.addUserSignal('hit');
    }
    for (const action of ['hide', 'show']) {
      root.connectAction({ from: 'source', signal: 'hit', to: '.', action });
    }
    root.connectionsChanged.connect(() => {
      throw new Error('observer');
    });
    expect(() => (kind === 'script' ? source.detachScript() : source.removeUserSignal('hit'))).toThrow(AggregateError);
    expect(root.connections).toHaveLength(0);
    expect(source.getOutgoingConnections()).toHaveLength(0);
    expect(scene.instantiate(scene.serialize(root)).connections).toHaveLength(0);
  });

  it('indexes distinct arguments, preserves structural equality and keeps delivery arguments private', () => {
    const owner = new Node2D('owner');
    const base = { from: '.', signal: 'childAdded', to: '.', action: 'hide' };
    for (let index = 0; index < 1024; index++) {
      owner.connectAction({ ...base, args: [{ index, weight: 1 }] });
    }
    const last = { ...base, args: [{ weight: 1, index: 1023 }] };
    owner.connectAction(last);
    expect(owner.connections).toHaveLength(1024);
    expect(owner.disconnectAction(last)).toBe(true);
    expect(owner.disconnectAction(last)).toBe(false);
    owner.clearConnections();
    owner.attachScript('mutator', {
      actions: {
        mutate(_ctx, arg) {
          if (arg && typeof arg === 'object') {
            Object.assign(arg, { changed: true });
          }
        },
      },
    });
    const wire = { ...base, action: 'mutate', args: [{ value: 1 }] };
    owner.connectAction(wire);
    owner.addChild(new Node('child'));
    expect(owner.connections).toEqual([wire]);
    expect(owner.disconnectAction(wire)).toBe(true);
    owner.connectAction({ ...base, args: [-0] });
    owner.connectAction({ ...base, args: [0] });
    expect(owner.connections).toHaveLength(2);
  });

  it('consumes oneShot listeners once across nested emissions', () => {
    const sig = createSignal();
    const once = vi.fn();
    sig.connect(() => sig.emit(), { oneShot: true });
    sig.connect(once, { oneShot: true });
    sig.emit();
    expect(once).toHaveBeenCalledOnce();
  });

  it('cancels pending deliveries and keeps old handles invalid after reusing a signal name', () => {
    const node = new Node2D('actor');
    const old = node.addUserSignal('hit');
    const hits = vi.fn();
    old.connect(hits, { deferred: true });
    old.connect(
      () => {
        hits();
      },
      { oneShot: true, deferred: true },
    );
    old.emit();
    node.removeUserSignal('hit');
    const current = node.addUserSignal('hit');
    current.connect(hits);
    flushDeferredSignals();
    expect(hits).not.toHaveBeenCalled();
    expect(() => old.emit()).toThrow(/unknown signal/);
    old.clear();
    current.emit();
    expect(hits).toHaveBeenCalledOnce();
  });

  it('supports oneShot, deferred, disconnect-before-flush, and waitFor on createSignal', async () => {
    const sig = createSignal<[value: number]>();
    const syncHits: Array<number> = [];
    const onceHits: Array<number> = [];
    const deferredHits: Array<number> = [];

    const unbindSync = sig.connect((v) => syncHits.push(v));
    sig.connect((v) => onceHits.push(v), { oneShot: true });
    const deferredListener = (v: number) => deferredHits.push(v);
    sig.connect(deferredListener, { deferred: true });

    const waiting = sig.waitFor();
    sig.emit(1);
    expect(syncHits).toEqual([1]);
    expect(onceHits).toEqual([1]);
    expect(deferredHits).toEqual([]);
    await expect(waiting).resolves.toEqual([1]);

    // After await microtask, deferred listener has flushed.
    expect(deferredHits).toEqual([1]);

    // Disconnecting a deferred listener before flush cancels pending delivery.
    sig.emit(2);
    expect(deferredHits).toEqual([1]);
    expect(sig.disconnect(deferredListener)).toBe(true);
    flushDeferredSignals();
    expect(deferredHits).toEqual([1]);
    expect(syncHits).toEqual([1, 2]);
    expect(onceHits).toEqual([1]);

    unbindSync();
    expect(sig.hasConnections()).toBe(false);
  });

  it('merges inherited signals/actions with full static type inference and runs built-in actions', async () => {
    expect(Object.keys(ButtonNode.signals)).toEqual(
      expect.arrayContaining(['childAdded', 'childRemoved', 'propertyChanged', 'pressed']),
    );
    expect(Object.keys(ButtonNode.actions)).toEqual(
      expect.arrayContaining(['setProp', 'toggleProp', 'removeSelf', 'show', 'hide', 'toggleVisible', 'press']),
    );

    const root = new Node2D('root');
    const lamp = root.addChild(new LampNode('lamp'));
    const button = root.addChild(new ButtonNode('button'));

    const actors: Array<string> = [];
    const unbind = button.connect('pressed', (actor) => {
      // `actor` is statically inferred as `string`.
      actors.push(actor.toUpperCase());
    });

    const waitPressed = button.waitFor('pressed');
    button.invokeAction('press', 'hero');
    const [waitedActor] = await waitPressed;
    expect(waitedActor.toUpperCase()).toBe('HERO');
    expect(actors).toEqual(['HERO']);
    expect(button.pressedCount).toBe(1);
    unbind();

    lamp.invokeAction('hide');
    expect(lamp.visible).toBe(false);
    lamp.invokeAction('toggleVisible');
    expect(lamp.visible).toBe(true);
    lamp.invokeAction('toggleProp', 'lit');
    expect(lamp.lit).toBe(true);
    lamp.invokeAction('setProp', 'label', 'bright');
    expect(lamp.label).toBe('bright');

    lamp.invokeAction('removeSelf');
    expect(lamp.parent).toBeUndefined();
  });

  it('connects nodes declaratively with bound args, oneShot, and deferred flags', () => {
    const root = new Node2D('root');
    const button = root.addChild(new ButtonNode('button'));
    const lamp = root.addChild(new LampNode('lamp'));

    const unbind = root.connectAction({
      from: 'button',
      signal: 'pressed',
      to: 'lamp',
      action: 'setLabelWithActor',
      args: ['by'],
      deferred: true,
    });
    root.connectAction({
      from: 'button',
      signal: 'pressed',
      to: 'lamp',
      action: 'toggleProp',
      args: ['lit'],
      oneShot: true,
    });

    // Duplicate identical connection is deduplicated.
    root.connectAction({
      from: 'button',
      signal: 'pressed',
      to: 'lamp',
      action: 'setLabelWithActor',
      args: ['by'],
      deferred: true,
    });
    expect(root.connections).toHaveLength(2);

    button.emitSignal('pressed', 'alice');
    // toggleProp ran synchronously & oneShot removed itself; setLabelWithActor is deferred.
    expect(lamp.lit).toBe(true);
    expect(lamp.label).toBe('off');
    expect(root.connections).toHaveLength(1);

    flushDeferredSignals();
    expect(lamp.label).toBe('by:alice');

    // Second emit does not re-toggle lit because oneShot was consumed.
    button.emitSignal('pressed', 'bob');
    flushDeferredSignals();
    expect(lamp.lit).toBe(true);
    expect(lamp.label).toBe('by:bob');

    unbind();
    expect(root.connections).toHaveLength(0);
    button.emitSignal('pressed', 'carol');
    flushDeferredSignals();
    expect(lamp.label).toBe('by:bob');
  });

  it('isolates internal connections across multiple SceneInstance prefabs and diffs instance connections', () => {
    const scene = new Game_SceneCore();
    scene.register(ButtonNode);
    scene.register(LampNode);

    scene.registerScene('res://prefabs/switch-lamp.json', {
      type: 'Node2D',
      id: 'switchLamp',
      props: {},
      children: [
        { type: 'ButtonNode', id: 'btn', props: {}, children: [] },
        { type: 'LampNode', id: 'lamp', props: { lit: false }, children: [] },
      ],
      connections: [{ from: 'btn', signal: 'pressed', to: 'lamp', action: 'toggleProp', args: ['lit'] }],
    });

    const mapRoot = scene.instantiate(
      {
        type: 'Node2D',
        id: 'map',
        props: {},
        children: [
          {
            id: 'unitA',
            scene: 'res://prefabs/switch-lamp.json',
            connections: [{ from: 'btn', signal: 'pressed', to: 'lamp', action: 'setProp', args: ['label', 'extra'] }],
          },
          {
            id: 'unitB',
            scene: 'res://prefabs/switch-lamp.json',
          },
        ],
      },
      { trackInstance: true },
    );

    const btnA = mapRoot.getNode('unitA/btn');
    const lampA = mapRoot.getNode('unitA/lamp');
    const lampB = mapRoot.getNode('unitB/lamp');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow prefab nodes in unit test.
    if (!(btnA instanceof ButtonNode) || !(lampA instanceof LampNode) || !(lampB instanceof LampNode)) {
      throw new Error('Expected prefab child nodes.');
    }

    // Firing unitA's button only toggles unitA's lamp (and extra instance connection), never unitB.
    btnA.emitSignal('pressed', 'player');
    expect(lampA.lit).toBe(true);
    expect(lampA.label).toBe('extra');
    expect(lampB.lit).toBe(false);
    expect(lampB.label).toBe('off');

    // preserveInstances keeps only extra instance connections, not base template connections.
    const preserved = scene.serialize(mapRoot, { preserveInstances: true });
    expect(preserved.children?.[0]).toMatchObject({
      id: 'unitA',
      scene: 'res://prefabs/switch-lamp.json',
      connections: [{ from: 'btn', signal: 'pressed', to: 'lamp', action: 'setProp', args: ['label', 'extra'] }],
    });
    expect(preserved.children?.[1]).toEqual({
      id: 'unitB',
      scene: 'res://prefabs/switch-lamp.json',
    });

    // Expanded serialize includes all active connections and round-trips cleanly.
    const expanded = scene.serialize(mapRoot);
    const restored = scene.instantiate(structuredClone(expanded));
    const restoredBtnB = restored.getNode('unitB/btn');
    const restoredLampB = restored.getNode('unitB/lamp');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored nodes in unit test.
    if (!(restoredBtnB instanceof ButtonNode) || !(restoredLampB instanceof LampNode)) {
      throw new Error('Expected restored prefab child nodes.');
    }
    restoredBtnB.emitSignal('pressed', 'player');
    expect(restoredLampB.lit).toBe(true);
  });

  it('rejects unknown signals, actions, or paths at both compile time and runtime', () => {
    const root = new Node2D('root');
    const button = root.addChild(new ButtonNode('button'));
    const child = root.addChild(new LampNode('lamp'));
    const listener = vi.fn();

    // @ts-expect-error -- Unknown signal name is rejected at compile time.
    expect(() => root.connect('missing', listener)).toThrow(/unknown signal/);
    // @ts-expect-error -- Unknown signal name is rejected at compile time.
    expect(() => root.emitSignal('missing')).toThrow(/unknown signal/);
    // @ts-expect-error -- Wrong payload type is rejected at compile time.
    button.emitSignal('pressed', 123);
    // @ts-expect-error -- Unknown action name is rejected at compile time.
    expect(() => root.invokeAction('missing')).toThrow(/unknown action/);
    // @ts-expect-error -- Wrong action parameter type is rejected at compile time.
    button.invokeAction('press', 456);

    expect(() => root.connectAction({ from: 'nope', signal: 'propertyChanged', to: 'lamp', action: 'hide' })).toThrow(
      /source "nope" not found/,
    );
    expect(() => root.connectAction({ from: '.', signal: 'propertyChanged', to: 'nope', action: 'hide' })).toThrow(
      /target "nope" not found/,
    );
    expect(() => root.connectAction({ from: '.', signal: 'propertyChanged', to: 'lamp', action: 'nope' })).toThrow(
      /unknown action "nope"/,
    );

    // Ensure childAdded via connect() and via getter share the same underlying signal.
    const added = vi.fn();
    root.connect('childAdded', added);
    const extra = new Node2D('extra');
    root.addChild(extra);
    expect(added).toHaveBeenCalledWith(extra);
    expect(child.parent).toBe(root);
  });

  it('cleans up broken cross-tree connections on removeChild while preserving intact subtree connections', () => {
    const scene = new Game_SceneCore();
    scene.register(ButtonNode);
    scene.register(LampNode);

    const root = new Node2D('root');
    const button = root.addChild(new ButtonNode('button'));
    const lamp = root.addChild(new LampNode('lamp'));
    const group = root.addChild(new Node2D('group'));
    const innerBtn = group.addChild(new ButtonNode('innerBtn'));
    const innerLamp = group.addChild(new LampNode('innerLamp'));

    const events: Array<ConnectionChangeKind> = [];
    root.connectionsChanged.connect((kind) => events.push(kind));

    root.connectAction({ from: 'button', signal: 'pressed', to: 'lamp', action: 'toggleProp', args: ['lit'] });
    // Group owns both an internal connection and an external upward connection via "..".
    group.connectAction({
      from: 'innerBtn',
      signal: 'pressed',
      to: 'innerLamp',
      action: 'toggleProp',
      args: ['lit'],
    });
    group.connectAction({
      from: 'innerBtn',
      signal: 'pressed',
      to: '../lamp',
      action: 'setProp',
      args: ['label', 'from-group'],
    });

    expect(lamp.getIncomingConnections()).toHaveLength(2);
    expect(button.getOutgoingConnections()).toHaveLength(1);

    // Removing lamp breaks root's connection and group's "../lamp" connection.
    lamp.invokeAction('removeSelf');
    expect(root.connections).toHaveLength(0);
    expect(lamp.getIncomingConnections()).toHaveLength(0);
    expect(button.getOutgoingConnections()).toHaveLength(0);
    expect(group.connections).toHaveLength(1);
    expect(events).toEqual(['added', 'removed']);

    // Serializing and restoring root succeeds because dangling connections were pruned.
    const restored = scene.instantiate(structuredClone(scene.serialize(root)));
    expect(restored.connections).toHaveLength(0);

    // Detaching and reparenting group preserves its internal self-contained connection.
    const newParent = new Node2D('other');
    root.removeChild(group);
    expect(group.connections).toHaveLength(1);
    newParent.addChild(group);

    innerBtn.emitSignal('pressed', 'hero');
    expect(innerLamp.lit).toBe(true);
  });

  it('cleans up script signal channels and invalid connections on detachScript or script replacement', () => {
    const root = new Node2D('root');
    const emitter = root.addChild(new Node2D('emitter'));
    const target = root.addChild(new LampNode('target'));

    const scriptChanges: Array<string | undefined> = [];
    emitter.scriptChanged.connect((src) => scriptChanges.push(src));

    const scriptA = defineScript({
      signals: {
        ping: defineSignal<[value: string]>(),
        onlyA: defineSignal(),
      },
      actions: {
        actA() {},
        shared() {},
      },
    });
    const scriptB = defineScript({
      signals: {
        ping: defineSignal<[value: string]>(),
      },
      actions: {
        shared() {},
      },
    });

    emitter.attachScript('scriptA', scriptA);
    expect(scriptChanges).toEqual(['scriptA']);

    const dynamicHits: Array<unknown> = [];
    emitter.connectDynamic('onlyA', (...args) => dynamicHits.push(args));

    root.connectAction({ from: 'emitter', signal: 'ping', to: 'target', action: 'setProp', args: ['label', 'pinged'] });
    root.connectAction({ from: 'emitter', signal: 'onlyA', to: 'target', action: 'toggleProp', args: ['lit'] });
    root.connectAction({ from: 'target', signal: 'propertyChanged', to: 'emitter', action: 'actA' });
    root.connectAction({ from: 'target', signal: 'propertyChanged', to: 'emitter', action: 'shared' });
    expect(root.connections).toHaveLength(4);

    // Replacing scriptA with scriptB keeps connections for `ping` and `shared`, prunes `onlyA` and `actA`.
    emitter.attachScript('scriptB', scriptB);
    expect(scriptChanges).toEqual(['scriptA', 'scriptB']);
    expect(root.connections).toHaveLength(2);
    expect(root.connections.map((c) => `${c.signal}:${c.action}`)).toEqual(['ping:setProp', 'propertyChanged:shared']);
    emitter.emitDynamic('ping', 'ok');
    expect(target.label).toBe('pinged');

    // Re-attaching scriptA does not revive orphaned dynamic listeners from the previous attachment.
    emitter.attachScript('scriptA', scriptA);
    emitter.emitDynamic('onlyA');
    expect(dynamicHits).toEqual([]);

    // Full detachScript clears remaining script signal channels and connections.
    expect(emitter.detachScript()).toBe(true);
    expect(scriptChanges).toEqual(['scriptA', 'scriptB', 'scriptA', undefined]);
    expect(root.connections).toHaveLength(0);
    expect(emitter.hasSignal('ping')).toBe(false);
  });

  it('supports runtime user signals, dynamic signal APIs, and signal/action introspection', async () => {
    const root = new Node2D('root');
    const actor = root.addChild(new Node2D('actor'));
    const lamp = root.addChild(new LampNode('lamp'));

    const damaged = actor.addUserSignal<[amount: number]>('damaged', {
      args: ['amount'],
      description: 'Runtime custom damage signal.',
    });

    expect(actor.hasSignal('damaged')).toBe(true);
    expect(actor.hasUserSignal('damaged')).toBe(true);
    expect(actor.getSignalDefs()).toHaveProperty('damaged');
    expect(actor.getActionDefs()).toHaveProperty('show');

    // Cannot shadow class signals or duplicate user signals.
    expect(() => actor.addUserSignal('propertyChanged')).toThrow(/already exists/);
    expect(() => actor.addUserSignal('damaged')).toThrow(/already exists/);
    expect(() => actor.addUserSignal('  ')).toThrow(/non-empty string/);

    const typedHits: Array<number> = [];
    const dynamicHits: Array<Array<unknown>> = [];
    damaged.connect((amount) => typedHits.push(amount));
    actor.connectDynamic('damaged', (...args) => dynamicHits.push(args));

    // Non-persistent declarative connection works at runtime without polluting serialize().
    root.connectAction(
      { from: 'actor', signal: 'damaged', to: 'lamp', action: 'toggleProp', args: ['lit'] },
      { persistent: false },
    );
    expect(root.connections).toHaveLength(0);
    expect(lamp.getIncomingConnections()).toHaveLength(1);
    expect(lamp.getIncomingConnections()[0]?.persistent).toBe(false);

    const waiting = actor.waitForDynamic('damaged');
    damaged.emit(25);
    await expect(waiting).resolves.toEqual([25]);
    expect(typedHits).toEqual([25]);
    expect(dynamicHits).toEqual([[25]]);
    expect(lamp.lit).toBe(true);

    // Removing the user signal clears its channel and unbinds declarative connections.
    expect(actor.removeUserSignal('damaged')).toBe(true);
    expect(actor.removeUserSignal('damaged')).toBe(false);
    expect(actor.hasSignal('damaged')).toBe(false);
    expect(lamp.getIncomingConnections()).toHaveLength(0);
    expect(() => damaged.emit(10)).toThrow(/unknown signal/);
    expect(() => actor.emitDynamic('damaged', 10)).toThrow(/unknown signal/);
  });

  it('supports atomic replaceConnection, connectionsChanged events, and non-persistent serialization', () => {
    const scene = new Game_SceneCore();
    scene.register(ButtonNode);
    scene.register(LampNode);

    const root = new Node2D('root');
    const button = root.addChild(new ButtonNode('button'));
    const lamp = root.addChild(new LampNode('lamp'));

    const log: Array<[ConnectionChangeKind, string | undefined]> = [];
    root.connectionsChanged.connect((kind, conn) => {
      log.push([kind, conn?.action]);
    });

    const first: SignalConnectionData = {
      from: 'button',
      signal: 'pressed',
      to: 'lamp',
      action: 'setProp',
      args: ['label', 'v1'],
    };
    const second: SignalConnectionData = {
      from: 'button',
      signal: 'pressed',
      to: 'lamp',
      action: 'toggleProp',
      args: ['lit'],
    };
    const updatedFirst: SignalConnectionData = {
      from: 'button',
      signal: 'pressed',
      to: 'lamp',
      action: 'setProp',
      args: ['label', 'v2'],
    };

    root.connectAction(first);
    root.connectAction(second);
    root.connectAction({ from: 'button', signal: 'pressed', to: 'lamp', action: 'hide' }, { persistent: false });

    // Invalid replacement fails atomically and keeps original connection intact.
    expect(() =>
      root.replaceConnection(first, {
        from: 'button',
        signal: 'pressed',
        to: 'missing',
        action: 'hide',
      }),
    ).toThrow(/target "missing" not found/);
    expect(root.connections).toEqual([first, second]);

    // Valid replacement preserves original order in root.connections.
    root.replaceConnection(first, updatedFirst);
    expect(root.connections).toEqual([updatedFirst, second]);

    // Expanded serialize includes only persistent connections.
    const serialized = scene.serialize(root);
    expect(serialized.connections).toEqual([updatedFirst, second]);

    button.emitSignal('pressed', 'hero');
    expect(lamp.label).toBe('v2');
    expect(lamp.lit).toBe(true);
    expect(lamp.visible).toBe(false);

    root.clearConnections();
    expect(root.connections).toHaveLength(0);
    expect(lamp.getIncomingConnections()).toHaveLength(0);
    expect(log).toEqual([
      ['added', 'setProp'],
      ['added', 'toggleProp'],
      ['added', 'hide'],
      ['updated', 'setProp'],
      ['cleared', undefined],
    ]);
  });

  it('resolves relative sibling and ancestor connections declared on child nodes during instantiate', () => {
    const scene = new Game_SceneCore();
    scene.register(ButtonNode);
    scene.register(LampNode);

    const root = scene.instantiate({
      type: 'Node2D',
      id: 'root',
      props: {},
      children: [
        { type: 'ButtonNode', id: 'btn', props: {}, children: [] },
        {
          type: 'LampNode',
          id: 'lamp',
          props: {},
          children: [],
          connections: [{ from: '../btn', signal: 'pressed', to: '.', action: 'toggleProp', args: ['lit'] }],
        },
      ],
    });

    const btn = root.getNode('btn');
    const lamp = root.getNode('lamp');
    // oxlint-disable-next-line @nkzw/no-instanceof -- Narrow restored nodes in unit test.
    if (!(btn instanceof ButtonNode) || !(lamp instanceof LampNode)) {
      throw new Error('Expected button and lamp nodes.');
    }
    expect(lamp.lit).toBe(false);
    btn.emitSignal('pressed', 'player');
    expect(lamp.lit).toBe(true);
  });

  it('cancels pending oneShot + deferred listeners before flush via both unbind() and disconnect()', () => {
    const sig = createSignal<[value: number]>();
    const hits: Array<number> = [];
    const listener = (value: number) => hits.push(value);

    // 1. Cancel via unbind() before flush, and allow reconnecting the same listener before flush.
    const unbindFirst = sig.connect(listener, { oneShot: true, deferred: true });
    sig.emit(1);
    expect(sig.hasConnections()).toBe(false);
    const unbindSecond = sig.connect(listener, { oneShot: true, deferred: true });
    expect(sig.hasConnections()).toBe(true);
    // Cancelling the first handle must cancel the pending delivery of `1` without breaking the new connection.
    unbindFirst();
    expect(sig.hasConnections()).toBe(true);
    sig.emit(2);
    expect(sig.hasConnections()).toBe(false);
    flushDeferredSignals();
    expect(hits).toEqual([2]);
    unbindSecond();

    // 2. Cancel via disconnect(listener) before flush.
    hits.length = 0;
    sig.connect(listener, { oneShot: true, deferred: true });
    sig.emit(3);
    expect(sig.hasConnections()).toBe(false);
    expect(sig.disconnect(listener)).toBe(true);
    expect(sig.disconnect(listener)).toBe(false);
    flushDeferredSignals();
    expect(hits).toEqual([]);
  });

  it('preserves remaining deferred callbacks after a listener throws and drains reentrant deferred emissions cleanly', async () => {
    const first = createSignal<[value: number]>();
    const second = createSignal<[value: number]>();
    const log: Array<string> = [];

    first.connect(
      (value) => {
        log.push(`first:${value}`);
        if (value === 1) {
          second.emit(2);
          throw new Error('boom');
        }
      },
      { deferred: true },
    );
    second.connect(
      (value) => {
        log.push(`second:${value}`);
      },
      { deferred: true },
    );

    first.emit(1);
    second.emit(10);
    expect(() => flushDeferredSignals()).toThrow('boom');
    // Remaining queued callbacks (second:10 and reentrant second:2) must be preserved and run on next flush.
    await Promise.resolve();
    expect(log).toEqual(['first:1', 'second:10', 'second:2']);
  });

  it('demotes createSignal from multiple listeners back to single and zero while preserving emission semantics', () => {
    const sig = createSignal<[value: number]>();
    const log: Array<string> = [];
    const listenerA = (v: number) => log.push(`A:${v}`);
    const listenerB = (v: number) => log.push(`B:${v}`);
    const listenerC = (v: number) => log.push(`C:${v}`);

    const unbindA = sig.connect(listenerA);
    const unbindB = sig.connect(listenerB);
    sig.connect(listenerC);
    sig.emit(1);
    expect(log).toEqual(['A:1', 'B:1', 'C:1']);

    // Shrink 3 -> 2 -> 1 (demote to single) via unbind and disconnect.
    log.length = 0;
    unbindA();
    expect(sig.disconnect(listenerB)).toBe(true);
    expect(sig.hasConnections()).toBe(true);
    sig.emit(2);
    expect(log).toEqual(['C:2']);

    // Re-promote 1 -> 2, then demote via oneShot during emit() and ensure second listener still fires.
    log.length = 0;
    sig.disconnect(listenerC);
    sig.connect(listenerA, { oneShot: true });
    const unbindB2 = sig.connect(listenerB);
    sig.emit(3);
    expect(log).toEqual(['A:3', 'B:3']);
    expect(sig.hasConnections()).toBe(true);

    // Next emit runs only listenerB (single mode), then unbindB2 drops to 0.
    log.length = 0;
    sig.emit(4);
    expect(log).toEqual(['B:4']);
    unbindB();
    expect(sig.hasConnections()).toBe(true);
    unbindB2();
    expect(sig.hasConnections()).toBe(false);
    log.length = 0;
    sig.emit(5);
    expect(log).toEqual([]);
  });

  it('skips subtree connection cleanup on unrelated 0-connection subtrees and clears connections in bulk', () => {
    const root = new Node2D('root');
    const button = root.addChild(new ButtonNode('button'));
    const lamp = root.addChild(new LampNode('lamp'));

    // Build an unrelated subtree with zero connections.
    const emptyBranch = root.addChild(new Node2D('emptyBranch'));
    const emptyLeaf = emptyBranch.addChild(new Node2D('emptyLeaf'));

    root.connectAction({ from: 'button', signal: 'pressed', to: 'lamp', action: 'setProp', args: ['label', 'a'] });
    root.connectAction({ from: 'button', signal: 'pressed', to: 'lamp', action: 'toggleProp', args: ['lit'] });

    const cleanupSpy = vi.spyOn(NodeConnectionGraph, 'cleanupBrokenInSubtree');
    const childrenSpy = vi.spyOn(emptyLeaf, GET_CHILDREN_INTERNAL);

    // Removing a 0-connection subtree skips cleanupBrokenInSubtree entirely even while global connections exist.
    root.removeChild(emptyBranch);
    expect(cleanupSpy).not.toHaveBeenCalled();
    expect(childrenSpy).not.toHaveBeenCalled();
    expect(root.connections).toHaveLength(2);

    // Re-attach, add an internal connection inside emptyBranch, then detach and re-attach to verify count tracking.
    root.addChild(emptyBranch);
    const branchBtn = emptyLeaf.addChild(new ButtonNode('branchBtn'));
    const branchLamp = emptyLeaf.addChild(new LampNode('branchLamp'));
    emptyBranch.connectAction({
      from: 'emptyLeaf/branchBtn',
      signal: 'pressed',
      to: 'emptyLeaf/branchLamp',
      action: 'toggleProp',
      args: ['lit'],
    });

    root.removeChild(emptyBranch);
    expect(cleanupSpy).toHaveBeenCalledWith(emptyBranch);
    expect(emptyBranch.connections).toHaveLength(1);
    branchBtn.emitSignal('pressed', 'hero');
    expect(branchLamp.lit).toBe(true);

    // Clearing all connections on root removes both owned and bound records cleanly.
    const clearedEvents: Array<ConnectionChangeKind> = [];
    root.connectionsChanged.connect((kind) => clearedEvents.push(kind));
    root.clearConnections();
    expect(root.connections).toHaveLength(0);
    expect(lamp.getIncomingConnections()).toHaveLength(0);
    expect(button.getOutgoingConnections()).toHaveLength(0);
    expect(clearedEvents).toEqual(['cleared']);
    button.emitSignal('pressed', 'after-clear');
    expect(lamp.label).toBe('off');
    expect(lamp.lit).toBe(false);

    // Validation on nodes without a connection graph still enforces schema rules without mutating/cloning errors.
    const isolated = new Node2D('isolated');
    expect(() =>
      isolated.disconnectAction({ from: 'a', signal: 's', to: 'b', action: 'act', args: [Number.NaN] }),
    ).toThrow(/expected a JSON value/i);
    expect(isolated.disconnectAction({ from: 'a', signal: 's', to: 'b', action: 'act', args: [1, { ok: true }] })).toBe(
      false,
    );
    expect(() =>
      isolated.replaceConnection(
        { from: 'a', signal: 's', to: 'b', action: 'act', args: [1] },
        { from: 'a', signal: 's', to: 'b', action: 'act2', args: [2] },
      ),
    ).toThrow(/connection to replace was not found/);
  });
});
