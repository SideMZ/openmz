import type { ReadonlyMapCamera2D } from '@openmz/plugin-scene-map-2d';
import { drawBoundaries } from '../inspection';
import { CollisionOverlay } from './collision-overlay';
import { createNodeOutline } from './node-outline';

const CAMERA_SNAP_EPSILON = 1e-9;

export function snapCameraPixel(origin: number): number {
  return Math.ceil(origin - CAMERA_SNAP_EPSILON) + 0;
}

export class Sprite_MapDebug extends Sprite {
  readonly #boundaries = new PIXI.Graphics();
  readonly #collision = new CollisionOverlay();
  readonly #cursor = new PIXI.Graphics();
  #cursorWidth = 0;
  #cursorHeight = 0;
  #viewport = '';
  #redrawAt = 0;
  #outline?: ReturnType<typeof createNodeOutline>;
  #outlinedSprite?: Sprite;

  constructor() {
    super();
    this.eventMode = 'none';
    this.addChild(this.#boundaries, this.#collision.container, this.#cursor);
  }

  updatePassage(origin: Point, camera?: ReadonlyMapCamera2D): void {
    const tileWidth = camera?.tileWidth ?? $gameMap.tileWidth();
    const tileHeight = camera?.tileHeight ?? $gameMap.tileHeight();
    const originX = camera?.pixelX ?? snapCameraPixel(origin.x);
    const originY = camera?.pixelY ?? snapCameraPixel(origin.y);
    const start = this.toLocal({ x: 0, y: 0 });
    const end = this.toLocal({ x: Graphics.width, y: Graphics.height });
    const left = Math.floor((start.x + originX) / tileWidth);
    const top = Math.floor((start.y + originY) / tileHeight);
    const columns = Math.ceil((end.x + originX) / tileWidth) - left;
    const rows = Math.ceil((end.y + originY) / tileHeight) - top;
    const viewport = `${left},${top},${columns},${rows},${tileWidth},${tileHeight}`;
    // Tile events can change passage without moving the camera.
    if (this.#viewport !== viewport || Graphics.frameCount >= this.#redrawAt) {
      drawBoundaries(this.#boundaries, left, top, columns, rows);
      this.#viewport = viewport;
      this.#redrawAt = Graphics.frameCount + 12;
    }
    this.#boundaries.position.set(left * tileWidth - originX, top * tileHeight - originY);
    this.#collision.update(camera);
  }

  updateCursor(origin: Point, x: number, y: number, valid: boolean): void {
    this.#cursor.visible = valid;
    if (!valid) {
      return;
    }
    const tileWidth = $gameMap.tileWidth();
    const tileHeight = $gameMap.tileHeight();
    const cursorX = Math.round(($gameMap.displayX() + $gameMap.adjustX(x)) * tileWidth) - snapCameraPixel(origin.x);
    const cursorY = Math.round(($gameMap.displayY() + $gameMap.adjustY(y)) * tileHeight) - snapCameraPixel(origin.y);
    this.#cursor.position.set(cursorX, cursorY);
    if (this.#cursorWidth !== tileWidth || this.#cursorHeight !== tileHeight) {
      this.#cursorWidth = tileWidth;
      this.#cursorHeight = tileHeight;
      this.#cursor
        .clear()
        .rect(2, 2, tileWidth - 4, tileHeight - 4)
        .fill('rgba(99, 229, 237, 0.16)')
        .stroke({ color: 0x84_f4_ff, width: 2 });
    }
  }

  setOutlinedSprite(sprite: Sprite | undefined): void {
    if (sprite === this.#outlinedSprite) {
      return;
    }
    const previous = this.#outlinedSprite;
    if (previous && !previous.destroyed) {
      previous.filters = previous.filters?.filter((filter) => filter !== this.#outline);
    }
    this.#outlinedSprite = sprite;
    if (sprite) {
      this.#outline ??= createNodeOutline();
      sprite.filters = [...(sprite.filters ?? []), this.#outline];
    }
  }

  override destroy(): void {
    this.setOutlinedSprite(undefined);
    this.#outline?.destroy();
    this.#collision.container.destroy({ children: true, context: true });
    super.destroy();
  }
}
