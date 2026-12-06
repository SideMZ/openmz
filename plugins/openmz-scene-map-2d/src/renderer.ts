import { SceneTree2D } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node, Node2D, ResolvedRenderLayer } from '@openmz/plugin-scene-core';

const channel = 'openmz-scene-map/2d';
const CAMERA_SNAP_EPSILON = 1e-9;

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

type MountedTree = { root: Node; promptLayer: MapSpriteView['promptLayer']; nodes: SceneTree2D<Sprite_MapNode> };

export class MapRenderer {
  readonly #scene: Game_SceneCore;
  readonly #tilemap: PIXI.Container;
  readonly #base: PIXI.Container;
  readonly #map: Game_Map;
  readonly #sprites = new WeakMap<Node2D, Sprite_MapNode>();
  #camera = { x: 0, y: 0, pixelX: 0, pixelY: 0, width: 0, height: 0, screenWidth: 0, screenHeight: 0 };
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
    const promptLayer = new PIXI.RenderLayer();
    this.#base.addChildAt(promptLayer, this.#base.getChildIndex(this.#tilemap) + 1);
    const nodes = new SceneTree2D<Sprite_MapNode>({
      bind: (node) => this.#bind(node, promptLayer),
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
    return { root, promptLayer, nodes };
  }

  #bind(node: Node2D, promptLayer: MapSpriteView['promptLayer']): Sprite_MapNode | undefined {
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
    const pixelX = Math.ceil(x * width - CAMERA_SNAP_EPSILON) + 0;
    const pixelY = Math.ceil(y * height - CAMERA_SNAP_EPSILON) + 0;
    this.#camera = { x, y, pixelX, pixelY, width, height, screenWidth, screenHeight };
    return true;
  }

  #project(x: number, y: number, sortWorldY: number | undefined, sprite: Sprite_MapNode): void {
    // Quantize the camera once per frame (matching Game_CharacterBase.screenX/screenY between pixels)
    // so adjacent sprites at different anchors never split by 1px due to floating-point rounding.
    const { x: displayX, y: displayY, pixelX, pixelY, width, height } = this.#camera;
    sprite.x = this.#projectAxis(x, width, displayX, pixelX, this.#map.adjustX(x / width));
    sprite.y = this.#projectAxis(y, height, displayY, pixelY, this.#map.adjustY(y / height));
    sprite._sceneSortY =
      sortWorldY === undefined
        ? 0
        : this.#projectAxis(sortWorldY, height, displayY, pixelY, this.#map.adjustY(sortWorldY / height));
  }

  #projectAxis(coord: number, tileSize: number, display: number, cameraPixel: number, adjustedTile: number): number {
    const wrapTiles = Math.round(adjustedTile - (coord / tileSize - display));
    return Math.floor(coord) + wrapTiles * tileSize - cameraPixel;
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
