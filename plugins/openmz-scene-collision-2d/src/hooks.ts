import type {} from '@openmz/plugin-scene-map-2d';
import { TileCollisionRegistry } from './collision/tile-collider.ts';
import type { TileCollisionMappingConfig } from './collision/tile-collider.ts';
import { MapCollisionWorld } from './collision/world.ts';

declare global {
  var $gameMapCollision: MapCollisionWorld;
}

function prepareActiveTileCollisions(): void {
  const world = globalThis.$gameMapCollision;
  if (!world) {
    return;
  }
  void world.prepareTileCollisions().catch((error: unknown) => {
    SceneManager.catchException(error);
  });
}

export function installSceneCollision2D(
  cellSize = 96,
  actionReach = 16,
  tileCollisions: ReadonlyArray<TileCollisionMappingConfig> = [],
): void {
  const sharedTileRegistry = new TileCollisionRegistry(tileCollisions);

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
      tileCollisionRegistry: sharedTileRegistry,
    });
  };

  // Invalidate cached tile passability whenever map data, tileset, or tile events change.
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Game_Map prototype methods.
  const { setup, changeTileset, refreshTileEvents } = Game_Map.prototype;
  Game_Map.prototype.setup = function (mapId) {
    setup.call(this, mapId);
    globalThis.$gameMapCollision?.invalidateTileCache();
    prepareActiveTileCollisions();
  };
  Game_Map.prototype.changeTileset = function (tilesetId) {
    changeTileset.call(this, tilesetId);
    globalThis.$gameMapCollision?.invalidateTileCache();
    prepareActiveTileCollisions();
  };
  Game_Map.prototype.refreshTileEvents = function () {
    refreshTileEvents.call(this);
    globalThis.$gameMapCollision?.invalidateTileCache();
  };

  // Ensure custom tileset collision JSON resources are loaded before Scene_Map enters its first frame.
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Scene_Map prototype methods.
  const { onMapLoaded, isReady } = Scene_Map.prototype;
  Scene_Map.prototype.onMapLoaded = function () {
    onMapLoaded.call(this);
    prepareActiveTileCollisions();
  };
  Scene_Map.prototype.isReady = function () {
    if (!isReady.call(this)) {
      return false;
    }
    return globalThis.$gameMapCollision?.isTileCollisionsReady() ?? true;
  };
}
