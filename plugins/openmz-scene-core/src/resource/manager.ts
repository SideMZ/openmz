import { Guard } from 'typebox/guard';
import {
  cloneSceneDataFast,
  collectSceneDependencies,
  collectScriptRefs,
  isScriptUri,
  readParsedSceneData,
  readSceneData,
} from '../schema/schema.ts';
import type { JsonValue, SceneNodeData } from '../schema/schema.ts';
import { validateNodeScriptDef } from '../script/script.ts';
import type { AnyNodeScriptDef } from '../script/script.ts';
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
  validateResourceUri,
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
const loadedScenes = new Map<string, SceneNodeData>();
const registeredScenes = new Map<string, SceneNodeData>();
const immutableTemplates = new WeakSet<SceneNodeData>();
type SceneDependencies = ReturnType<typeof collectSceneDependencies>;
const cachedTemplateDependencies = new WeakMap<SceneNodeData, SceneDependencies>();

function getTemplateDependencies(template: SceneNodeData): SceneDependencies {
  let deps = cachedTemplateDependencies.get(template);
  if (!deps) {
    deps = collectSceneDependencies(template);
    cachedTemplateDependencies.set(template, deps);
  }
  return deps;
}

/** @internal Read-only access to a cached scene template without cloning. */
export function peekSceneTemplate(uri: string): SceneNodeData | undefined {
  return loadedScenes.get(uri) ?? registeredScenes.get(uri);
}

/** @internal Read-only template access for PackedScene. */
export const LOAD_SCENE_TEMPLATE = Symbol('loadSceneTemplate');

export class ResourceManager {
  static #resourceBase = DEFAULT_RESOURCE_BASE;
  static readonly #resolvedUris = new Map<string, string>();
  static #cacheGeneration = 0;
  static #preloadVersion = 0;
  static #reloadSeq = 0;
  static readonly #loadedTextures = new Map<string, CachedResource<Texture>>();
  static readonly #loadedAtlases = new Map<string, CachedResource<Spritesheet>>();
  static readonly #loadedScenes = loadedScenes;
  static readonly #preloadedScenes = new Set<string>();
  static readonly #loadedScripts = new Map<string, AnyNodeScriptDef>();
  static readonly #pendingTextures = new Map<string, PendingResource<Texture>>();
  static readonly #pendingAtlases = new Map<string, PendingResource<Spritesheet>>();
  static readonly #registeredScenes = registeredScenes;
  static readonly #registeredScripts = new Map<string, AnyNodeScriptDef>();
  static readonly #pendingScenes = new Map<string, Promise<SceneNodeData>>();
  static readonly #pendingScripts = new Map<string, Promise<AnyNodeScriptDef>>();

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
      this.#cacheGeneration++;
      this.#invalidatePreloadedScenes();
      this.#loadedScenes.clear();
      this.#loadedScripts.clear();
      this.#pendingScenes.clear();
      this.#pendingScripts.clear();
    }
  }

  static #invalidatePreloadedScenes(): void {
    this.#preloadVersion++;
    this.#preloadedScenes.clear();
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
        const oldest = this.#resolvedUris.keys().next().value;
        if (oldest !== undefined) {
          this.#resolvedUris.delete(oldest);
        }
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

  static registerScript(source: string, def: unknown): AnyNodeScriptDef {
    if (typeof source !== 'string' || source.trim().length === 0) {
      throw new TypeError('Script source must be a non-empty string.');
    }
    if (isScriptUri(source)) {
      validateResourceUri(source);
    }
    const validated = validateNodeScriptDef(def, `registerScript("${source}")`);
    this.#invalidatePreloadedScenes();
    this.#pendingScripts.delete(source);
    this.#loadedScripts.delete(source);
    this.#registeredScripts.set(source, validated);
    return validated;
  }

  static getScript(source: string): AnyNodeScriptDef | undefined {
    return this.#loadedScripts.get(source) ?? this.#registeredScripts.get(source);
  }

  static clearScripts(): void {
    this.#invalidatePreloadedScenes();
    this.#clearScriptEntries();
  }

  static #clearScriptEntries(): void {
    this.#registeredScripts.clear();
    this.#loadedScripts.clear();
    this.#pendingScripts.clear();
  }

  static async loadScript(uri: string, options?: LoadResourceOptions): Promise<AnyNodeScriptDef> {
    const resolved = this.resolve(uri);
    if (!options?.reload) {
      const cached = this.#loadedScripts.get(uri) ?? this.#registeredScripts.get(uri);
      if (cached) {
        return cached;
      }
      const pending = this.#pendingScripts.get(uri);
      if (pending) {
        return pending;
      }
    }

    const href =
      typeof location !== 'undefined' && typeof location.href === 'string'
        ? new URL(resolved, location.href).href
        : resolved;
    const targetUrl = options?.reload ? `${href}?t=${++this.#reloadSeq}` : href;

    const task = (async () => {
      const mod: unknown = await import(/* @vite-ignore */ targetUrl);
      const raw = Guard.IsObject(mod) && 'default' in mod ? mod.default : mod;
      return validateNodeScriptDef(raw, `loadScript("${uri}")`);
    })();

    this.#pendingScripts.set(uri, task);
    try {
      const script = await task;
      if (this.#pendingScripts.get(uri) === task) {
        this.#loadedScripts.set(uri, script);
      }
      return script;
    } finally {
      if (this.#pendingScripts.get(uri) === task) {
        this.#pendingScripts.delete(uri);
      }
    }
  }

  static async preloadScriptRefs(data: SceneNodeData, options?: LoadResourceOptions): Promise<void> {
    const refs = collectScriptRefs(data);
    if (refs.length === 0) {
      return;
    }
    await Promise.all(refs.map((uri) => this.loadScript(uri, options)));
  }

  static registerScene(uri: string, data: unknown): SceneNodeData {
    validateResourceUri(uri);
    const parsed = readSceneData(data);
    immutableTemplates.add(parsed);
    this.#invalidatePreloadedScenes();
    this.#pendingScenes.delete(uri);
    this.#loadedScenes.delete(uri);
    this.#registeredScenes.set(uri, parsed);
    return cloneSceneDataFast(parsed);
  }

  static getScene(uri: string): SceneNodeData | undefined {
    const data = peekSceneTemplate(uri);
    return data ? cloneSceneDataFast(data) : undefined;
  }

  static clearScenes(): void {
    this.#invalidatePreloadedScenes();
    this.#clearSceneEntries();
  }

  static #clearSceneEntries(): void {
    this.#cacheGeneration++;
    this.#registeredScenes.clear();
    this.#loadedScenes.clear();
    this.#pendingScenes.clear();
  }

  static [LOAD_SCENE_TEMPLATE](uri: string, options?: LoadResourceOptions): Promise<SceneNodeData> {
    return this.#loadTemplate(uri, options, true);
  }

  static async loadSceneData(uri: string, options?: LoadResourceOptions): Promise<SceneNodeData> {
    return cloneSceneDataFast(await this[LOAD_SCENE_TEMPLATE](uri, options));
  }

  static async loadOptionalSceneData(uri: string, options?: LoadResourceOptions): Promise<SceneNodeData | undefined> {
    try {
      return await this.loadSceneData(uri, options);
    } catch (error) {
      if (this.isNotFoundError(error) && error.uri === uri) {
        return undefined;
      }
      throw error;
    }
  }

  static async #loadTemplate(
    uri: string,
    options: LoadResourceOptions | undefined,
    preload: boolean,
  ): Promise<SceneNodeData> {
    const cached = options?.reload ? undefined : peekSceneTemplate(uri);
    if (cached) {
      if (preload && !this.#preloadedScenes.has(uri)) {
        const version = this.#preloadVersion;
        const pendingRefs = this.preloadSceneRefsIfNeeded(cached, uri, options);
        if (pendingRefs) {
          await pendingRefs;
        }
        if (version === this.#preloadVersion && peekSceneTemplate(uri) === cached) {
          this.#preloadedScenes.add(uri);
        }
      }
      return cached;
    }
    // Share the raw read, not dependency traversal: a prefab can refer back to an in-flight root.
    const pending = options?.reload ? undefined : this.#pendingScenes.get(uri);
    const task = pending ?? this.loadJson(uri).then(readParsedSceneData);
    if (!pending) {
      this.#pendingScenes.set(uri, task);
    }
    try {
      const data = await task;
      immutableTemplates.add(data);
      const version = this.#preloadVersion;
      // A nested reader can already have published this same raw template.
      const shouldPreload = preload && (this.#pendingScenes.get(uri) === task || this.#loadedScenes.get(uri) === data);
      if (shouldPreload) {
        const pendingRefs = this.preloadSceneRefsIfNeeded(data, uri, options);
        if (pendingRefs) {
          await pendingRefs;
        }
      }
      if (this.#pendingScenes.get(uri) === task) {
        this.#loadedScenes.set(uri, data);
      }
      if (shouldPreload && version === this.#preloadVersion && this.#loadedScenes.get(uri) === data) {
        this.#preloadedScenes.add(uri);
      }
      return data;
    } finally {
      if (this.#pendingScenes.get(uri) === task) {
        this.#pendingScenes.delete(uri);
      }
    }
  }

  static async preloadSceneRefs(data: SceneNodeData, rootUri?: string, options?: LoadResourceOptions): Promise<void> {
    await this.preloadSceneRefsIfNeeded(data, rootUri, options);
  }

  static preloadSceneRefsIfNeeded(
    data: SceneNodeData,
    rootUri?: string,
    options?: LoadResourceOptions,
  ): Promise<void> | undefined {
    const refs = immutableTemplates.has(data) ? getTemplateDependencies(data) : collectSceneDependencies(data);
    if (refs.scenes.length || refs.scripts.length) {
      return this.#preloadDependencies(refs, rootUri, options);
    }
  }

  static async #preloadDependencies(
    root: ReturnType<typeof collectSceneDependencies>,
    rootUri?: string,
    options?: LoadResourceOptions,
  ): Promise<void> {
    const generation = this.#cacheGeneration;
    const dependencies = new Map<string | undefined, Array<string> | undefined>();
    const scripts = new Set<string>();
    const visit = async ({ scenes: sceneRefs, scripts: scriptRefs }: typeof root, uri?: string): Promise<void> => {
      if (generation !== this.#cacheGeneration) {
        return;
      }
      dependencies.set(uri, sceneRefs);
      const tasks: Array<Promise<unknown>> = [];
      for (const source of scriptRefs) {
        if (!scripts.has(source)) {
          scripts.add(source);
          tasks.push(this.loadScript(source, options));
        }
      }
      for (const ref of sceneRefs) {
        if (!dependencies.has(ref)) {
          dependencies.set(ref, undefined);
          tasks.push(
            this.#loadTemplate(ref, options, false).then((childData) => visit(getTemplateDependencies(childData), ref)),
          );
        }
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    };

    await visit(root, rootUri);

    // A shared dependency can close a cycle across two concurrently loaded branches.
    const path = new Set<string | undefined>();
    const checkCycles = (uri: string | undefined): void => {
      if (path.has(uri)) {
        throw new RangeError(
          `Circular scene reference detected: ${[...path, uri].filter((ref) => ref !== undefined).join(' -> ')}.`,
        );
      }
      const refs = dependencies.get(uri);
      if (refs) {
        path.add(uri);
        for (const ref of refs) {
          checkCycles(ref);
        }
        path.delete(uri);
        dependencies.delete(uri);
      }
    };
    checkCycles(rootUri);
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
    this.#invalidatePreloadedScenes();
    this.#clearSceneEntries();
    this.#clearScriptEntries();
    this.#pendingTextures.clear();
    this.#pendingAtlases.clear();
  }

  /** Release derived resources; ImageManager retains ownership of shared bitmaps. */
  static unload(uri?: string): void {
    if (uri === undefined) {
      this.clear();
      return;
    }
    if (isResourceUri(uri)) {
      const url = this.resolve(uri);
      this.#pendingTextures.get(url)?.controller.abort();
      this.#pendingAtlases.get(url)?.controller.abort();
      this.#loadedAtlases.get(url)?.dispose();
      this.#loadedTextures.get(url)?.dispose();
      this.#pendingTextures.delete(url);
      this.#pendingAtlases.delete(url);
    }
    const deletedRegisteredScene = this.#registeredScenes.delete(uri);
    const deletedLoadedScene = this.#loadedScenes.delete(uri);
    const deletedPendingScene = this.#pendingScenes.delete(uri);
    const deletedRegisteredScript = this.#registeredScripts.delete(uri);
    const deletedLoadedScript = this.#loadedScripts.delete(uri);
    const deletedPendingScript = this.#pendingScripts.delete(uri);
    if (
      deletedRegisteredScene ||
      deletedLoadedScene ||
      deletedPendingScene ||
      deletedRegisteredScript ||
      deletedLoadedScript ||
      deletedPendingScript
    ) {
      this.#invalidatePreloadedScenes();
    }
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
