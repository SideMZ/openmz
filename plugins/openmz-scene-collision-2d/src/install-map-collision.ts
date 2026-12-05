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
}
