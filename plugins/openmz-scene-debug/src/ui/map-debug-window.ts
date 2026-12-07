import { drawPassage } from '../inspect/map-cell.ts';
import type { DebugOverlayLayers } from '../overlay/map-debug-sprite.ts';
import { drawStatusIcon } from './status-icon.ts';
import type { StatusIcon } from './status-icon.ts';

export const windowMargin = 8;
const iconSize = 16;
const iconGap = 4;
const badgePadding = 6;

interface DebugWindowOptions {
  icon?: StatusIcon;
  badges?: Array<{ text: string }>;
  details?: string;
  blockedSides?: number;
}

export function containsTouch(
  window: Window_Base | undefined,
  canvasX = TouchInput.x,
  canvasY = TouchInput.y,
): boolean {
  if (!window?.visible) {
    return false;
  }
  const { x, y } = window.toLocal({ x: canvasX, y: canvasY });
  return x >= 0 && y >= 0 && x < window.width && y < window.height;
}

export function wrapDebugText(bitmap: Bitmap, text: string, width: number): Array<string> {
  const lines: Array<string> = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const char of paragraph) {
      while (line && bitmap.measureTextWidth(line + char) > width) {
        const slash = line.lastIndexOf('/');
        const end = slash >= 0 && line[slash - 1] !== '/' ? slash + 1 : line.length;
        lines.push(line.slice(0, end));
        line = line.slice(end);
      }
      line += char;
    }
    lines.push(line);
  }
  return lines;
}

export class Window_DebugTabs extends Window_HorzCommand {
  override lineHeight(): number {
    return 24;
  }

  override resetFontSettings(): void {
    super.resetFontSettings();
    this.contents.fontSize = Math.round(this.contents.fontSize * 0.75);
  }

  override maxCols(): number {
    return 2;
  }

  override makeCommandList(): void {
    this.addCommand('地图', 'map');
    this.addCommand('场景树', 'nodes');
  }
}

interface LayerItem {
  key: keyof DebugOverlayLayers;
  label: string;
  enabled: boolean;
}

interface DropdownRowHitbox {
  key: keyof DebugOverlayLayers;
  y: number;
  height: number;
}

function resolveLayerItems(layers: DebugOverlayLayers, hasScene: boolean, hasCollision: boolean): Array<LayerItem> {
  const items: Array<LayerItem> = [
    { key: 'passage', label: '通行度', enabled: layers.passage },
    { key: 'regions', label: '区域 ID', enabled: layers.regions },
    { key: 'events', label: '隐形事件', enabled: layers.events },
  ];
  if (hasCollision) {
    items.push(
      { key: 'collision', label: '碰撞线框', enabled: layers.collision },
      { key: 'tileCollision', label: '图块碰撞', enabled: layers.tileCollision },
    );
  }
  if (hasScene) {
    items.push({ key: 'views', label: '调试视图', enabled: layers.views });
  }
  return items;
}

export class Window_DebugLayerTrigger extends Window_Base {
  readonly #drawing = new Bitmap(1, 1);
  #stateKey = '';

  override lineHeight(): number {
    return 24;
  }

  refresh(layers: DebugOverlayLayers, hasScene: boolean, hasCollision: boolean, open: boolean): void {
    const items = resolveLayerItems(layers, hasScene, hasCollision);
    const activeCount = items.filter((item) => item.enabled).length;
    const label = `图层 ${activeCount}/${items.length}`;
    const stateKey = `${label}|${open ? 1 : 0}`;
    if (this.#stateKey === stateKey) {
      return;
    }
    this.#stateKey = stateKey;
    const contents = this.contents;
    const { width, height } = contents;
    const fontSize = Math.round($gameSystem.mainFontSize() * 0.72);
    contents.fontSize = fontSize;
    const drawing = this.#drawing;
    drawing.resize(width, height);
    drawing.context.clearRect(0, 0, width, height);
    drawing.fontFace = contents.fontFace;
    drawing.fontSize = fontSize;
    drawing.outlineColor = ColorManager.outlineColor();
    const color = open ? ColorManager.systemColor() : ColorManager.normalColor();
    drawing.textColor = color;
    const arrowSize = 5;
    const arrowGap = 8;
    const textWidth = Math.ceil(this.textWidth(label));
    const totalWidth = textWidth + arrowGap + arrowSize * 2;
    const startX = Math.max(4, Math.round((width - totalWidth) / 2));
    drawing.drawText(label, startX, 0, textWidth + 2, height, 'left');
    const cx = startX + textWidth + arrowGap + arrowSize;
    const cy = Math.round(height / 2);
    const ctx = drawing.context;
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    if (open) {
      ctx.moveTo(cx - arrowSize, cy + 2);
      ctx.lineTo(cx + arrowSize, cy + 2);
      ctx.lineTo(cx, cy - 3);
    } else {
      ctx.moveTo(cx - arrowSize, cy - 2);
      ctx.lineTo(cx + arrowSize, cy - 2);
      ctx.lineTo(cx, cy + 3);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    contents.context.clearRect(0, 0, width, height);
    contents.context.drawImage(drawing.canvas, 0, 0);
    contents.textureSource.update();
  }

  handleClick(): boolean {
    return this.visible && TouchInput.isTriggered() && containsTouch(this);
  }

  override destroy(options?: PIXI.DestroyOptions): void {
    this.#drawing.destroy();
    super.destroy(options);
  }
}

export class Window_DebugLayerDropdown extends Window_Base {
  readonly #drawing = new Bitmap(1, 1);
  #rows: Array<DropdownRowHitbox> = [];
  #stateKey = '';

  override updatePadding(): void {
    this.padding = 10;
  }

  refresh(layers: DebugOverlayLayers, hasScene: boolean, hasCollision: boolean): void {
    const items = resolveLayerItems(layers, hasScene, hasCollision);
    const stateKey = items.map((item) => `${item.key}:${item.enabled ? 1 : 0}`).join('|');
    if (this.#stateKey === stateKey) {
      return;
    }
    this.#stateKey = stateKey;
    const fontSize = Math.round($gameSystem.mainFontSize() * 0.74);
    const rowHeight = fontSize + 14;
    const rows: Array<DropdownRowHitbox> = [];
    for (let index = 0; index < items.length; index++) {
      rows.push({ key: items[index].key, y: index * rowHeight, height: rowHeight });
    }
    this.#rows = rows;
    const targetHeight = this.padding * 2 + items.length * rowHeight;
    if (this.height !== targetHeight) {
      this.height = targetHeight;
      this.createContents();
    }
    const contents = this.contents;
    const { width, height } = contents;
    contents.fontSize = fontSize;
    const drawing = this.#drawing;
    drawing.resize(width, height);
    drawing.context.clearRect(0, 0, width, height);
    drawing.fontFace = contents.fontFace;
    drawing.fontSize = fontSize;
    drawing.outlineColor = ColorManager.outlineColor();
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      const row = rows[index];
      if (item.enabled) {
        drawing.fillRect(0, row.y + 2, width, row.height - 4, 'rgba(54, 148, 173, 0.28)');
      }
      const boxSize = Math.max(11, fontSize - 3);
      const boxX = 8;
      const boxY = Math.round(row.y + (row.height - boxSize) / 2);
      drawing.context.strokeStyle = item.enabled ? '#84f4ff' : 'rgba(140, 160, 180, 0.6)';
      drawing.context.lineWidth = 1.5;
      drawing.context.strokeRect(boxX + 0.5, boxY + 0.5, boxSize, boxSize);
      if (item.enabled) {
        drawing.fillRect(boxX + 3, boxY + 3, boxSize - 5, boxSize - 5, '#84f4ff');
      }
      drawing.textColor = item.enabled ? ColorManager.normalColor() : ColorManager.dimColor1();
      drawing.drawText(item.label, boxX + boxSize + 10, row.y, width - boxX - boxSize - 14, row.height, 'left');
    }
    contents.context.clearRect(0, 0, width, height);
    contents.context.drawImage(drawing.canvas, 0, 0);
    contents.textureSource.update();
  }

  handleClick(layers: DebugOverlayLayers): boolean {
    if (!this.visible || !TouchInput.isTriggered() || !containsTouch(this)) {
      return false;
    }
    const local = this.toLocal({ x: TouchInput.x, y: TouchInput.y });
    const cy = local.y - this.padding;
    for (const row of this.#rows) {
      if (cy >= row.y && cy < row.y + row.height) {
        layers[row.key] = !layers[row.key];
        return true;
      }
    }
    return false;
  }

  override destroy(options?: PIXI.DestroyOptions): void {
    this.#drawing.destroy();
    super.destroy(options);
  }
}

export class Window_MapDebug extends Window_Base {
  readonly #drawing = new Bitmap(1, 1);
  #content?: string;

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
    const summaryLines = wrapDebugText(this.contents, summary, summaryWidth - summaryIndent);
    const detailLines = details ? wrapDebugText(this.contents, details, this.innerWidth) : [];
    const summaryY = 0;
    let badgeX = 0;
    let badgeY = summaryY + lineHeight * summaryLines.length;
    const badgeLayout = badges.map((badge) => {
      const width = Math.min(summaryWidth, Math.ceil(this.textWidth(badge.text)) + 2 * badgePadding);
      if (badgeX > 0 && badgeX + width > summaryWidth) {
        badgeX = 0;
        badgeY += lineHeight + iconGap;
      }
      const position = { ...badge, x: badgeX, y: badgeY, width };
      badgeX += width + iconGap;
      return position;
    });
    const headerHeight = Math.max(diagramSize, badgeY + (badges.length ? lineHeight : 0));
    const height = this.padding * 2 + headerHeight + lineHeight * detailLines.length;
    if (this.height !== height) {
      this.height = height;
      this.createContents();
    }
    const contents = this.contents;
    const { width, height: contentsHeight } = contents;
    contents.fontSize = fontSize;
    // Only the displayed bitmap is bound to the renderer.
    const drawing = this.#drawing;
    drawing.resize(width, contentsHeight);
    drawing.context.clearRect(0, 0, width, contentsHeight);
    drawing.fontFace = contents.fontFace;
    drawing.fontSize = fontSize;
    drawing.outlineColor = ColorManager.outlineColor();
    drawing.textColor = ColorManager.normalColor();
    const iconOffset = (lineHeight - iconSize) / 2;
    if (icon) {
      drawStatusIcon(drawing, icon, 0, summaryY + iconOffset);
    }
    summaryLines.forEach((line, index) =>
      drawing.drawText(
        line,
        summaryIndent,
        summaryY + index * lineHeight,
        summaryWidth - summaryIndent,
        lineHeight,
        'left',
      ),
    );
    for (const badge of badgeLayout) {
      drawing.fillRect(badge.x, badge.y + 1, badge.width, lineHeight - 2, 'rgba(14, 24, 34, 0.68)');
      drawing.drawText(badge.text, badge.x + badgePadding, badge.y, badge.width - 2 * badgePadding, lineHeight, 'left');
    }
    detailLines.forEach((line, index) =>
      drawing.drawText(line, 0, headerHeight + index * lineHeight, this.innerWidth, lineHeight, 'left'),
    );
    if (blockedSides !== undefined) {
      drawPassage(drawing, this.innerWidth - diagramSize, (headerHeight - diagramSize) / 2, diagramSize, blockedSides);
    }
    contents.context.clearRect(0, 0, width, contentsHeight);
    contents.context.drawImage(drawing.canvas, 0, 0);
    contents.textureSource.update();
  }

  override destroy(options?: PIXI.DestroyOptions): void {
    this.#drawing.destroy();
    super.destroy(options);
  }
}

export type MapDebugActionId = 'through' | 'mapTransfer' | 'teleport';

interface ActionHitbox {
  id: MapDebugActionId;
  x: number;
  y: number;
  width: number;
  height: number;
  enabled: boolean;
}

export class Window_MapDebugActions extends Window_Base {
  readonly #drawing = new Bitmap(1, 1);
  #hitboxes: Array<ActionHitbox> = [];
  #stateKey = '';

  override updatePadding(): void {
    this.padding = 8;
  }

  refresh(through: boolean, transferOpen: boolean, canTeleport: boolean): void {
    const stateKey = `${through ? 1 : 0}|${transferOpen ? 1 : 0}|${canTeleport ? 1 : 0}`;
    if (this.#stateKey === stateKey) {
      return;
    }
    this.#stateKey = stateKey;
    const actions: Array<{ id: MapDebugActionId; label: string; active: boolean; enabled: boolean }> = [
      { id: 'through', label: `穿墙:${through ? '开' : '关'}`, active: through, enabled: true },
      { id: 'mapTransfer', label: '地图传送', active: transferOpen, enabled: true },
      { id: 'teleport', label: '传送到此', active: false, enabled: canTeleport },
    ];
    const fontSize = Math.round($gameSystem.mainFontSize() * 0.72);
    const lineHeight = fontSize + 10;
    const gap = 6;
    const cols = actions.length;
    const cellWidth = Math.floor((this.innerWidth - gap * (cols - 1)) / cols);
    this.#hitboxes = actions.map((action, index) => ({
      id: action.id,
      x: index * (cellWidth + gap),
      y: 0,
      width: cellWidth,
      height: lineHeight,
      enabled: action.enabled,
    }));
    const targetHeight = this.padding * 2 + lineHeight;
    if (this.height !== targetHeight) {
      this.height = targetHeight;
      this.createContents();
    }
    const contents = this.contents;
    const { width, height } = contents;
    contents.fontSize = fontSize;
    const drawing = this.#drawing;
    drawing.resize(width, height);
    drawing.context.clearRect(0, 0, width, height);
    drawing.fontFace = contents.fontFace;
    drawing.fontSize = fontSize;
    drawing.outlineColor = ColorManager.outlineColor();
    for (let index = 0; index < actions.length; index++) {
      const action = actions[index];
      const box = this.#hitboxes[index];
      const bg = action.active ? 'rgba(54, 148, 173, 0.48)' : 'rgba(20, 32, 44, 0.78)';
      const border = action.active ? 'rgba(132, 244, 255, 0.85)' : 'rgba(120, 150, 180, 0.42)';
      drawing.fillRect(box.x, box.y, box.width, box.height, bg);
      drawing.context.strokeStyle = border;
      drawing.context.lineWidth = 1;
      drawing.context.strokeRect(box.x + 0.5, box.y + 0.5, box.width - 1, box.height - 1);
      drawing.textColor = action.enabled ? ColorManager.normalColor() : ColorManager.dimColor1();
      drawing.drawText(action.label, box.x + 2, box.y, box.width - 4, box.height, 'center');
    }
    contents.context.clearRect(0, 0, width, height);
    contents.context.drawImage(drawing.canvas, 0, 0);
    contents.textureSource.update();
  }

  handleClick(): MapDebugActionId | undefined {
    if (!this.visible || !TouchInput.isTriggered() || !containsTouch(this)) {
      return undefined;
    }
    const local = this.toLocal({ x: TouchInput.x, y: TouchInput.y });
    const cx = local.x - this.padding;
    const cy = local.y - this.padding;
    for (const box of this.#hitboxes) {
      if (box.enabled && cx >= box.x && cy >= box.y && cx < box.x + box.width && cy < box.y + box.height) {
        return box.id;
      }
    }
    return undefined;
  }

  override destroy(options?: PIXI.DestroyOptions): void {
    this.#drawing.destroy();
    super.destroy(options);
  }
}
