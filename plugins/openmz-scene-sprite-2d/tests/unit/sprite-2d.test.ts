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

function setupView() {
  const pictures = new Map([
    ['Oak', new TestBitmap(64, 80)],
    ['Pine', new TestBitmap(48, 96)],
    ['Birch', new TestBitmap(72, 88)],
  ]);
  const loadPicture = vi.fn((name: string) => pictures.get(name));
  vi.stubGlobal('ImageManager', { loadPicture });
  vi.stubGlobal(
    'Sprite',
    class {
      scale = { set: vi.fn() };
      setFrame = vi.fn();
    },
  );
  vi.stubGlobal('PIXI', { RenderLayer: class {} });
  const sprite = new Sprite();
  const view = { sprite, promptLayer: new PIXI.RenderLayer() };
  return { pictures, loadPicture, sprite, view };
}

it('registers Sprite2D through the plugin entry and round-trips its appearance and position', () => {
  const data = {
    type: 'Sprite2D',
    id: 'oak',
    props: { x: 128, y: 96, picture: 'Oak', opacity: 180, visible: false, scaleX: -2, rotation: 0.5, frame: crop },
    children: [],
  };
  const restored = scene.instantiate(data);
  expect(restored).toBeInstanceOf(Sprite2D);
  expect(scene.serialize(restored)).toEqual({ ...data, props: { ...data.props, scaleY: 1 } });
  expect(() => scene.instantiate({ ...data, props: { frame: { ...crop, width: 0 } } })).toThrow(/Sprite2D.frame/u);
});

it('applies live appearance changes and restores full images when the crop is cleared', () => {
  const { pictures, loadPicture, sprite, view } = setupView();
  const oak = pictures.get('Oak');
  oak?.finish();
  const node = new Sprite2D('oak');
  node.picture = 'Oak';
  node.frame = crop;
  const unbind = scene.bindNodeView(node, 'openmz-scene-map/2d', view);

  expect(sprite.bitmap).toBe(oak);
  expect(sprite.setFrame).toHaveBeenLastCalledWith(4, 8, 24, 32);
  expect(sprite.visible).toBe(true);
  expect(sprite.opacity).toBe(255);
  expect(sprite.scale.set).toHaveBeenLastCalledWith(1, 1);
  expect(sprite.rotation).toBe(0);

  node.visible = false;
  node.opacity = 128;
  node.scaleX = -2;
  node.scaleY = 1.5;
  node.rotation = 0.5;
  node.frame = null;

  expect(sprite.visible).toBe(false);
  expect(sprite.opacity).toBe(128);
  expect(sprite.scale.set).toHaveBeenLastCalledWith(-2, 1.5);
  expect(sprite.rotation).toBe(0.5);
  expect(sprite.setFrame).toHaveBeenLastCalledWith(0, 0, 64, 80);
  expect(loadPicture).toHaveBeenCalledExactlyOnceWith('Oak');
  unbind();
});

it('uses the latest crop after loading and ignores old loads or changes after unbinding', () => {
  const { pictures, loadPicture, sprite, view } = setupView();
  const node = new Sprite2D('tree');
  node.picture = 'Oak';
  const unbind = scene.bindNodeView(node, 'openmz-scene-map/2d', view);

  node.picture = 'Pine';
  node.frame = crop;
  pictures.get('Oak')?.finish();
  expect(sprite.setFrame).not.toHaveBeenCalled();
  expect(sprite.bitmap).toBe(pictures.get('Pine'));
  pictures.get('Pine')?.finish();
  expect(sprite.setFrame).toHaveBeenCalledExactlyOnceWith(4, 8, 24, 32);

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
  unbindAgain();
});
