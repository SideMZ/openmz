import { defaultScenePathTemplate, Game_MapScenes } from './map-scenes.ts';
import { compareTilemapChildren, MapRenderer } from './map-renderer.ts';

declare global {
  interface Spriteset_Map {
    _mapScene2D?: { mapId: number; renderer: MapRenderer };
    attachMapScene(mapId: number): void;
  }
}

export function installSceneMap2D(scenePathTemplate = defaultScenePathTemplate): void {
  Tilemap.prototype._compareChildOrder = compareTilemapChildren;

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the DataManager receiver and earlier plugins.
  const { createGameObjects, makeSaveContents, extractSaveContents } = DataManager;
  DataManager.createGameObjects = function () {
    globalThis.$gameMapScenes?.reset();
    createGameObjects.call(this);
    globalThis.$gameMapScenes = new Game_MapScenes($gameScene, scenePathTemplate);
  };
  DataManager.makeSaveContents = function () {
    const contents = makeSaveContents.call(this);
    contents.openmzSceneMap2d = $gameMapScenes.makeSaveData();
    return contents;
  };
  DataManager.extractSaveContents = function (contents) {
    extractSaveContents.call(this, contents);
    void $gameMapScenes.restoreSaveData(contents.openmzSceneMap2d, $gameMap.mapId()).catch((error: unknown) => {
      SceneManager.catchException(error);
    });
  };

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the map receiver and earlier plugins.
  const { setup } = Game_Map.prototype;
  Game_Map.prototype.setup = function (mapId) {
    setup.call(this, mapId);
    void $gameMapScenes.activateMap(mapId).catch((error: unknown) => {
      SceneManager.catchException(error);
    });
  };

  Spriteset_Map.prototype.getSceneNodeSprite = function (node) {
    return this._mapScene2D?.renderer.getNodeSprite(node);
  };
  Spriteset_Map.prototype.pickSceneNode = function (x, y) {
    return this._mapScene2D?.renderer.pickNode(x, y);
  };
  Spriteset_Map.prototype.attachMapScene = function (mapId) {
    this._mapScene2D?.renderer.unmount();
    const renderer = new MapRenderer($gameScene, this._tilemap, this._baseSprite, $gameMap);
    this._mapScene2D = { mapId, renderer };
    renderer.update($gameMapScenes.root(mapId));
  };
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the spriteset receiver and earlier plugins.
  const { update, destroy } = Spriteset_Map.prototype;
  Spriteset_Map.prototype.update = function () {
    update.call(this);
    if (this._mapScene2D) {
      const { renderer, mapId } = this._mapScene2D;
      renderer.update($gameMapScenes.root(mapId));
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
    return isReady.call(this) && $gameMapScenes.isReady($gameMap.mapId());
  };
}
