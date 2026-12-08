import { MapCamera2D } from '../render/camera.ts';
import { MapLayerHost } from '../render/layers.ts';
import { compareTilemapChildren, MapRenderer } from '../render/renderer.ts';
import { TileCollisionRegistry } from '../tile/registry.ts';
import type { TileCollisionMappingConfig } from '../tile/registry.ts';
import { installTileYSort, TileYSortRegistry } from '../tile/ysort.ts';
import type { TileYSortMappingConfig } from '../tile/ysort.ts';
import { MapCollisionWorld } from '../world/world.ts';
import { Game_MapScenes, readMapSceneUri } from './map-scenes.ts';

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

function safeReadMapSceneUri(): string | undefined {
  try {
    return readMapSceneUri(globalThis.$dataMap);
  } catch (error) {
    SceneManager.catchException(error);
    return undefined;
  }
}

export function installSceneMap2D(options: SceneMap2DInstallOptions = {}): void {
  const { tileYSortMappings = [], spatialCellSize = 96, actionReach = 16, tileCollisions = [] } = options;
  let mapScenes: Game_MapScenes | undefined;
  let collisionWorld: MapCollisionWorld | undefined;
  let preparedMapId: number | undefined;
  let loadedDataMapId: number | undefined;

  const resolveLoadedMapSceneUri = (mapId: number): string | undefined => {
    if (loadedDataMapId !== mapId) {
      return undefined;
    }
    return safeReadMapSceneUri();
  };

  const sharedTileYSort = new TileYSortRegistry(tileYSortMappings);
  const sharedTileRegistry = new TileCollisionRegistry(
    tileCollisions,
    () => globalThis.$gameScene,
    () => mapScenes?.tileYSort ?? sharedTileYSort,
  );

  const enterMap = (mapId: number): void => {
    if (!mapScenes) {
      return;
    }
    let sceneUri: string | undefined;
    try {
      sceneUri = readMapSceneUri(globalThis.$dataMap);
    } catch (error) {
      SceneManager.catchException(error);
      return;
    }
    void mapScenes.activateMap(mapId, sceneUri).catch((error: unknown) => {
      SceneManager.catchException(error);
    });
  };

  const prepareTileCollisions = (mapId: number, forceInvalidate = false): void => {
    if (!collisionWorld) {
      return;
    }
    if (forceInvalidate) {
      collisionWorld.invalidateTileCache();
    } else if (preparedMapId === mapId && collisionWorld.isTileCollisionsReady()) {
      return;
    }
    preparedMapId = mapId;
    void collisionWorld.prepareTileCollisions().catch((error: unknown) => {
      SceneManager.catchException(error);
    });
  };

  Tilemap.prototype._compareChildOrder = compareTilemapChildren;
  installTileYSort(() => mapScenes?.tileYSort ?? sharedTileYSort);

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the DataManager receiver and earlier plugins.
  const { createGameObjects, makeSaveContents, extractSaveContents } = DataManager;
  DataManager.createGameObjects = function () {
    mapScenes?.reset();
    collisionWorld?.dispose();
    preparedMapId = undefined;
    loadedDataMapId = undefined;
    createGameObjects.call(this);

    const nextScenes = new Game_MapScenes($gameScene, sharedTileYSort, resolveLoadedMapSceneUri);
    const nextCollision = new MapCollisionWorld({
      cellSize: spatialCellSize,
      actionReach,
      rootProvider: () => nextScenes.currentRoot(),
      tileMapProvider: () => $gameMap,
      tileCollisionRegistry: sharedTileRegistry,
    });
    mapScenes = nextScenes;
    collisionWorld = nextCollision;
    globalThis.$gameMapScenes = nextScenes;
    globalThis.$gameMapCollision = nextCollision;
  };
  DataManager.makeSaveContents = function () {
    const contents = makeSaveContents.call(this);
    if (mapScenes) {
      contents.openmzSceneMap2d = mapScenes.makeSaveData();
    }
    return contents;
  };
  DataManager.extractSaveContents = function (contents) {
    extractSaveContents.call(this, contents);
    preparedMapId = undefined;
    loadedDataMapId = undefined;
    if (mapScenes) {
      void mapScenes.restoreSaveData(contents.openmzSceneMap2d, $gameMap.mapId()).catch((error: unknown) => {
        SceneManager.catchException(error);
      });
    }
  };

  // oxlint-disable-next-line typescript/unbound-method -- Preserve the map receiver and earlier plugins.
  const { setup, changeTileset, refreshTileEvents, update: updateMap } = Game_Map.prototype;
  Game_Map.prototype.setup = function (mapId) {
    setup.call(this, mapId);
    loadedDataMapId = mapId;
    enterMap(mapId);
    prepareTileCollisions(mapId, true);
  };
  if (typeof changeTileset === 'function') {
    Game_Map.prototype.changeTileset = function (tilesetId) {
      changeTileset.call(this, tilesetId);
      prepareTileCollisions(this.mapId(), true);
    };
  }
  if (typeof refreshTileEvents === 'function') {
    Game_Map.prototype.refreshTileEvents = function () {
      refreshTileEvents.call(this);
      collisionWorld?.invalidateTileCache();
    };
  }
  Game_Map.prototype.update = function (sceneActive) {
    updateMap.call(this, sceneActive);
    if (sceneActive) {
      mapScenes?.update();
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
    renderer.update(mapScenes?.root(mapId), true);
  };
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the spriteset receiver and earlier plugins.
  const { update, destroy } = Spriteset_Map.prototype;
  Spriteset_Map.prototype.update = function () {
    update.call(this);
    if (this._mapScene2D) {
      const { camera, renderer, mapId } = this._mapScene2D;
      const cameraMoved = camera.sync($gameMap);
      renderer.update(mapScenes?.root(mapId), cameraMoved);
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
    const mapId = $gameMap.mapId();
    loadedDataMapId = mapId;
    // Cold-start save loads enter Scene_Map without calling Game_Map.setup().
    if (mapScenes && !mapScenes.root(mapId) && mapScenes.isReady(mapId) && mapScenes.status !== 'error') {
      enterMap(mapId);
    }
    prepareTileCollisions(mapId, false);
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
    if (mapScenes && !mapScenes.isReady(mapId)) {
      return false;
    }
    if (collisionWorld && !collisionWorld.isTileCollisionsReady()) {
      return false;
    }
    const mounted = this._spriteset?._mapScene2D;
    if (mounted && mounted.mapId === mapId) {
      const cameraMoved = mounted.camera.sync($gameMap);
      mounted.renderer.update(mapScenes?.root(mapId), cameraMoved);
    }
    return true;
  };
}
