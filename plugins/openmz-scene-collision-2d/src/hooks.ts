import type {} from '@openmz/plugin-scene-map-2d';
import { MapCollisionWorld } from './collision/world.ts';

declare global {
  var $gameMapCollision: MapCollisionWorld;
}

export function installSceneCollision2D(cellSize = 96, actionReach = 16): void {
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the DataManager receiver and earlier plugins.
  const { createGameObjects } = DataManager;
  DataManager.createGameObjects = function () {
    globalThis.$gameMapCollision?.dispose();
    createGameObjects.call(this);
    globalThis.$gameMapCollision = new MapCollisionWorld({
      cellSize,
      actionReach,
      rootProvider: () => $gameMapScenes.currentRoot(),
      tileMapProvider: () => $gameMap,
    });
  };

  // Invalidate cached tile passability whenever map data, tileset, or tile events change.
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_Map prototype methods.
  const { setup, changeTileset, refreshTileEvents } = Game_Map.prototype;
  Game_Map.prototype.setup = function (mapId) {
    setup.call(this, mapId);
    globalThis.$gameMapCollision?.invalidateTileCache();
  };
  Game_Map.prototype.changeTileset = function (tilesetId) {
    changeTileset.call(this, tilesetId);
    globalThis.$gameMapCollision?.invalidateTileCache();
  };
  Game_Map.prototype.refreshTileEvents = function () {
    refreshTileEvents.call(this);
    globalThis.$gameMapCollision?.invalidateTileCache();
  };
}
