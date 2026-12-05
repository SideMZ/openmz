import { collectSceneRefs, readSceneData, ResourceManager } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node, SceneNodeData } from '@openmz/plugin-scene-core';

export const defaultScenePathTemplate = 'res://data/scenes/Map%1.json';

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

function formatScenePath(template: string, mapId: number): string {
  const padded = String(validateMapId(mapId)).padStart(3, '0');
  const uri = template.replaceAll('%1', padded);
  ResourceManager.resolve(uri, '');
  return uri;
}

function normalizeTemplate(template: string): string {
  if (typeof template !== 'string') {
    throw new TypeError('Scene path template must be a string.');
  }
  const trimmed = template.trim();
  if (trimmed) {
    formatScenePath(trimmed, 1);
  }
  return trimmed;
}

function isPlainObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class Game_MapScenes {
  readonly #scene: Game_SceneCore;
  readonly #roots = new Map<number, Node>();
  readonly #missingStatic = new Set<number>();
  readonly #pendingLoads = new Map<number, Promise<Node | undefined>>();
  readonly #scenePathTemplate: string;
  #activeMapId?: number;
  #generation = 0;

  constructor(scene: Game_SceneCore, scenePathTemplate = defaultScenePathTemplate) {
    this.#scene = scene;
    this.#scenePathTemplate = normalizeTemplate(scenePathTemplate);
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

  #mountLoaded(mapId: number, data: SceneNodeData): Node {
    const root = this.#scene.instantiate(data);
    this.#roots.set(mapId, root);
    if (this.#activeMapId === mapId) {
      root.activateTree();
    }
    return root;
  }

  activateMap(mapId: number): Promise<Node | undefined> {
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
      existing.activateTree();
      return Promise.resolve(existing);
    }
    if (!this.#scenePathTemplate || this.#missingStatic.has(mapId)) {
      return Promise.resolve(undefined);
    }
    const pending = this.#pendingLoads.get(mapId);
    if (pending) {
      return pending;
    }

    const generation = this.#generation;
    const uri = formatScenePath(this.#scenePathTemplate, mapId);

    const task = ResourceManager.loadOptionalJson(uri).then(
      (raw) => {
        if (generation !== this.#generation) {
          return undefined;
        }
        if (raw === undefined) {
          this.#missingStatic.add(mapId);
          return undefined;
        }
        const data = readSceneData(raw);
        if (collectSceneRefs(data).length === 0) {
          return this.#mountLoaded(mapId, data);
        }
        return this.#scene.preloadSceneRefs(data, uri).then(() => {
          if (generation !== this.#generation) {
            return undefined;
          }
          return this.#mountLoaded(mapId, data);
        });
      },
      (error: unknown) => {
        if (generation === this.#generation) {
          throw error;
        }
        return undefined;
      },
    );

    this.#pendingLoads.set(mapId, task);
    const cleanup = () => {
      if (this.#pendingLoads.get(mapId) === task) {
        this.#pendingLoads.delete(mapId);
      }
    };
    void task.then(cleanup, cleanup);
    return task;
  }

  reset(): void {
    this.currentRoot()?.deactivateTree();
    this.#activeMapId = undefined;
    this.#generation++;
    this.#roots.clear();
    this.#missingStatic.clear();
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
      for (const [key, serialized] of Object.entries(data)) {
        const mapId = validateMapId(Number(key));
        this.#roots.set(mapId, this.#scene.instantiate(serialized));
      }
    }
    return this.activateMap(currentMapId ?? 0);
  }
}
