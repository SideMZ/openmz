import { collectSceneRefs, collectScriptRefs, readSceneData, ResourceManager } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node, SceneNodeData } from '@openmz/plugin-scene-core';

export const DEFAULT_FIXED_DELTA_TIME = 1 / 60;

export type MapSceneSaveData = Record<number, SceneNodeData>;

declare global {
  var $gameMapScenes: Game_MapScenes;

  namespace RMMZ {
    interface SaveContents {
      openmzSceneMap2d?: MapSceneSaveData;
    }
  }
}

function validateMapId(mapId: number): number {
  if (!Number.isSafeInteger(mapId) || mapId <= 0) {
    throw new RangeError(`Expected a positive integer mapId, received ${String(mapId)}.`);
  }
  return mapId;
}

function isPlainObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readMapSceneUri(dataMap: Pick<RMMZ.DataMap, 'meta'> | null | undefined): string | undefined {
  const raw = dataMap?.meta?.scene;
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string') {
    throw new TypeError('Map <scene:...> meta tag must specify a res:// scene URI.');
  }
  const uri = raw.trim();
  if (!uri) {
    throw new TypeError('Map <scene:...> meta tag must specify a non-empty res:// scene URI.');
  }
  ResourceManager.resolve(uri, '');
  return uri;
}

export class Game_MapScenes {
  readonly #scene: Game_SceneCore;
  readonly #roots = new Map<number, Node>();
  readonly #pendingLoads = new Map<number, Promise<Node | undefined>>();
  #activeMapId?: number;
  #generation = 0;
  #fixedDeltaTime = DEFAULT_FIXED_DELTA_TIME;
  #timeScale = 1;

  constructor(scene: Game_SceneCore) {
    this.#scene = scene;
  }

  /** Base fixed logic step in seconds passed to `Node.updateTree(dt)` on each `Game_Map.update` tick (default `1 / 60`). */
  get fixedDeltaTime(): number {
    return this.#fixedDeltaTime;
  }

  set fixedDeltaTime(value: number) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new RangeError(`Expected a positive finite fixedDeltaTime, received ${String(value)}.`);
    }
    this.#fixedDeltaTime = value;
  }

  /** Multiplier applied to `fixedDeltaTime` (default `1`; set `0` to pause scene tree updates without pausing menus). */
  get timeScale(): number {
    return this.#timeScale;
  }

  set timeScale(value: number) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`Expected a non-negative finite timeScale, received ${String(value)}.`);
    }
    this.#timeScale = value;
  }

  currentRoot(): Node | undefined {
    return this.#activeMapId === undefined ? undefined : this.root(this.#activeMapId);
  }

  root(mapId: number): Node | undefined {
    return this.#roots.get(mapId);
  }

  isReady(mapId: number): boolean {
    return !this.#pendingLoads.has(mapId);
  }

  update(dt = this.#fixedDeltaTime): void {
    if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`Expected a non-negative finite delta time, received ${String(dt)}.`);
    }
    const step = dt * this.#timeScale;
    if (step <= 0) {
      return;
    }
    this.currentRoot()?.updateTree(step);
  }

  #mountRoot(mapId: number, root: Node): Node {
    this.#roots.set(mapId, root);
    if (this.#activeMapId === mapId) {
      root.activateTree();
    }
    return root;
  }

  #collectUncachedResources(root: Node) {
    const { textures, atlases } = this.#scene.collectNodeResources(root);
    return {
      textures: textures.filter((uri) => !ResourceManager.getTexture(uri)),
      atlases: atlases.filter((uri) => !ResourceManager.getAtlas(uri)),
    };
  }

  #preloadAndMount(mapId: number, root: Node, generation: number): Node | Promise<Node | undefined> {
    const { textures, atlases } = this.#collectUncachedResources(root);
    if (textures.length === 0 && atlases.length === 0) {
      return this.#mountRoot(mapId, root);
    }
    return Promise.all([
      ...textures.map((uri) => ResourceManager.loadTexture(uri)),
      ...atlases.map((uri) => ResourceManager.loadAtlas(uri)),
    ]).then(() => {
      if (generation !== this.#generation) {
        return undefined;
      }
      return this.#mountRoot(mapId, root);
    });
  }

  #trackPending(mapId: number, task: Promise<Node | undefined>): Promise<Node | undefined> {
    this.#pendingLoads.set(mapId, task);
    const cleanup = () => {
      if (this.#pendingLoads.get(mapId) === task) {
        this.#pendingLoads.delete(mapId);
      }
    };
    void task.then(cleanup, cleanup);
    return task;
  }

  activateMap(mapId: number, sceneUri?: string): Promise<Node | undefined> {
    if (this.#activeMapId !== mapId) {
      this.currentRoot()?.deactivateTree();
    }
    if (!Number.isSafeInteger(mapId) || mapId <= 0) {
      this.#activeMapId = undefined;
      return Promise.resolve(undefined);
    }
    this.#activeMapId = mapId;
    const existing = this.#roots.get(mapId);
    if (existing) {
      const pending = this.#pendingLoads.get(mapId);
      if (pending) {
        return pending;
      }
      const { textures, atlases } = this.#collectUncachedResources(existing);
      if (textures.length === 0 && atlases.length === 0) {
        existing.activateTree();
        return Promise.resolve(existing);
      }
      const generation = this.#generation;
      const task = Promise.all([
        ...textures.map((uri) => ResourceManager.loadTexture(uri)),
        ...atlases.map((uri) => ResourceManager.loadAtlas(uri)),
      ]).then(
        () => {
          if (generation !== this.#generation) {
            return undefined;
          }
          if (this.#activeMapId === mapId) {
            existing.activateTree();
          }
          return existing;
        },
        (error: unknown) => {
          if (generation === this.#generation) {
            throw error;
          }
          return undefined;
        },
      );
      return this.#trackPending(mapId, task);
    }
    if (!sceneUri) {
      return Promise.resolve(undefined);
    }
    const pending = this.#pendingLoads.get(mapId);
    if (pending) {
      return pending;
    }

    const generation = this.#generation;
    const task = ResourceManager.loadJson(sceneUri).then(
      (raw) => {
        if (generation !== this.#generation) {
          return undefined;
        }
        const data = readSceneData(raw);
        if (collectSceneRefs(data).length === 0 && collectScriptRefs(data).length === 0) {
          return this.#preloadAndMount(mapId, this.#scene.instantiate(data), generation);
        }
        return this.#scene.preloadSceneRefs(data, sceneUri).then(() => {
          if (generation !== this.#generation) {
            return undefined;
          }
          return this.#preloadAndMount(mapId, this.#scene.instantiate(data), generation);
        });
      },
      (error: unknown) => {
        if (generation === this.#generation) {
          throw error;
        }
        return undefined;
      },
    );

    return this.#trackPending(mapId, task);
  }

  reset(): void {
    this.currentRoot()?.deactivateTree();
    this.#activeMapId = undefined;
    this.#generation++;
    this.#timeScale = 1;
    this.#roots.clear();
    this.#pendingLoads.clear();
  }

  makeSaveData() {
    const maps: MapSceneSaveData = {};
    for (const [mapId, root] of this.#roots) {
      maps[mapId] = this.#scene.serialize(root);
    }
    return maps;
  }

  restoreSaveData(data: unknown, currentMapId?: number): Promise<Node | undefined> {
    this.reset();
    if (data !== undefined && data !== null) {
      if (!isPlainObject(data)) {
        throw new TypeError('Invalid OpenMzSceneMap2D save data.');
      }
      const entries = Object.entries(data).map(([key, serialized]) => ({
        mapId: validateMapId(Number(key)),
        sceneData: readSceneData(serialized),
      }));
      const uncachedScripts = new Set<string>();
      for (const { sceneData } of entries) {
        for (const uri of collectScriptRefs(sceneData)) {
          if (!this.#scene.getScript(uri)) {
            uncachedScripts.add(uri);
          }
        }
      }
      if (uncachedScripts.size > 0) {
        const generation = this.#generation;
        return Promise.all([...uncachedScripts].map((uri) => this.#scene.loadScript(uri))).then(() => {
          if (generation !== this.#generation) {
            return undefined;
          }
          for (const { mapId, sceneData } of entries) {
            this.#roots.set(mapId, this.#scene.instantiate(sceneData));
          }
          return this.activateMap(currentMapId ?? 0);
        });
      }
      for (const { mapId, sceneData } of entries) {
        this.#roots.set(mapId, this.#scene.instantiate(sceneData));
      }
    }
    return this.activateMap(currentMapId ?? 0);
  }
}
