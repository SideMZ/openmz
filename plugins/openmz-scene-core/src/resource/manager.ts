import { Guard } from 'typebox/guard';
import { collectSceneRefs, collectScriptRefs, isJsonValue, isScriptUri, readSceneData } from '../schema/schema.ts';
import type { JsonValue, SceneNodeData } from '../schema/schema.ts';
import { validateNodeScriptDef } from '../script/script.ts';
import type { AnyNodeScriptDef } from '../script/script.ts';
import { normalizeResourceDir, resolveRelativeUrl, resolveResourceUri, ResourceNotFoundError } from './uri.ts';

type Texture = InstanceType<typeof PIXI.Texture>;
type Spritesheet = InstanceType<typeof PIXI.Spritesheet>;
type SpritesheetData = ConstructorParameters<typeof PIXI.Spritesheet>[1];

export interface LoadResourceOptions {
  reload?: boolean;
}

async function fetchResource(url: string, uri: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error) {
    // Missing local files reject the request without an HTTP status.
    if (location.protocol === 'file:') {
      throw new ResourceNotFoundError(uri, url);
    }
    throw error;
  }
  if (response.status === 404) {
    throw new ResourceNotFoundError(uri, url);
  }
  if (!response.ok) {
    throw new Error(`Failed to load resource "${uri}" (${url}): HTTP ${response.status}.`);
  }
  return response;
}

async function readBinary(url: string, uri: string): Promise<ArrayBuffer> {
  const response = await fetchResource(url, uri);
  return response.arrayBuffer();
}

async function readText(url: string, uri: string): Promise<string> {
  const response = await fetchResource(url, uri);
  return response.text();
}

function isSpritesheetData(value: unknown): value is SpritesheetData {
  if (!Guard.IsObject(value) || !('frames' in value) || !Guard.IsObject(value.frames)) {
    return false;
  }
  if (!('meta' in value) || !Guard.IsObject(value.meta)) {
    return false;
  }
  return 'image' in value.meta && Guard.IsString(value.meta.image) && value.meta.image.length > 0;
}

export class ResourceManager {
  static #resourceDir = '';
  static #cacheGeneration = 0;
  static readonly #loadedTextures = new Map<string, Texture>();
  static readonly #loadedAtlases = new Map<string, Spritesheet>();
  static readonly #loadedScenes = new Map<string, SceneNodeData>();
  static readonly #loadedScripts = new Map<string, AnyNodeScriptDef>();
  static readonly #pendingTextures = new Map<string, Promise<Texture>>();
  static readonly #pendingAtlases = new Map<string, Promise<Spritesheet>>();
  static readonly #pendingScripts = new Map<string, Promise<AnyNodeScriptDef>>();
  static readonly #pixiAssetUrls = new Set<string>();

  constructor() {
    throw new Error('This is a static class');
  }

  static get resourceDir(): string {
    return this.#resourceDir;
  }

  static set resourceDir(value: string) {
    this.#resourceDir = normalizeResourceDir(value);
  }

  static normalizeDir(resourceDir: string): string {
    return normalizeResourceDir(resourceDir);
  }

  static resolve(uri: string, resourceDir = this.#resourceDir): string {
    return resolveResourceUri(uri, resourceDir);
  }

  static isNotFoundError(value: unknown): value is ResourceNotFoundError {
    return ResourceNotFoundError.is(value);
  }

  static loadText(uri: string): Promise<string> {
    const url = this.resolve(uri);
    return readText(url, uri);
  }

  static loadBinary(uri: string): Promise<ArrayBuffer> {
    const url = this.resolve(uri);
    return readBinary(url, uri);
  }

  static async loadJson(uri: string): Promise<JsonValue> {
    const text = await this.loadText(uri);
    const parsed: unknown = JSON.parse(text);
    if (!isJsonValue(parsed)) {
      throw new TypeError(`${uri}: expected a JSON value.`);
    }
    return parsed;
  }

  static async loadOptionalJson(uri: string): Promise<JsonValue | undefined> {
    try {
      return await this.loadJson(uri);
    } catch (error) {
      if (this.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  static registerScript(source: string, def: unknown): AnyNodeScriptDef {
    if (typeof source !== 'string' || source.trim().length === 0) {
      throw new TypeError('Script source must be a non-empty string.');
    }
    if (isScriptUri(source)) {
      resolveResourceUri(source, '');
    }
    const validated = validateNodeScriptDef(def, `registerScript("${source}")`);
    this.#loadedScripts.set(source, validated);
    return validated;
  }

  static getScript(source: string): AnyNodeScriptDef | undefined {
    return this.#loadedScripts.get(source);
  }

  static clearScripts(): void {
    this.#loadedScripts.clear();
    this.#pendingScripts.clear();
  }

  static async loadScript(uri: string, options?: LoadResourceOptions): Promise<AnyNodeScriptDef> {
    const resolved = this.resolve(uri);
    if (!options?.reload) {
      const cached = this.#loadedScripts.get(uri);
      if (cached) {
        return cached;
      }
      const pending = this.#pendingScripts.get(uri);
      if (pending) {
        return pending;
      }
    }

    const generation = this.#cacheGeneration;
    const href =
      typeof location !== 'undefined' && typeof location.href === 'string'
        ? new URL(resolved, location.href).href
        : resolved;
    const targetUrl = options?.reload ? `${href}${href.includes('?') ? '&' : '?'}t=${Date.now()}` : href;

    const task = (async () => {
      const mod: unknown = await import(/* @vite-ignore */ targetUrl);
      const raw = Guard.IsObject(mod) && 'default' in mod ? mod.default : mod;
      const validated = validateNodeScriptDef(raw, `loadScript("${uri}")`);
      if (generation === this.#cacheGeneration) {
        this.#loadedScripts.set(uri, validated);
      }
      return validated;
    })();

    this.#pendingScripts.set(uri, task);
    const cleanup = () => {
      if (this.#pendingScripts.get(uri) === task) {
        this.#pendingScripts.delete(uri);
      }
    };
    void task.then(cleanup, cleanup);
    return task;
  }

  static async preloadScriptRefs(data: SceneNodeData, options?: LoadResourceOptions): Promise<void> {
    const refs = collectScriptRefs(data);
    if (refs.length === 0) {
      return;
    }
    await Promise.all(refs.map((uri) => this.loadScript(uri, options)));
  }

  static registerScene(uri: string, data: unknown): SceneNodeData {
    resolveResourceUri(uri, '');
    const parsed = readSceneData(data);
    this.#loadedScenes.set(uri, parsed);
    return structuredClone(parsed);
  }

  static getScene(uri: string): SceneNodeData | undefined {
    const data = this.#loadedScenes.get(uri);
    return data ? structuredClone(data) : undefined;
  }

  static clearScenes(): void {
    this.#loadedScenes.clear();
  }

  static async loadSceneData(uri: string, options?: LoadResourceOptions): Promise<SceneNodeData> {
    resolveResourceUri(uri, '');
    const generation = this.#cacheGeneration;
    const cached = options?.reload ? undefined : this.#loadedScenes.get(uri);
    const data = cached ?? readSceneData(await this.loadJson(uri));
    await this.preloadSceneRefs(data, uri, options);
    if (!cached && generation === this.#cacheGeneration) {
      this.#loadedScenes.set(uri, data);
    }
    return data;
  }

  static async loadOptionalSceneData(uri: string, options?: LoadResourceOptions): Promise<SceneNodeData | undefined> {
    resolveResourceUri(uri, '');
    const generation = this.#cacheGeneration;
    const cached = options?.reload ? undefined : this.#loadedScenes.get(uri);
    let data = cached;
    if (!data) {
      const raw = await this.loadOptionalJson(uri);
      if (raw === undefined) {
        return undefined;
      }
      data = readSceneData(raw);
    }
    await this.preloadSceneRefs(data, uri, options);
    if (!cached && generation === this.#cacheGeneration) {
      this.#loadedScenes.set(uri, data);
    }
    return data;
  }

  static async preloadSceneRefs(data: SceneNodeData, rootUri?: string, options?: LoadResourceOptions): Promise<void> {
    const generation = this.#cacheGeneration;
    const pending = new Map<string, Promise<SceneNodeData>>();
    const loadRef = (uri: string): Promise<SceneNodeData> => {
      resolveResourceUri(uri, '');
      if (!options?.reload) {
        const cached = this.#loadedScenes.get(uri);
        if (cached) {
          return Promise.resolve(cached);
        }
      }
      const existing = pending.get(uri);
      if (existing) {
        return existing;
      }
      const task = this.loadJson(uri).then((raw) => {
        const parsed = readSceneData(raw);
        if (generation === this.#cacheGeneration) {
          this.#loadedScenes.set(uri, parsed);
        }
        return parsed;
      });
      pending.set(uri, task);
      return task;
    };

    const visit = async (nodeData: SceneNodeData, ancestors: ReadonlyArray<string>): Promise<void> => {
      const sceneRefs = collectSceneRefs(nodeData);
      const scriptRefs = collectScriptRefs(nodeData);
      const tasks: Array<Promise<unknown>> = [];
      for (const uri of scriptRefs) {
        tasks.push(this.loadScript(uri, options));
      }
      for (const ref of sceneRefs) {
        if (ancestors.includes(ref)) {
          throw new RangeError(`Circular scene reference detected: ${[...ancestors, ref].join(' -> ')}.`);
        }
        tasks.push(loadRef(ref).then((childData) => visit(childData, [...ancestors, ref])));
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    };

    await visit(data, rootUri ? [rootUri] : []);
  }

  static getTexture(uri: string): Texture | undefined {
    return this.#getCachedTextureByUrl(this.resolve(uri));
  }

  static getAtlas(uri: string): Spritesheet | undefined {
    const url = this.resolve(uri);
    return this.#loadedAtlases.get(url);
  }

  static loadTexture(uri: string): Promise<Texture> {
    const url = this.resolve(uri);
    return this.#loadTextureByUrl(url, uri);
  }

  static loadAtlas(uri: string): Promise<Spritesheet> {
    const url = this.resolve(uri);
    const cached = this.#loadedAtlases.get(url);
    if (cached) {
      return Promise.resolve(cached);
    }
    const pending = this.#pendingAtlases.get(url);
    if (pending) {
      return pending;
    }

    const generation = this.#cacheGeneration;
    const encrypted = Utils.hasEncryptedImages();
    const task = (async () => {
      const sheet = encrypted ? await this.#loadEncryptedAtlas(url, uri) : await PIXI.Assets.load<Spritesheet>(url);
      if (!sheet?.textures) {
        throw new TypeError(`Resource "${uri}" (${url}) is not a PixiJS spritesheet.`);
      }
      if (generation === this.#cacheGeneration) {
        this.#loadedAtlases.set(url, sheet);
        if (!encrypted) {
          this.#pixiAssetUrls.add(url);
        }
      }
      return sheet;
    })();

    this.#pendingAtlases.set(url, task);
    const cleanup = () => {
      if (this.#pendingAtlases.get(url) === task) {
        this.#pendingAtlases.delete(url);
      }
    };
    void task.then(cleanup, cleanup);
    return task;
  }

  static clear(): void {
    this.#cacheGeneration++;
    this.#loadedTextures.clear();
    this.#loadedAtlases.clear();
    this.#loadedScenes.clear();
    this.#loadedScripts.clear();
    this.#pendingTextures.clear();
    this.#pendingAtlases.clear();
    this.#pendingScripts.clear();
    this.#pixiAssetUrls.clear();
  }

  /**
   * Unload a specific resource URI (or all cached resources when omitted) from both
   * `ResourceManager` and `PIXI.Assets`.
   */
  static async unload(uri?: string): Promise<void> {
    const canUnloadPixi = typeof globalThis.PIXI?.Assets?.unload === 'function';
    if (uri !== undefined) {
      const url = this.resolve(uri);
      this.#loadedTextures.delete(url);
      this.#loadedAtlases.delete(url);
      this.#loadedScenes.delete(uri);
      this.#loadedScripts.delete(uri);
      this.#pendingTextures.delete(url);
      this.#pendingAtlases.delete(url);
      this.#pendingScripts.delete(uri);
      const tracked = this.#pixiAssetUrls.delete(url);
      if (tracked && canUnloadPixi) {
        await PIXI.Assets.unload(url);
      }
      return;
    }

    const urls = [...this.#pixiAssetUrls];
    this.clear();
    if (urls.length > 0 && canUnloadPixi) {
      await PIXI.Assets.unload(urls);
    }
  }

  static #getCachedTextureByUrl(url: string): Texture | undefined {
    const cached = this.#loadedTextures.get(url);
    if (!cached) {
      return undefined;
    }
    if (cached.destroyed) {
      this.#loadedTextures.delete(url);
      return undefined;
    }
    return cached;
  }

  static #loadTextureByUrl(url: string, uri: string): Promise<Texture> {
    const cached = this.#getCachedTextureByUrl(url);
    if (cached) {
      return Promise.resolve(cached);
    }
    const pending = this.#pendingTextures.get(url);
    if (pending) {
      return pending;
    }

    const generation = this.#cacheGeneration;
    const encrypted = Utils.hasEncryptedImages();
    const task = (async () => {
      const texture = encrypted ? await this.#loadEncryptedTexture(url, uri) : await PIXI.Assets.load<Texture>(url);
      if (!texture) {
        throw new TypeError(`Resource "${uri}" (${url}) did not resolve to a PixiJS texture.`);
      }
      if (generation === this.#cacheGeneration) {
        this.#loadedTextures.set(url, texture);
        if (!encrypted) {
          this.#pixiAssetUrls.add(url);
        }
      }
      return texture;
    })();

    this.#pendingTextures.set(url, task);
    const cleanup = () => {
      if (this.#pendingTextures.get(url) === task) {
        this.#pendingTextures.delete(url);
      }
    };
    void task.then(cleanup, cleanup);
    return task;
  }

  static async #loadEncryptedTexture(url: string, uri: string): Promise<Texture> {
    const encryptedUrl = `${url}_`;
    const encrypted = await readBinary(encryptedUrl, uri);
    const decrypted = Utils.decryptArrayBuffer(encrypted);
    const blobUrl = URL.createObjectURL(new Blob([decrypted]));
    try {
      const texture = await PIXI.Assets.load<Texture>({ src: blobUrl, parser: 'texture' });
      if (!texture) {
        throw new TypeError(`Encrypted resource "${uri}" (${encryptedUrl}) did not resolve to a PixiJS texture.`);
      }
      return texture;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  static async #loadEncryptedAtlas(url: string, uri: string): Promise<Spritesheet> {
    const raw = JSON.parse(await readText(url, uri)) as unknown;
    if (!isSpritesheetData(raw)) {
      throw new TypeError(`Resource "${uri}" (${url}) is not a PixiJS spritesheet.`);
    }
    const imagePath = raw.meta.image;
    if (!imagePath) {
      throw new TypeError(`Spritesheet "${uri}" is missing meta.image.`);
    }
    const imageUrl = resolveRelativeUrl(url, imagePath);
    const texture = await this.#loadTextureByUrl(imageUrl, uri);
    const sheet = new PIXI.Spritesheet({ texture, data: raw, resolutionFilename: imageUrl });
    await sheet.parse();
    return sheet;
  }
}
