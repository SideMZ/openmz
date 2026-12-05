import { ResourceManager } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node, SceneNodeData } from '@openmz/plugin-scene-core';

export const defaultScenePathTemplate = 'res://data/scenes/Map%1.json';

export interface MapSceneSaveData {
  readonly version: 2;
  readonly maps: Record<string, SceneNodeData | null>;
}

declare global {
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

export class MapSceneManager {
  readonly #scene: Game_SceneCore;
  // A null entry is an explicit, persistent override of the static scene.
  readonly #roots = new Map<number, Node | null>();
  readonly #missingStatic = new Set<number>();
  readonly #pendingLoads = new Map<number, Promise<Node | undefined>>();
  readonly #mapTokens = new Map<number, number>();
  #scenePathTemplate: string;
  #activeMapId?: number;
  #generation = 0;

  constructor(scene: Game_SceneCore, scenePathTemplate = defaultScenePathTemplate) {
    this.#scene = scene;
    this.#scenePathTemplate = normalizeTemplate(scenePathTemplate);
  }

  get activeMapId(): number | undefined {
    return this.#activeMapId;
  }

  get scenePathTemplate(): string {
    return this.#scenePathTemplate;
  }

  set scenePathTemplate(value: string) {
    this.#scenePathTemplate = normalizeTemplate(value);
  }

  getMapRoot(mapId: number): Node | undefined {
    return this.#roots.get(mapId) ?? undefined;
  }

  setMapRoot(mapId: number, root: Node | null): void {
    validateMapId(mapId);
    if (root?.parent) {
      throw new Error('Only a root node can be assigned to a map.');
    }
    this.#bumpMapToken(mapId);
    const previous = this.#roots.get(mapId);
    if (previous && previous !== root && this.#activeMapId === mapId) {
      previous.deactivateTree();
    }
    this.#roots.set(mapId, root);
    if (this.#activeMapId === mapId) {
      root?.activateTree();
    }
  }

  isReady(mapId?: number): boolean {
    if (mapId !== undefined) {
      return !this.#pendingLoads.has(mapId);
    }
    return this.#activeMapId === undefined ? true : !this.#pendingLoads.has(this.#activeMapId);
  }

  activateMap(mapId: number): Promise<Node | undefined> {
    if (!Number.isSafeInteger(mapId) || mapId <= 0) {
      this.#deactivateCurrent();
      this.#activeMapId = undefined;
      return Promise.resolve(undefined);
    }
    if (this.#activeMapId !== undefined && this.#activeMapId !== mapId) {
      this.#deactivateCurrent();
    }
    this.#activeMapId = mapId;
    return this.ensureMapLoaded(mapId);
  }

  ensureMapLoaded(mapId: number): Promise<Node | undefined> {
    if (!Number.isSafeInteger(mapId) || mapId <= 0) {
      return Promise.resolve(undefined);
    }
    const existing = this.#roots.get(mapId);
    if (existing !== undefined) {
      if (this.#activeMapId === mapId) {
        existing?.activateTree();
      }
      return Promise.resolve(existing ?? undefined);
    }
    if (!this.#scenePathTemplate || this.#missingStatic.has(mapId)) {
      return Promise.resolve(undefined);
    }
    const pending = this.#pendingLoads.get(mapId);
    if (pending) {
      return pending;
    }

    const generation = this.#generation;
    const token = this.#bumpMapToken(mapId);
    const uri = formatScenePath(this.#scenePathTemplate, mapId);

    const task = (async () => {
      const data = await ResourceManager.loadOptionalJson(uri);
      if (generation !== this.#generation || this.#mapTokens.get(mapId) !== token) {
        return undefined;
      }
      if (data === undefined) {
        this.#missingStatic.add(mapId);
        return undefined;
      }
      const root = this.#scene.instantiate(data);
      this.#roots.set(mapId, root);
      if (this.#activeMapId === mapId) {
        root.activateTree();
      }
      return root;
    })();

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
    this.#deactivateCurrent();
    this.#activeMapId = undefined;
    this.#generation++;
    this.#roots.clear();
    this.#missingStatic.clear();
    this.#pendingLoads.clear();
    this.#mapTokens.clear();
  }

  makeSaveData(): MapSceneSaveData {
    const maps: MapSceneSaveData['maps'] = {};
    for (const [mapId, root] of this.#roots) {
      maps[String(mapId)] = root && this.#scene.serialize(root);
    }
    return { version: 2, maps };
  }

  restoreSaveData(data: unknown, currentMapId?: number): Promise<Node | undefined> {
    this.reset();
    if (data !== undefined && data !== null) {
      if (
        !isPlainObject(data) ||
        !('version' in data) ||
        (data.version !== 1 && data.version !== 2) ||
        !('maps' in data) ||
        !isPlainObject(data.maps)
      ) {
        throw new TypeError('Invalid OpenMzSceneMap2D save data.');
      }
      for (const [key, serialized] of Object.entries(data.maps)) {
        const mapId = Number(key);
        validateMapId(mapId);
        const root = data.version === 2 && serialized === null ? null : this.#scene.instantiate(serialized);
        this.#roots.set(mapId, root);
      }
    }
    return this.activateMap(currentMapId ?? 0);
  }

  #deactivateCurrent(): void {
    if (this.#activeMapId !== undefined) {
      this.#roots.get(this.#activeMapId)?.deactivateTree();
    }
  }

  #bumpMapToken(mapId: number): number {
    const next = (this.#mapTokens.get(mapId) ?? 0) + 1;
    this.#mapTokens.set(mapId, next);
    return next;
  }
}
