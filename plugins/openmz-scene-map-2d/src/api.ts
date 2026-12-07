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

export { registerCollisionPluginCommands } from './runtime/commands.ts';
export { installSceneMap2D } from './runtime/hooks.ts';
export type { SceneMap2DInstallOptions } from './runtime/hooks.ts';
export { DEFAULT_FIXED_DELTA_TIME, Game_MapScenes, readMapSceneUri } from './runtime/map-scenes.ts';
export type { MapSceneSaveData, MapSceneStatus } from './runtime/map-scenes.ts';

export { CAMERA_SNAP_EPSILON, MapCamera2D, snapCameraPixel } from './render/camera.ts';
export type { MapCameraPoint, MapCameraRect, MapCameraSource, ReadonlyMapCamera2D } from './render/camera.ts';
export { MAP_LAYER_ORDER, MapLayerHost } from './render/layers.ts';
export { MapRenderer } from './render/renderer.ts';
export type { MapSpriteView } from './render/renderer.ts';
export { bindMapSprite } from './render/sprite-2d-view.ts';
export { installTileYSort, TileYSortRegistry } from './tile/ysort.ts';
export type { CompiledTileYSortRules, TileYSortMappingConfig, TileYSortRule } from './tile/ysort.ts';

export { computeOverlap } from './geometry/overlap.ts';
export { raycastShape } from './geometry/raycast.ts';
export {
  aabbIntersects,
  createCapsuleFromBox,
  createCapsuleShape,
  createCircleShape,
  createPolygonShape,
  createRectShape,
  createRotatedRectPolygon,
  expandAabb,
  isConvexPolygon,
  shapeBounds,
  translateShape,
  unionAabb,
} from './geometry/shapes.ts';
export type {
  AABB,
  CapsuleShape,
  CircleShape,
  CollisionShape,
  OverlapResult,
  Point2D,
  PolygonShape,
  RectShape,
  ShapeRaycastHit,
} from './geometry/shapes.ts';

export { CollisionObject2D, SolidBody2D, TriggerArea2D } from './node/collision-object.ts';
export {
  CapsuleShape2D,
  CircleShape2D,
  CollisionShapeNode2D,
  PolygonShape2D,
  PolylineShape2D,
  RectShape2D,
} from './node/shape-nodes.ts';
export { TileCollider2D } from './node/tile-collider.ts';

export {
  autotileShapeCount,
  buildAutotileEdgeShape,
  buildAutotileEdgeShapes,
  decodeAutotileExposedEdges,
  resolveAutotileTableKind,
} from './tile/autotile.ts';
export type {
  AutotileEdgeConfig,
  AutotileEdgeStyle,
  AutotileExposedEdges,
  AutotileTableKind,
} from './tile/autotile.ts';
export { collectTileObstacles, TilePassabilityCache } from './tile/passability.ts';
export type { TileObstacle } from './tile/passability.ts';
export { bakeTileCollisionNode, TileCollisionRegistry } from './tile/registry.ts';
export type {
  BakedAutotileRule,
  BakedTileRule,
  BakedTileShape,
  CompiledTilesetRules,
  TileCollisionMappingConfig,
  TilePassabilityMap,
} from './tile/registry.ts';
export { normalizeTilesetImageName, parseTileSelectors, TILESET_SLOT_SPECS } from './tile/selector.ts';
export type { ParsedTileSelector, TileCollisionMode, TilesetSlotSpec } from './tile/selector.ts';

export { SpatialHash } from './world/spatial-hash.ts';
export {
  buildActionProbeShape,
  buildTouchProbeShape,
  findOverlappingEvents,
  TriggerTracker,
} from './world/triggers.ts';
export type { TriggerBody, TriggerEventCandidate, TriggerUpdateResult } from './world/triggers.ts';
export { MapCollisionWorld } from './world/world.ts';
export type {
  CollisionQueryOptions,
  MapCollisionWorldOptions,
  MoveOptions,
  MoveResult,
  RaycastHit,
  RaycastOptions,
  SweepOptions,
} from './world/world.ts';

export {
  characterFootPosition,
  collectCharacterDynamicObstacles,
  defaultCharacterHitbox,
  direction8ToVector,
  footPositionToRealTile,
  getCharacterCollisionShape,
  vectorToFacingDirection,
} from './movement/character-hitbox.ts';
export type { CharacterHitboxConfig, CharacterHitboxShape, Vec2 } from './movement/character-hitbox.ts';
export { extractPageComments, parseHitboxNote, resolveEventHitbox } from './movement/event-hitbox.ts';
export type { ParsedHitboxResult } from './movement/event-hitbox.ts';
export { installEventCollisionAndTriggers } from './movement/event.ts';
export type { EventIntegrationOptions } from './movement/event.ts';
export { defaultPixelMovementOptions } from './movement/options.ts';
export type { PixelMovementOptions } from './movement/options.ts';
export {
  createMoveToPixelTask,
  createMoveTowardCharacterTask,
  installPixelMoveTasks,
  stepPixelMoveTask,
} from './movement/pixel-move-task.ts';
export type { PixelMoveTask, PixelTaskActor, PixelTaskStepOutcome } from './movement/pixel-move-task.ts';
export { stepCharacterPixelMove } from './movement/pixel-step.ts';
export type { PixelMapMetrics, PixelMovableCharacter, PixelStepContext } from './movement/pixel-step.ts';
export { installPlayerPixelMovement } from './movement/player.ts';
