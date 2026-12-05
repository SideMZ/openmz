import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResourceManager } from '../../src/resource/resource-manager';
import { normalizeResourceDir, ResourceNotFoundError, resolveResourceUri } from '../../src/resource/uri';

function stubRequests(responses: Record<string, string | ArrayBuffer | number>, protocol = 'https:') {
  vi.stubGlobal('location', { protocol });
  vi.stubGlobal('fetch', (url: string) => {
    const body = responses[url];
    if (body === undefined) {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    const response = typeof body === 'number' ? new Response(null, { status: body }) : new Response(body);
    return Promise.resolve(response);
  });
}

afterEach(() => {
  ResourceManager.resourceDir = '';
  ResourceManager.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('res:// resource resolution and ResourceManager', () => {
  it('resolves res:// URIs against resourceDir and rejects traversal or malformed paths', () => {
    expect(() => new ResourceManager()).toThrow(/static class/);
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

    ResourceManager.resourceDir = 'custom/';
    expect(ResourceManager.resourceDir).toBe('custom');
    expect(ResourceManager.resolve('res://img/oak.png')).toBe('custom/img/oak.png');
    ResourceManager.resourceDir = '/root/assets/';
    expect(ResourceManager.resolve('res://img/oak.png')).toBe('/root/assets/img/oak.png');
  });

  it('distinguishes HTTP 404 from server, network and JSON parse errors', async () => {
    stubRequests({
      'data/scenes/Map001.json': '{"ok":true}',
      'data/scenes/Map404.json': 404,
      'data/scenes/Map500.json': 500,
      'data/scenes/Broken.json': '{invalid',
    });
    await expect(ResourceManager.loadOptionalJson('res://data/scenes/Offline.json')).rejects.toThrow(/Failed to fetch/);
    await expect(ResourceManager.loadJson('res://data/scenes/Map001.json')).resolves.toEqual({ ok: true });
    await expect(ResourceManager.loadOptionalJson('res://data/scenes/Map404.json')).resolves.toBeUndefined();
    await expect(ResourceManager.loadJson('res://data/scenes/Map404.json')).rejects.toSatisfy(ResourceNotFoundError.is);
    await expect(ResourceManager.loadOptionalJson('res://data/scenes/Map500.json')).rejects.toThrow(/HTTP 500/);
    await expect(ResourceManager.loadOptionalJson('res://data/scenes/Broken.json')).rejects.toThrow(SyntaxError);
  });

  it('loads local JSON and treats rejected file requests as missing files', async () => {
    stubRequests({ 'Map001.json': '{"id":"root"}' }, 'file:');
    await expect(ResourceManager.loadJson('res://Map001.json')).resolves.toMatchObject({ id: 'root' });
    await expect(ResourceManager.loadOptionalJson('res://Map999.json')).resolves.toBeUndefined();
    await expect(ResourceManager.loadJson('res://Map999.json')).rejects.toSatisfy(ResourceManager.isNotFoundError);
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
    vi.stubGlobal('Utils', { hasEncryptedImages: () => false });
    vi.stubGlobal('PIXI', { Assets: { load: assetsLoad } });

    ResourceManager.resourceDir = 'assets';
    await expect(ResourceManager.loadTexture('res://img/oak.png')).resolves.toBe(oakTexture);
    await expect(ResourceManager.loadAtlas('res://img/hero.json')).resolves.toBe(atlasSheet);
    await expect(ResourceManager.loadTexture('res://img/missing.png')).rejects.toThrow(/PixiJS texture/);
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

    stubRequests({
      'img/trees/oak.png_': new Uint8Array([9, 9, 9]).buffer,
      'img/atlas/chars.json': JSON.stringify({
        frames: { idle: { frame: { x: 0, y: 0, w: 16, h: 16 } } },
        meta: { image: '../trees/oak.png' },
      }),
    });
    vi.stubGlobal('Utils', {
      hasEncryptedImages: () => true,
      decryptArrayBuffer,
    });
    vi.stubGlobal('PIXI', { Assets: { load: assetsLoad }, Spritesheet: FakeSpritesheet });

    const [first, second] = await Promise.all([
      ResourceManager.loadTexture('res://img/trees/oak.png'),
      ResourceManager.loadTexture('res://img/trees/oak.png'),
    ]);
    expect(first).toBe(createdTexture);
    expect(second).toBe(createdTexture);
    expect(decryptArrayBuffer).toHaveBeenCalledOnce();
    expect(assetsLoad).toHaveBeenCalledExactlyOnceWith({ src: 'blob:decrypted-1', parser: 'texture' });
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:decrypted-1');

    // Atlas referencing ../trees/oak.png reuses the cached decrypted texture.
    const sheet = await ResourceManager.loadAtlas('res://img/atlas/chars.json');
    expect(sheet.textures).toEqual({ idle: { id: 'idle-frame' } });
    expect(decryptArrayBuffer).toHaveBeenCalledOnce();
    expect(parsedSheets).toHaveLength(1);
    expect(parsedSheets[0].options).toMatchObject({
      texture: createdTexture,
      resolutionFilename: 'img/trees/oak.png',
    });

    ResourceManager.clear();
    await ResourceManager.loadTexture('res://img/trees/oak.png');
    expect(decryptArrayBuffer).toHaveBeenCalledTimes(2);
  });
});
