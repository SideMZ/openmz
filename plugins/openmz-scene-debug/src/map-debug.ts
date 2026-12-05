import type { Node2D } from '@openmz/plugin-scene-core';
// Load the optional map plugin's Spriteset_Map declarations at type-check time.
import type {} from '@openmz/plugin-scene-map-2d';
import { createNodeOutline } from './node-outline';
import { drawBoundaries, inspectCell, inspectNode } from './inspection';

class MapDebugView {
  readonly #scene: Scene_Map;
  readonly #boundaries = new PIXI.Graphics();
  readonly #cursor = new PIXI.Graphics();
  readonly #panel = new Window_Base(new Rectangle(8, 8, Math.min(354, Graphics.boxWidth - 16), 72));
  readonly #key: string;
  #content?: string;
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
    base.addChild(this.#boundaries, this.#cursor);
    this.#key = key;
    scene.addWindow(this.#panel);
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

    if (
      TouchInput.isTriggered() &&
      !this.#scene.isAnyButtonPressed() &&
      !this.#panel.getBounds().rectangle.contains(TouchInput.x, TouchInput.y)
    ) {
      const cell = this.#cellAt(TouchInput.x, TouchInput.y);
      this.#hoveredCell = cell;
      this.#selected = spriteset.pickSceneNode?.(TouchInput.x, TouchInput.y);
      const alreadyPinned = this.#pinnedCell?.x === cell.x && this.#pinnedCell.y === cell.y;
      this.#pinnedCell = this.#selected || alreadyPinned || !$gameMap.isValid(cell.x, cell.y) ? undefined : cell;
    }
    const sprite = this.#selected && spriteset.getSceneNodeSprite?.(this.#selected);
    this.#setOutline(sprite);
    this.#cursor.clear();
    if (sprite && this.#selected) {
      this.#refreshWindow(inspectNode(this.#selected));
      return;
    }
    this.#selected = undefined;
    const { x, y } = this.#pinnedCell ?? this.#hoveredCell ?? $gamePlayer;
    const valid = $gameMap.isValid(x, y);
    if (valid) {
      const px = Math.round(($gameMap.displayX() + $gameMap.adjustX(x)) * w) - ox;
      const py = Math.round(($gameMap.displayY() + $gameMap.adjustY(y)) * h) - oy;
      this.#cursor
        .rect(px + 2, py + 2, w - 4, h - 4)
        .fill('rgba(99, 229, 237, 0.16)')
        .stroke({ color: 0x84_f4_ff, width: 2 });
    }

    const cellInfo = valid ? inspectCell(x, y) : '地图范围外';
    const lines = [this.#pinnedCell ? `已锁定 · ${cellInfo}` : cellInfo, '红线 阻断边界   /   斜纹 四面封闭'];
    if (spriteset.pickSceneNode) {
      lines.push('点击地图上的节点查看属性');
    }
    this.#refreshWindow(lines.join('\n'));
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

  #refreshWindow(content: string): void {
    if (this.#content === content) {
      return;
    }
    this.#content = content;
    const panel = this.#panel;
    const fontSize = Math.round($gameSystem.mainFontSize() * 0.75);
    const lineHeight = fontSize + 7;
    panel.contents.fontSize = fontSize;
    const lines: Array<string> = [];
    for (const paragraph of content.split('\n')) {
      let line = '';
      for (const char of paragraph) {
        if (line && panel.textWidth(line + char) > panel.innerWidth) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
      lines.push(line);
    }
    const height = panel.padding * 2 + lineHeight * (1 + lines.length) + 4;
    if (panel.height !== height) {
      panel.height = height;
      panel.createContents();
      panel.scale.set(Math.min(1, (Graphics.boxHeight - 16) / height));
    } else {
      panel.contents.clear();
    }
    panel.contents.fontSize = fontSize;
    panel.changeTextColor(ColorManager.systemColor());
    panel.contents.drawText(`地图调试  ·  ${this.#key}`, 0, 0, panel.innerWidth, lineHeight, 'left');
    panel.resetTextColor();
    lines.forEach((line, index) =>
      panel.contents.drawText(line, 0, (index + 1) * lineHeight + 4, panel.innerWidth, lineHeight, 'left'),
    );
  }

  destroy(): void {
    document.removeEventListener('pointermove', this.#track);
    document.removeEventListener('pointerleave', this.#leave);
    this.#boundaries.destroy();
    this.#cursor.destroy();
    this.#setOutline(undefined);
    this.#outline?.destroy();
    this.#panel.destroy({ children: true });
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
