import type { Node2D } from '@openmz/plugin-scene-core';
// Load the optional map plugin's Spriteset_Map declarations at type-check time.
import type {} from '@openmz/plugin-scene-map-2d';
import { CollisionOverlay } from './collision-overlay';
import { DebugWindow, windowMargin } from './debug-window';
import { drawBoundaries, inspectCell, inspectNode } from './inspection';
import { createNodeOutline } from './node-outline';

class MapDebugView {
  readonly #scene: Scene_Map;
  readonly #boundaries = new PIXI.Graphics();
  readonly #collision = new CollisionOverlay();
  readonly #cursor = new PIXI.Graphics({ eventMode: 'none' });
  #cursorWidth = 0;
  #cursorHeight = 0;
  readonly #mapWindow: DebugWindow;
  #nodeWindow?: DebugWindow;
  #outline?: ReturnType<typeof createNodeOutline>;
  #outlinedSprite?: Sprite;
  #hoveredCell?: { x: number; y: number };
  #pinnedCell?: { x: number; y: number };
  #selected?: Node2D;
  #viewport = '';
  #redrawAt = 0;

  constructor(scene: Scene_Map, key: string) {
    this.#scene = scene;
    document.addEventListener('pointermove', this.#track);
    document.addEventListener('pointerleave', this.#leave);
    const base = scene._spriteset._baseSprite;
    base.addChild(this.#boundaries, this.#collision.container, this.#cursor);
    this.#mapWindow = new DebugWindow(`地图调试  ·  ${key}`);
    scene.addWindow(this.#mapWindow);
  }

  #cellAt(canvasX: number, canvasY: number) {
    const { _baseSprite, _tilemap } = this.#scene._spriteset;
    const local = _baseSprite.toLocal({ x: canvasX, y: canvasY });
    return {
      x: $gameMap.roundX(Math.floor((local.x + Math.ceil(_tilemap.origin.x)) / $gameMap.tileWidth())),
      y: $gameMap.roundY(Math.floor((local.y + Math.ceil(_tilemap.origin.y)) / $gameMap.tileHeight())),
    };
  }

  #track = (event: PointerEvent): void => {
    const x = Graphics.pageToCanvasX(event.pageX);
    const y = Graphics.pageToCanvasY(event.pageY);
    this.#hoveredCell = Graphics.isInsideCanvas(x, y) ? this.#cellAt(x, y) : undefined;
  };

  #leave = (): void => {
    this.#hoveredCell = undefined;
  };

  update(): void {
    const spriteset = this.#scene._spriteset;
    const base = spriteset._baseSprite;
    const w = $gameMap.tileWidth();
    const h = $gameMap.tileHeight();
    const ox = Math.ceil(spriteset._tilemap.origin.x);
    const oy = Math.ceil(spriteset._tilemap.origin.y);
    const start = base.toLocal({ x: 0, y: 0 });
    const end = base.toLocal({ x: Graphics.width, y: Graphics.height });
    const left = Math.floor((start.x + ox) / w);
    const top = Math.floor((start.y + oy) / h);
    const columns = Math.ceil((end.x + ox) / w) - left;
    const rows = Math.ceil((end.y + oy) / h) - top;
    const viewport = `${left},${top},${columns},${rows},${w},${h}`;
    // Tile events can change passage without moving the camera.
    if (this.#viewport !== viewport || Graphics.frameCount >= this.#redrawAt) {
      drawBoundaries(this.#boundaries, left, top, columns, rows);
      this.#viewport = viewport;
      this.#redrawAt = Graphics.frameCount + 12;
    }
    this.#boundaries.position.set(left * w - ox, top * h - oy);
    this.#collision.update(w, h);

    if (
      TouchInput.isTriggered() &&
      !this.#scene.isAnyButtonPressed() &&
      !this.#mapWindow.containsTouch() &&
      !this.#nodeWindow?.containsTouch()
    ) {
      const cell = this.#cellAt(TouchInput.x, TouchInput.y);
      this.#hoveredCell = cell;
      this.#selected = spriteset.pickSceneNode?.(TouchInput.x, TouchInput.y);
      if (!this.#selected) {
        const alreadyPinned = this.#pinnedCell?.x === cell.x && this.#pinnedCell.y === cell.y;
        this.#pinnedCell = alreadyPinned || !$gameMap.isValid(cell.x, cell.y) ? undefined : cell;
      }
    }
    const sprite = this.#selected && spriteset.getSceneNodeSprite?.(this.#selected);
    this.#setOutline(sprite);
    if (!sprite) {
      this.#selected = undefined;
    }
    const { x, y } = this.#pinnedCell ?? this.#hoveredCell ?? $gamePlayer;
    const valid = $gameMap.isValid(x, y);
    this.#cursor.visible = valid;
    if (valid) {
      const px = Math.round(($gameMap.displayX() + $gameMap.adjustX(x)) * w) - ox;
      const py = Math.round(($gameMap.displayY() + $gameMap.adjustY(y)) * h) - oy;
      this.#cursor.position.set(px, py);
      if (this.#cursorWidth !== w || this.#cursorHeight !== h) {
        this.#cursorWidth = w;
        this.#cursorHeight = h;
        this.#cursor
          .clear()
          .rect(2, 2, w - 4, h - 4)
          .fill('rgba(99, 229, 237, 0.16)')
          .stroke({ color: 0x84_f4_ff, width: 2 });
      }
      const { regionId, terrainTag, details, blockedSides } = inspectCell(x, y);
      this.#mapWindow.refresh(`(${x}, ${y})`, {
        icon: this.#pinnedCell ? 'locked' : 'tile',
        badges: [{ text: `区域 ${regionId}` }, { text: `地形 ${terrainTag}` }],
        details,
        blockedSides,
      });
    } else {
      this.#mapWindow.refresh('地图范围外');
    }
    this.#updateNodeWindow();
  }

  #updateNodeWindow(): void {
    if (this.#selected) {
      if (!this.#nodeWindow) {
        this.#nodeWindow = new DebugWindow('节点属性');
        this.#scene.addWindow(this.#nodeWindow);
      }
      this.#nodeWindow.refresh(inspectNode(this.#selected), {
        badges: [
          { text: '自身', icon: this.#selected.visible ? 'visible' : 'hidden' },
          { text: '继承', icon: this.#selected.worldVisible ? 'visible' : 'hidden' },
        ],
      });
      this.#nodeWindow.show();
    } else {
      this.#nodeWindow?.hide();
    }

    const nodeWindow = this.#nodeWindow?.visible ? this.#nodeWindow : undefined;
    const mapHeight = this.#mapWindow.height;
    const gap = nodeWindow ? windowMargin : 0;
    const height = mapHeight + (nodeWindow?.height ?? 0);
    const scale = Math.min(1, (Graphics.boxHeight - windowMargin * 2 - gap) / height);
    this.#mapWindow.scale.set(scale);
    if (nodeWindow) {
      nodeWindow.y = this.#mapWindow.y + mapHeight * scale + gap;
      nodeWindow.scale.set(scale);
    }
  }

  #setOutline(sprite: Sprite | undefined): void {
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

  destroy(): void {
    document.removeEventListener('pointermove', this.#track);
    document.removeEventListener('pointerleave', this.#leave);
    this.#boundaries.destroy();
    this.#collision.container.destroy({ children: true, context: true });
    this.#cursor.destroy();
    this.#setOutline(undefined);
    this.#outline?.destroy();
    this.#mapWindow.destroy({ children: true });
    this.#nodeWindow?.destroy({ children: true });
  }
}

export function installMapDebug(key: string): void {
  let enabled = false;
  let view: MapDebugView | undefined;
  const toggle = (event: KeyboardEvent) => {
    if (event.code === key && !event.repeat) {
      event.preventDefault();
      enabled = !enabled;
    }
  };
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the scene receiver and earlier plugins.
  const { start, stop, update, isMapTouchOk } = Scene_Map.prototype;
  Scene_Map.prototype.start = function () {
    start.call(this);
    document.addEventListener('keydown', toggle);
  };
  Scene_Map.prototype.stop = function () {
    document.removeEventListener('keydown', toggle);
    view?.destroy();
    view = undefined;
    stop.call(this);
  };
  Scene_Map.prototype.isMapTouchOk = function () {
    return !enabled && isMapTouchOk.call(this);
  };
  Scene_Map.prototype.update = function () {
    update.call(this);
    if (enabled && this.isActive()) {
      view ??= new MapDebugView(this, key);
      view.update();
    } else if (view) {
      view.destroy();
      view = undefined;
    }
  };
}
