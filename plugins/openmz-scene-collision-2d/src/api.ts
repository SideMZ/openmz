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
export { parseTileSelectors, TILESET_SLOT_SPECS } from './tile/selector.ts';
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

export { registerCollisionPluginCommands } from './commands.ts';
export { installSceneCollision2D } from './hooks.ts';
