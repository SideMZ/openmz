import { Node2D } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node } from '@openmz/plugin-scene-core';

const channel = 'openmz-scene-map/2d';
export interface MapSpriteView {
  readonly sprite: Sprite;
  readonly promptLayer: InstanceType<typeof PIXI.RenderLayer>;
}

declare module '@openmz/plugin-scene-core' {
  interface SceneViewMap {
    'openmz-scene-map/2d': MapSpriteView;
  }
}

class Sprite_MapNode extends Sprite {
  #unbind?: () => void;

  readonly node: Node2D;

  constructor(node: Node2D) {
    super();
    this.node = node;
    this.anchor.set(0.5, 1);
    this.z = 3;
  }

  bindView(bind: (view: MapSpriteView) => () => void, promptLayer: MapSpriteView['promptLayer']): void {
    this.#unbind = bind({ sprite: this, promptLayer });
  }

  override destroy(options?: PIXI.DestroyOptions): void {
    try {
      this.#unbind?.();
    } finally {
      this.#unbind = undefined;
      // MZ refreshes the sprite when its current bitmap finishes loading, even after destruction.
      if (this.bitmap && !this.bitmap.isReady()) {
        this.bitmap = ImageManager.loadPicture('');
      }
      super.destroy(options);
    }
  }
}

type NodeBinding = {
  disconnectAdded: () => void;
  disconnectRemoved: () => void;
  sprite?: Sprite_MapNode;
  transform?: MapTransform;
};
type MapTransform = {
  node: Node2D;
  sprite?: Sprite;
  parent?: MapTransform;
  index: number;
  subtreeEnd: number;
  worldX: number;
  worldY: number;
  worldVisible: boolean;
  dirty: boolean;
  disconnect?: () => void;
};
type MountedTree = { root: Node; promptLayer: MapSpriteView['promptLayer'] };

export class MapRenderer {
  readonly #scene: Game_SceneCore;
  readonly #tilemap: PIXI.Container;
  readonly #base: PIXI.Container;
  readonly #map: Game_Map;
  readonly #bindings = new Map<Node, NodeBinding>();
  readonly #transforms: Array<MapTransform> = [];
  #firstDirty = Infinity;
  #dirtyEnd = 0;
  #camera?: { x: number; y: number; width: number; height: number; screenWidth: number; screenHeight: number };
  #tree?: MountedTree;
  #treeChanged = false;

  constructor(scene: Game_SceneCore, tilemap: PIXI.Container, base: PIXI.Container, map: Game_Map) {
    this.#scene = scene;
    this.#tilemap = tilemap;
    this.#base = base;
    this.#map = map;
  }

  update(root: Node | undefined): void {
    if (root !== this.#tree?.root) {
      this.unmount();
      if (root) {
        const promptLayer = new PIXI.RenderLayer();
        this.#base.addChildAt(promptLayer, this.#base.getChildIndex(this.#tilemap) + 1);
        this.#tree = { root, promptLayer };
        this.#treeChanged = true;
      }
    }
    if (!this.#tree) {
      return;
    }
    try {
      if (this.#treeChanged) {
        // Signal handlers can reparent nodes. Reconcile the final tree before drawing the frame.
        this.#treeChanged = false;
        const removed = new Map(this.#bindings);
        this.#transforms.length = 0;
        this.#visit(this.#tree.root, this.#tree.promptLayer, removed);
        this.#release(removed);
        this.#firstDirty = 0;
        this.#dirtyEnd = this.#transforms.length;
      }
      this.#syncTransforms();
    } catch (error) {
      this.unmount();
      throw error;
    }
  }

  getNodeSprite(node: Node2D): Sprite | undefined {
    return this.#bindings.get(node)?.sprite;
  }

  pickNode(x: number, y: number): Node2D | undefined {
    const children = this.#tilemap.children;
    for (let i = children.length - 1; i >= 0; i--) {
      const sprite = children[i];
      if (
        // oxlint-disable-next-line @nkzw/no-instanceof -- Only renderer-owned sprites represent scene nodes.
        sprite instanceof Sprite_MapNode &&
        sprite.visible &&
        sprite.alpha > 0 &&
        sprite.getBounds().rectangle.contains(x, y)
      ) {
        return sprite.node;
      }
    }
    return undefined;
  }

  #invalidate = (): void => {
    this.#treeChanged = true;
  };

  #visit(
    node: Node,
    promptLayer: MapSpriteView['promptLayer'],
    removed: Map<Node, NodeBinding>,
    parent?: MapTransform,
  ): void {
    removed.delete(node);
    const binding = this.#bindings.get(node) ?? this.#bind(node, promptLayer);
    // oxlint-disable-next-line @nkzw/no-instanceof -- Logical groups pass through the nearest spatial ancestor.
    if (!(node instanceof Node2D)) {
      for (const child of node.children) {
        this.#visit(child, promptLayer, removed, parent);
      }
      return;
    }
    const transform: MapTransform = binding.transform ?? {
      node,
      sprite: binding.sprite,
      index: 0,
      subtreeEnd: 0,
      worldX: 0,
      worldY: 0,
      worldVisible: true,
      dirty: true,
    };
    transform.parent = parent;
    transform.index = this.#transforms.length;
    transform.dirty = true;
    this.#transforms.push(transform);
    for (const child of node.children) {
      this.#visit(child, promptLayer, removed, transform);
    }
    transform.subtreeEnd = this.#transforms.length;
    if (!transform.sprite && transform.subtreeEnd === transform.index + 1) {
      this.#transforms.pop();
      transform.disconnect?.();
      binding.transform = undefined;
      return;
    }
    binding.transform = transform;
    transform.disconnect ??= node.propertyChanged.connect((property) => {
      if (property === 'x' || property === 'y' || property === 'visible') {
        transform.dirty = true;
        this.#firstDirty = Math.min(this.#firstDirty, transform.index);
        this.#dirtyEnd = Math.max(this.#dirtyEnd, transform.subtreeEnd);
      }
    });
  }

  #bind(node: Node, promptLayer: MapSpriteView['promptLayer']): NodeBinding {
    const binding: NodeBinding = {
      disconnectAdded: node.childAdded.connect(this.#invalidate),
      disconnectRemoved: node.childRemoved.connect(this.#invalidate),
    };
    this.#bindings.set(node, binding);
    // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial nodes have map coordinates.
    if (!(node instanceof Node2D)) {
      return binding;
    }
    const bindView = this.#scene.resolveNodeView(node, channel);
    if (!bindView) {
      return binding;
    }
    const sprite = new Sprite_MapNode(node);
    binding.sprite = sprite;
    this.#project(node.worldX, node.worldY, sprite, this.#map.tileWidth(), this.#map.tileHeight());
    sprite.visible = node.worldVisible;
    this.#tilemap.addChild(sprite);
    sprite.bindView(bindView, promptLayer);
    return binding;
  }

  #syncTransforms(): void {
    const width = this.#map.tileWidth();
    const height = this.#map.tileHeight();
    const x = this.#map.displayX();
    const y = this.#map.displayY();
    const { width: screenWidth, height: screenHeight } = Graphics;
    const camera = this.#camera;
    const reproject =
      !camera ||
      camera.x !== x ||
      camera.y !== y ||
      camera.width !== width ||
      camera.height !== height ||
      camera.screenWidth !== screenWidth ||
      camera.screenHeight !== screenHeight;
    if (reproject) {
      this.#camera = { x, y, width, height, screenWidth, screenHeight };
    }
    const start = reproject ? 0 : this.#firstDirty;
    const end = reproject ? this.#transforms.length : this.#dirtyEnd;
    this.#firstDirty = Infinity;
    this.#dirtyEnd = 0;
    // In preorder each subtree occupies a contiguous range. Overlapping changes are applied once.
    let changedEnd = 0;
    for (let i = start; i < end; i++) {
      const transform = this.#transforms[i];
      if (transform.dirty) {
        changedEnd = Math.max(changedEnd, transform.subtreeEnd);
        transform.dirty = false;
      }
      const { node, parent, sprite } = transform;
      if (i < changedEnd) {
        transform.worldX = (parent?.worldX ?? 0) + node.x;
        transform.worldY = (parent?.worldY ?? 0) + node.y;
        transform.worldVisible = (parent?.worldVisible ?? true) && node.visible;
        if (sprite) {
          sprite.visible = transform.worldVisible;
        }
      }
      if (sprite && (reproject || i < changedEnd)) {
        this.#project(transform.worldX, transform.worldY, sprite, width, height);
      }
    }
  }

  #project(x: number, y: number, sprite: Sprite, width: number, height: number): void {
    // Match Game_CharacterBase.screenX/screenY when the camera is between pixels.
    sprite.x = Math.floor(this.#map.adjustX(x / width) * width);
    sprite.y = Math.floor(this.#map.adjustY(y / height) * height);
  }

  #release(nodes: Map<Node, NodeBinding>): void {
    const errors: Array<unknown> = [];
    for (const [node, binding] of nodes) {
      this.#bindings.delete(node);
      try {
        binding.disconnectAdded();
        binding.disconnectRemoved();
        binding.transform?.disconnect?.();
        binding.sprite?.destroy();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, 'Failed to release map views.');
    }
  }

  unmount(): void {
    const tree = this.#tree;
    this.#tree = undefined;
    this.#transforms.length = 0;
    try {
      this.#release(this.#bindings);
    } finally {
      tree?.promptLayer.destroy();
    }
  }
}
