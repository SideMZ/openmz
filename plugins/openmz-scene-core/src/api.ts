import { Type } from 'typebox';
import type { ResourceManager as SceneResourceManager } from './resource/manager';
import { Game_SceneCore, PackedScene } from './scene/scene';

export type {
  DefinedNodeActions,
  DefinedNodeConstructor,
  DefinedNodeExports,
  DefinedNodeInstance,
  DefinedNodeSignals,
  DefineNodeOptions,
} from './nodes/define-node';
export { Node } from './nodes/node';
export type {
  BoundSignalConnection,
  ConnectActionOptions,
  ConnectionChangeKind,
  NodeActionMeta,
  NodeActionMetaMap,
  NodeConstructor,
} from './nodes/node';
export { NODE_2D_RENDER_LAYERS, Node2D } from './nodes/node-2d';
export type { Node2DRenderLayer, ResolvedRenderLayer } from './nodes/node-2d';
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
export { SceneTree2D, SceneTree2DHost } from './nodes/scene-tree-2d';
export type { WorldTransform } from './nodes/scene-tree-2d';
export { defineScript, validateNodeScriptDef } from './nodes/script';
export type { AnyNodeScriptDef, NodeScriptAction, NodeScriptContext, NodeScriptDef } from './nodes/script';
export * from './nodes/signal';
export { ResourceManager } from './resource/manager';
export { normalizeResourceDir, ResourceNotFoundError, resolveResourceUri } from './resource/uri';
export type { NodeExtension, NodeViewBinder, NodeViewBindings, SceneView, SceneViewMap } from './scene/extension';
export { Game_SceneCore, PackedScene };
export type {
  InstantiateOptions,
  LoadSceneOptions,
  MissingOverrideHandler,
  PackedInstantiateOptions,
  SerializeOptions,
} from './scene/scene';
export {
  cloneNodeScript,
  cloneSignalConnection,
  collectSceneRefs,
  collectScriptRefs,
  isSceneInstanceData,
  isScriptUri,
  material2DSchema,
  nodeScriptSchema,
  readSceneData,
  sceneNodeDataSchema,
  signalConnectionEqual,
  signalConnectionSchema,
} from './scene/schema';
export type {
  ExpandedSceneNodeData,
  InlineSceneNodeData,
  JsonObject,
  JsonValue,
  Material2D,
  NodeScriptData,
  SceneInstanceData,
  SceneNodeData,
  SignalConnectionData,
} from './scene/schema';
export { Type };

declare global {
  var $gameScene: Game_SceneCore;
  var ResourceManager: typeof SceneResourceManager;
}
