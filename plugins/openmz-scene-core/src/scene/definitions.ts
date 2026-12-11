import { Guard } from 'typebox/guard';
import { ResourceManager, trackResourceFileCache } from '../resource/manager.ts';
import type { LoadResourceOptions } from '../resource/manager.ts';
import { validateResourceUri } from '../resource/uri.ts';
import {
  cloneSceneDataFast,
  collectSceneDependencies,
  collectScriptRefs,
  isScriptUri,
  readParsedSceneData,
  readSceneData,
} from '../schema/schema.ts';
import type { SceneNodeData } from '../schema/schema.ts';
import { validateNodeScriptDef } from '../script/script.ts';
import type { AnyNodeScriptDef } from '../script/script.ts';

export type LoadSceneOptions = LoadResourceOptions;
type Dependencies = ReturnType<typeof collectSceneDependencies>;

class DefinitionCache<T> {
  readonly #registered = new Map<string, T>();
  readonly loaded = new Map<string, T>();
  readonly pending = new Map<string, Promise<T>>();

  get(key: string): T | undefined {
    return this.loaded.get(key) ?? this.#registered.get(key);
  }

  register(key: string, value: T): void {
    this.invalidateFiles(key);
    this.#registered.set(key, value);
  }

  invalidateFiles(key?: string): boolean {
    if (key === undefined) {
      this.loaded.clear();
      this.pending.clear();
      return true;
    }
    const loaded = this.loaded.delete(key);
    return this.pending.delete(key) || loaded;
  }

  unload(key?: string): void {
    this.invalidateFiles(key);
    if (key === undefined) {
      this.#registered.clear();
    } else {
      this.#registered.delete(key);
    }
  }
}

export class SceneDefinitions {
  readonly #scenes = new DefinitionCache<SceneNodeData>();
  readonly #scripts = new DefinitionCache<AnyNodeScriptDef>();
  readonly #dependencies = new WeakMap<SceneNodeData, Dependencies>();
  readonly #ready = new Set<string>();
  #preloadVersion = 0;
  #generation = 0;

  constructor() {
    trackResourceFileCache(this);
  }

  #invalidateReady(): void {
    this.#preloadVersion++;
    this.#ready.clear();
  }

  invalidateFiles(uri?: string): void {
    const scenes = this.#scenes.invalidateFiles(uri);
    const scripts = this.#scripts.invalidateFiles(uri);
    if (uri === undefined) {
      this.#generation++;
    }
    if (scenes || scripts) {
      this.#invalidateReady();
    }
  }

  registerScript(source: string, def: unknown): AnyNodeScriptDef {
    if (typeof source !== 'string' || source.trim().length === 0) {
      throw new TypeError('Script source must be a non-empty string.');
    }
    if (isScriptUri(source)) {
      validateResourceUri(source);
    }
    const validated = validateNodeScriptDef(def, `registerScript("${source}")`);
    this.#scripts.register(source, validated);
    this.#invalidateReady();
    return validated;
  }

  getScript(source: string): AnyNodeScriptDef | undefined {
    return this.#scripts.get(source);
  }

  unloadScript(source?: string): void {
    this.#scripts.unload(source);
    this.#invalidateReady();
  }

  async loadScript(uri: string, options?: LoadSceneOptions): Promise<AnyNodeScriptDef> {
    validateResourceUri(uri);
    if (!options?.reload) {
      const cached = this.#scripts.get(uri) ?? this.#scripts.pending.get(uri);
      if (cached) {
        return cached;
      }
    }
    const task = ResourceManager.loadModule(uri, options).then((mod) => {
      const raw = Guard.IsObject(mod) && 'default' in mod ? mod.default : mod;
      return validateNodeScriptDef(raw, `loadScript("${uri}")`);
    });
    this.#scripts.pending.set(uri, task);
    try {
      const script = await task;
      if (this.#scripts.pending.get(uri) === task) {
        this.#scripts.loaded.set(uri, script);
      }
      return script;
    } finally {
      if (this.#scripts.pending.get(uri) === task) {
        this.#scripts.pending.delete(uri);
      }
    }
  }

  async preloadScriptRefs(data: SceneNodeData, options?: LoadSceneOptions): Promise<void> {
    await Promise.all(collectScriptRefs(data).map((uri) => this.loadScript(uri, options)));
  }

  registerScene(uri: string, data: unknown): SceneNodeData {
    validateResourceUri(uri);
    const parsed = readSceneData(data);
    this.#scenes.register(uri, parsed);
    this.#invalidateReady();
    return cloneSceneDataFast(parsed);
  }

  /** The serializer and dependency walker only read this owned template. */
  peekScene(uri: string): SceneNodeData | undefined {
    return this.#scenes.get(uri);
  }

  unloadScene(uri?: string): void {
    this.#scenes.unload(uri);
    if (uri === undefined) {
      this.#generation++;
    }
    this.#invalidateReady();
  }

  loadScene(uri: string, options?: LoadSceneOptions): Promise<SceneNodeData> {
    return this.#loadTemplate(uri, options, true);
  }

  #templateDependencies(template: SceneNodeData): Dependencies {
    let refs = this.#dependencies.get(template);
    if (!refs) {
      refs = collectSceneDependencies(template);
      this.#dependencies.set(template, refs);
    }
    return refs;
  }

  async #loadTemplate(uri: string, options: LoadSceneOptions | undefined, preload: boolean): Promise<SceneNodeData> {
    const cached = options?.reload ? undefined : this.peekScene(uri);
    if (cached) {
      if (preload && !this.#ready.has(uri)) {
        const version = this.#preloadVersion;
        await this.#preloadDependencies(this.#templateDependencies(cached), uri, options);
        if (version === this.#preloadVersion && this.peekScene(uri) === cached) {
          this.#ready.add(uri);
        }
      }
      return cached;
    }
    // Share the raw read, not dependency traversal: a prefab can refer back to an in-flight root.
    const pending = options?.reload ? undefined : this.#scenes.pending.get(uri);
    const task = pending ?? ResourceManager.loadJson(uri).then(readParsedSceneData);
    if (!pending) {
      this.#scenes.pending.set(uri, task);
    }
    try {
      const data = await task;
      const version = this.#preloadVersion;
      // A nested reader can already have published this same raw template.
      const shouldPreload =
        preload && (this.#scenes.pending.get(uri) === task || this.#scenes.loaded.get(uri) === data);
      if (shouldPreload) {
        await this.#preloadDependencies(this.#templateDependencies(data), uri, options);
      }
      if (this.#scenes.pending.get(uri) === task) {
        this.#scenes.loaded.set(uri, data);
      }
      if (shouldPreload && version === this.#preloadVersion && this.#scenes.loaded.get(uri) === data) {
        this.#ready.add(uri);
      }
      return data;
    } finally {
      if (this.#scenes.pending.get(uri) === task) {
        this.#scenes.pending.delete(uri);
      }
    }
  }

  async preloadSceneRefs(data: SceneNodeData, rootUri?: string, options?: LoadSceneOptions): Promise<void> {
    await this.#preloadDependencies(collectSceneDependencies(data), rootUri, options);
  }

  async #preloadDependencies(root: Dependencies, rootUri?: string, options?: LoadSceneOptions): Promise<void> {
    if (!root.scenes.length && !root.scripts.length) {
      return;
    }
    const generation = this.#generation;
    const dependencies = new Map<string | undefined, Array<string> | undefined>();
    const scripts = new Set<string>();
    const visit = async (refs: Dependencies, uri?: string): Promise<void> => {
      if (generation !== this.#generation) {
        return;
      }
      dependencies.set(uri, refs.scenes);
      const tasks: Array<Promise<unknown>> = [];
      for (const source of refs.scripts) {
        if (!scripts.has(source)) {
          scripts.add(source);
          tasks.push(this.loadScript(source, options));
        }
      }
      for (const ref of refs.scenes) {
        if (!dependencies.has(ref)) {
          dependencies.set(ref, undefined);
          tasks.push(
            this.#loadTemplate(ref, options, false).then((child) => {
              if (this.peekScene(ref) === child) {
                return visit(this.#templateDependencies(child), ref);
              }
            }),
          );
        }
      }
      if (tasks.length) {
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
}
