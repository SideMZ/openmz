import { Guard } from 'typebox/guard';
import { ResourceManager } from '../resource/manager.ts';
import type { LoadResourceOptions } from '../resource/manager.ts';
import type { FileBindings } from '../resource/cache.ts';
import { isResourceUri, validateResourceUri } from '../resource/uri.ts';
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

class DefinitionBindings<T> {
  readonly #registered = new Map<string, T>();
  readonly #files: FileBindings<T>;

  constructor(onInvalidate: (key?: string) => void) {
    this.#files = ResourceManager.createFileBindings(onInvalidate);
  }

  get(key: string): T | undefined {
    const file = isResourceUri(key) ? this.#files.get(ResourceManager.resolve(key)) : undefined;
    return file ?? this.#registered.get(key);
  }

  load(uri: string, read: () => Promise<T>, reload?: boolean, prepare?: (value: T) => Promise<void>): Promise<T> {
    return this.#files.load(ResourceManager.resolve(uri), read, reload, prepare);
  }

  register(key: string, value: T): void {
    this.unload(key);
    this.#registered.set(key, value);
  }

  unload(key?: string): void {
    if (key === undefined) {
      this.#files.invalidate();
      this.#registered.clear();
    } else {
      if (isResourceUri(key)) {
        this.#files.invalidate(ResourceManager.resolve(key));
      }
      this.#registered.delete(key);
    }
  }
}

export class SceneDefinitions {
  readonly #scenes = new DefinitionBindings<SceneNodeData>((key) => {
    if (key === undefined) {
      this.#generation++;
    }
    this.#invalidateReady();
  });
  readonly #scripts = new DefinitionBindings<AnyNodeScriptDef>(() => this.#invalidateReady());
  readonly #dependencies = new WeakMap<SceneNodeData, Dependencies>();
  readonly #ready = new Set<string>();
  #preloadVersion = 0;
  #generation = 0;

  #invalidateReady(): void {
    this.#preloadVersion++;
    this.#ready.clear();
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
    const cached = options?.reload ? undefined : this.getScript(uri);
    if (cached) {
      return cached;
    }
    return this.#scripts.load(
      uri,
      async () => {
        const mod = await ResourceManager.loadModule(uri, options);
        const raw = Guard.IsObject(mod) && 'default' in mod ? mod.default : mod;
        return validateNodeScriptDef(raw, `loadScript("${uri}")`);
      },
      options?.reload,
    );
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
    if (cached && (!preload || this.#ready.has(uri))) {
      return cached;
    }
    let readyVersion: number | undefined;
    const prepare = async (data: SceneNodeData) => {
      readyVersion = this.#preloadVersion;
      await this.#preloadDependencies(this.#templateDependencies(data), uri, options);
    };
    // Share the file read, but walk dependencies per caller to avoid prefab-cycle deadlocks.
    const data =
      cached ??
      (await this.#scenes.load(
        uri,
        async () => readParsedSceneData(await ResourceManager.loadJson(uri, options)),
        options?.reload,
        preload ? prepare : undefined,
      ));
    if (cached) {
      await prepare(cached);
    }
    if (readyVersion === this.#preloadVersion && this.peekScene(uri) === data) {
      this.#ready.add(uri);
    }
    return data;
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
