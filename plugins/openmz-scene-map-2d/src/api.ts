import type { Node2D } from '@openmz/plugin-scene-core';
import type { ReadonlyMapCamera2D } from './map-camera.ts';

declare global {
  interface Spriteset_Map {
    /** Shared per-frame map camera snapshot synced before `MapRenderer.update()`. */
    readonly mapCamera?: ReadonlyMapCamera2D;
    /** Return an existing named overlay layer mounted above `_tilemap`, if present. */
    getMapLayer?(id: string): PIXI.Container | undefined;
    /** Return or lazily create a named overlay layer above `_tilemap` sorted by `order` (`zIndex`). */
    ensureMapLayer?(id: string, order: number): PIXI.Container | undefined;
    /** Return the `Sprite` currently bound to a mounted `Node2D`, if any. */
    getSceneNodeSprite?(node: Node2D): Sprite | undefined;
    /** Hit-test mounted scene node sprites at screen coordinates `(x, y)` in draw order. */
    pickSceneNode?(x: number, y: number): Node2D | undefined;
  }
}

export { CAMERA_SNAP_EPSILON, MapCamera2D, snapCameraPixel } from './map-camera.ts';
export type { MapCameraPoint, MapCameraRect, MapCameraSource, ReadonlyMapCamera2D } from './map-camera.ts';
export { MAP_LAYER_ORDER, MapLayerHost } from './map-layers.ts';
export { DEFAULT_FIXED_DELTA_TIME, Game_MapScenes, readMapSceneUri } from './map-scenes.ts';
export type { MapSceneSaveData } from './map-scenes.ts';
export { MapRenderer } from './map-renderer.ts';
export type { MapSpriteView } from './map-renderer.ts';
export { installTileYSort, TileYSortRegistry } from './tile-ysort.ts';
export type { CompiledTileYSortRules, TileYSortMappingConfig, TileYSortRule } from './tile-ysort.ts';
