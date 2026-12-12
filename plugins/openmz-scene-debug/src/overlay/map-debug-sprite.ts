import { drawBoundaries, drawInvisibleEvents, drawRegions } from '../inspect/map-cell.ts';

export interface DebugOverlayLayers {
  passage: boolean;
  regions: boolean;
  events: boolean;
}

export class Sprite_MapDebug extends Sprite {
  readonly #regions = new PIXI.Graphics();
  readonly #boundaries = new PIXI.Graphics();
  readonly #invisibleEvents = new PIXI.Graphics();
  readonly #cursor = new PIXI.Graphics();
  #cursorWidth = 0;
  #cursorHeight = 0;
  #viewport = '';
  #layerKey = '';
  #redrawAt = 0;

  constructor() {
    super();
    this.eventMode = 'none';
    this.addChild(this.#regions, this.#boundaries, this.#invisibleEvents, this.#cursor);
  }

  updatePassage(origin: Point, layers: DebugOverlayLayers): void {
    const tileWidth = $gameMap.tileWidth();
    const tileHeight = $gameMap.tileHeight();
    const originX = Math.ceil(origin.x);
    const originY = Math.ceil(origin.y);
    const start = this.toLocal({ x: 0, y: 0 });
    const end = this.toLocal({ x: Graphics.width, y: Graphics.height });
    const left = Math.floor((start.x + originX) / tileWidth);
    const top = Math.floor((start.y + originY) / tileHeight);
    const columns = Math.ceil((end.x + originX) / tileWidth) - left;
    const rows = Math.ceil((end.y + originY) / tileHeight) - top;
    const viewport = `${left},${top},${columns},${rows},${tileWidth},${tileHeight}`;
    const layerKey = `${layers.passage ? 1 : 0}${layers.regions ? 1 : 0}${layers.events ? 1 : 0}`;
    this.#regions.visible = layers.regions;
    this.#boundaries.visible = layers.passage;
    this.#invisibleEvents.visible = layers.events;
    // Tile events can change passage without moving the camera.
    if (this.#viewport !== viewport || this.#layerKey !== layerKey || Graphics.frameCount >= this.#redrawAt) {
      if (layers.regions) {
        drawRegions(this.#regions, left, top, columns, rows);
      }
      if (layers.passage) {
        drawBoundaries(this.#boundaries, left, top, columns, rows);
      }
      if (layers.events) {
        drawInvisibleEvents(this.#invisibleEvents, left, top, columns, rows);
      }
      this.#viewport = viewport;
      this.#layerKey = layerKey;
      this.#redrawAt = Graphics.frameCount + 12;
    }
    const posX = left * tileWidth - originX;
    const posY = top * tileHeight - originY;
    this.#regions.position.set(posX, posY);
    this.#boundaries.position.set(posX, posY);
    this.#invisibleEvents.position.set(posX, posY);
  }

  updateCursor(origin: Point, x: number, y: number, valid: boolean): void {
    this.#cursor.visible = valid;
    if (!valid) {
      return;
    }
    const tileWidth = $gameMap.tileWidth();
    const tileHeight = $gameMap.tileHeight();
    const originX = Math.ceil(origin.x);
    const originY = Math.ceil(origin.y);
    const cursorX = Math.round(($gameMap.displayX() + $gameMap.adjustX(x)) * tileWidth) - originX;
    const cursorY = Math.round(($gameMap.displayY() + $gameMap.adjustY(y)) * tileHeight) - originY;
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
}
