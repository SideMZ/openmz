import type { Game_SceneCore, Node } from '@openmz/plugin-scene-core';
import { defaultScenePathTemplate, MapSceneManager } from './manager.ts';
import type { MapSceneSaveData } from './manager.ts';
import { MapRenderer } from './renderer.ts';

declare global {
  interface Spriteset_Map {
    _mapScene2D?: { mapId: number; renderer: MapRenderer };
    attachMapScene(mapId: number): void;
  }

  namespace RMMZ {
    interface SaveContents {
      openmzSceneMap2d?: MapSceneSaveData;
    }
  }
}

export interface InstallSceneMap2DOptions {
  scene?: Game_SceneCore;
  scenePathTemplate?: string;
}

let activeManager: MapSceneManager | undefined;

function requireManager(): MapSceneManager {
  if (!activeManager) {
    activeManager = new MapSceneManager($gameScene, defaultScenePathTemplate);
  }
  return activeManager;
}

/** Assign a root scene tree to a map, or clear the map's tree with null. */
export function setMapRoot(mapId: number, root: Node | null): void {
  requireManager().setMapRoot(mapId, root);
}

/** Read the currently assigned or loaded root scene tree for a map. */
export function getMapRoot(mapId: number): Node | undefined {
  return requireManager().getMapRoot(mapId);
}

export function installSceneMap2D(options: InstallSceneMap2DOptions = {}): MapSceneManager {
  const scene = options.scene ?? $gameScene;
  const manager = new MapSceneManager(scene, options.scenePathTemplate ?? defaultScenePathTemplate);
  activeManager = manager;

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the DataManager receiver and earlier plugins.
  const { createGameObjects, makeSaveContents, extractSaveContents } = DataManager;
  DataManager.createGameObjects = function () {
    createGameObjects.call(this);
    manager.reset();
  };
  DataManager.makeSaveContents = function () {
    const contents = makeSaveContents.call(this);
    contents.openmzSceneMap2d = manager.makeSaveData();
    return contents;
  };
  DataManager.extractSaveContents = function (contents) {
    extractSaveContents.call(this, contents);
    void manager.restoreSaveData(contents.openmzSceneMap2d, $gameMap.mapId()).catch((error: unknown) => {
      SceneManager.catchException(error);
    });
  };

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the map receiver and earlier plugins.
  const { setup } = Game_Map.prototype;
  Game_Map.prototype.setup = function (mapId) {
    setup.call(this, mapId);
    void manager.activateMap(mapId).catch((error: unknown) => {
      SceneManager.catchException(error);
    });
  };

  Spriteset_Map.prototype.attachMapScene = function (mapId) {
    this._mapScene2D?.renderer.unmount();
    const renderer = new MapRenderer(scene, this._tilemap, this._baseSprite, $gameMap);
    this._mapScene2D = { mapId, renderer };
    renderer.update(manager.getMapRoot(mapId));
  };
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the spriteset receiver and earlier plugins.
  const { update, destroy } = Spriteset_Map.prototype;
  Spriteset_Map.prototype.update = function () {
    update.call(this);
    if (this._mapScene2D) {
      const { renderer, mapId } = this._mapScene2D;
      renderer.update(manager.getMapRoot(mapId));
    }
  };
  Spriteset_Map.prototype.destroy = function (options) {
    try {
      this._mapScene2D?.renderer.unmount();
    } finally {
      this._mapScene2D = undefined;
      destroy.call(this, options);
    }
  };

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the scene receiver and earlier plugins.
  const { createSpriteset, isReady } = Scene_Map.prototype;
  Scene_Map.prototype.createSpriteset = function () {
    createSpriteset.call(this);
    this._spriteset.attachMapScene($gameMap.mapId());
  };
  Scene_Map.prototype.isReady = function () {
    return isReady.call(this) && manager.isReady($gameMap.mapId());
  };

  return manager;
}
