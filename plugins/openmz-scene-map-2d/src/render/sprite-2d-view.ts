import type { Sprite2D } from '@openmz/plugin-scene-core';
import type { MapSpriteView } from './renderer.ts';

type Texture = InstanceType<typeof PIXI.Texture>;

class MapSpriteView2D {
  readonly #node: Sprite2D;
  readonly #sprite: Sprite;
  readonly #display = new PIXI.Sprite(PIXI.Texture.EMPTY);
  readonly #disconnect: () => void;
  #revision = 0;
  #baseTexture?: Texture;
  #ownedFrameTexture?: Texture;
  #atlasTextures?: Map<string, Texture>;
  #atlasFrames?: Array<Texture>;

  constructor(node: Sprite2D, sprite: Sprite) {
    this.#node = node;
    this.#sprite = sprite;
    sprite.addChild(this.#display);
    this.loadSource();
    this.updateDisplay();
    this.#disconnect = node.propertyChanged.connect((property) => this.onPropertyChanged(property));
  }

  releaseOwnedFrame(): void {
    this.#ownedFrameTexture?.destroy(false);
    this.#ownedFrameTexture = undefined;
  }

  clearTexture(): void {
    this.#display.texture = PIXI.Texture.EMPTY;
    this.#display.anchor.set(0.5, 1);
    this.releaseOwnedFrame();
  }

  syncGridFrame(): void {
    if (!this.#baseTexture) {
      this.clearTexture();
      return;
    }
    const { columns, rows, frame, gridFrameCount, region } = this.#node;
    if (columns === 1 && rows === 1 && !region) {
      this.#display.texture = this.#baseTexture;
      this.#display.anchor.set(0.5, 1);
      this.releaseOwnedFrame();
      return;
    }
    const rectX = region?.x ?? 0;
    const rectY = region?.y ?? 0;
    const rectWidth = region?.width ?? this.#baseTexture.width;
    const rectHeight = region?.height ?? this.#baseTexture.height;
    const width = Math.floor(rectWidth / columns);
    const height = Math.floor(rectHeight / rows);
    if (width <= 0 || height <= 0) {
      this.clearTexture();
      return;
    }
    const index = typeof frame === 'number' ? Math.min(frame, gridFrameCount - 1) : 0;
    const originX = (this.#baseTexture.frame?.x ?? 0) + rectX;
    const originY = (this.#baseTexture.frame?.y ?? 0) + rectY;
    const x = originX + (index % columns) * width;
    const y = originY + Math.floor(index / columns) * height;
    const nextTexture = new PIXI.Texture({
      source: this.#baseTexture.source,
      frame: new PIXI.Rectangle(x, y, width, height),
    });
    this.#display.texture = nextTexture;
    this.#display.anchor.set(0.5, 1);
    this.releaseOwnedFrame();
    this.#ownedFrameTexture = nextTexture;
  }

  syncAtlasFrame(): void {
    if (!this.#atlasTextures || !this.#atlasFrames) {
      this.clearTexture();
      return;
    }
    const { frame } = this.#node;
    const texture =
      typeof frame === 'string'
        ? this.#atlasTextures.get(frame)
        : this.#atlasFrames[Math.min(frame, this.#atlasFrames.length - 1)];
    this.#display.texture = texture ?? PIXI.Texture.EMPTY;
    this.#display.anchor.set(texture?.defaultAnchor?.x ?? 0.5, texture?.defaultAnchor?.y ?? 1);
    this.releaseOwnedFrame();
  }

  loadSource(): void {
    const revision = ++this.#revision;
    const { texture, atlas } = this.#node;
    this.#baseTexture = undefined;
    this.#atlasTextures = undefined;
    this.#atlasFrames = undefined;
    if (atlas) {
      const cachedSheet = ResourceManager.getAtlas(atlas);
      if (cachedSheet) {
        this.#atlasTextures = new Map(Object.entries(cachedSheet.textures));
        this.#atlasFrames = [...this.#atlasTextures.values()];
        this.updateFrame();
        return;
      }
      this.clearTexture();
      void this.updateSource(revision, atlas, '');
      return;
    }
    if (texture) {
      const cachedTexture = ResourceManager.getTexture(texture);
      if (cachedTexture) {
        this.#baseTexture = cachedTexture;
        this.updateFrame();
        return;
      }
      this.clearTexture();
      void this.updateSource(revision, '', texture);
      return;
    }
    this.clearTexture();
  }

  async updateSource(revision: number, atlas: string, texture: string): Promise<void> {
    try {
      if (atlas) {
        const sheet = await ResourceManager.loadAtlas(atlas);
        if (revision !== this.#revision) {
          return;
        }
        this.#atlasTextures = new Map(Object.entries(sheet.textures));
        this.#atlasFrames = [...this.#atlasTextures.values()];
      } else if (texture) {
        const source = await ResourceManager.loadTexture(texture);
        if (revision !== this.#revision) {
          return;
        }
        this.#baseTexture = source;
      }
      this.updateFrame();
    } catch (error) {
      if (revision === this.#revision && !(error instanceof DOMException && error.name === 'AbortError')) {
        SceneManager.catchException(error);
      }
    }
  }

  updateFrame(): void {
    if (this.#node.atlas) {
      this.syncAtlasFrame();
    } else {
      this.syncGridFrame();
    }
  }

  updateDisplay(): void {
    const { opacity, scaleX, scaleY, rotation } = this.#node;
    this.#sprite.opacity = opacity;
    this.#sprite.scale.set(scaleX, scaleY);
    this.#sprite.rotation = rotation;
  }

  onPropertyChanged(property: string): void {
    if (property === 'atlas' || (property === 'texture' && !this.#node.atlas)) {
      this.loadSource();
    } else if (
      property === 'frame' ||
      (!this.#node.atlas && (property === 'columns' || property === 'rows' || property === 'region'))
    ) {
      this.updateFrame();
    } else if (property === 'opacity' || property === 'scaleX' || property === 'scaleY' || property === 'rotation') {
      this.updateDisplay();
    }
  }

  destroy(): void {
    this.#revision++;
    this.#disconnect();
    this.releaseOwnedFrame();
    this.#display.destroy();
  }
}

export function bindMapSprite(node: Sprite2D, { sprite }: MapSpriteView): () => void {
  const view = new MapSpriteView2D(node, sprite);
  return () => view.destroy();
}
