import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { Spritesheet, Texture, TextureSource } from 'pixi.js';
import { assert, vi } from 'vitest';
import { installBitmapLoading } from '../../src/resource/bitmap.ts';
import { installEngineFileLoading } from '../../src/resource/engine.ts';

export { Spritesheet as TestSpritesheet };

const [core, managers] = await Promise.all([
  readFile(new URL('../../../../packages/core/src/rmmz_core.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../../../packages/core/src/rmmz_managers.ts', import.meta.url), 'utf8'),
]);
const engineSource = stripTypeScriptTypes(
  core.slice(core.indexOf('class Bitmap {'), core.indexOf('class Sprite extends')) +
    core.slice(core.indexOf('class WebAudio {'), core.indexOf('class Video {')) +
    managers.slice(managers.indexOf('class DataManager {'), managers.indexOf('declare namespace DataManager')) +
    managers.slice(managers.indexOf('class ImageManager {'), managers.indexOf('class EffectManager {')) +
    '\nObject.assign(globalThis, { Bitmap, DataManager, ImageManager, WebAudio });',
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
  DataManager?: typeof DataManager;
  ImageManager?: typeof ImageManager;
  WebAudio?: typeof WebAudio;
}

type FileBody = string | ArrayBuffer | number;

export function stubRequests(responses?: Record<string, FileBody>, protocol = 'https:') {
  const requests: Array<{ url: string; respond(body?: FileBody): void }> = [];
  const request = (url: string) =>
    new Promise<Response>((resolve, reject) => {
      const respond = (body?: FileBody) => {
        if (body === undefined) {
          reject(new TypeError(`Failed to load file "${url}".`));
        } else if (typeof body === 'number') {
          resolve(new Response(null, { status: body }));
        } else {
          resolve(new Response(body, { headers: { 'X-Resource': 'fixture' } }));
        }
      };
      requests.push({ url, respond });
      if (responses) {
        queueMicrotask(() => respond(responses[url]));
      }
    });
  class TestRequest {
    static DONE = 4;
    url = '';
    status = 0;
    statusText = '';
    response?: Blob;
    onload?: () => void;
    onerror?: () => void;

    open(_method: string, url: string): void {
      this.url = url;
    }

    getAllResponseHeaders(): string {
      return '';
    }

    send(): void {
      void request(this.url).then(
        async (res) => {
          this.response = await res.blob();
          this.onload?.();
        },
        () => this.onerror?.(),
      );
    }
  }
  vi.stubGlobal('location', { protocol, href: `${protocol}//localhost/game/index.html` });
  vi.stubGlobal('fetch', protocol === 'file:' ? () => Promise.reject(new TypeError('Unsupported protocol')) : request);
  vi.stubGlobal('XMLHttpRequest', TestRequest);
  return requests;
}

export function setupResourceEngine(encrypted = false) {
  const requests = stubRequests();
  const decryptArrayBuffer = vi.fn((bytes: ArrayBuffer) => bytes);
  const pixi = { ImageSource: TextureSource, CanvasSource: TextureSource, Texture, Spritesheet };
  const globals: EngineGlobals = {};
  const context = Object.assign(globals, {
    PIXI: pixi,
    Image: TestImage,
    window: {},
    document: { createElement: () => ({ getContext: () => ({}) }) },
    Utils: { hasEncryptedImages: () => encrypted, decryptArrayBuffer },
    URL,
    Blob,
  });
  runInNewContext(engineSource, context);
  assert(context.Bitmap);
  assert(context.DataManager);
  assert(context.ImageManager);
  assert(context.WebAudio);
  const engine = {
    Bitmap: context.Bitmap,
    DataManager: context.DataManager,
    ImageManager: context.ImageManager,
    WebAudio: context.WebAudio,
  };
  const catchException = vi.fn<(error: [string, string, () => void]) => void>();
  vi.stubGlobal('Bitmap', engine.Bitmap);
  vi.stubGlobal('DataManager', engine.DataManager);
  vi.stubGlobal('ImageManager', engine.ImageManager);
  vi.stubGlobal('WebAudio', engine.WebAudio);
  vi.stubGlobal('Utils', context.Utils);
  vi.stubGlobal('window', context.window);
  vi.stubGlobal('SceneManager', { catchException });
  vi.stubGlobal('PIXI', pixi);
  installBitmapLoading();
  installEngineFileLoading();
  const bitmap = (url: string) => engine.ImageManager.loadBitmapFromUrl(url);
  const image = (value: Bitmap) => {
    const loadedImage = value.image;
    assert.instanceOf(loadedImage, TestImage);
    return loadedImage;
  };
  return { ...engine, requests, decryptArrayBuffer, catchException, bitmap, image };
}
