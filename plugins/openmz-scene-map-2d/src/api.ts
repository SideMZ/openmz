import type { Node2D } from '@openmz/plugin-scene-core';
import type { ReadonlyMapCamera2D } from './render/camera.ts';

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

export { CAMERA_SNAP_EPSILON, MapCamera2D, snapCameraPixel } from './render/camera.ts';
export type { MapCameraPoint, MapCameraRect, MapCameraSource, ReadonlyMapCamera2D } from './render/camera.ts';
export { MAP_LAYER_ORDER, MapLayerHost } from './render/layers.ts';
export { DEFAULT_FIXED_DELTA_TIME, Game_MapScenes, readMapSceneUri } from './scene/map-scenes.ts';
export type { MapSceneSaveData } from './scene/map-scenes.ts';
export { MapRenderer } from './render/renderer.ts';
export type { MapSpriteView } from './render/renderer.ts';
export { installTileYSort, TileYSortRegistry } from './render/tile-ysort.ts';
export type { CompiledTileYSortRules, TileYSortMappingConfig, TileYSortRule } from './render/tile-ysort.ts';
