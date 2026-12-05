import { drawPassage } from './inspection';
import { drawStatusIcon } from './status-icon';
import type { StatusIcon } from './status-icon';

export const windowMargin = 8;
const iconSize = 16;
const iconGap = 4;
const badgePadding = 6;

interface DebugWindowOptions {
  icon?: StatusIcon;
  badges?: Array<{ text: string; icon?: StatusIcon }>;
  details?: string;
  blockedSides?: number;
}

export class DebugWindow extends Window_Base {
  readonly #title: string;
  readonly #drawing = new Bitmap(1, 1);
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
    drawing.textColor = ColorManager.systemColor();
    drawing.drawText(this.#title, 0, 0, summaryWidth, lineHeight, 'left');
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
      if (badge.icon) {
        drawStatusIcon(drawing, badge.icon, badge.x + badgePadding, badge.y + iconOffset);
      }
      drawing.drawText(
        badge.text,
        badge.x + badgePadding + badge.indent,
        badge.y,
        badge.width - 2 * badgePadding - badge.indent,
        lineHeight,
        'left',
      );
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

  destroy(options?: PIXI.DestroyOptions): void {
    this.#drawing.destroy();
    super.destroy(options);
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
