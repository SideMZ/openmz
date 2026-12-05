import { Type } from 'typebox';
import type { ResourceManager as SceneResourceManager } from './resource/resource-manager';
import { Game_SceneCore } from './scene/scene';

export type {
  DefinedNodeConstructor,
  DefinedNodeExports,
  DefinedNodeInstance,
  DefineNodeOptions,
} from './nodes/define-node';
export { Node } from './nodes/node';
export type { NodeConstructor } from './nodes/node';
export { Node2D } from './nodes/node-2d';
export { getEditorMeta, Prop } from './nodes/props';
export type {
  EditorFieldMeta,
  EditorResourceMeta,
  ExportedProps,
  NodeExports,
  PropMetaOptions,
  PropNumberOptions,
  PropResourceOptions,
  PropStringOptions,
} from './nodes/props';
export { SceneTree2D } from './nodes/scene-tree-2d';
export * from './nodes/signal';
export { ResourceManager } from './resource/resource-manager';
export { normalizeResourceDir, ResourceNotFoundError, resolveResourceUri } from './resource/uri';
export type { NodeExtension, NodeViewBinder, NodeViewBindings, SceneView, SceneViewMap } from './scene/extension';
export { Game_SceneCore };
export { material2DSchema, sceneNodeDataSchema } from './scene/schema';
export type { JsonObject, JsonValue, Material2D, SceneNodeData } from './scene/schema';
export { Type };

declare global {
  var $gameScene: Game_SceneCore;
  var ResourceManager: typeof SceneResourceManager;
}
