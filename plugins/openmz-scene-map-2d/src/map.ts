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

type SpriteBinding = { node: Node2D; sprite: Sprite; unbind?: () => void };
type NodeBinding = { disconnectAdded: () => void; disconnectRemoved: () => void; view?: SpriteBinding };
type MountedTree = { root: Node; promptLayer: MapSpriteView['promptLayer'] };

export class MapRenderer {
  readonly #scene: Game_SceneCore;
  readonly #tilemap: PIXI.Container;
  readonly #base: PIXI.Container;
  readonly #map: Game_Map;
  readonly #bindings = new Map<Node, NodeBinding>();
  readonly #sprites = new Set<SpriteBinding>();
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
        this.#visit(this.#tree.root, this.#tree.promptLayer, removed);
        this.#release(removed);
      }
      const width = this.#map.tileWidth();
      const height = this.#map.tileHeight();
      for (const { node, sprite } of this.#sprites) {
        this.#syncNode(node, sprite, width, height);
      }
    } catch (error) {
      this.unmount();
      throw error;
    }
  }

  #invalidate = (): void => {
    this.#treeChanged = true;
  };

  #visit(node: Node, promptLayer: MapSpriteView['promptLayer'], removed: Map<Node, NodeBinding>): void {
    removed.delete(node);
    if (!this.#bindings.has(node)) {
      this.#bind(node, promptLayer);
    }
    for (const child of node.children) {
      this.#visit(child, promptLayer, removed);
    }
  }

  #bind(node: Node, promptLayer: MapSpriteView['promptLayer']): void {
    const binding: NodeBinding = {
      disconnectAdded: node.childAdded.connect(this.#invalidate),
      disconnectRemoved: node.childRemoved.connect(this.#invalidate),
    };
    this.#bindings.set(node, binding);
    // oxlint-disable-next-line @nkzw/no-instanceof -- Only spatial nodes have map coordinates.
    if (!(node instanceof Node2D)) {
      return;
    }
    const bindView = this.#scene.resolveNodeView(node, channel);
    if (!bindView) {
      return;
    }
    const sprite = new Sprite();
    const view: SpriteBinding = { node, sprite };
    binding.view = view;
    this.#sprites.add(view);
    sprite.anchor.set(0.5, 1);
    sprite.z = 3;
    this.#syncNode(node, sprite, this.#map.tileWidth(), this.#map.tileHeight());
    this.#tilemap.addChild(sprite);
    view.unbind = bindView({ sprite, promptLayer });
  }

  #syncNode(node: Node2D, sprite: Sprite, width: number, height: number): void {
    // Match Game_CharacterBase.screenX/screenY when the camera is between pixels.
    sprite.x = Math.floor(this.#map.adjustX(node.worldX / width) * width);
    sprite.y = Math.floor(this.#map.adjustY(node.worldY / height) * height);
    sprite.visible = node.worldVisible;
  }

  #release(nodes: Map<Node, NodeBinding>): void {
    const errors: Array<unknown> = [];
    for (const [node, binding] of nodes) {
      this.#bindings.delete(node);
      try {
        binding.disconnectAdded();
        binding.disconnectRemoved();
        if (binding.view) {
          this.#releaseSprite(binding.view);
        }
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, 'Failed to release map views.');
    }
  }

  #releaseSprite(view: SpriteBinding): void {
    this.#sprites.delete(view);
    try {
      view.unbind?.();
    } finally {
      const { sprite } = view;
      // MZ refreshes the sprite when its current bitmap finishes loading, even after destruction.
      if (sprite.bitmap && !sprite.bitmap.isReady()) {
        sprite.bitmap = ImageManager.loadPicture('');
      }
      sprite.destroy();
    }
  }

  unmount(): void {
    const tree = this.#tree;
    this.#tree = undefined;
    try {
      this.#release(this.#bindings);
    } finally {
      tree?.promptLayer.destroy();
    }
  }
}
