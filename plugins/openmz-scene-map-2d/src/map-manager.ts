import { ResourceManager } from '@openmz/plugin-scene-core';
import type { Game_SceneCore, Node, SceneNodeData } from '@openmz/plugin-scene-core';

export const defaultScenePathTemplate = 'res://data/scenes/Map%1.json';

export interface MapSceneSaveData {
  readonly version: 1;
  readonly maps: Record<string, SceneNodeData>;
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
  readonly #roots = new Map<number, Node>();
  readonly #loadedStatic = new Set<number>();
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
    return this.#roots.get(mapId);
  }

  setMapRoot(mapId: number, root: Node | null): void {
    validateMapId(mapId);
    if (root?.parent) {
      throw new Error('Only a root node can be assigned to a map.');
    }
    this.#bumpMapToken(mapId);
    this.#loadedStatic.add(mapId);
    const previous = this.#roots.get(mapId);
    if (previous && previous !== root && this.#activeMapId === mapId) {
      previous.deactivateTree();
    }
    if (root) {
      this.#roots.set(mapId, root);
      if (this.#activeMapId === mapId) {
        root.activateTree();
      }
    } else {
      this.#roots.delete(mapId);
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
    const existing = this.#roots.get(mapId);
    if (existing) {
      existing.activateTree();
      return Promise.resolve(existing);
    }
    return this.ensureMapLoaded(mapId);
  }

  ensureMapLoaded(mapId: number): Promise<Node | undefined> {
    if (!Number.isSafeInteger(mapId) || mapId <= 0) {
      return Promise.resolve(undefined);
    }
    const existing = this.#roots.get(mapId);
    if (existing) {
      if (this.#activeMapId === mapId) {
        existing.activateTree();
      }
      return Promise.resolve(existing);
    }
    if (!this.#scenePathTemplate || this.#loadedStatic.has(mapId)) {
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
      this.#loadedStatic.add(mapId);
      if (data === undefined) {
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
    this.#loadedStatic.clear();
    this.#pendingLoads.clear();
    this.#mapTokens.clear();
  }

  makeSaveData(): MapSceneSaveData {
    const maps: Record<string, SceneNodeData> = {};
    for (const [mapId, root] of this.#roots) {
      maps[String(mapId)] = this.#scene.serialize(root);
    }
    return { version: 1, maps };
  }

  restoreSaveData(data: unknown, currentMapId?: number): void {
    this.reset();
    if (data !== undefined && data !== null) {
      if (
        !isPlainObject(data) ||
        !('version' in data) ||
        data.version !== 1 ||
        !('maps' in data) ||
        !isPlainObject(data.maps)
      ) {
        throw new TypeError('Invalid OpenMzSceneMap2D save data.');
      }
      for (const [key, serialized] of Object.entries(data.maps)) {
        const mapId = Number(key);
        validateMapId(mapId);
        const root = this.#scene.instantiate(serialized);
        this.#roots.set(mapId, root);
        this.#loadedStatic.add(mapId);
      }
    }
    if (currentMapId !== undefined && Number.isSafeInteger(currentMapId) && currentMapId > 0) {
      this.#activeMapId = currentMapId;
      this.#roots.get(currentMapId)?.activateTree();
    }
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
