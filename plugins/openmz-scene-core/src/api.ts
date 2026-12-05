import type { ResourceManager as SceneResourceManager } from './core/resource';
import { Game_SceneCore } from './core/scene';

export { Game_SceneCore };
export * from './core/node';
export { Node2D } from './core/node-2d';
export type { NodeExtension, NodeViewBinder, NodeViewBindings, SceneView, SceneViewMap } from './core/node-extension';
export { normalizeResourceDir, ResourceManager, ResourceNotFoundError, resolveResourceUri } from './core/resource';
export { material2DSchema, sceneNodeDataSchema } from './core/scene-data';
export type { JsonObject, JsonValue, Material2D, SceneNodeData } from './core/scene-data';
export * from './core/signal';

declare global {
  var $gameScene: Game_SceneCore;
  var ResourceManager: typeof SceneResourceManager;
}
