import type { MapSpriteView } from '@openmz/plugin-scene-map-2d';
import type { Sprite2D } from './sprite-2d.ts';

export function bindMapSprite(node: Sprite2D, { sprite }: MapSpriteView): () => void {
  let activeBitmap: Bitmap | undefined;

  function syncFrame(bitmap: Bitmap): void {
    const { frame } = node;
    if (frame) {
      sprite.setFrame(frame.x, frame.y, frame.width, frame.height);
    } else {
      sprite.setFrame(0, 0, bitmap.width, bitmap.height);
    }
  }

  function syncPicture(): void {
    const bitmap = ImageManager.loadPicture(node.picture);
    activeBitmap = bitmap;
    sprite.bitmap = bitmap;
    bitmap.addLoadListener((loaded) => {
      if (loaded === activeBitmap) {
        syncFrame(loaded);
      }
    });
  }

  function syncDisplay(): void {
    sprite.visible = node.visible;
    sprite.opacity = node.opacity;
    sprite.scale.set(node.scaleX, node.scaleY);
    sprite.rotation = node.rotation;
  }

  syncPicture();
  syncDisplay();
  const disconnect = node.appearanceChanged.connect((property) => {
    if (property === 'picture') {
      syncPicture();
    } else if (property === 'frame') {
      if (activeBitmap?.isReady()) {
        syncFrame(activeBitmap);
      }
    } else {
      syncDisplay();
    }
  });
  return () => {
    activeBitmap = undefined;
    disconnect();
  };
}
