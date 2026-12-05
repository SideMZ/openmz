import type { Node2D } from '@openmz/plugin-scene-core';
// Load the optional map plugin's Spriteset_Map declarations at type-check time.
import type {} from '@openmz/plugin-scene-map-2d';
import { drawCollisionOverlay } from './collision-overlay';
import { drawBoundaries, drawPassage, inspectCell, inspectNode } from './inspection';
import { createNodeOutline } from './node-outline';
import { drawStatusIcon } from './status-icon';
import type { StatusIcon } from './status-icon';

const windowMargin = 8;
const iconSize = 16;
const iconGap = 4;
const badgePadding = 6;

interface DebugWindowOptions {
  icon?: StatusIcon;
  badges?: Array<{ text: string; icon?: StatusIcon }>;
  details?: string;
  blockedSides?: number;
}

class DebugWindow extends Window_Base {
  readonly #title: string;
  #content?: string;

  constructor(title: string) {
    super(new Rectangle(windowMargin, windowMargin, Math.min(354, Graphics.boxWidth - windowMargin * 2), 72));
    this.#title = title;
  }

  containsTouch(): boolean {
    if (!this.visible) {
      return false;
    }
    const { x, y } = this.toLocal({ x: TouchInput.x, y: TouchInput.y });
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  refresh(summary: string, { icon, badges = [], details = '', blockedSides }: DebugWindowOptions = {}): void {
    const content = JSON.stringify([summary, icon, badges, details, blockedSides]);
    if (this.#content === content) {
      return;
    }
    this.#content = content;
    const fontSize = Math.round($gameSystem.mainFontSize() * 0.75);
    const lineHeight = fontSize + 7;
    this.contents.fontSize = fontSize;
    const diagramSize = blockedSides === undefined ? 0 : Math.min(52, Math.floor(this.innerWidth / 3));
    const summaryWidth = diagramSize ? this.innerWidth - diagramSize - windowMargin : this.innerWidth;
    const summaryIndent = icon ? iconSize + iconGap : 0;
    const summaryLines = this.#wrapText(summary, summaryWidth - summaryIndent);
    const detailLines = details ? this.#wrapText(details, this.innerWidth) : [];
    const summaryY = lineHeight + 4;
    let badgeX = 0;
    let badgeY = summaryY + lineHeight * summaryLines.length;
    const badgeLayout = badges.map((badge) => {
      const indent = badge.icon ? iconSize + iconGap : 0;
      const width = Math.min(summaryWidth, Math.ceil(this.textWidth(badge.text)) + 2 * badgePadding + indent);
      if (badgeX > 0 && badgeX + width > summaryWidth) {
        badgeX = 0;
        badgeY += lineHeight + iconGap;
      }
      const position = { ...badge, x: badgeX, y: badgeY, width, indent };
      badgeX += width + iconGap;
      return position;
    });
    const headerHeight = Math.max(diagramSize, badgeY + (badges.length ? lineHeight : 0));
    const height = this.padding * 2 + headerHeight + lineHeight * detailLines.length;
    if (this.height !== height) {
      this.height = height;
      this.createContents();
    } else {
      this.contents.clear();
    }
    this.contents.fontSize = fontSize;
    this.changeTextColor(ColorManager.systemColor());
    this.contents.drawText(this.#title, 0, 0, summaryWidth, lineHeight, 'left');
    this.resetTextColor();
    const iconOffset = (lineHeight - iconSize) / 2;
    if (icon) {
      drawStatusIcon(this.contents, icon, 0, summaryY + iconOffset);
    }
    summaryLines.forEach((line, index) =>
      this.contents.drawText(
        line,
        summaryIndent,
        summaryY + index * lineHeight,
        summaryWidth - summaryIndent,
        lineHeight,
        'left',
      ),
    );
    for (const badge of badgeLayout) {
      this.contents.fillRect(badge.x, badge.y + 1, badge.width, lineHeight - 2, 'rgba(14, 24, 34, 0.68)');
      if (badge.icon) {
        drawStatusIcon(this.contents, badge.icon, badge.x + badgePadding, badge.y + iconOffset);
      }
      this.contents.drawText(
        badge.text,
        badge.x + badgePadding + badge.indent,
        badge.y,
        badge.width - 2 * badgePadding - badge.indent,
        lineHeight,
        'left',
      );
    }
    detailLines.forEach((line, index) =>
      this.contents.drawText(line, 0, headerHeight + index * lineHeight, this.innerWidth, lineHeight, 'left'),
    );
    if (blockedSides !== undefined) {
      drawPassage(
        this.contents,
        this.innerWidth - diagramSize,
        (headerHeight - diagramSize) / 2,
        diagramSize,
        blockedSides,
      );
    }
  }

  #wrapText(text: string, width: number): Array<string> {
    const lines: Array<string> = [];
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const char of paragraph) {
        if (line && this.textWidth(line + char) > width) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
      lines.push(line);
    }
    return lines;
  }
}

class MapDebugView {
  readonly #scene: Scene_Map;
  readonly #boundaries = new PIXI.Graphics();
  readonly #collision = new PIXI.Graphics();
  readonly #cursor = new PIXI.Graphics();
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
    base.addChild(this.#boundaries, this.#collision, this.#cursor);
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
    drawCollisionOverlay(this.#collision);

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
    this.#cursor.clear();
    const { x, y } = this.#pinnedCell ?? this.#hoveredCell ?? $gamePlayer;
    const valid = $gameMap.isValid(x, y);
    if (valid) {
      const px = Math.round(($gameMap.displayX() + $gameMap.adjustX(x)) * w) - ox;
      const py = Math.round(($gameMap.displayY() + $gameMap.adjustY(y)) * h) - oy;
      this.#cursor
        .rect(px + 2, py + 2, w - 4, h - 4)
        .fill('rgba(99, 229, 237, 0.16)')
        .stroke({ color: 0x84_f4_ff, width: 2 });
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
    this.#collision.destroy();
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
