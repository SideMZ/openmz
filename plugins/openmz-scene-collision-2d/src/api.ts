export { Collider2D } from './collision/collider-2d.ts';
export type { ColliderShapeKind } from './collision/collider-2d.ts';
export {
  aabbIntersects,
  computeOverlap,
  createCircleShape,
  createRectShape,
  expandAabb,
  shapeBounds,
  translateShape,
  unionAabb,
} from './collision/shapes.ts';
export type { AABB, CircleShape, CollisionShape, OverlapResult, RectShape } from './collision/shapes.ts';
export { SpatialHash } from './collision/spatial-hash.ts';
export { collectTileObstacles } from './collision/tile-collider.ts';
export type { TilePassabilityMap } from './collision/tile-collider.ts';
export {
  buildActionProbeShape,
  buildTouchProbeShape,
  findOverlappingEvents,
  TriggerTracker,
} from './collision/triggers.ts';
export type { TriggerBody, TriggerEventCandidate, TriggerUpdateResult } from './collision/triggers.ts';
export { MapCollisionWorld } from './collision/world.ts';
export type { CollisionQueryOptions, MapCollisionWorldOptions, MoveOptions, MoveResult } from './collision/world.ts';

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
export { installEventCollisionAndTriggers } from './movement/event-movement.ts';
export type { EventIntegrationOptions } from './movement/event-movement.ts';
export {
  createMoveToPixelTask,
  createMoveTowardCharacterTask,
  installPixelMoveTasks,
  stepPixelMoveTask,
} from './movement/pixel-move-task.ts';
export type { PixelMoveTask, PixelTaskActor, PixelTaskStepOutcome } from './movement/pixel-move-task.ts';
export { defaultPixelMovementOptions } from './movement/pixel-movement-options.ts';
export type { PixelMovementOptions } from './movement/pixel-movement-options.ts';
export { stepCharacterPixelMove } from './movement/pixel-step.ts';
export type { PixelMapMetrics, PixelMovableCharacter, PixelStepContext } from './movement/pixel-step.ts';
export { installPlayerPixelMovement } from './movement/player-movement.ts';

export { registerCollisionPluginCommands } from './commands.ts';
export { installSceneCollision2D } from './install-map-collision.ts';
