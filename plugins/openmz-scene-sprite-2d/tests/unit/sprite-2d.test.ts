import { Game_SceneCore } from '@openmz/plugin-scene-core';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { Sprite2D } from '../../src/sprite-2d.ts';

const scene = new Game_SceneCore();
const crop = { x: 4, y: 8, width: 24, height: 32 };

beforeAll(async () => {
  vi.stubGlobal('$gameScene', scene);
  await import('../../src/index.ts');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

class TestBitmap {
  readonly width: number;
  readonly height: number;
  readonly #listeners: Array<(loaded: TestBitmap) => void> = [];
  #ready = false;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  isReady(): boolean {
    return this.#ready;
  }

  addLoadListener(listener: (loaded: TestBitmap) => void): void {
    if (this.#ready) {
      listener(this);
    } else {
      this.#listeners.push(listener);
    }
  }

  finish(): void {
    this.#ready = true;
    for (const listener of this.#listeners.splice(0)) {
      listener(this);
    }
  }
}

interface TestTexture {
  readonly defaultAnchor?: { x: number; y: number };
}

function setupView() {
  const pictures = new Map([
    ['Oak', new TestBitmap(64, 80)],
    ['Pine', new TestBitmap(48, 96)],
    ['Birch', new TestBitmap(72, 88)],
  ]);
  const loadPicture = vi.fn((name: string) => pictures.get(name));
  const emptyTexture = Object.freeze<TestTexture>({});
  const atlasViews: Array<TestAtlasSprite> = [];
  class TestAtlasSprite {
    texture = emptyTexture;
    anchor = { set: vi.fn() };
    destroy = vi.fn();

    constructor() {
      atlasViews.push(this);
    }
  }
  type Sheet = { textures: Record<string, TestTexture> };
  const pending = new Map<string, (sheet: Sheet) => void>();
  const loadAtlas = vi.fn(
    (url: string) =>
      new Promise<Sheet>((resolve) => {
        pending.set(url, resolve);
      }),
  );
  vi.stubGlobal('ImageManager', { loadPicture });
  vi.stubGlobal(
    'Sprite',
    class {
      scale = { set: vi.fn() };
      setFrame = vi.fn();
      addChild = vi.fn();
    },
  );
  vi.stubGlobal('PIXI', {
    RenderLayer: class {},
    Sprite: TestAtlasSprite,
    Texture: { EMPTY: emptyTexture },
    Assets: { load: loadAtlas },
  });
  const sprite = new Sprite();
  const view = { sprite, promptLayer: new PIXI.RenderLayer() };
  return { pictures, loadPicture, sprite, view, atlasViews, loadAtlas, pending, emptyTexture };
}

it('registers Sprite2D through the plugin entry and round-trips its appearance and position', () => {
  const data = {
    type: 'Sprite2D',
    id: 'oak',
    props: {
      frame: 5,
      columns: 3,
      rows: 2,
      x: 128,
      y: 96,
      picture: 'Oak',
      opacity: 180,
      visible: false,
      scaleX: -2,
      rotation: 0.5,
      region: crop,
    },
    children: [],
  };
  const restored = scene.instantiate(data);
  expect(restored).toBeInstanceOf(Sprite2D);
  expect(scene.serialize(restored)).toEqual({ ...data, props: { ...data.props, scaleY: 1, atlas: '' } });
  expect(() => scene.instantiate({ ...data, props: { region: { ...crop, width: 0 } } })).toThrow(/Sprite2D.region/u);
  expect(() => scene.instantiate({ ...data, props: { frame: -1 } })).toThrow(/Sprite2D.frame/u);
  expect(() => scene.instantiate({ ...data, props: { columns: 0 } })).toThrow(/Sprite2D.columns/u);
});

it('selects frames in row order and applies live grid and appearance changes', () => {
  const { pictures, loadPicture, sprite, view } = setupView();
  const oak = pictures.get('Oak');
  oak?.finish();
  const node = new Sprite2D('oak');
  node.picture = 'Oak';
  node.columns = 2;
  node.rows = 2;
  node.frame = 3;
  node.region = crop;
  const unbind = scene.bindNodeView(node, 'openmz-scene-map/2d', view);

  expect(node.frameCount).toBe(4);
  expect(sprite.bitmap).toBe(oak);
  expect(sprite.setFrame).toHaveBeenLastCalledWith(16, 24, 12, 16);
  node.frame = 1;
  expect(sprite.setFrame).toHaveBeenLastCalledWith(16, 8, 12, 16);
  node.region = null;
  expect(sprite.setFrame).toHaveBeenLastCalledWith(32, 0, 32, 40);
  node.rows = 1;
  node.columns = 1;
  expect(sprite.setFrame).toHaveBeenLastCalledWith(0, 0, 64, 80);
  node.columns = 2;
  expect(sprite.setFrame).toHaveBeenLastCalledWith(32, 0, 32, 80);
  expect(sprite.visible).toBe(true);
  expect(sprite.opacity).toBe(255);
  expect(sprite.scale.set).toHaveBeenLastCalledWith(1, 1);
  expect(sprite.rotation).toBe(0);

  node.visible = false;
  node.opacity = 128;
  node.scaleX = -2;
  node.scaleY = 1.5;
  node.rotation = 0.5;

  expect(sprite.visible).toBe(false);
  expect(sprite.opacity).toBe(128);
  expect(sprite.scale.set).toHaveBeenLastCalledWith(-2, 1.5);
  expect(sprite.rotation).toBe(0.5);
  expect(loadPicture).toHaveBeenCalledExactlyOnceWith('Oak');
  unbind();
});

it('uses the current frame after loading and ignores old loads or changes after unbinding', () => {
  const { pictures, loadPicture, sprite, view } = setupView();
  const node = new Sprite2D('tree');
  node.picture = 'Oak';
  const unbind = scene.bindNodeView(node, 'openmz-scene-map/2d', view);

  node.picture = 'Pine';
  node.columns = 2;
  node.rows = 3;
  node.frame = 4;
  pictures.get('Oak')?.finish();
  expect(sprite.setFrame).not.toHaveBeenCalled();
  expect(sprite.bitmap).toBe(pictures.get('Pine'));
  pictures.get('Pine')?.finish();
  expect(sprite.setFrame).toHaveBeenCalledExactlyOnceWith(0, 64, 24, 32);

  node.picture = 'Birch';
  unbind();
  node.picture = 'Oak';
  node.visible = false;
  pictures.get('Birch')?.finish();
  expect(sprite.setFrame).toHaveBeenCalledTimes(1);
  expect(sprite.visible).toBe(true);
  expect(loadPicture.mock.calls).toEqual([['Oak'], ['Pine'], ['Birch']]);

  const unbindAgain = scene.bindNodeView(node, 'openmz-scene-map/2d', view);
  expect(sprite.bitmap).toBe(pictures.get('Oak'));
  expect(sprite.visible).toBe(false);
  expect(sprite.setFrame).toHaveBeenCalledTimes(2);
  expect(sprite.setFrame).toHaveBeenLastCalledWith(0, 52, 32, 26);
  unbindAgain();
});

it('uses Pixi textures for atlas frames and ignores stale loads after switching sources or unbinding', async () => {
  const { pictures, sprite, view, atlasViews, loadAtlas, loadPicture, pending, emptyTexture } = setupView();
  const node = new Sprite2D('atlas');
  node.picture = 'Oak';
  node.atlas = 'old.json';
  node.frame = 'oak';
  const data = scene.serialize(node);
  expect(data.props).toMatchObject({ atlas: 'old.json', frame: 'oak' });
  expect(scene.serialize(scene.instantiate(data))).toEqual(data);
  const unbind = scene.bindNodeView(node, 'openmz-scene-map/2d', view);
  const [atlasView] = atlasViews;
  const oak = { defaultAnchor: { x: 0.35, y: 0.9 } };
  const lantern = { defaultAnchor: { x: 0.6, y: 0.95 } };

  node.atlas = 'packed.json';
  node.frame = 'lantern';
  pending.get('old.json')?.({ textures: { lantern: oak } });
  await Promise.resolve();
  expect(atlasView.texture).toBe(emptyTexture);
  pending.get('packed.json')?.({ textures: { oak, lantern } });
  await Promise.resolve();
  expect(atlasView.texture).toBe(lantern);
  expect(atlasView.anchor.set).toHaveBeenLastCalledWith(0.6, 0.95);
  expect(sprite.addChild).toHaveBeenCalledExactlyOnceWith(atlasView);

  node.frame = 'oak';
  expect(atlasView.texture).toBe(oak);
  node.frame = 1;
  expect(atlasView.texture).toBe(lantern);
  node.atlas = '';
  expect(atlasView.destroy).toHaveBeenCalledExactlyOnceWith();
  expect(sprite.bitmap).toBe(pictures.get('Oak'));
  expect(loadPicture).toHaveBeenLastCalledWith('Oak');

  node.atlas = 'pending.json';
  const [, pendingView] = atlasViews;
  unbind();
  pending.get('pending.json')?.({ textures: { oak, lantern } });
  await Promise.resolve();
  expect(loadAtlas.mock.calls).toEqual([['old.json'], ['packed.json'], ['pending.json']]);
  expect(pendingView.destroy).toHaveBeenCalledExactlyOnceWith();
  expect(pendingView.texture).toBe(emptyTexture);
});
