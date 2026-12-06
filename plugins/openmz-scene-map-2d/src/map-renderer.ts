import { SceneTree2D } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node, Node2D, ResolvedRenderLayer } from '@openmz/plugin-scene-core';
import type { ReadonlyMapCamera2D } from './map-camera.ts';

const channel = 'openmz-scene-map/2d';

const RENDER_LAYER_Z: Readonly<Record<ResolvedRenderLayer, number>> = Object.freeze({
  below: 1,
  same: 3,
  above: 5,
});

export interface MapSpriteView {
  readonly sprite: Sprite;
  readonly promptLayer: InstanceType<typeof PIXI.RenderLayer>;
}

declare module '@openmz/plugin-scene-core' {
  interface SceneViewMap {
    'openmz-scene-map/2d': MapSpriteView;
  }
}

interface OrderedTilemapChild extends Tilemap.Child {
  _isSceneMapNode?: boolean;
  _sceneZIndex?: number;
  _sceneYSort?: boolean;
  _sceneSortY?: number;
  _sceneTreeOrder?: number;
}

export function compareTilemapChildren(a: OrderedTilemapChild, b: OrderedTilemapChild): number {
  if (a.z !== b.z) {
    return a.z - b.z;
  }
  const azIndex = a._sceneZIndex ?? 0;
  const bzIndex = b._sceneZIndex ?? 0;
  if (azIndex !== bzIndex) {
    return azIndex - bzIndex;
  }
  const aBucket = a._isSceneMapNode ? (a._sceneYSort ? 1 : 0) : 1;
  const bBucket = b._isSceneMapNode ? (b._sceneYSort ? 1 : 0) : 1;
  if (aBucket !== bBucket) {
    return aBucket - bBucket;
  }
  if (aBucket === 1) {
    const ay = a._isSceneMapNode ? (a._sceneSortY ?? a.y) : a.y;
    const by = b._isSceneMapNode ? (b._sceneSortY ?? b.y) : b.y;
    if (ay !== by) {
      return ay - by;
    }
  }
  const aScene = a._isSceneMapNode ? 1 : 0;
  const bScene = b._isSceneMapNode ? 1 : 0;
  if (aScene !== bScene) {
    return aScene - bScene;
  }
  if (aScene === 1) {
    return (a._sceneTreeOrder ?? 0) - (b._sceneTreeOrder ?? 0);
  }
  return a.spriteId - b.spriteId;
}

class Sprite_MapNode extends Sprite {
  #unbind?: () => void;

  readonly node: Node2D;
  readonly _isSceneMapNode = true;
  _sceneZIndex = 0;
  _sceneYSort = false;
  _sceneSortY = 0;
  _sceneTreeOrder = 0;

  constructor(node: Node2D) {
    super();
    this.node = node;
    this.anchor.set(0.5, 1);
    this.z = RENDER_LAYER_Z[node.worldRenderLayer];
    this._sceneZIndex = node.worldZIndex;
    this._sceneYSort = node.worldYSort;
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

type MountedTree = { root: Node; nodes: SceneTree2D<Sprite_MapNode> };

export class MapRenderer {
  readonly #scene: Game_SceneCore;
  readonly #tilemap: PIXI.Container;
  readonly #promptLayer: MapSpriteView['promptLayer'];
  readonly #camera: ReadonlyMapCamera2D;
  readonly #sprites = new WeakMap<Node2D, Sprite_MapNode>();
  #tree?: MountedTree;

  constructor(
    scene: Game_SceneCore,
    tilemap: PIXI.Container,
    promptLayer: MapSpriteView['promptLayer'],
    camera: ReadonlyMapCamera2D,
  ) {
    this.#scene = scene;
    this.#tilemap = tilemap;
    this.#promptLayer = promptLayer;
    this.#camera = camera;
  }

  update(root: Node | undefined, cameraMoved = this.#camera.changed): void {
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
    let picked: Sprite_MapNode | undefined;
    let pickedOrder = -Infinity;
    for (let i = 0; i < children.length; i++) {
      const sprite = children[i];
      if (
        // oxlint-disable-next-line @nkzw/no-instanceof -- Only renderer-owned sprites represent scene nodes.
        sprite instanceof Sprite_MapNode &&
        sprite.visible &&
        sprite.alpha > 0 &&
        sprite.getBounds().rectangle.contains(x, y) &&
        sprite.zIndex >= pickedOrder
      ) {
        picked = sprite;
        pickedOrder = sprite.zIndex;
      }
    }
    return picked?.node;
  }

  #mount(root: Node): MountedTree {
    const nodes = new SceneTree2D<Sprite_MapNode>({
      bind: (node) => this.#bind(node),
      release: (sprite) => this.#release(sprite),
      update: (sprite, transform, changed) => {
        if (changed) {
          sprite.visible = transform.worldVisible;
          sprite.z = RENDER_LAYER_Z[transform.worldRenderLayer];
          sprite._sceneZIndex = transform.worldZIndex;
          sprite._sceneYSort = transform.worldYSort;
          sprite._sceneTreeOrder = transform.treeOrder;
        }
        this.#project(transform.worldX, transform.worldY, transform.sortWorldY, sprite);
      },
    });
    return { root, nodes };
  }

  #bind(node: Node2D): Sprite_MapNode | undefined {
    const bindView = this.#scene.resolveNodeView(node, channel);
    if (!bindView) {
      return undefined;
    }
    const sprite = new Sprite_MapNode(node);
    try {
      this.#project(node.worldX, node.worldY, node.worldYSort ? node.worldY : undefined, sprite);
      sprite.visible = node.worldVisible;
      this.#tilemap.addChild(sprite);
      this.#sprites.set(node, sprite);
      sprite.bindView(bindView, this.#promptLayer);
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

  #project(x: number, y: number, sortWorldY: number | undefined, sprite: Sprite_MapNode): void {
    sprite.x = this.#camera.projectX(x);
    sprite.y = this.#camera.projectY(y);
    sprite._sceneSortY = sortWorldY === undefined ? 0 : this.#camera.projectY(sortWorldY);
  }

  unmount(): void {
    const tree = this.#tree;
    this.#tree = undefined;
    tree?.nodes.clear();
  }
}
