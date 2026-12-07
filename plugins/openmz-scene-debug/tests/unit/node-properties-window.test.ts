import { defineScript, defineSignal, Game_SceneCore, getEditorMeta, Node2D } from '@openmz/plugin-scene-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

class MockBitmap {
  fontSize = 26;
  fontBold = false;
  textColor = '#ffffff';
  context = {
    save() {},
    restore() {},
    fillRect() {},
    strokeRect() {},
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    translate() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    stroke() {},
    lineCap: 'round',
    lineJoin: 'round',
  };
  textureSource = { update() {} };

  clear() {}
  fillRect() {}
  drawText() {}
  measureTextWidth(text: string) {
    return text.length * 10;
  }
}

class MockWindowScrollable {
  width: number;
  height: number;
  padding = 12;
  visible = true;
  parent: { visible: boolean } | null = { visible: true };
  _scrollTouching = false;
  _scrollX = 0;
  _scrollY = 0;
  _scrollBaseY = 0;
  contents = new MockBitmap();

  constructor(rect: { width: number; height: number }) {
    this.width = rect.width;
    this.height = rect.height;
    // Mirror RMMZ Window_Base.initialize -> createContents -> contentsHeight -> scrollBlockHeight -> itemHeight.
    this.createContents();
    this.overallHeight();
    this.paint();
  }

  get innerWidth(): number {
    return Math.max(0, this.width - this.padding * 2);
  }

  get innerHeight(): number {
    return Math.max(0, this.height - this.padding * 2);
  }

  itemPadding(): number {
    return 6;
  }

  itemHeight(): number {
    return 36;
  }

  scrollBlockHeight(): number {
    return this.itemHeight();
  }

  contentsHeight(): number {
    return this.innerHeight;
  }

  overallHeight(): number {
    return this.innerHeight;
  }

  maxScrollY(): number {
    return Math.max(0, this.overallHeight() - this.innerHeight);
  }

  fittingHeight(numLines: number): number {
    return numLines * this.itemHeight() + this.padding * 2;
  }

  scrollX(): number {
    return this._scrollX;
  }

  scrollY(): number {
    return this._scrollY;
  }

  scrollBaseY(): number {
    return this._scrollBaseY;
  }

  scrollTo(_x: number, y: number): void {
    this._scrollY = Math.max(0, Math.min(y, this.maxScrollY()));
  }

  clearScrollStatus(): void {}

  createContents(): void {
    void this.contentsHeight();
    this.contents = new MockBitmap();
  }

  textWidth(text: string): number {
    return this.contents.measureTextWidth(text);
  }

  toLocal(point: { x: number; y: number }) {
    return { x: point.x, y: point.y };
  }

  paint(): void {}

  destroy(): void {}
}

describe('Window_NodeProperties', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('constructs safely when Window_Scrollable calls virtual sizing hooks during super(rect)', async () => {
    class MockRectangle {
      x: number;
      y: number;
      width: number;
      height: number;
      constructor(x: number, y: number, width: number, height: number) {
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;
      }
    }
    vi.stubGlobal('Rectangle', MockRectangle);
    vi.stubGlobal('Window_Scrollable', MockWindowScrollable);
    vi.stubGlobal('Window_HorzCommand', MockWindowScrollable);
    vi.stubGlobal('Window_Selectable', MockWindowScrollable);
    vi.stubGlobal('Window_Base', MockWindowScrollable);
    vi.stubGlobal('$gameSystem', { mainFontSize: () => 26 });
    vi.stubGlobal('ColorManager', { normalColor: () => '#fff', systemColor: () => '#8cf' });
    vi.stubGlobal('Graphics', { frameCount: 0 });
    vi.stubGlobal('TouchInput', { x: 0, y: 0, isClicked: () => false });

    const scene = new Game_SceneCore();
    vi.stubGlobal('$gameScene', scene);
    vi.stubGlobal('OpenMz', { SceneCore: { getEditorMeta } });

    const { Window_NodeProperties } = await import('../../src/ui/node-properties-window.ts');
    const win = new Window_NodeProperties(new Rectangle(0, 0, 320, 180));

    const node = new Node2D('hero');
    win.sync(node);
    expect(win.overallHeight()).toBeGreaterThan(0);

    win.destroy();
  });

  it('refreshes automatically on runtime connectionsChanged and scriptChanged signals', async () => {
    class MockRectangle {
      x: number;
      y: number;
      width: number;
      height: number;
      constructor(x: number, y: number, width: number, height: number) {
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;
      }
    }
    vi.stubGlobal('Rectangle', MockRectangle);
    vi.stubGlobal('Window_Scrollable', MockWindowScrollable);
    vi.stubGlobal('Window_HorzCommand', MockWindowScrollable);
    vi.stubGlobal('Window_Selectable', MockWindowScrollable);
    vi.stubGlobal('Window_Base', MockWindowScrollable);
    vi.stubGlobal('$gameSystem', { mainFontSize: () => 26 });
    vi.stubGlobal('ColorManager', { normalColor: () => '#fff', systemColor: () => '#8cf' });
    vi.stubGlobal('Graphics', { frameCount: 0 });
    vi.stubGlobal('TouchInput', { x: 0, y: 0, isClicked: () => false });

    const scene = new Game_SceneCore();
    vi.stubGlobal('$gameScene', scene);
    vi.stubGlobal('OpenMz', { SceneCore: { getEditorMeta } });

    const { Window_NodeProperties } = await import('../../src/ui/node-properties-window.ts');
    const win = new Window_NodeProperties(new Rectangle(0, 0, 320, 180));

    const root = new Node2D('root');
    const hero = root.addChild(new Node2D('hero'));
    win.sync(hero);
    const initialHeight = win.overallHeight();

    // Attaching a script triggers scriptChanged and expands the properties layout.
    const script = defineScript({ signals: { ping: defineSignal() } });
    scene.registerScript('heroScript', script);
    hero.attachScript('heroScript', script);
    win.sync(hero);
    const withScriptHeight = win.overallHeight();
    expect(withScriptHeight).toBeGreaterThan(initialHeight);

    // Adding an ancestor connection targeting hero triggers incoming connections refresh.
    root.connectAction({ from: 'hero', signal: 'ping', to: 'hero', action: 'hide' });
    win.sync(hero);
    const withIncomingHeight = win.overallHeight();
    expect(withIncomingHeight).toBeGreaterThan(withScriptHeight);

    // Detaching the script prunes the connection and shrinks the layout back to initialHeight.
    hero.detachScript();
    win.sync(hero);
    expect(win.overallHeight()).toBe(initialHeight);

    win.destroy();
  });
});
