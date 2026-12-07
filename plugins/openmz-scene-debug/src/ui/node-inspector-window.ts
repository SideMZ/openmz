import type { Node } from '@openmz/plugin-scene-core';
import { Window_NodeProperties } from './node-properties-window.ts';

export class Window_NodeInspector extends Window_Base {
  readonly tree: Window_NodeTree;
  readonly #properties: Window_NodeProperties;
  readonly #defaultTreeHeight: number;

  constructor(rect: Rectangle, root: Node) {
    super(rect);
    this.#defaultTreeHeight = rect.height;
    const bounds = new Rectangle(0, 0, rect.width, rect.height);
    this.tree = this.addChild(new Window_NodeTree(bounds, root));
    this.#properties = this.addChild(new Window_NodeProperties(bounds));
    this.#properties.y = this.tree.height - this.tree.padding;
    this.#properties.opacity = 0;
    this.tree.opacity = 0;
    this.#properties.hide();
  }

  handlePropertiesClick(): boolean {
    return this.#properties.handleClick();
  }

  sync(selected: Node | undefined, reveal: boolean, maxHeight = Graphics.boxHeight): void {
    const budget = Math.max(this.tree.fittingHeight(3), Math.floor(maxHeight));
    const properties = this.#properties;
    const targetTreeHeight = selected
      ? Math.min(this.#defaultTreeHeight, Math.max(this.tree.fittingHeight(3), Math.floor(budget * 0.42)))
      : Math.min(this.#defaultTreeHeight, budget);
    if (this.tree.height !== targetTreeHeight) {
      this.tree.height = targetTreeHeight;
      this.tree.createContents();
      this.tree.refresh();
    }
    properties.y = this.tree.height - this.tree.padding;
    properties.visible = !!selected;
    if (selected) {
      properties.setMaxHeight(budget - properties.y);
      properties.sync(selected);
    } else {
      properties.sync(undefined);
    }
    const height = properties.visible ? properties.y + properties.height : this.tree.height;
    if (this.height !== height) {
      this.height = height;
    }
    this.tree.sync(selected, reveal);
  }
}

class Window_NodeTree extends Window_Selectable {
  readonly root: Node;
  // Accessed by overridden Window_Selectable methods that may run during super(rect) -> initialize(rect).
  private _rows: Array<{ node: Node; indent: number }> = [];
  readonly #expanded = new WeakSet<Node>();
  readonly #disconnect: Array<() => void> = [];
  #dirty = true;
  #selected?: Node;

  constructor(rect: Rectangle, root: Node) {
    super(rect);
    this.root = root;
    this.#expanded.add(root);
  }

  #invalidate = (): void => {
    this.#dirty = true;
  };

  sync(selected: Node | undefined, reveal: boolean): void {
    if (reveal && selected) {
      for (let node = selected.parent; node; node = node.parent) {
        if (!this.#expanded.has(node)) {
          this.#expanded.add(node);
          this.#dirty = true;
        }
      }
    }
    if (this.#dirty || selected !== this.#selected || reveal) {
      if (this.#dirty) {
        this.#disconnectAll();
        this._rows.length = 0;
        this.#visit(this.root, 0);
        this.#dirty = false;
        this.scrollTo(0, this.scrollY());
        this.refresh();
      }
      this.#selected = selected;
      this.select(this._rows.findIndex(({ node }) => node === selected));
      if (reveal) {
        this.clearScrollStatus();
        this.ensureCursorVisible(false);
      }
    }
  }

  #visit(node: Node, depth: number): void {
    this._rows.push({ node, indent: Math.min(depth * 16, this.innerWidth / 2) });
    this.#disconnect.push(node.childAdded.connect(this.#invalidate), node.childRemoved.connect(this.#invalidate));
    if (this.#expanded.has(node)) {
      for (const child of node.children) {
        this.#visit(child, depth + 1);
      }
    }
  }

  clickedNode(): Node | undefined {
    if (!TouchInput.isClicked()) {
      return;
    }
    const { x, y } = this.toLocal({ x: TouchInput.x, y: TouchInput.y });
    const index = this.hitTest(x, y);
    const row = this._rows[index];
    if (!row) {
      return;
    }
    if (row.node.children.length && x - this.padding < this.itemRect(index).x + row.indent + this.itemHeight()) {
      if (!this.#expanded.delete(row.node)) {
        this.#expanded.add(row.node);
      }
      this.#dirty = true;
      return;
    }
    return row.node;
  }

  override itemHeight(): number {
    return Math.round($gameSystem.mainFontSize() * 0.75) + 8;
  }

  override maxItems(): number {
    return this._rows?.length ?? 0;
  }

  override isScrollEnabled(): boolean {
    return this.parent?.visible === true;
  }

  override drawItem(index: number): void {
    const { node, indent } = this._rows[index];
    const rect = this.itemRect(index);
    const x = rect.x + indent;
    const arrowWidth = this.itemHeight();
    this.contents.fontSize = arrowWidth - 8;
    if (node.children.length) {
      this.contents.drawText(this.#expanded.has(node) ? '▾' : '▸', x, rect.y, arrowWidth, rect.height, 'center');
    }
    const label = node === this.root ? `场景树 · ${node.id}` : node.id;
    this.contents.drawText(label, x + arrowWidth, rect.y, rect.width - indent - arrowWidth, rect.height, 'left');
  }

  #disconnectAll(): void {
    for (const disconnect of this.#disconnect) {
      disconnect();
    }
    this.#disconnect.length = 0;
  }

  override destroy(options?: PIXI.DestroyOptions): void {
    this.#disconnectAll();
    super.destroy(options);
  }
}
