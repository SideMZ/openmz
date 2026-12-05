import type { MapSpriteView } from '@openmz/plugin-scene-map-2d';
import type { Sprite2D } from '../sprite-2d.ts';

type Texture = InstanceType<typeof PIXI.Texture>;

export function bindMapSprite(node: Sprite2D, { sprite }: MapSpriteView): () => void {
  const display = new PIXI.Sprite(PIXI.Texture.EMPTY);
  display.anchor.set(0.5, 1);
  sprite.addChild(display);

  let revision = 0;
  let baseTexture: Texture | undefined;
  let ownedFrameTexture: Texture | undefined;
  let atlasTextures: Map<string, Texture> | undefined;
  let atlasFrames: Array<Texture> | undefined;

  function releaseOwnedFrame(): void {
    ownedFrameTexture?.destroy(false);
    ownedFrameTexture = undefined;
  }

  function clearTexture(): void {
    display.texture = PIXI.Texture.EMPTY;
    display.anchor.set(0.5, 1);
    releaseOwnedFrame();
  }

  function syncGridFrame(): void {
    if (!baseTexture) {
      clearTexture();
      return;
    }
    const { columns, rows, frame, gridFrameCount, region } = node;
    if (columns === 1 && rows === 1 && !region) {
      display.texture = baseTexture;
      display.anchor.set(0.5, 1);
      releaseOwnedFrame();
      return;
    }
    const rectX = region?.x ?? 0;
    const rectY = region?.y ?? 0;
    const rectWidth = region?.width ?? baseTexture.width;
    const rectHeight = region?.height ?? baseTexture.height;
    const width = Math.floor(rectWidth / columns);
    const height = Math.floor(rectHeight / rows);
    if (width <= 0 || height <= 0) {
      clearTexture();
      return;
    }
    const index = typeof frame === 'number' ? Math.min(frame, gridFrameCount - 1) : 0;
    const originX = (baseTexture.frame?.x ?? 0) + rectX;
    const originY = (baseTexture.frame?.y ?? 0) + rectY;
    const x = originX + (index % columns) * width;
    const y = originY + Math.floor(index / columns) * height;
    const nextTexture = new PIXI.Texture({
      source: baseTexture.source,
      frame: new PIXI.Rectangle(x, y, width, height),
    });
    display.texture = nextTexture;
    display.anchor.set(0.5, 1);
    releaseOwnedFrame();
    ownedFrameTexture = nextTexture;
  }

  function syncAtlasFrame(): void {
    if (!atlasTextures || !atlasFrames) {
      clearTexture();
      return;
    }
    const { frame } = node;
    const texture =
      typeof frame === 'string' ? atlasTextures.get(frame) : atlasFrames[Math.min(frame, atlasFrames.length - 1)];
    display.texture = texture ?? PIXI.Texture.EMPTY;
    display.anchor.set(texture?.defaultAnchor?.x ?? 0.5, texture?.defaultAnchor?.y ?? 1);
    releaseOwnedFrame();
  }

  function loadAtlas(): void {
    const current = ++revision;
    const source = node.atlas;
    baseTexture = undefined;
    atlasTextures = undefined;
    atlasFrames = undefined;
    clearTexture();
    void ResourceManager.loadAtlas(source)
      .then((sheet) => {
        if (current !== revision) {
          return;
        }
        atlasTextures = new Map(Object.entries(sheet.textures));
        atlasFrames = [...atlasTextures.values()];
        syncAtlasFrame();
      })
      .catch((error: unknown) => {
        if (current === revision) {
          SceneManager.catchException(error);
        }
      });
  }

  function loadTexture(): void {
    const current = ++revision;
    const source = node.texture;
    baseTexture = undefined;
    atlasTextures = undefined;
    atlasFrames = undefined;
    clearTexture();
    if (!source) {
      return;
    }
    void ResourceManager.loadTexture(source)
      .then((texture) => {
        if (current !== revision) {
          return;
        }
        baseTexture = texture;
        syncGridFrame();
      })
      .catch((error: unknown) => {
        if (current === revision) {
          SceneManager.catchException(error);
        }
      });
  }

  function syncSource(): void {
    if (node.atlas) {
      loadAtlas();
    } else {
      loadTexture();
    }
  }

  function syncDisplay(): void {
    sprite.opacity = node.opacity;
    sprite.scale.set(node.scaleX, node.scaleY);
    sprite.rotation = node.rotation;
  }

  syncSource();
  syncDisplay();
  const disconnect = node.propertyChanged.connect((property) => {
    if (property === 'atlas') {
      syncSource();
    } else if (property === 'texture') {
      if (!node.atlas) {
        loadTexture();
      }
    } else if (property === 'frame' || property === 'columns' || property === 'rows' || property === 'region') {
      if (node.atlas) {
        if (property === 'frame') {
          syncAtlasFrame();
        }
      } else {
        syncGridFrame();
      }
    } else if (property === 'opacity' || property === 'scaleX' || property === 'scaleY' || property === 'rotation') {
      syncDisplay();
    }
  });

  return () => {
    revision++;
    disconnect();
    baseTexture = undefined;
    atlasTextures = undefined;
    atlasFrames = undefined;
    releaseOwnedFrame();
    display.destroy();
  };
}
