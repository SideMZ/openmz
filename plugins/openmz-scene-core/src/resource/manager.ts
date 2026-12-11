import { Guard } from 'typebox/guard';
import type { JsonValue } from '../schema/schema.ts';
import { loadBitmap, throwIfAborted } from './bitmap.ts';
import {
  createResourceBase,
  DEFAULT_RESOURCE_BASE,
  isResourceUri,
  normalizeResourceDir,
  resolveRelativeUrl,
  resolveResourceUri,
  resolveResourceUriWithBase,
  ResourceNotFoundError,
} from './uri.ts';

type Texture = InstanceType<typeof PIXI.Texture>;
type Spritesheet = InstanceType<typeof PIXI.Spritesheet>;
type SpritesheetData = ConstructorParameters<typeof PIXI.Spritesheet>[1] & { meta: { image: string } };

export interface LoadResourceOptions {
  reload?: boolean;
}

interface CachedResource<T> {
  value: T;
  dispose: () => void;
}

interface PendingResource<T> {
  promise: Promise<T>;
  controller: AbortController;
}

function cacheResource<T extends Texture | Spritesheet>(
  cache: Map<string, CachedResource<T>>,
  url: string,
  value: T,
  source: Texture['source'],
): void {
  const dispose = () => {
    if (cache.get(url)?.value !== value) {
      return;
    }
    cache.delete(url);
    source.off('destroy', dispose);
    value.destroy(false);
  };
  cache.set(url, { value, dispose });
  source.once('destroy', dispose);
}

async function fetchResource(url: string, uri: string, signal?: AbortSignal): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, signal ? { signal } : undefined);
  } catch (error) {
    throwIfAborted(signal);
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

async function readText(url: string, uri: string, signal?: AbortSignal): Promise<string> {
  const response = await fetchResource(url, uri, signal);
  return response.text();
}

function isSpritesheetData(value: unknown): value is SpritesheetData {
  if (!Guard.IsObject(value) || !Guard.IsObject(value.frames) || !Guard.IsObject(value.meta)) {
    return false;
  }
  return Guard.IsString(value.meta.image) && value.meta.image.length > 0;
}

const MAX_RESOLVED_URI_CACHE = 2048;
interface ResourceFileCache {
  invalidateFiles(uri?: string): void;
}

const fileCaches = new Set<WeakRef<ResourceFileCache>>();

/** @internal A cache lives as long as its owner, independently of the global resource manager. */
export function trackResourceFileCache(cache: ResourceFileCache): void {
  fileCaches.add(new WeakRef(cache));
}

function invalidateFileCaches(uri?: string): void {
  for (const ref of fileCaches) {
    const cache = ref.deref();
    if (cache) {
      cache.invalidateFiles(uri);
    } else {
      fileCaches.delete(ref);
    }
  }
}

export class ResourceManager {
  static #resourceBase = DEFAULT_RESOURCE_BASE;
  static readonly #resolvedUris = new Map<string, string>();
  static #reloadSeq = 0;
  static readonly #loadedTextures = new Map<string, CachedResource<Texture>>();
  static readonly #loadedAtlases = new Map<string, CachedResource<Spritesheet>>();
  static readonly #pendingTextures = new Map<string, PendingResource<Texture>>();
  static readonly #pendingAtlases = new Map<string, PendingResource<Spritesheet>>();
  constructor() {
    throw new Error('This is a static class');
  }

  static get resourceDir(): string {
    return this.#resourceBase.baseDir;
  }

  static set resourceDir(value: string) {
    const nextBase = createResourceBase(value);
    if (nextBase.baseDir !== this.#resourceBase.baseDir) {
      this.#resourceBase = nextBase;
      this.#resolvedUris.clear();
      invalidateFileCaches();
    }
  }

  static normalizeDir(resourceDir: string): string {
    return normalizeResourceDir(resourceDir);
  }

  static resolve(uri: string, resourceDir?: string): string {
    if (resourceDir === undefined || resourceDir === this.#resourceBase.baseDir) {
      const cached = this.#resolvedUris.get(uri);
      if (cached !== undefined) {
        return cached;
      }
      const resolved = resolveResourceUriWithBase(uri, this.#resourceBase);
      if (this.#resolvedUris.size >= MAX_RESOLVED_URI_CACHE) {
        const [oldest] = this.#resolvedUris.keys();
        this.#resolvedUris.delete(oldest);
      }
      this.#resolvedUris.set(uri, resolved);
      return resolved;
    }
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
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON.parse returns JSON values directly; downstream schemas validate finite numbers.
    return JSON.parse(text) as JsonValue;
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

  // oxlint-disable-next-line quality/no-unknown-returns -- ES module exports have no shared schema. The importing plugin validates them.
  static async loadModule(uri: string, options?: LoadResourceOptions): Promise<unknown> {
    const resolved = this.resolve(uri);
    const href =
      typeof location !== 'undefined' && typeof location.href === 'string'
        ? new URL(resolved, location.href).href
        : resolved;
    const url = options?.reload ? `${href}?t=${++this.#reloadSeq}` : href;
    return import(/* @vite-ignore */ url);
  }

  static getTexture(uri: string): Texture | undefined {
    return this.#getCachedTextureByUrl(this.resolve(uri));
  }

  static getAtlas(uri: string): Spritesheet | undefined {
    return this.#getCachedAtlasByUrl(this.resolve(uri));
  }

  static loadTexture(uri: string): Promise<Texture> {
    const url = this.resolve(uri);
    const cached = this.#getCachedTextureByUrl(url);
    if (cached) {
      return Promise.resolve(cached);
    }
    return this.#loadTextureByUrl(url);
  }

  /** @internal Resolves the URI once and returns undefined when already cached. */
  static loadTextureIfUncached(uri: string): Promise<Texture> | undefined {
    const url = this.resolve(uri);
    if (this.#getCachedTextureByUrl(url)) {
      return undefined;
    }
    return this.#loadTextureByUrl(url);
  }

  static #loadTextureByUrl(url: string): Promise<Texture> {
    const pending = this.#pendingTextures.get(url);
    if (pending) {
      return pending.promise;
    }
    const controller = new AbortController();
    const promise = loadBitmap(url, controller.signal).then((bitmap) => {
      throwIfAborted(controller.signal);
      const source = bitmap.textureSource;
      if (!source || source.destroyed) {
        throw new DOMException(`Bitmap "${url}" was destroyed.`, 'AbortError');
      }
      const texture = new PIXI.Texture({ source });
      cacheResource(this.#loadedTextures, url, texture, source);
      return texture;
    });
    this.#pendingTextures.set(url, { promise, controller });
    const cleanup = () => {
      if (this.#pendingTextures.get(url)?.promise === promise) {
        this.#pendingTextures.delete(url);
      }
    };
    void promise.then(cleanup, cleanup);
    return promise;
  }

  static loadAtlas(uri: string): Promise<Spritesheet> {
    const url = this.resolve(uri);
    const cached = this.#getCachedAtlasByUrl(url);
    if (cached) {
      return Promise.resolve(cached);
    }
    return this.#loadAtlasByUrl(uri, url);
  }

  /** @internal Resolves the URI once and returns undefined when already cached. */
  static loadAtlasIfUncached(uri: string): Promise<Spritesheet> | undefined {
    const url = this.resolve(uri);
    if (this.#getCachedAtlasByUrl(url)) {
      return undefined;
    }
    return this.#loadAtlasByUrl(uri, url);
  }

  static #loadAtlasByUrl(uri: string, url: string): Promise<Spritesheet> {
    const pending = this.#pendingAtlases.get(url);
    if (pending) {
      return pending.promise;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const promise = (async () => {
      const raw: unknown = JSON.parse(await readText(url, uri, signal));
      throwIfAborted(signal);
      if (!isSpritesheetData(raw)) {
        throw new TypeError(`Resource "${uri}" (${url}) is not a PixiJS spritesheet.`);
      }
      const imageUrl = resolveRelativeUrl(url, raw.meta.image);
      const bitmap = await loadBitmap(imageUrl, signal);
      throwIfAborted(signal);
      const source = bitmap.textureSource;
      if (!source || source.destroyed) {
        throw new DOMException(`Bitmap "${imageUrl}" was destroyed.`, 'AbortError');
      }
      // Atlas metadata must not change the resolution of ImageManager's shared source.
      const data = { ...raw, meta: { ...raw.meta, scale: String(source.resolution) } };
      const sheet = new PIXI.Spritesheet({ texture: source, data });
      try {
        await sheet.parse();
        throwIfAborted(signal);
        if (source.destroyed) {
          throw new DOMException(`Bitmap "${imageUrl}" was destroyed.`, 'AbortError');
        }
        cacheResource(this.#loadedAtlases, url, sheet, source);
        return sheet;
      } catch (error) {
        sheet.destroy(false);
        throw error;
      }
    })();
    this.#pendingAtlases.set(url, { promise, controller });
    const cleanup = () => {
      if (this.#pendingAtlases.get(url)?.promise === promise) {
        this.#pendingAtlases.delete(url);
      }
    };
    void promise.then(cleanup, cleanup);
    return promise;
  }

  static clear(): void {
    for (const pending of this.#pendingTextures.values()) {
      pending.controller.abort();
    }
    for (const pending of this.#pendingAtlases.values()) {
      pending.controller.abort();
    }
    for (const entry of this.#loadedAtlases.values()) {
      entry.dispose();
    }
    for (const entry of this.#loadedTextures.values()) {
      entry.dispose();
    }
    this.#resolvedUris.clear();
    invalidateFileCaches();
    this.#pendingTextures.clear();
    this.#pendingAtlases.clear();
  }

  /** Release derived resources; ImageManager retains ownership of shared bitmaps. */
  static unload(uri?: string): void {
    if (uri === undefined) {
      this.clear();
      return;
    }
    if (!isResourceUri(uri)) {
      return;
    }
    const url = this.resolve(uri);
    this.#pendingTextures.get(url)?.controller.abort();
    this.#pendingAtlases.get(url)?.controller.abort();
    this.#loadedAtlases.get(url)?.dispose();
    this.#loadedTextures.get(url)?.dispose();
    this.#pendingTextures.delete(url);
    this.#pendingAtlases.delete(url);
    invalidateFileCaches(uri);
  }

  static #getCachedTextureByUrl(url: string): Texture | undefined {
    const entry = this.#loadedTextures.get(url);
    if (entry && (entry.value.destroyed || entry.value.source.destroyed)) {
      entry.dispose();
      return undefined;
    }
    return entry?.value;
  }

  static #getCachedAtlasByUrl(url: string): Spritesheet | undefined {
    const entry = this.#loadedAtlases.get(url);
    if (entry && (!entry.value.textureSource || entry.value.textureSource.destroyed)) {
      entry.dispose();
      return undefined;
    }
    return entry?.value;
  }
}
