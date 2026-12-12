import { describe, expect, it, vi } from 'vitest';
import { Node } from '../../src/node/node.ts';
import { Node2D } from '../../src/node/node-2d.ts';
import { Sprite2D } from '../../src/node/sprite-2d.ts';
import { SceneTree2D, SceneTree2DHost } from '../../src/scene/scene-tree-2d.ts';

class TestNode extends Node {
  static readonly type = 'TestNode';
}

function tracedNode(id: string, events: Array<string>): TestNode {
  const node = new TestNode(id);
  node.onEnterTree = () => events.push(`enter:${id}`);
  node.onReady = () => events.push(`ready:${id}`);
  node.onExitTree = () => events.push(`exit:${id}`);
  return node;
}

describe('scene node tree', () => {
  it('picks up updates installed on an active leaf during a sibling tick', () => {
    const root = new Node('root');
    const a = root.addChild(new Node('a'));
    const b = root.addChild(new Node('b'));
    root.activateTree();
    root.updateTree(1);
    const update = vi.fn();
    a.onUpdate = () => {
      b.onUpdate = update;
    };
    root.updateTree(1);
    expect(update).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('keeps an already visited static leaf from ticking again after a move', () => {
    const root = new Node('root');
    const leaf = root.addChild(new Node('leaf'));
    const mover = root.addChild(new Node('mover'));
    const destination = root.addChild(new Node('destination'));
    const update = vi.fn();
    mover.onUpdate = () => {
      if (leaf.parent === root) {
        root.removeChild(leaf);
        destination.addChild(leaf);
        leaf.onUpdate = update;
      }
    };
    root.activateTree();
    root.updateTree(1);
    expect(update).not.toHaveBeenCalled();
    root.updateTree(1);
    expect(update).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('releases views in removed sibling subtrees and retains the surviving views', () => {
    const root = new Node2D('root');
    root.addChild(new Node2D('head'));
    const group = root.addChild(new Node('group'));
    group.addChild(new Node2D('nested'));
    const tail = root.addChild(new Node2D('tail'));
    const release = vi.fn();
    const tree = new SceneTree2D({ bind: (n) => n.id, release, update() {} });
    tree.sync(root);
    root.removeChild(tail);
    root.removeChild(group);
    tree.sync(root);
    expect(release).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledWith('nested');
    expect(release).toHaveBeenCalledWith('tail');
    const remaining: Array<string> = [];
    tree.forEach((id) => remaining.push(id));
    expect(remaining).toEqual(['root', 'head']);
    tree.clear();
  });

  it('keeps newly dirtied properties after a nested refreshAll', () => {
    const root = new Node('root');
    const a = root.addChild(new Sprite2D('a'));
    const b = root.addChild(new Sprite2D('b'));
    const updates: Array<string> = [];
    let stage = 0;
    const tree = new SceneTree2D({
      properties: new Set(['frame']),
      bind: (node) => node.id,
      release() {},
      update(id) {
        updates.push(id);
        if (id === 'a' && stage === 1) {
          stage++;
          b.frame = 1;
          tree.sync(root, true);
        } else if (id === 'b' && stage === 2) {
          stage++;
          a.frame = 2;
        }
      },
    });
    tree.sync(root);
    stage = 1;
    a.frame = 1;
    tree.sync(root, true);
    updates.length = 0;
    tree.sync(root);
    expect(updates).toEqual(['a']);
    tree.clear();
  });

  it('continues updating other views when one view binder fails', () => {
    const root = new Node2D('root');
    const updates = vi.fn<(id: string) => void>();
    const good = new SceneTree2D({ bind: (node) => node.id, release: () => {}, update: updates });
    const bad = new SceneTree2D({
      bind: (node) => {
        if (node.id === 'bad') {
          throw new Error('bad view');
        }
        return node.id;
      },
      release: () => {},
      update: () => {},
    });
    good.sync(root);
    bad.sync(root);
    updates.mockClear();
    root.addChild(new Node2D('bad'));
    root.addChild(new Node2D('later'));
    expect(() => bad.sync(root)).toThrow('bad view');
    good.sync(root);
    expect(updates.mock.calls.map(([id]) => id)).toEqual(['bad', 'later']);
    good.clear();
  });

  it('delivers queued additions before ready even when an earlier notification fails', () => {
    const root = new Node('root');
    const events: Array<string> = [];
    root.activateTree();
    root.childAdded.connect((child) => {
      if (child.id === 'first') {
        root.addChild(tracedNode('second', events));
        throw new Error('listener failed');
      }
      events.push(child.id);
    });
    expect(() => root.addChild(new Node('first'))).toThrow('listener failed');
    expect(events).toEqual(['second', 'enter:second', 'ready:second']);
  });

  it('finishes disconnecting, releasing and exiting a removed child when connection callbacks throw', () => {
    const root = new Node2D('root');
    const child = root.addChild(new Node2D('child'));
    const update = vi.fn();
    const exit = vi.fn();
    child.onUpdate = update;
    child.onExitTree = exit;
    root.activateTree();
    const released = vi.fn();
    const view = new SceneTree2D({ bind: (node) => node.id, release: released, update() {} });
    view.sync(root);
    for (const action of ['hide', 'show']) {
      root.connectAction({ from: 'child', signal: 'propertyChanged', to: '.', action });
    }
    root.connectionsChanged.connect(() => {
      throw new Error('connection callback');
    });
    const removed = vi.fn();
    root.childRemoved.connect(removed);
    expect(() => root.removeChild(child)).toThrow(AggregateError);
    expect(root.connections).toHaveLength(0);
    expect(removed).toHaveBeenCalledExactlyOnceWith(child);
    expect(exit).toHaveBeenCalledOnce();
    child.updateTree(1);
    expect(update).not.toHaveBeenCalled();
    view.sync(root);
    expect(released).toHaveBeenCalledExactlyOnceWith('child');
    view.clear();
  });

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

  it('updates a reparented node once per tick and uses its new parent on the next tick', () => {
    const root = new Node('root');
    const left = root.addChild(new Node('left'));
    const right = root.addChild(new Node('right'));
    const moving = left.addChild(new Node('moving'));
    const parents: Array<Node | undefined> = [];
    moving.onUpdate = () => {
      parents.push(moving.parent);
      if (moving.parent === left) {
        left.removeChild(moving);
        right.addChild(moving);
      }
    };
    root.activateTree();
    root.updateTree(1 / 60);
    root.updateTree(1 / 60);
    expect(parents).toEqual([left, right]);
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
    expect(Reflect.set(first, 'id', 'renamed')).toBe(false);
    expect(Reflect.set(children, 'length', 0)).toBe(false);
    expect('emit' in root.childAdded).toBe(false);
    expect('emit' in root.childRemoved).toBe(false);
    root.removeChild(first);
    expect(children).toEqual([sibling, last]);
  });

  it('enforces valid unique sibling ids and resolves relative paths via getNode', () => {
    for (const invalid of ['', '.', '..', 'a/b', '/root']) {
      expect(() => new TestNode(invalid)).toThrow(/Node id/);
    }

    const root = new TestNode('root');
    const trees = root.addChild(new TestNode('trees'));
    const oak = trees.addChild(new TestNode('oak'));
    const sign = oak.addChild(new TestNode('sign'));
    const rocks = root.addChild(new TestNode('rocks'));
    // Same id under a different parent is allowed.
    const rockSign = rocks.addChild(new TestNode('sign'));

    expect(() => root.addChild(new TestNode('trees'))).toThrow(/Duplicate sibling node id "trees"/);
    expect(() => oak.addSibling(new TestNode('oak'))).toThrow(/Duplicate sibling node id "oak"/);

    expect(root.getNode('.')).toBe(root);
    expect(root.getNode('trees')).toBe(trees);
    expect(root.getNode('trees/oak/sign')).toBe(sign);
    expect(sign.getNode('..')).toBe(oak);
    expect(sign.getNode('../../../rocks/sign')).toBe(rockSign);
    expect(oak.getNode('./sign')).toBe(sign);
    expect(root.getNode('..')).toBeUndefined();
    expect(root.getNode('')).toBeUndefined();
    expect(root.getNode('/trees')).toBeUndefined();
    expect(root.getNode('trees//oak')).toBeUndefined();
    expect(root.getNode('trees/')).toBeUndefined();
    expect(root.getNode('missing/oak')).toBeUndefined();

    trees.removeChild(oak);
    expect(trees.addChild(new TestNode('oak')).id).toBe('oak');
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

  it('notifies both views of an appended node', () => {
    const root = new Node2D('root');
    const staticChild = new Node2D('static');
    staticChild.x = 10;
    root.addChild(staticChild);

    const updatesA = vi.fn();
    const updatesB = vi.fn();
    const treeA = new SceneTree2D({
      bind: (node) => node.id,
      release: () => {},
      update: (id, transform, changed) => {
        updatesA(id, transform.worldX, changed);
      },
    });
    const treeB = new SceneTree2D({
      bind: (node) => node.id,
      release: () => {},
      update: (id, transform, changed) => {
        updatesB(id, transform.worldX, changed);
      },
    });

    treeA.sync(root);
    treeB.sync(root);
    expect(updatesA).toHaveBeenCalledTimes(2);
    expect(updatesB).toHaveBeenCalledTimes(2);
    updatesA.mockClear();
    updatesB.mockClear();

    const dynamicChild = new Node2D('dynamic');
    dynamicChild.x = 25;
    root.addChild(dynamicChild);

    treeA.sync(root);
    treeB.sync(root);
    expect(updatesA).toHaveBeenCalledTimes(1);
    expect(updatesA).toHaveBeenCalledWith('dynamic', 25, true);
    expect(updatesB).toHaveBeenCalledTimes(1);
    expect(updatesB).toHaveBeenCalledWith('dynamic', 25, true);

    treeA.clear();
    treeB.clear();
  });

  it('visits nodes appended inside logical groups in preorder', () => {
    const root = new Node2D('root');
    const groups = root.addChild(new Node('groups'));
    const first = groups.addChild(new Node('first'));
    const second = groups.addChild(new Node('second'));
    root.addChild(new Node2D('tail'));
    const view = new SceneTree2D({ bind: (node) => node, release() {}, update() {} });
    view.sync(root);
    first.addChild(new Node2D('a')).addChild(new Node2D('b'));
    view.sync(root);
    second.addChild(new Node2D('c'));
    second.addChild(new Node2D('d'));
    view.sync(root);
    const nodes: Array<string> = [];
    view.forEach((node) => nodes.push(node.id));
    expect(nodes).toEqual(['root', 'a', 'b', 'c', 'd', 'tail']);
    view.clear();
  });

  it('updates overlapping spatial and ordering changes once and filters order-only notifications', () => {
    const root = new Node2D('root');
    const branch = root.addChild(new Node2D('branch'));
    branch.addChild(new Node2D('leaf'));
    root.addChild(new Node2D('sibling'));
    const update = vi.fn<(id: string) => void>();
    const view = new SceneTree2D({ trackRenderOrder: false, bind: (node) => node.id, release() {}, update });
    view.sync(root);
    for (const property of ['x', 'rotation', 'scaleX', 'scaleY'] as const) {
      root.zIndex++;
      branch[property] = 2;
      update.mockClear();
      view.sync(root);
      expect(update.mock.calls.map(([id]) => id)).toEqual(['branch', 'leaf']);
    }
    expect(SceneTree2DHost.forRoot(root).transforms.map((entry) => entry.worldZIndex)).toEqual([4, 4, 4, 4]);
    view.clear();
  });

  it('updates only actually dirty nodes on disjoint edits without touching unchanged middle siblings', () => {
    const root = new Node2D('root');
    const first = root.addChild(new Node2D('first'));
    const middleA = root.addChild(new Node2D('middleA'));
    const middleB = root.addChild(new Node2D('middleB'));
    const last = root.addChild(new Node2D('last'));
    middleA.x = 10;
    middleB.x = 20;

    const updates = vi.fn();
    const tree = new SceneTree2D({
      bind: (node) => node.id,
      release: () => {},
      update: (id, transform, changed) => {
        updates(id, transform.worldX, changed);
      },
    });

    tree.sync(root);
    updates.mockClear();

    // Modify both ends of the sibling list in the same frame.
    first.x = 5;
    last.x = 99;
    tree.sync(root);

    expect(updates.mock.calls).toEqual([
      ['first', 5, true],
      ['last', 99, true],
    ]);

    // When refreshAll = true (e.g. camera move), middle nodes receive changed = false while dirty ends get changed = true.
    updates.mockClear();
    first.x = 8;
    last.x = 105;
    tree.sync(root, true);

    expect(updates.mock.calls).toEqual([
      ['root', 0, false],
      ['first', 8, true],
      ['middleA', 10, false],
      ['middleB', 20, false],
      ['last', 105, true],
    ]);

    tree.clear();
  });

  it('recomputes dirty nodes whose preorder index shifts or whose dirty tail sibling is removed in the same frame', () => {
    const root = new Node2D('root');
    const leading = root.addChild(new Node2D('leading'));
    const target = root.addChild(new Node2D('target'));
    const child = target.addChild(new Node2D('child'));
    child.x = 5;
    const tail = root.addChild(new Node2D('tail'));

    const latest = new Map<string, number>();
    const tree = new SceneTree2D({
      bind: (node) => node.id,
      release: (id) => {
        latest.delete(id);
      },
      update: (id, transform) => {
        latest.set(id, transform.worldX);
      },
    });

    tree.sync(root);
    expect(latest.get('target')).toBe(0);
    expect(latest.get('child')).toBe(5);

    // Dirty target, then remove leading sibling so target shifts left before its old dirty range.
    target.x = 40;
    root.removeChild(leading);
    tree.sync(root);
    expect(latest.get('target')).toBe(40);
    expect(latest.get('child')).toBe(45);

    // Dirty target, then insert a new sibling before it so target shifts right beyond its old dirty range.
    const inserted = new Node2D('inserted');
    target.x = 70;
    root.removeChild(target);
    root.addChild(inserted);
    root.addChild(target);
    tree.sync(root);
    expect(latest.get('target')).toBe(70);
    expect(latest.get('child')).toBe(75);

    // Dirty the trailing sibling, then remove it in the same frame; sync must not read out of bounds.
    tail.x = 123;
    root.removeChild(tail);
    tree.sync(root);
    expect(latest.has('tail')).toBe(false);

    tree.clear();
  });

  it('filters dirty notifications to bound consumers and handles reentrant dirtying across refreshAll buffer swaps', () => {
    const root = new Node('root');
    const sprite = root.addChild(new Sprite2D('sprite'));
    const collider = root.addChild(new Node2D('collider'));

    const spriteUpdates = vi.fn();
    const colliderUpdates = vi.fn();
    let triggerReentrantEdit = false;

    const spriteTree = new SceneTree2D({
      bind: (node) => (node.type === 'Sprite2D' ? node.id : undefined),
      release: () => {},
      update: (id, transform, changed) => {
        spriteUpdates(id, transform.worldX, changed);
        if (triggerReentrantEdit) {
          triggerReentrantEdit = false;
          sprite.x = 99;
        }
      },
    });
    const colliderTree = new SceneTree2D({
      bind: (node) => (node.id === 'collider' ? node.id : undefined),
      release: () => {},
      update: (id, transform, changed) => {
        colliderUpdates(id, transform.worldX, changed);
      },
    });

    spriteTree.sync(root);
    colliderTree.sync(root);
    spriteUpdates.mockClear();
    colliderUpdates.mockClear();

    // Moving an unbound Sprite2D must not mark or update the collider consumer.
    sprite.x = 12;
    spriteTree.sync(root);
    colliderTree.sync(root);
    expect(spriteUpdates).toHaveBeenCalledExactlyOnceWith('sprite', 12, true);
    expect(colliderUpdates).not.toHaveBeenCalled();

    // refreshAll with dirty entries swaps buffers safely and captures reentrant edits for the next sync.
    spriteUpdates.mockClear();
    sprite.x = 24;
    triggerReentrantEdit = true;
    spriteTree.sync(root, true);
    expect(spriteUpdates).toHaveBeenCalledExactlyOnceWith('sprite', 24, true);

    spriteUpdates.mockClear();
    spriteTree.sync(root);
    expect(spriteUpdates).toHaveBeenCalledExactlyOnceWith('sprite', 99, true);

    // Next refreshAll with no new dirty edits must report changed=false (old buffer was cleared).
    spriteUpdates.mockClear();
    spriteTree.sync(root, true);
    expect(spriteUpdates).toHaveBeenCalledExactlyOnceWith('sprite', 99, false);

    // Collider still updates cleanly when its own bound node moves.
    collider.x = 50;
    colliderTree.sync(root);
    expect(colliderUpdates).toHaveBeenCalledExactlyOnceWith('collider', 50, true);

    spriteTree.clear();
    colliderTree.clear();
  });

  it('reports the same world coordinates from overlapping ancestor and descendant views', () => {
    const root = new Node2D('root');
    const branch = root.addChild(new Node2D('branch'));
    const leaf = branch.addChild(new Node2D('leaf'));

    const rootCoords = new Map<string, number>();
    const branchCoords = new Map<string, number>();
    const rootTree = new SceneTree2D({
      bind: (node) => node.id,
      release: () => {},
      update: (id, transform) => {
        rootCoords.set(id, transform.worldX);
      },
    });
    const branchTree = new SceneTree2D({
      bind: (node) => node.id,
      release: () => {},
      update: (id, transform) => {
        branchCoords.set(id, transform.worldX);
      },
    });

    root.x = 10;
    branch.x = 5;
    leaf.x = 3;
    rootTree.sync(root);
    branchTree.sync(branch);
    expect(rootCoords.get('leaf')).toBe(18);
    expect(branchCoords.get('leaf')).toBe(18);

    // Mutate after both hosts observe `leaf`, then detach one host and keep the other working.
    leaf.x = 7.5;
    rootTree.sync(root);
    branchTree.sync(branch);
    expect(rootCoords.get('leaf')).toBe(22.5);
    expect(branchCoords.get('leaf')).toBe(22.5);

    branchTree.clear();
    leaf.x = 9;
    rootTree.sync(root);
    expect(rootCoords.get('leaf')).toBe(24);
    rootTree.clear();
  });

  it('tracks external spatial ancestors across subtree moves without binding them', () => {
    const root = new Node2D('root');
    const group = root.addChild(new Node('group'));
    const branch = group.addChild(new Node2D('branch'));
    const leaf = branch.addChild(new Node2D('leaf'));
    branch.x = 2;
    leaf.x = 3;
    const bind = vi.fn((node: Node2D) => node.id);
    const update = vi.fn();
    const tree = new SceneTree2D({
      bind,
      release() {},
      update(id, data) {
        expect(data.worldTransform).toEqual(id === 'branch' ? branch.worldTransform : leaf.worldTransform);
        update(
          id,
          data.worldX,
          data.worldY,
          data.worldVisible,
          data.worldZIndex,
          data.worldRenderLayer,
          data.sortWorldY,
        );
      },
    });
    tree.sync(group);
    update.mockClear();

    root.y = 7;
    root.rotation = Math.PI / 2;
    root.scaleX = 2;
    root.visible = false;
    root.zIndex = 4;
    root.renderLayer = 'above';
    root.ySort = true;
    tree.sync(group);
    expect(update.mock.calls).toEqual([
      ['branch', expect.closeTo(0), 11, false, 4, 'above', 11],
      ['leaf', expect.closeTo(0), 17, false, 4, 'above', 11],
    ]);
    update.mockClear();

    const destination = new Node2D('destination');
    destination.x = 20;
    root.removeChild(group);
    destination.addChild(group);
    tree.sync(group);
    expect(update.mock.calls).toEqual([
      ['branch', 22, 0, true, 0, 'same', undefined],
      ['leaf', 25, 0, true, 0, 'same', undefined],
    ]);
    expect(bind.mock.calls.map(([node]) => node.id)).toEqual(['branch', 'leaf']);
    update.mockClear();
    root.scaleX = 4;
    tree.sync(group);
    expect(update).not.toHaveBeenCalled();
    const ancestor = new Node2D('ancestor');
    ancestor.x = 30;
    ancestor.addChild(destination);
    tree.sync(group);
    expect(update).toHaveBeenCalledWith('leaf', 55, 0, true, 0, 'same', undefined);
    tree.clear();
  });

  it('filters order-only updates for views with trackOrder disabled', () => {
    const root = new Node('root');
    const first = root.addChild(new Node2D('first'));
    const second = root.addChild(new Node2D('second'));
    const third = root.addChild(new Node2D('third'));

    const orderUpdates = vi.fn<(id: string, treeOrder: number, worldX: number) => void>();
    const spatialUpdates = vi.fn<(id: string, worldX: number) => void>();

    const orderTree = new SceneTree2D({
      bind: (node) => (node.id === 'second' || node.id === 'third' ? node.id : undefined),
      release: () => {},
      update: (id, transform) => {
        orderUpdates(id, transform.treeOrder, transform.worldX);
      },
    });
    const spatialTree = new SceneTree2D({
      trackOrder: false,
      bind: (node) => (node.id === 'second' || node.id === 'third' ? node.id : undefined),
      release: () => {},
      update: (id, transform) => {
        spatialUpdates(id, transform.worldX);
      },
    });

    orderTree.sync(root);
    spatialTree.sync(root);
    orderUpdates.mockClear();
    spatialUpdates.mockClear();

    // Removing an earlier sibling shifts second/third indices without changing their spatial transforms.
    root.removeChild(first);
    orderTree.sync(root);
    spatialTree.sync(root);
    expect(orderUpdates.mock.calls).toEqual([
      ['second', 0, 0],
      ['third', 1, 0],
    ]);
    expect(spatialUpdates).not.toHaveBeenCalled();

    orderUpdates.mockClear();
    spatialUpdates.mockClear();

    // Inserting an earlier sibling before second shifts indices without waking trackOrder:false consumers.
    const anchor = new Node2D('anchor');
    root.removeChild(second);
    root.removeChild(third);
    root.addChild(anchor);
    root.addChild(second);
    root.addChild(third);
    orderTree.sync(root);
    spatialTree.sync(root);
    orderUpdates.mockClear();
    spatialUpdates.mockClear();

    anchor.addSibling(new Node2D('inserted'));
    orderTree.sync(root);
    spatialTree.sync(root);
    expect(orderUpdates.mock.calls).toEqual([
      ['second', 2, 0],
      ['third', 3, 0],
    ]);
    expect(spatialUpdates).not.toHaveBeenCalled();

    // Actual spatial edits still reach trackOrder:false consumers even during a sibling shift.
    orderUpdates.mockClear();
    spatialUpdates.mockClear();
    second.x = 42;
    root.removeChild(anchor);
    orderTree.sync(root);
    spatialTree.sync(root);
    expect(spatialUpdates.mock.calls).toEqual([['second', 42]]);
    expect(orderUpdates.mock.calls).toEqual([
      ['second', 1, 42],
      ['third', 2, 0],
    ]);

    orderTree.clear();
    spatialTree.clear();
  });

  it('visits only bound nodes after tail additions and removals', () => {
    const tailRoot = new Node('tailRoot');
    tailRoot.addChild(new Sprite2D('head'));
    const visited: Array<string> = [];
    const spriteTree = new SceneTree2D({
      bind: (node) => (node.type === 'Sprite2D' ? node.id : undefined),
      release: () => {},
      update: () => {},
    });
    spriteTree.sync(tailRoot);
    const unboundTail = tailRoot.addChild(new Node2D('unboundTail'));
    spriteTree.sync(tailRoot, true);
    spriteTree.forEach((id) => visited.push(id));
    expect(visited).toEqual(['head']);

    tailRoot.removeChild(unboundTail);
    visited.length = 0;
    spriteTree.sync(tailRoot, true);
    spriteTree.forEach((id) => visited.push(id));
    expect(visited).toEqual(['head']);

    // Appending and removing a bound tail node updates only that consumer's ordered bindings.
    const boundTail = tailRoot.addChild(new Sprite2D('boundTail'));
    visited.length = 0;
    spriteTree.sync(tailRoot);
    spriteTree.forEach((id) => visited.push(id));
    expect(visited).toEqual(['head', 'boundTail']);

    tailRoot.removeChild(boundTail);
    visited.length = 0;
    spriteTree.sync(tailRoot);
    spriteTree.forEach((id) => visited.push(id));
    expect(visited).toEqual(['head']);

    spriteTree.clear();
  });

  it('delivers dirty nodes in preorder across a nested sync', () => {
    const root = new Node2D('root');
    const a = root.addChild(new Node2D('a'));
    const b = root.addChild(new Node2D('b'));
    const c = root.addChild(new Node2D('c'));

    const updates: Array<[string, number, number]> = [];
    let triggerReentrant = false;
    const tree = new SceneTree2D({
      bind: (node) => node.id,
      release: () => {},
      update: (id, transform) => {
        updates.push([id, transform.worldX, transform.worldY]);
        if (triggerReentrant && id === 'a') {
          triggerReentrant = false;
          c.y = 77;
          tree.sync(root);
        }
      },
    });

    tree.sync(root);
    updates.length = 0;

    // Dirty multiple nodes out of preorder and trigger a nested sync inside update('a').
    c.x = 30;
    a.x = 10;
    b.x = 20;
    triggerReentrant = true;
    tree.sync(root);

    // Outer batch runs in preorder [a, b, c]; inner reentrant sync observes c.y = 77 immediately.
    expect(updates).toEqual([
      ['a', 10, 0],
      ['c', 30, 77],
      ['b', 20, 0],
      ['c', 30, 77],
    ]);

    tree.clear();
  });

  it('marks only the modified node dirty for non-spatial consumer.properties changes', () => {
    const root = new Sprite2D('root');
    const child = root.addChild(new Sprite2D('child'));
    const grandchild = child.addChild(new Sprite2D('grandchild'));
    root.addChild(new Sprite2D('sibling'));

    const descendantUpdates = vi.fn<(id: string) => void>();
    const subtreeView = new SceneTree2D({
      subtreeProperties: new Set(['opacity']),
      bind: (node) => (node === child ? undefined : node.id),
      release: () => {},
      update: (id) => descendantUpdates(id),
    });
    subtreeView.sync(root);
    descendantUpdates.mockClear();

    const updates = vi.fn<(id: string) => void>();
    const tree = new SceneTree2D({
      properties: new Set(['frame', 'opacity']),
      bind: (node) => node.id,
      release: () => {},
      update: (id) => {
        updates(id);
      },
    });

    tree.sync(root);
    updates.mockClear();

    root.frame = 2;
    tree.sync(root);
    expect(updates.mock.calls.map(([id]) => id)).toEqual(['root']);

    updates.mockClear();
    child.opacity = 128;
    tree.sync(root);
    expect(updates.mock.calls.map(([id]) => id)).toEqual(['child']);
    expect(grandchild.opacity).toBe(255);
    subtreeView.sync(root);
    expect(descendantUpdates.mock.calls).toEqual([['grandchild']]);

    subtreeView.clear();
    tree.clear();
  });
});
