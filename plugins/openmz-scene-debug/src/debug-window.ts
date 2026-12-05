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
