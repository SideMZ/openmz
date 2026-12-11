import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import { ResourceManager } from '../../src/resource/manager.ts';
import { normalizeResourceDir, ResourceNotFoundError, resolveResourceUri } from '../../src/resource/uri.ts';
import { Game_SceneCore } from '../../src/scene/scene.ts';
import { setupResourceEngine, stubRequests, TestSpritesheet } from './resource-fixture.ts';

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
    await expect(ResourceManager.loadOptionalJson('res://data/scenes/Offline.json')).rejects.toThrow(
      /Failed to load file/,
    );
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

  it('shares database reads with res:// callers and preserves the MZ load and error hooks', async () => {
    const { DataManager, requests } = setupResourceEngine();
    ResourceManager.resourceDir = 'data';
    const name = '$dataActors';
    const src = 'Actors.json';
    const url = 'data/Actors.json';
    const uri = 'res://Actors.json';
    const hook = vi.spyOn(DataManager, 'onXhrLoad');
    const data = '[null,{"note":"<hero>"}]';

    expect(DataManager.loadDataFile(name, src)).toBeUndefined();
    expect(window.$dataActors).toBeNull();
    const missing = ResourceManager.loadOptionalJson(uri);
    requests[0].respond(404);
    await expect(missing).resolves.toBeUndefined();
    await vi.waitFor(() =>
      expect(hook).toHaveBeenCalledWith(expect.objectContaining({ status: 404, readyState: 4 }), name, src, url),
    );
    expect(DataManager._errors).toEqual([{ name, src, url }]);

    DataManager.loadDataFile(name, src);
    const parsed = ResourceManager.loadJson(uri);
    requests[1].respond(data);
    await expect(parsed).resolves.toEqual([null, { note: '<hero>' }]);
    await vi.waitFor(() => expect(window.$dataActors?.[1]?.meta).toEqual({ hero: true }));
    const response = hook.mock.calls[1][0];
    expect(response).toBeInstanceOf(XMLHttpRequest);
    expect(response.responseText).toBe(data);
    expect(response.getResponseHeader('x-resource')).toBe('fixture');
    const first = window.$dataActors;
    DataManager.loadDataFile(name, src);
    await expect(ResourceManager.loadText(uri)).resolves.toBe(data);
    expect(new TextDecoder().decode(await ResourceManager.loadBinary('./data/Actors.json'))).toBe(data);
    await vi.waitFor(() => expect(window.$dataActors).toEqual(first));
    expect(window.$dataActors).not.toBe(first);
    expect(requests.map((request) => request.url)).toEqual([url, url]);
  });

  it('shares local audio reads and gives binary callers their own buffers', async () => {
    const { WebAudio, requests } = setupResourceEngine();
    const url = 'audio/se/Bell.ogg_';
    const uri = `res://${url}`;
    const audio = new WebAudio('audio/se/Bell.ogg');
    const update = vi.spyOn(audio, '_updateBuffer').mockImplementation(() => {});
    expect(audio._startXhrLoading(url)).toBeUndefined();
    const read = ResourceManager.loadBinary(uri);
    requests[0].respond(new Uint8Array([4, 5]).buffer);
    const bytes = new Uint8Array(await read);
    bytes[0] = 0;
    await vi.waitFor(() => expect(audio._isLoaded).toBe(true));
    expect(Array.from(audio._data!)).toEqual([4, 5]);
    expect(update).toHaveBeenCalledOnce();
    expect(new Uint8Array(await ResourceManager.loadBinary(uri))).toEqual(new Uint8Array([4, 5]));
    expect(requests).toHaveLength(1);
  });

  it('keeps the newest file when a superseded request fails and rereads unloaded files', async () => {
    const requests = stubRequests();
    const uri = 'res://scene.json';
    const old = ResourceManager.loadText(uri);
    const fresh = ResourceManager.loadText(uri, { reload: true });
    requests[1].respond('new');
    requests[0].respond();
    await expect(old).rejects.toThrow(/Failed to load file/);
    await expect(fresh).resolves.toBe('new');
    await expect(ResourceManager.loadText(uri)).resolves.toBe('new');

    ResourceManager.unload(uri);
    const next = ResourceManager.loadText(uri);
    requests[2].respond('next');
    await expect(next).resolves.toBe('next');
    expect(requests).toHaveLength(3);
  });

  it('shares ImageManager bitmaps and deduplicates concurrent texture loads without PIXI.Assets', async () => {
    const { bitmap, image } = setupResourceEngine();
    const shared = bitmap('img/trees/oak.png');
    const first = ResourceManager.loadTexture('res://img/trees/oak.png');
    const second = ResourceManager.loadTexture('res://img/trees/oak.png');
    expect(first).toBe(second);
    image(shared).succeed();
    const texture = await first;
    expect(texture.source).toBe(shared.textureSource);
    expect(ResourceManager.getTexture('res://img/trees/oak.png')).toBe(texture);
    await expect(ResourceManager.loadTexture('res://img/trees/oak.png')).resolves.toBe(texture);
  });

  it('builds atlases sharing the image source with MZ and standalone textures', async () => {
    const { bitmap, image } = setupResourceEngine();
    stubRequests({
      'img/atlas/chars.json': JSON.stringify({
        frames: { idle: { frame: { x: 0, y: 0, w: 16, h: 16 } } },
        meta: { image: '../trees/oak.png', scale: '2' },
      }),
    });
    const shared = bitmap('img/trees/oak.png');
    image(shared).succeed();
    const texture = await ResourceManager.loadTexture('res://img/trees/oak.png');
    const first = ResourceManager.loadAtlas('res://img/atlas/chars.json');
    const second = ResourceManager.loadAtlas('res://img/atlas/chars.json');
    expect(first).toBe(second);
    const sheet = await first;
    expect(sheet.textures.idle.source).toBe(texture.source);
    expect(sheet.textureSource).toBe(shared.textureSource);
    expect(shared.textureSource.resolution).toBe(1);
    expect(texture.width).toBe(32);
    expect(sheet.textures.idle.width).toBe(16);
    expect(ResourceManager.getAtlas('res://img/atlas/chars.json')).toBe(sheet);
  });

  it('lets MZ decrypt a shared bitmap only once', async () => {
    const { bitmap, image, requests, decryptArrayBuffer } = setupResourceEngine(true);
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const shared = bitmap('img/trees/oak.png');
    const task = ResourceManager.loadTexture('res://img/trees/oak.png');
    expect(requests.map(({ url }) => url)).toEqual(['img/trees/oak.png_']);
    requests[0].respond(new Uint8Array([1, 2, 3]).buffer);
    await vi.waitFor(() => expect(decryptArrayBuffer).toHaveBeenCalledOnce());
    const blobUrl = image(shared).src;
    image(shared).succeed();
    const texture = await task;
    expect(texture.source).toBe(shared.textureSource);
    expect(decryptArrayBuffer).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledExactlyOnceWith(blobUrl);
    ResourceManager.clear();
    const reloaded = await ResourceManager.loadTexture('res://img/trees/oak.png');
    expect(reloaded).not.toBe(texture);
    expect(reloaded.source).toBe(shared.textureSource);
    expect(requests).toHaveLength(1);
    expect(decryptArrayBuffer).toHaveBeenCalledOnce();
  });

  it('invalidates derived caches on map transfer while retaining system images and scene data', async () => {
    const { ImageManager, bitmap, image } = setupResourceEngine();
    stubRequests({
      'img/hero.json': JSON.stringify({
        frames: { idle: { frame: { x: 0, y: 0, w: 16, h: 16 } } },
        meta: { image: 'hero.png' },
      }),
    });
    const shared = bitmap('img/hero.png');
    const system = bitmap('img/system/Window.png');
    image(shared).succeed();
    image(system).succeed();
    const texture = await ResourceManager.loadTexture('res://img/hero.png');
    const systemTexture = await ResourceManager.loadTexture('res://img/system/Window.png');
    const sheet = await ResourceManager.loadAtlas('res://img/hero.json');
    const frame = sheet.textures.idle;
    const scene = new Game_SceneCore();
    scene.registerScene('res://scene.json', { type: 'Node', id: 'root', props: {}, children: [] });
    ImageManager.clear();
    expect(texture.destroyed).toBe(true);
    expect(frame.destroyed).toBe(true);
    expect(ResourceManager.getTexture('res://img/hero.png')).toBeUndefined();
    expect(ResourceManager.getAtlas('res://img/hero.json')).toBeUndefined();
    expect(ResourceManager.getTexture('res://img/system/Window.png')).toBe(systemTexture);
    expect(scene.getScene('res://scene.json')?.id).toBe('root');
    const reload = ResourceManager.loadTexture('res://img/hero.png');
    const next = bitmap('img/hero.png');
    expect(next).not.toBe(shared);
    image(next).succeed();
    expect((await reload).source).toBe(next.textureSource);
  });

  it('unloads derived objects without destroying shared bitmaps or other atlas users', async () => {
    const { bitmap, image } = setupResourceEngine();
    stubRequests({
      'img/hero.json': JSON.stringify({
        frames: { idle: { frame: { x: 0, y: 0, w: 16, h: 16 } } },
        meta: { image: 'hero.png' },
      }),
    });
    const shared = bitmap('img/hero.png');
    image(shared).succeed();
    const texture = await ResourceManager.loadTexture('res://img/hero.png');
    const sheet = await ResourceManager.loadAtlas('res://img/hero.json');
    const frame = sheet.textures.idle;
    ResourceManager.unload('res://img/hero.png');
    expect(texture.destroyed).toBe(true);
    expect(shared.textureSource.destroyed).toBe(false);
    expect(frame.destroyed).toBe(false);
    expect(ResourceManager.getAtlas('res://img/hero.json')).toBe(sheet);
    ResourceManager.unload('res://img/hero.json');
    expect(frame.destroyed).toBe(true);
    expect(shared.textureSource.destroyed).toBe(false);
    const reload = await ResourceManager.loadTexture('res://img/hero.png');
    expect(reload.source).toBe(shared.textureSource);
    ResourceManager.clear();
    expect(reload.destroyed).toBe(true);
    expect(shared.textureSource.destroyed).toBe(false);
  });

  it.each(['unload', 'clear', 'transfer'] as const)(
    'cancels a pending bitmap on %s without allowing stale results back into the cache',
    async (action) => {
      const { ImageManager, bitmap, image } = setupResourceEngine();
      const pending = ResourceManager.loadTexture('res://img/hero.png');
      const oldBitmap = bitmap('img/hero.png');
      const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      if (action === 'unload') {
        ResourceManager.unload('res://img/hero.png');
      } else if (action === 'clear') {
        ResourceManager.clear();
      } else {
        ImageManager.clear();
      }
      await rejected;
      image(oldBitmap).succeed();
      expect(ResourceManager.getTexture('res://img/hero.png')).toBeUndefined();
      const reload = ResourceManager.loadTexture('res://img/hero.png');
      const current = bitmap('img/hero.png');
      image(current).succeed();
      expect((await reload).source).toBe(current.textureSource);
    },
  );

  it('cancels an atlas while its JSON is loading', async () => {
    const { bitmap, image } = setupResourceEngine();
    const requests = stubRequests();
    const text = ResourceManager.loadText('res://img/hero.json');
    const task = ResourceManager.loadAtlas('res://img/hero.json');
    const rejected = expect(task).rejects.toMatchObject({ name: 'AbortError' });
    ResourceManager.unload('res://img/hero.json');
    await rejected;
    requests[0].respond('{}');
    await expect(text).resolves.toBe('{}');
    expect(ResourceManager.getAtlas('res://img/hero.json')).toBeUndefined();
    stubRequests({ 'img/hero.json': JSON.stringify({ frames: {}, meta: { image: 'hero.png' } }) });
    const shared = bitmap('img/hero.png');
    image(shared).succeed();
    const sheet = await ResourceManager.loadAtlas('res://img/hero.json');
    expect(sheet.textureSource).toBe(shared.textureSource);
  });

  it('disposes parsed frames when their bitmap is destroyed during atlas parsing', async () => {
    const { ImageManager, bitmap, image } = setupResourceEngine();
    stubRequests({
      'img/hero.json': JSON.stringify({
        frames: { idle: { frame: { x: 0, y: 0, w: 16, h: 16 } } },
        meta: { image: 'hero.png' },
      }),
    });
    image(bitmap('img/hero.png')).succeed();
    let finishParse!: () => void;
    const parsed = new Promise<void>((resolve) => {
      finishParse = resolve;
    });
    const originalParse = TestSpritesheet.prototype.parse;
    const parse = vi.spyOn(TestSpritesheet.prototype, 'parse').mockImplementation(async function (
      this: TestSpritesheet,
    ) {
      const textures = await originalParse.call(this);
      await parsed;
      return textures;
    });
    const task = ResourceManager.loadAtlas('res://img/hero.json');
    const rejected = expect(task).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(parse).toHaveBeenCalledOnce());
    const sheet = parse.mock.contexts[0];
    assert.instanceOf(sheet, TestSpritesheet);
    const frame = sheet.textures.idle;
    ImageManager.clear();
    finishParse();
    await rejected;
    expect(frame.destroyed).toBe(true);
    expect(ResourceManager.getAtlas('res://img/hero.json')).toBeUndefined();
  });

  it.each(['before', 'after'])('resumes the same Promise after an image error %s the request', async (timing) => {
    const { bitmap, image, catchException } = setupResourceEngine();
    const shared = bitmap('img/hero.png');
    if (timing === 'before') {
      image(shared).fail();
    }
    const task = ResourceManager.loadTexture('res://img/hero.png');
    if (timing === 'after') {
      image(shared).fail();
    }
    expect(catchException).toHaveBeenCalledOnce();
    const [kind, url, retry] = catchException.mock.calls[0][0];
    expect([kind, url]).toEqual(['LoadError', 'img/hero.png']);
    retry();
    expect(ResourceManager.loadTexture('res://img/hero.png')).toBe(task);
    image(shared).succeed();
    expect((await task).source).toBe(shared.textureSource);
  });

  it('only preloads a ready prefab again when a file it uses is unloaded', async () => {
    const scene = new Game_SceneCore();
    const child = 'res://scenes/child.json';
    const main = 'res://scenes/main.json';
    const script = 'res://child.js';
    scene.registerScript(script, {});
    scene.registerScene(main, { type: 'Node', id: 'main', props: {}, children: [{ id: 'child', scene: child }] });
    const read = vi.spyOn(ResourceManager, 'loadJson').mockResolvedValue({
      type: 'Node',
      id: 'child',
      props: {},
      children: [],
      script: { source: script },
    });
    await scene.loadScene(main);
    await scene.loadScene(main);
    ResourceManager.unload('res://img/hero.png');
    await scene.loadScene(main);
    expect(read).toHaveBeenCalledTimes(1);

    ResourceManager.unload(child);
    expect(scene.getScene(child)).toBeUndefined();
    const packed = await scene.loadScene(main);
    expect(read).toHaveBeenCalledTimes(2);
    expect(packed.instantiate().getChild('child')?.type).toBe('Node');
  });
});
