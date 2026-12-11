import type { JsonValue } from '../schema/schema.ts';
import { createAtlas, createTexture } from './assets.ts';
import type { Spritesheet, Texture } from './assets.ts';
import { FileBindings, ResourceCache } from './cache.ts';
import { FileResponseError, isLocalFile, readResourceFile } from './files.ts';
import type { ResourceFile } from './files.ts';
import {
  createResourceBase,
  DEFAULT_RESOURCE_BASE,
  isResourceUri,
  normalizeResourceDir,
  resolveResourceUri,
  resolveResourceUriWithBase,
  ResourceNotFoundError,
} from './uri.ts';

export interface LoadResourceOptions {
  reload?: boolean;
}

const MAX_RESOLVED_URI_CACHE = 2048;
interface Invalidatable {
  invalidate(key?: string): void;
}

export class ResourceManager {
  static #base = DEFAULT_RESOURCE_BASE;
  static readonly #paths = new Map<string, string>();
  static readonly #files = new ResourceCache<ResourceFile>();
  static readonly #modules = new ResourceCache<unknown>();
  static readonly #textures = new ResourceCache<Texture>((value) => !value.destroyed && !value.source.destroyed);
  static readonly #atlases = new ResourceCache<Spritesheet>(
    (value) => !!value.textureSource && !value.textureSource.destroyed,
  );
  static readonly #scopes = new Set<WeakRef<Invalidatable>>();
  static #moduleRevision = 0;

  constructor() {
    throw new Error('This is a static class');
  }

  static get resourceDir(): string {
    return this.#base.baseDir;
  }

  static set resourceDir(value: string) {
    const next = createResourceBase(value);
    if (next.baseDir !== this.resourceDir) {
      this.clear();
      this.#base = next;
    }
  }

  static normalizeDir(resourceDir: string): string {
    return normalizeResourceDir(resourceDir);
  }

  static resolve(uri: string, resourceDir?: string): string {
    if (resourceDir !== undefined && resourceDir !== this.resourceDir) {
      return resolveResourceUri(uri, resourceDir);
    }
    const cached = this.#paths.get(uri);
    if (cached !== undefined) {
      return cached;
    }
    const url = resolveResourceUriWithBase(uri, this.#base);
    if (this.#paths.size >= MAX_RESOLVED_URI_CACHE) {
      const [oldest] = this.#paths.keys();
      this.#paths.delete(oldest);
    }
    this.#paths.set(uri, url);
    return url;
  }

  /** MZ supplies already resolved project paths. Only res:// uses resourceDir. */
  static fileUrl(path: string): string {
    return isResourceUri(path) ? this.resolve(path) : path;
  }

  /** @internal File-backed definitions are scoped to the Game_SceneCore that loaded them. */
  static createFileBindings<T>(onInvalidate: (key?: string) => void): FileBindings<T> {
    const cache = new FileBindings<T>(onInvalidate);
    this.#scopes.add(new WeakRef(cache));
    return cache;
  }

  static isNotFoundError(value: unknown): value is ResourceNotFoundError {
    return ResourceNotFoundError.is(value);
  }

  /** @internal Includes response metadata for legacy MZ callbacks. */
  static readFile(path: string, options?: LoadResourceOptions): Promise<ResourceFile> {
    const url = this.fileUrl(path);
    return this.#files.load(url, () => readResourceFile(url, options?.reload), options?.reload);
  }

  static async #requireFile(path: string, options?: LoadResourceOptions): Promise<ResourceFile> {
    const url = this.fileUrl(path);
    try {
      return await this.readFile(url, options);
    } catch (error) {
      const missing = error instanceof FileResponseError ? error.file.status === 404 : isLocalFile(url);
      if (missing) {
        throw new ResourceNotFoundError(path, url);
      }
      throw error;
    }
  }

  static async loadText(path: string, options?: LoadResourceOptions): Promise<string> {
    return (await this.#requireFile(path, options)).body.text();
  }

  static async loadBinary(path: string, options?: LoadResourceOptions): Promise<ArrayBuffer> {
    return (await this.#requireFile(path, options)).body.arrayBuffer();
  }

  static async loadJson(path: string, options?: LoadResourceOptions): Promise<JsonValue> {
    const url = this.fileUrl(path);
    const file = await this.#requireFile(path, options);
    try {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Downstream schemas validate the parsed JSON.
      return JSON.parse(await file.body.text()) as JsonValue;
    } catch (error) {
      if (this.#files.get(url) === file) {
        this.#files.invalidate(url);
      }
      throw error;
    }
  }

  static async loadOptionalJson(path: string, options?: LoadResourceOptions): Promise<JsonValue | undefined> {
    try {
      return await this.loadJson(path, options);
    } catch (error) {
      if (this.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  // oxlint-disable-next-line quality/no-unknown-returns -- Each plugin validates its own module exports.
  static loadModule(uri: string, options?: LoadResourceOptions): Promise<unknown> {
    const url = this.resolve(uri);
    return this.#modules.load(
      url,
      () => {
        const href = typeof location !== 'undefined' && location.href ? new URL(url, location.href).href : url;
        if (options?.reload) {
          this.#moduleRevision++;
        }
        const specifier = this.#moduleRevision ? `${href}?t=${this.#moduleRevision}` : href;
        return import(/* @vite-ignore */ specifier);
      },
      options?.reload,
    );
  }

  static getTexture(uri: string): Texture | undefined {
    return this.#textures.get(this.resolve(uri));
  }

  static getAtlas(uri: string): Spritesheet | undefined {
    return this.#atlases.get(this.resolve(uri));
  }

  static #texture(url: string): Promise<Texture> {
    return this.#textures.load(url, (signal, evict) => createTexture(url, signal, evict));
  }

  static loadTexture(uri: string): Promise<Texture> {
    return this.#texture(this.resolve(uri));
  }

  /** @internal */
  static loadTextureIfUncached(uri: string): Promise<Texture> | undefined {
    const url = this.resolve(uri);
    return this.#textures.get(url) ? undefined : this.#texture(url);
  }

  static #atlas(uri: string, url: string): Promise<Spritesheet> {
    return this.#atlases.load(url, (signal, evict) => createAtlas(url, this.loadJson(uri), signal, evict));
  }

  static loadAtlas(uri: string): Promise<Spritesheet> {
    return this.#atlas(uri, this.resolve(uri));
  }

  /** @internal */
  static loadAtlasIfUncached(uri: string): Promise<Spritesheet> | undefined {
    const url = this.resolve(uri);
    return this.#atlases.get(url) ? undefined : this.#atlas(uri, url);
  }

  static clear(): void {
    this.unload();
  }

  static unload(path?: string): void {
    const key = path === undefined ? undefined : this.fileUrl(path);
    if (key === undefined) {
      this.#paths.clear();
    }
    this.#files.invalidate(key);
    this.#atlases.invalidate(key);
    this.#textures.invalidate(key);
    if (this.#modules.invalidate(key)) {
      this.#moduleRevision++;
    }
    for (const ref of this.#scopes) {
      const cache = ref.deref();
      if (cache) {
        cache.invalidate(key);
      } else {
        this.#scopes.delete(ref);
      }
    }
  }
}
