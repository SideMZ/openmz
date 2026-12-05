import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeResourceDir, ResourceNotFoundError, resolveResourceUri } from '../../src/core/resource';
import { Game_SceneCore } from '../../src/core/scene';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('res:// resource resolution and unified loader', () => {
  it('resolves res:// URIs against resourceDir and rejects traversal or malformed paths', () => {
    expect(normalizeResourceDir('')).toBe('');
    expect(normalizeResourceDir(String.raw` ./assets\scene/ `)).toBe('assets/scene');
    expect(normalizeResourceDir('/static/scene/')).toBe('/static/scene');
    expect(() => normalizeResourceDir('../escape')).toThrow(/\.\./);

    expect(resolveResourceUri('res://img/trees/oak.png')).toBe('img/trees/oak.png');
    expect(resolveResourceUri('res://img/trees/my oak.png', 'assets/scene/')).toBe(
      'assets/scene/img/trees/my%20oak.png',
    );
    expect(resolveResourceUri('res://data/scenes/Map001.json', '/game')).toBe('/game/data/scenes/Map001.json');

    for (const invalid of [
      '',
      'img/oak.png',
      'res://',
      'res:///img/oak.png',
      'res://img//oak.png',
      'res://img/oak.png/',
      'res://img/../oak.png',
      'res://img/./oak.png',
      String.raw`res://img\oak.png`,
      'res://img/oak.png?v=1',
      'res://img/oak.png#frag',
    ]) {
      expect(() => resolveResourceUri(invalid)).toThrow(TypeError);
    }

    const scene = new Game_SceneCore('custom/');
    expect(scene.resourceDir).toBe('custom');
    expect(scene.resolveResource('res://img/oak.png')).toBe('custom/img/oak.png');
    scene.resourceDir = '/root/assets/';
    expect(scene.resolveResource('res://img/oak.png')).toBe('/root/assets/img/oak.png');
  });

  it('loads JSON via fetch and distinguishes 404 from server or parse errors', async () => {
    vi.stubGlobal('Utils', { isNwjs: () => false, hasEncryptedImages: () => false });
    const fetchMock = vi.fn((url: string) => {
      if (url === 'data/scenes/Map001.json') {
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }
      if (url === 'data/scenes/Map404.json') {
        return Promise.resolve(new Response('not found', { status: 404 }));
      }
      if (url === 'data/scenes/Map500.json') {
        return Promise.resolve(new Response('error', { status: 500 }));
      }
      return Promise.resolve(new Response('{invalid', { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const scene = new Game_SceneCore();
    await expect(scene.loadJson('res://data/scenes/Map001.json')).resolves.toEqual({ ok: true });
    await expect(scene.loadOptionalJson('res://data/scenes/Map404.json')).resolves.toBeUndefined();
    await expect(scene.loadJson('res://data/scenes/Map404.json')).rejects.toSatisfy(ResourceNotFoundError.is);
    await expect(scene.loadOptionalJson('res://data/scenes/Map500.json')).rejects.toThrow(/HTTP 500/);
    await expect(scene.loadOptionalJson('res://data/scenes/Broken.json')).rejects.toThrow(SyntaxError);
  });

  it('loads local JSON files in NW.js mode and returns undefined for missing optional files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openmz-scene-res-'));
    try {
      writeFileSync(join(dir, 'Map001.json'), JSON.stringify({ type: 'Node', id: 'root', props: {}, children: [] }));
      vi.stubGlobal('Utils', { isNwjs: () => true, hasEncryptedImages: () => false });
      const scene = new Game_SceneCore(dir);
      await expect(scene.loadJson('res://Map001.json')).resolves.toMatchObject({ id: 'root' });
      await expect(scene.loadOptionalJson('res://Map999.json')).resolves.toBeUndefined();
      await expect(scene.loadJson('res://Map999.json')).rejects.toSatisfy(ResourceNotFoundError.is);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('delegates unencrypted textures and atlases directly to PIXI.Assets', async () => {
    const oakTexture = { id: 'oak-tex' };
    const atlasSheet = { textures: { walk: { id: 'walk-tex' } } };
    const assetsLoad = vi.fn((input: unknown) => {
      if (input === 'assets/img/oak.png') {
        return Promise.resolve(oakTexture);
      }
      if (input === 'assets/img/hero.json') {
        return Promise.resolve(atlasSheet);
      }
      return Promise.resolve(null);
    });
    vi.stubGlobal('Utils', { isNwjs: () => false, hasEncryptedImages: () => false });
    vi.stubGlobal('PIXI', { Assets: { load: assetsLoad } });

    const scene = new Game_SceneCore('assets');
    await expect(scene.loadTexture('res://img/oak.png')).resolves.toBe(oakTexture);
    await expect(scene.loadAtlas('res://img/hero.json')).resolves.toBe(atlasSheet);
    await expect(scene.loadTexture('res://img/missing.png')).rejects.toThrow(/PixiJS texture/);
  });

  it('decrypts encrypted textures and spritesheet images with caching and blob cleanup', async () => {
    const decryptedBytes = new Uint8Array([1, 2, 3, 4]).buffer;
    const decryptArrayBuffer = vi.fn(() => decryptedBytes);
    const parsedSheets: Array<{ options: unknown; parsed: boolean }> = [];
    class FakeSpritesheet {
      textures: Record<string, { id: string }> = {};
      options: unknown;
      constructor(options: unknown) {
        this.options = options;
      }
      parse(): Promise<void> {
        this.textures = { idle: { id: 'idle-frame' } };
        parsedSheets.push({ options: this.options, parsed: true });
        return Promise.resolve();
      }
    }
    const createdTexture = { id: 'decrypted-tex' };
    const assetsLoad = vi.fn(() => Promise.resolve(createdTexture));
    const createObjectURL = vi.fn(() => 'blob:decrypted-1');
    const revokeObjectURL = vi.fn();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);

    const fetchMock = vi.fn((url: string) => {
      if (url === 'img/trees/oak.png_') {
        return Promise.resolve(new Response(new Uint8Array([9, 9, 9]), { status: 200 }));
      }
      if (url === 'img/atlas/chars.json') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              frames: { idle: { frame: { x: 0, y: 0, w: 16, h: 16 } } },
              meta: { image: '../trees/oak.png' },
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response('missing', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('Utils', {
      isNwjs: () => false,
      hasEncryptedImages: () => true,
      decryptArrayBuffer,
    });
    vi.stubGlobal('PIXI', { Assets: { load: assetsLoad }, Spritesheet: FakeSpritesheet });

    const scene = new Game_SceneCore();
    const [first, second] = await Promise.all([
      scene.loadTexture('res://img/trees/oak.png'),
      scene.loadTexture('res://img/trees/oak.png'),
    ]);
    expect(first).toBe(createdTexture);
    expect(second).toBe(createdTexture);
    expect(decryptArrayBuffer).toHaveBeenCalledOnce();
    expect(assetsLoad).toHaveBeenCalledExactlyOnceWith({ src: 'blob:decrypted-1', parser: 'texture' });
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:decrypted-1');

    // Atlas referencing ../trees/oak.png reuses the cached decrypted texture.
    const sheet = await scene.loadAtlas('res://img/atlas/chars.json');
    expect(sheet.textures).toEqual({ idle: { id: 'idle-frame' } });
    expect(decryptArrayBuffer).toHaveBeenCalledOnce();
    expect(parsedSheets).toHaveLength(1);
    expect(parsedSheets[0].options).toMatchObject({
      texture: createdTexture,
      resolutionFilename: 'img/trees/oak.png',
    });

    scene.clearResourceCache();
    await scene.loadTexture('res://img/trees/oak.png');
    expect(decryptArrayBuffer).toHaveBeenCalledTimes(2);
  });
});
