import { describe, expect, it } from 'vitest';
import { Node } from '../../src/core/node';
import type { NodeConstructor } from '../../src/core/node';

class TestNode extends Node {
  static readonly type = 'TestNode';
  readonly type = TestNode.type;
}

function tracedNode(id: string, events: Array<string>): TestNode {
  const node = new TestNode(id);
  node.onEnterTree = () => events.push(`enter:${id}`);
  node.onReady = () => events.push(`ready:${id}`);
  node.onExitTree = () => events.push(`exit:${id}`);
  return node;
}

describe('scene node tree', () => {
  it('activates a preassembled subtree explicitly and readies each node only once', () => {
    const events: Array<string> = [];
    const root = tracedNode('root', events);
    const parent = root.addChild(tracedNode('parent', events));
    parent.addChild(tracedNode('child', events));
    expect(events).toEqual([]);

    root.activateTree();
    root.activateTree();
    expect(events).toEqual(['enter:root', 'enter:parent', 'enter:child', 'ready:child', 'ready:parent', 'ready:root']);
    events.length = 0;
    root.deactivateTree();
    root.deactivateTree();
    root.activateTree();
    expect(events).toEqual(['exit:child', 'exit:parent', 'exit:root', 'enter:root', 'enter:parent', 'enter:child']);
  });

  it('publishes committed structural changes before hooks, including self-removal on ready', () => {
    const events: Array<string> = [];
    const root = new TestNode('root');
    root.activateTree();
    root.childAdded.connect((node) => {
      expect(node.parent).toBe(root);
      expect(root.getChild(node.id)).toBe(node);
      events.push('added');
    });
    root.childRemoved.connect((node) => {
      expect(node.parent).toBeUndefined();
      expect(root.getChild(node.id)).toBeUndefined();
      events.push('removed');
    });
    const child = tracedNode('child', events);
    child.onReady = () => {
      events.push('ready:child');
      root.removeChild(child);
    };
    root.addChild(child);
    expect(events).toEqual(['added', 'enter:child', 'ready:child', 'removed', 'exit:child']);
    expect(root.children).toHaveLength(0);
    events.length = 0;
    root.addChild(child);
    expect(events).toEqual(['added', 'enter:child']);
  });

  it('delivers a nested removal after addition to every subscriber without entering the removed node', () => {
    const events: Array<string> = [];
    const root = new TestNode('root');
    root.activateTree();
    root.childAdded.connect((child) => root.removeChild(child));
    root.childAdded.connect(() => events.push('added'));
    root.childRemoved.connect(() => events.push('removed'));
    const child = root.addChild(tracedNode('child', events));
    expect(events).toEqual(['added', 'removed']);
    expect(child.parent).toBeUndefined();
  });

  it('continues entering siblings when a node detaches itself in onEnterTree', () => {
    const events: Array<string> = [];
    const root = new TestNode('root');
    const first = root.addChild(tracedNode('first', events));
    first.addChild(tracedNode('leaf', events));
    root.addChild(tracedNode('second', events));
    first.onEnterTree = () => root.removeChild(first);
    root.activateTree();
    expect(events).toEqual(['exit:first', 'enter:second', 'ready:second']);
  });

  it('exposes a live read-only hierarchy and subscribe-only events to JavaScript plugins', () => {
    const root = new TestNode('root');
    const children = root.children;
    const first = root.addChild(new TestNode('first'));
    const last = root.addChild(new TestNode('last'));
    const sibling = new TestNode('sibling');
    first.addSibling(sibling);
    expect(children).toEqual([first, sibling, last]);
    expect(root.getChild('sibling')).toBe(sibling);
    expect(Reflect.set(first, 'parent', sibling)).toBe(false);
    expect(Reflect.set(children, 'length', 0)).toBe(false);
    expect('emit' in root.childAdded).toBe(false);
    expect('emit' in root.childRemoved).toBe(false);
    root.removeChild(first);
    expect(children).toEqual([sibling, last]);
  });

  it('reserves activation for roots and prevents cycles or multiple parents', () => {
    const root = new TestNode('root');
    const parent = new TestNode('parent');
    const child = root.addChild(new TestNode('child'));
    expect(() => child.addChild(root)).toThrow(/below itself/);
    expect(() => parent.addChild(child)).toThrow(/from its parent/);
    expect(() => child.activateTree()).toThrow(/root node/);
    expect(() => child.deactivateTree()).toThrow(/root node/);
    root.activateTree();
    expect(() => parent.addChild(root)).toThrow(/Deactivate/);
    root.deactivateTree();
    expect(parent.addChild(root).parent).toBe(parent);
  });

  it('accepts a registrable subclass that inherits the id constructor', () => {
    const registered: NodeConstructor = TestNode;
    const node = new registered('player');
    expect(node.id).toBe('player');
    expect(node.type).toBe(registered.type);
  });
});
