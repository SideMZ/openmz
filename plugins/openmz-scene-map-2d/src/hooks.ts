import { MapCamera2D } from './render/camera.ts';
import { MapLayerHost } from './render/layers.ts';
import { compareTilemapChildren, MapRenderer } from './render/renderer.ts';
import { installTileYSort, TileYSortRegistry } from './render/tile-ysort.ts';
import type { TileYSortMappingConfig } from './render/tile-ysort.ts';
import { Game_MapScenes, readMapSceneUri } from './scene/map-scenes.ts';
import { TileCollisionRegistry } from './tile/registry.ts';
import type { TileCollisionMappingConfig } from './tile/registry.ts';
import { MapCollisionWorld } from './world/world.ts';

declare global {
  var $gameMapCollision: MapCollisionWorld;

  interface Spriteset_Map {
    _mapScene2D?: { mapId: number; camera: MapCamera2D; layers: MapLayerHost; renderer: MapRenderer };
    attachMapScene(mapId: number): void;
  }
}

export interface SceneMap2DInstallOptions {
  readonly tileYSortMappings?: ReadonlyArray<TileYSortMappingConfig>;
  readonly spatialCellSize?: number;
  readonly actionReach?: number;
  readonly tileCollisions?: ReadonlyArray<TileCollisionMappingConfig>;
}

function activateCurrentMap(mapId: number): void {
  let sceneUri: string | undefined;
  try {
    sceneUri = readMapSceneUri(globalThis.$dataMap);
  } catch (error) {
    SceneManager.catchException(error);
    return;
  }
  void $gameMapScenes.activateMap(mapId, sceneUri).catch((error: unknown) => {
    SceneManager.catchException(error);
  });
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

export function installSceneMap2D(options: SceneMap2DInstallOptions = {}): void {
  const { tileYSortMappings = [], spatialCellSize = 96, actionReach = 16, tileCollisions = [] } = options;
  const sharedTileYSort = new TileYSortRegistry(tileYSortMappings);
  const sharedTileRegistry = new TileCollisionRegistry(
    tileCollisions,
    () => globalThis.$gameScene,
    () => globalThis.$gameMapScenes?.tileYSort ?? sharedTileYSort,
  );

  Tilemap.prototype._compareChildOrder = compareTilemapChildren;
  installTileYSort(() => globalThis.$gameMapScenes?.tileYSort ?? sharedTileYSort);

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the DataManager receiver and earlier plugins.
  const { createGameObjects, makeSaveContents, extractSaveContents } = DataManager;
  DataManager.createGameObjects = function () {
    globalThis.$gameMapScenes?.reset();
    globalThis.$gameMapCollision?.dispose();
    createGameObjects.call(this);
    globalThis.$gameMapScenes = new Game_MapScenes($gameScene, sharedTileYSort);
    globalThis.$gameMapCollision = new MapCollisionWorld({
      cellSize: spatialCellSize,
      actionReach,
      rootProvider: () => $gameMapScenes.currentRoot(),
      tileMapProvider: () => $gameMap,
      tileCollisionRegistry: sharedTileRegistry,
    });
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
  const { setup, changeTileset, refreshTileEvents, update: updateMap } = Game_Map.prototype;
  Game_Map.prototype.setup = function (mapId) {
    setup.call(this, mapId);
    activateCurrentMap(mapId);
    globalThis.$gameMapCollision?.invalidateTileCache();
    prepareActiveTileCollisions();
  };
  if (typeof changeTileset === 'function') {
    Game_Map.prototype.changeTileset = function (tilesetId) {
      changeTileset.call(this, tilesetId);
      globalThis.$gameMapCollision?.invalidateTileCache();
      prepareActiveTileCollisions();
    };
  }
  if (typeof refreshTileEvents === 'function') {
    Game_Map.prototype.refreshTileEvents = function () {
      refreshTileEvents.call(this);
      globalThis.$gameMapCollision?.invalidateTileCache();
    };
  }
  Game_Map.prototype.update = function (sceneActive) {
    updateMap.call(this, sceneActive);
    if (sceneActive) {
      $gameMapScenes.update();
    }
  };

  Object.defineProperty(Spriteset_Map.prototype, 'mapCamera', {
    configurable: true,
    get(this: Spriteset_Map) {
      return this._mapScene2D?.camera;
    },
  });
  Spriteset_Map.prototype.getMapLayer = function (id) {
    return this._mapScene2D?.layers.get(id);
  };
  Spriteset_Map.prototype.ensureMapLayer = function (id, order) {
    return this._mapScene2D?.layers.ensure(id, order);
  };
  Spriteset_Map.prototype.getSceneNodeSprite = function (node) {
    return this._mapScene2D?.renderer.getNodeSprite(node);
  };
  Spriteset_Map.prototype.pickSceneNode = function (x, y) {
    return this._mapScene2D?.renderer.pickNode(x, y);
  };
  Spriteset_Map.prototype.attachMapScene = function (mapId) {
    const previous = this._mapScene2D;
    if (previous) {
      this._mapScene2D = undefined;
      try {
        previous.renderer.unmount();
      } finally {
        previous.layers.destroy();
      }
    }
    const camera = new MapCamera2D($gameMap);
    camera.sync($gameMap);
    const layers = new MapLayerHost(this._baseSprite, this._tilemap);
    const renderer = new MapRenderer($gameScene, this._tilemap, layers.promptLayer, camera);
    this._mapScene2D = { mapId, camera, layers, renderer };
    renderer.update($gameMapScenes.root(mapId), true);
  };
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the spriteset receiver and earlier plugins.
  const { update, destroy } = Spriteset_Map.prototype;
  Spriteset_Map.prototype.update = function () {
    update.call(this);
    if (this._mapScene2D) {
      const { camera, renderer, mapId } = this._mapScene2D;
      const cameraMoved = camera.sync($gameMap);
      renderer.update($gameMapScenes.root(mapId), cameraMoved);
    }
  };
  Spriteset_Map.prototype.destroy = function (options) {
    const mounted = this._mapScene2D;
    this._mapScene2D = undefined;
    try {
      mounted?.renderer.unmount();
    } finally {
      try {
        mounted?.layers.destroy();
      } finally {
        destroy.call(this, options);
      }
    }
  };

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the scene receiver and earlier plugins.
  const { onMapLoaded, createSpriteset, isReady } = Scene_Map.prototype;
  Scene_Map.prototype.onMapLoaded = function () {
    onMapLoaded.call(this);
    activateCurrentMap($gameMap.mapId());
    prepareActiveTileCollisions();
  };
  Scene_Map.prototype.createSpriteset = function () {
    createSpriteset.call(this);
    this._spriteset.attachMapScene($gameMap.mapId());
  };
  Scene_Map.prototype.isReady = function () {
    if (!isReady.call(this)) {
      return false;
    }
    const mapId = $gameMap.mapId();
    if (!$gameMapScenes.isReady(mapId)) {
      return false;
    }
    if (globalThis.$gameMapCollision && !globalThis.$gameMapCollision.isTileCollisionsReady()) {
      return false;
    }
    const mounted = this._spriteset?._mapScene2D;
    if (mounted && mounted.mapId === mapId) {
      const cameraMoved = mounted.camera.sync($gameMap);
      mounted.renderer.update($gameMapScenes.root(mapId), cameraMoved);
    }
    return true;
  };
}
