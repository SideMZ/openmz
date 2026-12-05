import type { Game_SceneCore, Node } from '@openmz/plugin-scene-core';
import { defaultScenePathTemplate, MapSceneManager } from './map-manager.ts';
import type { MapSceneSaveData } from './map-manager.ts';
import { MapRenderer } from './map.ts';

declare global {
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
    manager.restoreSaveData(contents.openmzSceneMap2d, $gameMap.mapId());
  };

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the map receiver and earlier plugins.
  const { setup } = Game_Map.prototype;
  Game_Map.prototype.setup = function (mapId) {
    setup.call(this, mapId);
    void manager.activateMap(mapId).catch((error: unknown) => {
      SceneManager.catchException(error);
    });
  };

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the scene receiver and earlier plugins.
  const { createSpriteset, isReady } = Scene_Map.prototype;
  Scene_Map.prototype.createSpriteset = function () {
    createSpriteset.call(this);
    const spriteset = this._spriteset;
    const mapId = $gameMap.mapId();
    void manager.activateMap(mapId).catch((error: unknown) => {
      SceneManager.catchException(error);
    });
    const renderer = new MapRenderer(scene, spriteset._tilemap, spriteset._baseSprite, $gameMap);
    // Scene_Map also updates this instance directly before taking the menu background snapshot.
    // oxlint-disable-next-line typescript/unbound-method -- Only wrap this scene's spriteset instance.
    const { update, destroy } = spriteset;
    spriteset.update = function () {
      update.call(this);
      renderer.update(manager.getMapRoot(mapId));
    };
    spriteset.destroy = function (destroyOptions) {
      try {
        renderer.unmount();
      } finally {
        destroy.call(this, destroyOptions);
      }
    };
    renderer.update(manager.getMapRoot(mapId));
  };
  Scene_Map.prototype.isReady = function () {
    return isReady.call(this) && manager.isReady($gameMap.mapId());
  };

  return manager;
}
