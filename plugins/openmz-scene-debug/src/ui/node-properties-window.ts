import type { Node } from '@openmz/plugin-scene-core';
import { applyNodeFieldEdit, hasDynamicDebugState, inspectNode, isSpatialNode } from '../inspect/node.ts';
import type { NodeField, NodeFieldEdit } from '../inspect/node.ts';
import { containsTouch, wrapDebugText } from './map-debug-window.ts';
import { drawStatusIcon } from './status-icon.ts';

const TOGGLE_PILL_WIDTH = 44;
const DYNAMIC_REFRESH_INTERVAL = 12;

function propertyFontSize(): number {
  return Math.round($gameSystem.mainFontSize() * 0.67);
}

function propertyLineHeight(): number {
  return propertyFontSize() + 5;
}

function drawBooleanToggle(bitmap: Bitmap, x: number, y: number, width: number, height: number, value: boolean): void {
  const context = bitmap.context;
  context.save();
  context.fillStyle = value ? 'rgba(86, 229, 255, 0.24)' : 'rgba(24, 35, 45, 0.72)';
  context.strokeStyle = value ? '#84f4ff' : '#5e7385';
  context.lineWidth = 1;
  context.fillRect(x, y, width, height);
  context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  context.restore();
  bitmap.textureSource.update();
  bitmap.textColor = value ? '#e2f9ff' : '#9eb0be';
  bitmap.drawText(value ? '开' : '关', x, y - 1, width, height + 2, 'center');
}

type LayoutEntry =
  | {
      readonly kind: 'title';
      readonly y: number;
      readonly height: number;
      readonly text: string;
      readonly fontSize: number;
    }
  | {
      readonly kind: 'meta';
      readonly y: number;
      readonly height: number;
      readonly lines: ReadonlyArray<string>;
      readonly lineHeight: number;
      readonly fontSize: number;
    }
  | {
      readonly kind: 'section';
      readonly y: number;
      readonly height: number;
      readonly title: string;
      readonly fontSize: number;
    }
  | {
      readonly kind: 'field';
      readonly y: number;
      readonly height: number;
      readonly label: string;
      readonly labelWidth: number;
      readonly valueX: number;
      readonly valueWidth: number;
      readonly lines: ReadonlyArray<string>;
      readonly lineHeight: number;
      readonly fontSize: number;
      readonly visible?: boolean;
      readonly inlineStatus: boolean;
      readonly status: string;
      readonly edit?: NodeFieldEdit;
    };

interface ToggleHitbox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly edit: NodeFieldEdit;
}

export class Window_NodeProperties extends Window_Scrollable {
  // Accessed by overridden Window_Scrollable methods that may run during super(rect) -> initialize(rect).
  private _overallHeight = 0;
  private _entries: Array<LayoutEntry> = [];

  readonly #disconnects: Array<() => void> = [];
  #node?: Node;
  #maxHeight: number;
  #dirty = true;
  #dynamicCheckAt = 0;
  #toggles: Array<ToggleHitbox> = [];

  constructor(rect: Rectangle) {
    super(rect);
    this.#maxHeight = rect.height;
  }

  override itemHeight(): number {
    return propertyLineHeight();
  }

  override contentsHeight(): number {
    return this.innerHeight + this.scrollBlockHeight();
  }

  override overallHeight(): number {
    return this._overallHeight ?? 0;
  }

  override isScrollEnabled(): boolean {
    return this.visible && this.parent?.visible === true && this.maxScrollY() > 0;
  }

  setMaxHeight(maxHeight: number): void {
    const clamped = Math.max(this.fittingHeight(2), Math.floor(maxHeight));
    if (clamped !== this.#maxHeight) {
      this.#maxHeight = clamped;
      this.#dirty = true;
    }
  }

  sync(node: Node | undefined): void {
    if (node !== this.#node) {
      this.#bindNode(node);
    }
    if (!this.#node) {
      return;
    }
    if (!this.#dirty && hasDynamicDebugState(this.#node) && Graphics.frameCount >= this.#dynamicCheckAt) {
      this.#dirty = true;
      this.#dynamicCheckAt = Graphics.frameCount + DYNAMIC_REFRESH_INTERVAL;
    }
    if (this.#dirty) {
      this.#rebuild(this.#node);
      this.#dirty = false;
    }
  }

  handleClick(): boolean {
    if (!this.visible || !this.#node || !TouchInput.isClicked() || this._scrollTouching) {
      return false;
    }
    if (!containsTouch(this, TouchInput.x, TouchInput.y)) {
      return false;
    }
    const local = this.toLocal({ x: TouchInput.x, y: TouchInput.y });
    const contentX = local.x - this.padding + this.scrollX();
    const contentY = local.y - this.padding + this.scrollY();
    for (const toggle of this.#toggles) {
      if (
        contentX >= toggle.x &&
        contentX <= toggle.x + toggle.width &&
        contentY >= toggle.y &&
        contentY <= toggle.y + toggle.height
      ) {
        if (applyNodeFieldEdit(this.#node, toggle.edit)) {
          this.#dirty = true;
          this.sync(this.#node);
        }
        return true;
      }
    }
    // TODO(live-edit): Handle clicks on future numeric steppers, enum cyclers, and inline editors here.
    return true;
  }

  #markDirty = (): void => {
    this.#dirty = true;
  };

  #unbindNode(): void {
    for (const disconnect of this.#disconnects) {
      disconnect();
    }
    this.#disconnects.length = 0;
  }

  #bindNode(node: Node | undefined): void {
    this.#unbindNode();
    this.#node = node;
    this.#dirty = true;
    this.#dynamicCheckAt = 0;
    this.scrollTo(0, 0);
    this.clearScrollStatus();
    if (!node) {
      this._entries = [];
      this.#toggles = [];
      this._overallHeight = 0;
      return;
    }
    this.#disconnects.push(
      node.propertyChanged.connect(this.#markDirty),
      node.childAdded.connect(this.#markDirty),
      node.childRemoved.connect(this.#markDirty),
      node.connectionsChanged.connect(this.#markDirty),
      node.scriptChanged.connect(this.#markDirty),
    );
    const spatial = isSpatialNode(node);
    for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
      this.#disconnects.push(ancestor.connectionsChanged.connect(this.#markDirty));
      if (spatial && isSpatialNode(ancestor)) {
        this.#disconnects.push(ancestor.propertyChanged.connect(this.#markDirty));
      }
    }
  }

  #rebuild(node: Node): void {
    const { name, metadata, summary, sections } = inspectNode(node);
    const left = this.itemPadding();
    const right = this.innerWidth - left;
    const width = Math.max(1, right - left);
    const fontSize = propertyFontSize();
    const lineHeight = propertyLineHeight();
    const titleHeight = lineHeight + 3;
    const sectionHeight = lineHeight + 4;

    this.contents.fontSize = fontSize;
    const metaLines = wrapDebugText(this.contents, metadata, width);
    const entries: Array<LayoutEntry> = [];
    const toggles: Array<ToggleHitbox> = [];

    let y = 0;
    entries.push({ kind: 'title', y, height: titleHeight, text: name, fontSize: fontSize + 3 });
    y += titleHeight;

    entries.push({
      kind: 'meta',
      y,
      height: metaLines.length * lineHeight,
      lines: metaLines,
      lineHeight,
      fontSize,
    });
    y += metaLines.length * lineHeight;

    const pushFields = (fields: ReadonlyArray<NodeField>, defaultLabelWidth: number): void => {
      if (fields.length === 0) {
        return;
      }
      let maxLabelWidth = defaultLabelWidth;
      for (const field of fields) {
        maxLabelWidth = Math.max(maxLabelWidth, Math.ceil(this.textWidth(field.label)) + 10);
      }
      const labelWidth = Math.min(maxLabelWidth, Math.floor(width * 0.48));
      const valueX = left + labelWidth;
      const valueWidth = Math.max(24, right - valueX);
      const visibilityWidth = 16 + 4 + Math.ceil(this.textWidth('可见'));

      for (const field of fields) {
        const status = field.visible === undefined ? '' : field.visible ? '可见' : '隐藏';
        const inlineStatus = !!status && this.textWidth(field.value) + 8 + visibilityWidth <= valueWidth;
        if (field.edit?.kind === 'boolean') {
          entries.push({
            kind: 'field',
            y,
            height: lineHeight,
            label: field.label,
            labelWidth,
            valueX,
            valueWidth,
            lines: [],
            lineHeight,
            fontSize,
            inlineStatus: false,
            status: '',
            edit: field.edit,
          });
          toggles.push({
            x: left,
            y,
            width,
            height: lineHeight,
            edit: field.edit,
          });
          y += lineHeight;
          continue;
        }
        const displayValue = !status || inlineStatus ? field.value : `${field.value} · ${status}`;
        const lines = wrapDebugText(this.contents, displayValue, valueWidth);
        const height = Math.max(1, lines.length) * lineHeight;
        entries.push({
          kind: 'field',
          y,
          height,
          label: field.label,
          labelWidth,
          valueX,
          valueWidth,
          lines,
          lineHeight,
          fontSize,
          visible: field.visible,
          inlineStatus,
          status,
        });
        y += height;
      }
    };

    if (summary.length > 0) {
      y += 6;
      pushFields(summary, Math.ceil(this.textWidth('世界')) + 12);
    }

    for (const section of sections) {
      if (section.fields.length === 0) {
        continue;
      }
      y += 6;
      entries.push({ kind: 'section', y, height: sectionHeight, title: section.title, fontSize });
      y += sectionHeight;
      pushFields(section.fields, Math.ceil(this.textWidth('世界')) + 12);
    }

    this._entries = entries;
    this.#toggles = toggles;
    this._overallHeight = y;

    const desiredHeight = Math.max(this.fittingHeight(2), y + 2 * this.padding);
    const nextHeight = Math.min(desiredHeight, this.#maxHeight);
    if (this.height !== nextHeight) {
      this.height = nextHeight;
      this.createContents();
    }
    this.scrollTo(0, this.scrollY());
    this.paint();
  }

  override paint(): void {
    const bitmap = this.contents;
    bitmap.clear();
    const baseY = this.scrollBaseY();
    const viewHeight = this.contentsHeight();
    const left = this.itemPadding();
    const right = this.innerWidth - left;
    const width = Math.max(1, right - left);

    for (const entry of this._entries ?? []) {
      const top = entry.y - baseY;
      if (top + entry.height < 0 || top > viewHeight) {
        continue;
      }
      if (entry.kind === 'title') {
        bitmap.fontSize = entry.fontSize;
        bitmap.fontBold = true;
        bitmap.textColor = ColorManager.normalColor();
        bitmap.drawText(entry.text, left, top, width, entry.height, 'left');
        bitmap.fontBold = false;
        continue;
      }
      if (entry.kind === 'meta') {
        bitmap.fontSize = entry.fontSize;
        bitmap.textColor = ColorManager.systemColor();
        entry.lines.forEach((text, index) =>
          bitmap.drawText(text, left, top + index * entry.lineHeight, width, entry.lineHeight, 'left'),
        );
        continue;
      }
      if (entry.kind === 'section') {
        bitmap.fillRect(left, top + 2, width, 1, 'rgba(132, 244, 255, 0.25)');
        bitmap.fontSize = entry.fontSize;
        bitmap.fontBold = true;
        bitmap.textColor = ColorManager.systemColor();
        bitmap.drawText(entry.title, left, top + 4, width, entry.height - 4, 'left');
        bitmap.fontBold = false;
        continue;
      }

      bitmap.fontSize = entry.fontSize;
      bitmap.textColor = ColorManager.systemColor();
      bitmap.drawText(entry.label, left, top, entry.labelWidth - 4, entry.lineHeight, 'left');

      if (entry.edit?.kind === 'boolean') {
        drawBooleanToggle(
          bitmap,
          right - TOGGLE_PILL_WIDTH,
          top + 1,
          TOGGLE_PILL_WIDTH,
          entry.lineHeight - 2,
          entry.edit.value,
        );
        continue;
      }

      bitmap.textColor = ColorManager.normalColor();
      entry.lines.forEach((text, index) =>
        bitmap.drawText(text, entry.valueX, top + index * entry.lineHeight, entry.valueWidth, entry.lineHeight, 'left'),
      );
      if (entry.inlineStatus && entry.visible !== undefined) {
        const visibilityWidth = 16 + 4 + Math.ceil(this.textWidth('可见'));
        const statusX = right - visibilityWidth;
        drawStatusIcon(bitmap, entry.visible ? 'visible' : 'hidden', statusX, top + (entry.lineHeight - 16) / 2);
        bitmap.drawText(entry.status, statusX + 20, top, visibilityWidth - 20, entry.lineHeight, 'left');
      }
    }
  }

  override destroy(options?: PIXI.DestroyOptions): void {
    this.#unbindNode();
    super.destroy(options);
  }
}
