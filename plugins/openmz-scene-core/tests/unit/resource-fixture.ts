import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { Spritesheet, Texture, TextureSource } from 'pixi.js';
import { assert, vi } from 'vitest';
import { installBitmapLoading } from '../../src/resource/bitmap.ts';

export { Spritesheet as TestSpritesheet };

const [core, managers] = await Promise.all([
  readFile(new URL('../../../../packages/core/src/rmmz_core.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../../../packages/core/src/rmmz_managers.ts', import.meta.url), 'utf8'),
]);
const engineSource = stripTypeScriptTypes(
  core.slice(core.indexOf('class Bitmap {'), core.indexOf('class Sprite extends')) +
    managers.slice(managers.indexOf('class ImageManager {'), managers.indexOf('class EffectManager {')) +
    '\nglobalThis.Bitmap = Bitmap; globalThis.ImageManager = ImageManager;',
);

class TestImage {
  width = 0;
  height = 0;
  src = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;

  succeed(): void {
    this.width = 32;
    this.height = 32;
    this.onload?.();
  }

  fail(): void {
    this.onerror?.();
  }
}

interface EngineGlobals {
  Bitmap?: typeof Bitmap;
  ImageManager?: typeof ImageManager;
}

export function setupImageEngine(encrypted = false) {
  const requests: Array<{ url: string; respond: () => void }> = [];
  class TestRequest {
    url = '';
    status = 200;
    response = new Uint8Array([1, 2, 3]).buffer;
    onload: (() => void) | null = null;

    open(_method: string, url: string): void {
      this.url = url;
    }

    send(): void {
      requests.push({ url: this.url, respond: () => this.onload?.() });
    }
  }
  const decryptArrayBuffer = vi.fn((bytes: ArrayBuffer) => bytes);
  const pixi = { ImageSource: TextureSource, CanvasSource: TextureSource, Texture, Spritesheet };
  const globals: EngineGlobals = {};
  const context = Object.assign(globals, {
    PIXI: pixi,
    Image: TestImage,
    XMLHttpRequest: TestRequest,
    document: { createElement: () => ({ getContext: () => ({}) }) },
    Utils: { hasEncryptedImages: () => encrypted, decryptArrayBuffer },
    URL,
    Blob,
  });
  runInNewContext(engineSource, context);
  assert(context.Bitmap);
  assert(context.ImageManager);
  const engine = { Bitmap: context.Bitmap, ImageManager: context.ImageManager };
  const catchException = vi.fn<(error: [string, string, () => void]) => void>();
  vi.stubGlobal('Bitmap', engine.Bitmap);
  vi.stubGlobal('ImageManager', engine.ImageManager);
  vi.stubGlobal('SceneManager', { catchException });
  vi.stubGlobal('PIXI', pixi);
  installBitmapLoading();
  const bitmap = (url: string) => engine.ImageManager.loadBitmapFromUrl(url);
  const image = (value: Bitmap) => {
    const loadedImage = value.image;
    assert.instanceOf(loadedImage, TestImage);
    return loadedImage;
  };
  return { ...engine, requests, decryptArrayBuffer, catchException, bitmap, image };
}
