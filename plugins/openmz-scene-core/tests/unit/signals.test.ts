import { describe, expect, it, vi } from 'vitest';
import { createSignal, defineSignal, flushDeferredSignals, Game_SceneCore, Node, Node2D, Prop } from '../../src/api';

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

    const mapRoot = scene.instantiate({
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
    });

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
});
