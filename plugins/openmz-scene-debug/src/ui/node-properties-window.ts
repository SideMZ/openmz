import type { Node } from '@openmz/plugin-scene-core';
import { inspectNode } from '../inspection';
import { wrapDebugText } from './map-debug-window';
import { drawStatusIcon } from './status-icon';

export class Window_NodeProperties extends Window_Base {
  #content?: string;

  refresh(node: Node): void {
    const { name, metadata, fields } = inspectNode(node);
    const left = this.itemPadding();
    const right = this.innerWidth - left;
    const width = right - left;
    const size = Math.round($gameSystem.mainFontSize() * 0.67);
    const content = JSON.stringify([name, metadata, fields, width, size]);
    if (this.#content === content) {
      return;
    }
    this.#content = content;

    const line = size + 5;
    const titleLine = line + 3;
    this.contents.fontSize = size;
    const metaLines = wrapDebugText(this.contents, metadata, width);
    const headerHeight = titleLine + metaLines.length * line;

    const labelWidth = Math.ceil(this.textWidth('世界')) + 12;
    const valueX = left + labelWidth;
    const valueWidth = right - valueX;
    const visibilityWidth = 16 + 4 + Math.ceil(this.textWidth('可见'));
    let y = headerHeight + (fields.length ? 6 : 0);
    const rows = fields.map(({ label, value, visible }) => {
      const status = visible === undefined ? '' : visible ? '可见' : '隐藏';
      const inlineStatus = !!status && this.textWidth(value) + 8 + visibilityWidth <= valueWidth;
      const lines = wrapDebugText(this.contents, !status || inlineStatus ? value : `${value} · ${status}`, valueWidth);
      const row = { y, label, lines, visible, status, inlineStatus };
      y += lines.length * line;
      return row;
    });

    const height = y + 2 * this.padding;
    if (this.height !== height) {
      this.height = height;
      this.createContents();
    }
    const bitmap = this.contents;
    bitmap.clear();
    bitmap.fontSize = size + 3;
    bitmap.fontBold = true;
    bitmap.textColor = ColorManager.normalColor();
    bitmap.drawText(name, left, 0, width, titleLine, 'left');
    bitmap.fontBold = false;
    bitmap.fontSize = size;
    bitmap.textColor = ColorManager.systemColor();
    metaLines.forEach((text, i) => bitmap.drawText(text, left, titleLine + i * line, width, line, 'left'));
    for (const row of rows) {
      bitmap.textColor = ColorManager.systemColor();
      bitmap.drawText(row.label, left, row.y, labelWidth, line, 'left');
      bitmap.textColor = ColorManager.normalColor();
      row.lines.forEach((text, i) => bitmap.drawText(text, valueX, row.y + i * line, valueWidth, line, 'left'));
      if (row.inlineStatus) {
        const statusX = right - visibilityWidth;
        drawStatusIcon(bitmap, row.visible ? 'visible' : 'hidden', statusX, row.y + (line - 16) / 2);
        bitmap.drawText(row.status, statusX + 20, row.y, visibilityWidth - 20, line, 'left');
      }
    }
  }
}
