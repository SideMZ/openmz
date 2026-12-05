export {
  characterFootPosition,
  defaultCharacterHitbox,
  direction8ToVector,
  footPositionToRealTile,
  getCharacterCollisionShape,
  vectorToFacingDirection,
} from './character-hitbox.ts';
export type { CharacterHitboxConfig, CharacterHitboxShape, Vec2 } from './character-hitbox.ts';
export { Collider2D } from './collider-2d.ts';
export type { ColliderShapeKind } from './collider-2d.ts';
export { registerCollisionPluginCommands } from './commands.ts';
export { extractPageComments, parseHitboxNote, resolveEventHitbox } from './event-hitbox.ts';
export type { ParsedHitboxResult } from './event-hitbox.ts';
export { installEventCollisionAndTriggers } from './event-movement.ts';
export type { EventIntegrationOptions } from './event-movement.ts';
export { installSceneCollision2D } from './hooks.ts';
export {
  createMoveToPixelTask,
  createMoveTowardCharacterTask,
  installPixelMoveTasks,
  stepPixelMoveTask,
} from './pixel-move-task.ts';
export type { PixelMoveTask, PixelTaskActor, PixelTaskStepOutcome } from './pixel-move-task.ts';
export {
  defaultPixelMovementOptions,
  installPlayerPixelMovement,
  stepCharacterPixelMove,
} from './pixel-movement.ts';
export type {
  PixelMapMetrics,
  PixelMovableCharacter,
  PixelMovementOptions,
  PixelStepContext,
} from './pixel-movement.ts';
export {
  aabbIntersects,
  computeOverlap,
  createCircleShape,
  createRectShape,
  expandAabb,
  shapeBounds,
  translateShape,
  unionAabb,
} from './shapes.ts';
export type { AABB, CircleShape, CollisionShape, OverlapResult, RectShape } from './shapes.ts';
export { SpatialHash } from './spatial-hash.ts';
export { collectTileObstacles } from './tile-collider.ts';
export type { TilePassabilityMap } from './tile-collider.ts';
export { buildActionProbeShape, buildTouchProbeShape, findOverlappingEvents, TriggerTracker } from './triggers.ts';
export type { TriggerBody, TriggerEventCandidate, TriggerUpdateResult } from './triggers.ts';
export { MapCollisionWorld } from './world.ts';
export type { CollisionQueryOptions, MapCollisionWorldOptions, MoveOptions, MoveResult } from './world.ts';
