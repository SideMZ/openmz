import { collectSceneRefs, collectScriptRefs, readSceneData, ResourceManager } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node, SceneNodeData } from '@openmz/plugin-scene-core';
import { TileYSortRegistry } from '../tile/ysort.ts';

export const DEFAULT_FIXED_DELTA_TIME = 1 / 60;

export type MapSceneSaveData = Record<number, SceneNodeData>;
export type MapSceneStatus = 'idle' | 'restoring' | 'loading' | 'ready' | 'error';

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
  readonly #tileYSort: TileYSortRegistry;
  readonly #resolveSceneUri?: (mapId: number) => string | undefined;
  readonly #roots = new Map<number, Node>();
  readonly #pendingLoads = new Map<number, Promise<Node | undefined>>();
  #pendingRestore?: Promise<void>;
  #activeMapId?: number;
  #status: MapSceneStatus = 'idle';
  #generation = 0;
  #fixedDeltaTime = DEFAULT_FIXED_DELTA_TIME;
  #timeScale = 1;

  constructor(
    scene: Game_SceneCore,
    tileYSort = new TileYSortRegistry(),
    resolveSceneUri?: (mapId: number) => string | undefined,
  ) {
    this.#scene = scene;
    this.#tileYSort = tileYSort;
    this.#resolveSceneUri = resolveSceneUri;
  }

  /** Current lifecycle status of the map scene coordinator. */
  get status(): MapSceneStatus {
    return this.#status;
  }

  /** Registry of tileset-image ySort rules promoted into `z = 3` `Tilemap` row layers. */
  get tileYSort(): TileYSortRegistry {
    return this.#tileYSort;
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
    return !this.#pendingRestore && !this.#pendingLoads.has(mapId);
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
      this.#status = 'ready';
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

  #loadUncachedResources(
    root: Node,
    generation: number,
    onReady: () => Node | undefined,
    rethrowForCurrentGen: boolean,
  ): Promise<Node | undefined> | Node | undefined {
    const { textures, atlases } = this.#collectUncachedResources(root);
    if (textures.length === 0 && atlases.length === 0) {
      return onReady();
    }
    this.#status = 'loading';
    return Promise.all([
      ...textures.map((uri) => ResourceManager.loadTexture(uri)),
      ...atlases.map((uri) => ResourceManager.loadAtlas(uri)),
    ]).then(
      () => {
        if (generation !== this.#generation) {
          return undefined;
        }
        return onReady();
      },
      (error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          if (generation === this.#generation) {
            this.#status = 'idle';
          }
          return undefined;
        }
        if (generation === this.#generation) {
          this.#status = 'error';
        }
        if (rethrowForCurrentGen ? generation === this.#generation : true) {
          throw error;
        }
        return undefined;
      },
    );
  }

  #preloadAndMount(mapId: number, root: Node, generation: number): Node | Promise<Node | undefined> | undefined {
    return this.#loadUncachedResources(root, generation, () => this.#mountRoot(mapId, root), false);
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

  async #activateResolvedMap(
    mapId: number,
    sceneUri: string | undefined,
    trackPending: boolean,
  ): Promise<Node | undefined> {
    const existing = this.#roots.get(mapId);
    if (existing) {
      if (trackPending) {
        const pending = this.#pendingLoads.get(mapId);
        if (pending) {
          return pending;
        }
      }
      const generation = this.#generation;
      const result = this.#loadUncachedResources(
        existing,
        generation,
        () => {
          if (this.#activeMapId === mapId) {
            existing.activateTree();
            this.#status = 'ready';
          }
          return existing;
        },
        true,
      );
      if (!result || !('then' in result)) {
        return result;
      }
      return trackPending ? this.#trackPending(mapId, result) : result;
    }

    if (!sceneUri) {
      if (this.#activeMapId === mapId) {
        this.#status = 'ready';
      }
      return undefined;
    }

    if (trackPending) {
      const pending = this.#pendingLoads.get(mapId);
      if (pending) {
        return pending;
      }
    }

    const generation = this.#generation;
    this.#status = 'loading';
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
          this.#status = 'error';
          throw error;
        }
        return undefined;
      },
    );

    return trackPending ? this.#trackPending(mapId, task) : task;
  }

  async activateMap(mapId: number, sceneUri?: string): Promise<Node | undefined> {
    if (this.#activeMapId !== mapId) {
      this.currentRoot()?.deactivateTree();
    }
    if (!Number.isSafeInteger(mapId) || mapId <= 0) {
      this.#activeMapId = undefined;
      this.#status = 'idle';
      return undefined;
    }
    this.#activeMapId = mapId;

    const pendingRestore = this.#pendingRestore;
    if (pendingRestore) {
      const pending = this.#pendingLoads.get(mapId);
      if (pending) {
        return pending;
      }
      const generation = this.#generation;
      const task = pendingRestore.then(() => {
        if (generation !== this.#generation || this.#activeMapId !== mapId) {
          return undefined;
        }
        const resolvedUri = sceneUri ?? this.#resolveSceneUri?.(mapId);
        return this.#activateResolvedMap(mapId, resolvedUri, false);
      });
      return this.#trackPending(mapId, task);
    }

    return this.#activateResolvedMap(mapId, sceneUri, true);
  }

  reset(): void {
    this.currentRoot()?.deactivateTree();
    this.#activeMapId = undefined;
    this.#status = 'idle';
    this.#generation++;
    this.#timeScale = 1;
    this.#pendingRestore = undefined;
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

  async restoreSaveData(data: unknown, currentMapId?: number): Promise<Node | undefined> {
    this.reset();
    if (data !== undefined && data !== null) {
      if (!isPlainObject(data)) {
        this.#status = 'error';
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
        const targetMapId =
          typeof currentMapId === 'number' && Number.isSafeInteger(currentMapId) && currentMapId > 0
            ? currentMapId
            : undefined;
        this.#activeMapId = targetMapId;
        this.#status = 'restoring';

        const restoreTask = Promise.all([...uncachedScripts].map((uri) => this.#scene.loadScript(uri))).then(
          () => {
            if (generation !== this.#generation) {
              return;
            }
            for (const { mapId, sceneData } of entries) {
              this.#roots.set(mapId, this.#scene.instantiate(sceneData));
            }
            if (this.#pendingRestore === restoreTask) {
              this.#pendingRestore = undefined;
            }
          },
          (error: unknown) => {
            if (this.#pendingRestore === restoreTask) {
              this.#pendingRestore = undefined;
            }
            if (generation === this.#generation) {
              this.#status = 'error';
              throw error;
            }
          },
        );
        this.#pendingRestore = restoreTask;

        if (targetMapId === undefined) {
          return restoreTask.then(() => {
            if (generation === this.#generation) {
              this.#status = 'idle';
            }
            return undefined;
          });
        }

        const task = restoreTask.then(() => {
          if (generation !== this.#generation || this.#activeMapId !== targetMapId) {
            return undefined;
          }
          return this.#activateResolvedMap(targetMapId, this.#resolveSceneUri?.(targetMapId), false);
        });
        return this.#trackPending(targetMapId, task);
      }
      for (const { mapId, sceneData } of entries) {
        this.#roots.set(mapId, this.#scene.instantiate(sceneData));
      }
    }
    return this.activateMap(currentMapId ?? 0);
  }
}
