import type { Node } from '@openmz/plugin-scene-core';
import type { ReadonlyMapCamera2D } from '@openmz/plugin-scene-map-2d';
import { drawBoundaries, drawInvisibleEvents, drawRegions } from '../inspect/map-cell.ts';
import { isSpatialNode } from '../inspect/node.ts';
import { snapCameraPixel } from '../runtime-globals.ts';
import { CollisionOverlay } from './collision-overlay.ts';
import { NodeDebugOverlayHost } from './node-debug-overlay.ts';
import { createNodeOutline } from './node-outline.ts';

const ANCHOR_CROSSHAIR_RADIUS = 8;

export interface DebugOverlayLayers {
  passage: boolean;
  regions: boolean;
  events: boolean;
  collision: boolean;
  tileCollision: boolean;
  views: boolean;
}

export class Sprite_MapDebug extends Sprite {
  readonly #regions = new PIXI.Graphics();
  readonly #boundaries = new PIXI.Graphics();
  readonly #invisibleEvents = new PIXI.Graphics();
  readonly #collision = new CollisionOverlay();
  readonly #nodeOverlays = new NodeDebugOverlayHost();
  readonly #anchorReticle = new PIXI.Graphics();
  readonly #cursor = new PIXI.Graphics();
  #cursorWidth = 0;
  #cursorHeight = 0;
  #viewport = '';
  #layerKey = '';
  #redrawAt = 0;
  #outline?: ReturnType<typeof createNodeOutline>;
  #outlinedSprite?: Sprite;

  constructor() {
    super();
    this.eventMode = 'none';
    this.addChild(
      this.#regions,
      this.#boundaries,
      this.#invisibleEvents,
      this.#collision.container,
      this.#nodeOverlays.container,
      this.#anchorReticle,
      this.#cursor,
    );
  }

  updatePassage(origin: Point, layers: DebugOverlayLayers, camera?: ReadonlyMapCamera2D): void {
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

  updateSceneOverlays(
    root: Node | undefined,
    camera: ReadonlyMapCamera2D | undefined,
    selectedNode: Node | undefined,
    outlinedSprite: Sprite | undefined,
    layers: DebugOverlayLayers,
  ): void {
    this.setOutlinedSprite(outlinedSprite);
    const showAnyCollision = layers.collision || layers.tileCollision;
    const highlightedCollider = showAnyCollision
      ? this.#collision.update(camera, selectedNode, {
          showSceneColliders: layers.collision,
          showTileCollisions: layers.tileCollision,
        })
      : false;
    if (!showAnyCollision) {
      this.#collision.container.visible = false;
    }
    if (layers.views) {
      this.#nodeOverlays.update(root, camera);
    } else {
      this.#nodeOverlays.container.visible = false;
    }
    const dimPassage = Boolean(selectedNode) || (showAnyCollision && Boolean(globalThis.$gameMapCollision && camera));
    this.#boundaries.alpha = dimPassage ? 0.25 : 1;
    this.#updateAnchorReticle(camera, selectedNode, Boolean(outlinedSprite) || highlightedCollider);
  }

  #updateAnchorReticle(
    camera: ReadonlyMapCamera2D | undefined,
    selectedNode: Node | undefined,
    alreadyHighlighted: boolean,
  ): void {
    this.#anchorReticle.clear();
    if (alreadyHighlighted || !camera || !selectedNode || !isSpatialNode(selectedNode)) {
      this.#anchorReticle.visible = false;
      return;
    }
    const { worldX, worldY } = selectedNode;
    let drawn = false;
    camera.forEachProjectedCircle(worldX, worldY, ANCHOR_CROSSHAIR_RADIUS + 4, (sx, sy) => {
      drawn = true;
      this.#anchorReticle
        .moveTo(sx - ANCHOR_CROSSHAIR_RADIUS, sy)
        .lineTo(sx + ANCHOR_CROSSHAIR_RADIUS, sy)
        .moveTo(sx, sy - ANCHOR_CROSSHAIR_RADIUS)
        .lineTo(sx, sy + ANCHOR_CROSSHAIR_RADIUS)
        .circle(sx, sy, 3);
    });
    this.#anchorReticle.visible = drawn;
    if (drawn) {
      this.#anchorReticle.stroke({ color: 0xff_f0_66, width: 2, alpha: 0.95 });
    }
  }

  updateCursor(origin: Point, x: number, y: number, valid: boolean, camera?: ReadonlyMapCamera2D): void {
    this.#cursor.visible = valid;
    if (!valid) {
      return;
    }
    const tileWidth = camera?.tileWidth ?? $gameMap.tileWidth();
    const tileHeight = camera?.tileHeight ?? $gameMap.tileHeight();
    const originX = camera?.pixelX ?? snapCameraPixel(origin.x);
    const originY = camera?.pixelY ?? snapCameraPixel(origin.y);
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
    this.#nodeOverlays.destroy();
    this.#collision.container.destroy({ children: true, context: true });
    super.destroy();
  }
}
