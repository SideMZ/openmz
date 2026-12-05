import { SceneTree2D } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node, Node2D } from '@openmz/plugin-scene-core';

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

type MountedTree = { root: Node; promptLayer: MapSpriteView['promptLayer']; nodes: SceneTree2D<Sprite_MapNode> };

export class MapRenderer {
  readonly #scene: Game_SceneCore;
  readonly #tilemap: PIXI.Container;
  readonly #base: PIXI.Container;
  readonly #map: Game_Map;
  readonly #sprites = new WeakMap<Node2D, Sprite_MapNode>();
  #camera = { x: 0, y: 0, width: 0, height: 0, screenWidth: 0, screenHeight: 0 };
  #tree?: MountedTree;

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
        this.#tree = this.#mount(root);
      }
    }
    if (!this.#tree) {
      return;
    }
    try {
      const cameraMoved = this.#updateCamera();
      this.#tree.nodes.sync(this.#tree.root, cameraMoved);
    } catch (error) {
      this.unmount();
      throw error;
    }
  }

  getNodeSprite(node: Node2D): Sprite | undefined {
    return this.#sprites.get(node);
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

  #mount(root: Node): MountedTree {
    const promptLayer = new PIXI.RenderLayer();
    this.#base.addChildAt(promptLayer, this.#base.getChildIndex(this.#tilemap) + 1);
    const nodes = new SceneTree2D<Sprite_MapNode>({
      bind: (node) => this.#bind(node, promptLayer),
      release: (sprite) => this.#release(sprite),
      update: (sprite, transform, changed) => {
        if (changed) {
          sprite.visible = transform.worldVisible;
        }
        this.#project(transform.worldX, transform.worldY, sprite);
      },
    });
    return { root, promptLayer, nodes };
  }

  #bind(node: Node2D, promptLayer: MapSpriteView['promptLayer']): Sprite_MapNode | undefined {
    const bindView = this.#scene.resolveNodeView(node, channel);
    if (!bindView) {
      return undefined;
    }
    const sprite = new Sprite_MapNode(node);
    try {
      this.#project(node.worldX, node.worldY, sprite);
      sprite.visible = node.worldVisible;
      this.#tilemap.addChild(sprite);
      this.#sprites.set(node, sprite);
      sprite.bindView(bindView, promptLayer);
      return sprite;
    } catch (error) {
      this.#release(sprite);
      throw error;
    }
  }

  #release(sprite: Sprite_MapNode): void {
    this.#sprites.delete(sprite.node);
    sprite.destroy();
  }

  #updateCamera(): boolean {
    const width = this.#map.tileWidth();
    const height = this.#map.tileHeight();
    const x = this.#map.displayX();
    const y = this.#map.displayY();
    const { width: screenWidth, height: screenHeight } = Graphics;
    const camera = this.#camera;
    if (
      camera.x === x &&
      camera.y === y &&
      camera.width === width &&
      camera.height === height &&
      camera.screenWidth === screenWidth &&
      camera.screenHeight === screenHeight
    ) {
      return false;
    }
    this.#camera = { x, y, width, height, screenWidth, screenHeight };
    return true;
  }

  #project(x: number, y: number, sprite: Sprite): void {
    // Match Game_CharacterBase.screenX/screenY when the camera is between pixels.
    const { width, height } = this.#camera;
    sprite.x = Math.floor(this.#map.adjustX(x / width) * width);
    sprite.y = Math.floor(this.#map.adjustY(y / height) * height);
  }

  unmount(): void {
    const tree = this.#tree;
    this.#tree = undefined;
    try {
      tree?.nodes.clear();
    } finally {
      tree?.promptLayer.destroy();
    }
  }
}
