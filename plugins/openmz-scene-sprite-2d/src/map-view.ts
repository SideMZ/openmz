import type { MapSpriteView } from '@openmz/plugin-scene-map-2d';
import { createAtlasView } from './atlas-view.ts';
import type { Sprite2D } from './sprite-2d.ts';

export function bindMapSprite(node: Sprite2D, { sprite }: MapSpriteView): () => void {
  let activeBitmap: Bitmap | undefined;
  let atlasView: ReturnType<typeof createAtlasView> | undefined;

  function syncGridFrame(bitmap: Bitmap): void {
    const { columns, rows, frame, frameCount, region } = node;
    const width = Math.floor((region?.width ?? bitmap.width) / columns);
    const height = Math.floor((region?.height ?? bitmap.height) / rows);
    const index = typeof frame === 'number' ? Math.min(frame, frameCount - 1) : 0;
    const x = (region?.x ?? 0) + (index % columns) * width;
    const y = (region?.y ?? 0) + Math.floor(index / columns) * height;
    sprite.setFrame(x, y, width, height);
  }

  function syncPicture(): void {
    const bitmap = ImageManager.loadPicture(node.picture);
    activeBitmap = bitmap;
    sprite.bitmap = bitmap;
    bitmap.addLoadListener((loaded) => {
      if (loaded === activeBitmap) {
        syncGridFrame(loaded);
      }
    });
  }

  function syncSource(): void {
    if (node.atlas) {
      activeBitmap = undefined;
      sprite.bitmap = ImageManager.loadPicture('');
      atlasView ??= createAtlasView(node, sprite);
      atlasView.load();
    } else {
      atlasView?.destroy();
      atlasView = undefined;
      syncPicture();
    }
  }

  function syncDisplay(): void {
    sprite.visible = node.visible;
    sprite.opacity = node.opacity;
    sprite.scale.set(node.scaleX, node.scaleY);
    sprite.rotation = node.rotation;
  }

  syncSource();
  syncDisplay();
  const disconnect = node.appearanceChanged.connect((property) => {
    if (property === 'atlas') {
      syncSource();
    } else if (property === 'picture') {
      if (!atlasView) {
        syncPicture();
      }
    } else if (property === 'frame' || property === 'columns' || property === 'rows' || property === 'region') {
      if (activeBitmap?.isReady()) {
        syncGridFrame(activeBitmap);
      }
      if (property === 'frame') {
        atlasView?.syncFrame();
      }
    } else {
      syncDisplay();
    }
  });
  return () => {
    disconnect();
    activeBitmap = undefined;
    atlasView?.destroy();
  };
}
