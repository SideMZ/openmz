import { SceneTree2D } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node, Node2D, ResolvedRenderLayer } from '@openmz/plugin-scene-core';
import type { MapCameraRect, ReadonlyMapCamera2D } from './camera.ts';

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

interface OrderedTilemapChild {
  z: number;
  y: number;
  spriteId: number;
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

interface Sprite_MapNode extends Sprite {
  readonly node: Node2D;
  readonly _isSceneMapNode: true;
  _sceneZIndex: number;
  _sceneYSort: boolean;
  _sceneSortY: number;
  _sceneTreeOrder: number;
  bindView(bind: (view: MapSpriteView) => () => void, promptLayer: MapSpriteView['promptLayer']): void;
}

let cachedSpriteBase: typeof Sprite | undefined;
let cachedSpriteMapNodeCtor: (new (node: Node2D) => Sprite_MapNode) | undefined;

function getSpriteMapNodeCtor(): new (node: Node2D) => Sprite_MapNode {
  if (cachedSpriteMapNodeCtor && cachedSpriteBase === Sprite) {
    return cachedSpriteMapNodeCtor;
  }
  cachedSpriteBase = Sprite;
  const ctor = class Sprite_MapNodeImpl extends Sprite implements Sprite_MapNode {
    #unbind?: () => void;

    readonly node: Node2D;
    readonly _isSceneMapNode = true as const;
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
  };
  cachedSpriteMapNodeCtor = ctor;
  return ctor;
}

interface CachedLocalBounds {
  readonly texture: unknown;
  readonly sx: number;
  readonly sy: number;
  readonly rotation: number;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

interface SpriteEntry {
  readonly node: Node2D;
  readonly primary: Sprite_MapNode;
  readonly bindView: (view: MapSpriteView) => () => void;
  readonly clones: Array<Sprite_MapNode>;
  worldVisible: boolean;
  z: number;
  zIndex: number;
  ySort: boolean;
  treeOrder: number;
  boundsCache?: CachedLocalBounds;
}

function resolveSpriteWorldBounds(
  worldX: number,
  worldY: number,
  entry: SpriteEntry,
  camera: ReadonlyMapCamera2D,
): MapCameraRect {
  const sprite = entry.primary;
  const sx = sprite.scale?.x ?? 1;
  const sy = sprite.scale?.y ?? 1;
  const rotation = sprite.rotation ?? 0;
  const anchorX = sprite.anchor?.x ?? 0;
  const anchorY = sprite.anchor?.y ?? 0;
  const texture = sprite.texture;
  const canCache = (sprite.children?.length ?? 0) === 0;
  const cached = canCache ? entry.boundsCache : undefined;
  if (
    cached &&
    cached.texture === texture &&
    cached.sx === sx &&
    cached.sy === sy &&
    cached.rotation === rotation &&
    cached.anchorX === anchorX &&
    cached.anchorY === anchorY
  ) {
    return {
      minX: worldX + cached.minX,
      minY: worldY + cached.minY,
      maxX: worldX + cached.maxX,
      maxY: worldY + cached.maxY,
    };
  }
  if (typeof sprite.getLocalBounds === 'function') {
    const local = sprite.getLocalBounds();
    if (
      Number.isFinite(local.minX) &&
      Number.isFinite(local.minY) &&
      Number.isFinite(local.maxX) &&
      Number.isFinite(local.maxY) &&
      local.maxX > local.minX &&
      local.maxY > local.minY
    ) {
      const x1 = local.minX * sx;
      const x2 = local.maxX * sx;
      const y1 = local.minY * sy;
      const y2 = local.maxY * sy;
      const minLocalX = Math.min(x1, x2);
      const maxLocalX = Math.max(x1, x2);
      const minLocalY = Math.min(y1, y2);
      const maxLocalY = Math.max(y1, y2);
      let minX = minLocalX;
      let minY = minLocalY;
      let maxX = maxLocalX;
      let maxY = maxLocalY;
      if (rotation !== 0) {
        const cos = Math.cos(rotation);
        const sin = Math.sin(rotation);
        minX = Infinity;
        minY = Infinity;
        maxX = -Infinity;
        maxY = -Infinity;
        for (const cx of [minLocalX, maxLocalX]) {
          for (const cy of [minLocalY, maxLocalY]) {
            const rx = cx * cos - cy * sin;
            const ry = cx * sin + cy * cos;
            minX = Math.min(minX, rx);
            maxX = Math.max(maxX, rx);
            minY = Math.min(minY, ry);
            maxY = Math.max(maxY, ry);
          }
        }
      }
      if (canCache) {
        entry.boundsCache = { texture, sx, sy, rotation, anchorX, anchorY, minX, minY, maxX, maxY };
      }
      return {
        minX: worldX + minX,
        minY: worldY + minY,
        maxX: worldX + maxX,
        maxY: worldY + maxY,
      };
    }
  }
  const marginX = Math.max(camera.tileWidth, 48);
  const marginY = Math.max(camera.tileHeight, 48);
  return {
    minX: worldX - marginX,
    minY: worldY - marginY,
    maxX: worldX + marginX,
    maxY: worldY + marginY,
  };
}

function applyOrdering(target: Sprite_MapNode, entry: SpriteEntry): void {
  target.visible = entry.worldVisible;
  target.z = entry.z;
  target._sceneZIndex = entry.zIndex;
  target._sceneYSort = entry.ySort;
  target._sceneTreeOrder = entry.treeOrder;
}

type MountedTree = { root: Node; nodes: SceneTree2D<SpriteEntry> };

export class MapRenderer {
  readonly #scene: Game_SceneCore;
  readonly #tilemap: PIXI.Container;
  readonly #promptLayer: MapSpriteView['promptLayer'];
  readonly #camera: ReadonlyMapCamera2D;
  readonly #sprites = new WeakMap<Node2D, Sprite_MapNode>();
  readonly #scratchPositions: Array<{ x: number; y: number }> = [];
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
    const SpriteMapNodeCtor = cachedSpriteMapNodeCtor;
    if (!SpriteMapNodeCtor) {
      return undefined;
    }
    const children = this.#tilemap.children;
    let picked: Sprite_MapNode | undefined;
    for (let i = 0; i < children.length; i++) {
      const sprite = children[i];
      if (
        // oxlint-disable-next-line @nkzw/no-instanceof -- Only renderer-owned sprites represent scene nodes.
        sprite instanceof SpriteMapNodeCtor &&
        sprite.visible &&
        sprite.alpha > 0 &&
        sprite.getBounds().rectangle.contains(x, y)
      ) {
        if (!picked || compareTilemapChildren(sprite, picked) >= 0) {
          picked = sprite;
        }
      }
    }
    return picked?.node;
  }

  #mount(root: Node): MountedTree {
    const nodes = new SceneTree2D<SpriteEntry>({
      bind: (node) => this.#bind(node),
      release: (entry) => this.#release(entry),
      update: (entry, transform, changed) => {
        if (changed) {
          entry.worldVisible = transform.worldVisible;
          entry.z = RENDER_LAYER_Z[transform.worldRenderLayer];
          entry.zIndex = transform.worldZIndex;
          entry.ySort = transform.worldYSort;
          entry.treeOrder = transform.treeOrder;
          applyOrdering(entry.primary, entry);
          for (const clone of entry.clones) {
            applyOrdering(clone, entry);
          }
        }
        this.#project(transform.worldX, transform.worldY, transform.sortWorldY, entry);
      },
    });
    return { root, nodes };
  }

  #bind(node: Node2D): SpriteEntry | undefined {
    const bindView = this.#scene.resolveNodeView(node, channel);
    if (!bindView) {
      return undefined;
    }
    const SpriteMapNodeCtor = getSpriteMapNodeCtor();
    const primary = new SpriteMapNodeCtor(node);
    const entry: SpriteEntry = {
      node,
      primary,
      bindView,
      clones: [],
      worldVisible: node.worldVisible,
      z: RENDER_LAYER_Z[node.worldRenderLayer],
      zIndex: node.worldZIndex,
      ySort: node.worldYSort,
      treeOrder: 0,
    };
    try {
      applyOrdering(primary, entry);
      this.#tilemap.addChild(primary);
      this.#sprites.set(node, primary);
      primary.bindView(bindView, this.#promptLayer);
      this.#project(node.worldX, node.worldY, node.worldYSort ? node.worldY : undefined, entry);
      return entry;
    } catch (error) {
      this.#release(entry);
      throw error;
    }
  }

  #release(entry: SpriteEntry): void {
    this.#sprites.delete(entry.node);
    for (const clone of entry.clones) {
      clone.destroy();
    }
    entry.clones.length = 0;
    entry.primary.destroy();
  }

  #ensureClone(entry: SpriteEntry, index: number): Sprite_MapNode {
    const existing = entry.clones[index];
    if (existing) {
      return existing;
    }
    const SpriteMapNodeCtor = getSpriteMapNodeCtor();
    const clone = new SpriteMapNodeCtor(entry.node);
    applyOrdering(clone, entry);
    this.#tilemap.addChild(clone);
    clone.bindView(entry.bindView, this.#promptLayer);
    entry.clones[index] = clone;
    return clone;
  }

  #hideClones(entry: SpriteEntry, fromIndex = 0): void {
    for (let i = fromIndex; i < entry.clones.length; i++) {
      entry.clones[i].visible = false;
    }
  }

  #project(x: number, y: number, sortWorldY: number | undefined, entry: SpriteEntry): void {
    const { primary } = entry;
    const camera = this.#camera;
    if (!camera.loopHorizontal && !camera.loopVertical) {
      primary.x = camera.projectX(x);
      primary.y = camera.projectY(y);
      primary._sceneSortY = sortWorldY === undefined ? 0 : camera.projectY(sortWorldY);
      this.#hideClones(entry);
      return;
    }

    if (!entry.worldVisible) {
      primary.visible = false;
      this.#hideClones(entry);
      return;
    }

    const positions = this.#scratchPositions;
    positions.length = 0;
    const bounds = resolveSpriteWorldBounds(x, y, entry, camera);
    camera.forEachProjectedBounds(x, y, bounds, (sx, sy) => {
      positions.push({ x: sx, y: sy });
    });

    if (positions.length === 0) {
      primary.x = camera.projectX(x);
      primary.y = camera.projectY(y);
      primary._sceneSortY = sortWorldY === undefined ? 0 : camera.projectY(sortWorldY);
      this.#hideClones(entry);
      return;
    }

    const sortOffsetY = sortWorldY === undefined ? 0 : Math.floor(sortWorldY) - Math.floor(y);
    primary.visible = true;
    primary.x = positions[0].x;
    primary.y = positions[0].y;
    primary._sceneSortY = sortWorldY === undefined ? 0 : positions[0].y + sortOffsetY;

    for (let i = 1; i < positions.length; i++) {
      const clone = this.#ensureClone(entry, i - 1);
      applyOrdering(clone, entry);
      clone.x = positions[i].x;
      clone.y = positions[i].y;
      clone._sceneSortY = sortWorldY === undefined ? 0 : positions[i].y + sortOffsetY;
    }
    this.#hideClones(entry, positions.length - 1);
  }

  unmount(): void {
    const tree = this.#tree;
    this.#tree = undefined;
    tree?.nodes.clear();
  }
}
