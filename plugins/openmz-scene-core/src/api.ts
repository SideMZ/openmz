import { Type } from 'typebox';
import type { ResourceManager as SceneResourceManager } from './resource/manager.ts';
import { Game_SceneCore, PackedScene } from './scene/scene.ts';

export { Control, CONTROL_MOUSE_FILTERS } from './node/control.ts';
export type { ControlMouseFilter, ControlRect } from './node/control.ts';
export type {
  DefinedNodeActions,
  DefinedNodeConstructor,
  DefinedNodeExports,
  DefinedNodeInstance,
  DefinedNodeSignals,
  DefineNodeOptions,
} from './node/define-node.ts';
export { Node } from './node/node.ts';
export type {
  BoundSignalConnection,
  ConnectActionOptions,
  ConnectionChangeKind,
  NodeActionMeta,
  NodeActionMetaMap,
  NodeConstructor,
} from './node/node.ts';
export { NODE_2D_RENDER_LAYERS, Node2D } from './node/node-2d.ts';
export type { Node2DRenderLayer, ResolvedRenderLayer } from './node/node-2d.ts';
export { getEditorMeta, Prop } from './node/props.ts';
export type {
  EditorFieldMeta,
  EditorResourceMeta,
  ExportedProps,
  NodeExports,
  PropMetaOptions,
  PropNumberOptions,
  PropResourceOptions,
  PropStringOptions,
} from './node/props.ts';
export { SceneTree2D, SceneTree2DHost } from './node/scene-tree-2d.ts';
export type { WorldTransform } from './node/scene-tree-2d.ts';
export { defineScript, validateNodeScriptDef } from './node/script.ts';
export type { AnyNodeScriptDef, NodeScriptAction, NodeScriptContext, NodeScriptDef } from './node/script.ts';
export * from './node/signal.ts';
export { Sprite2D, sprite2DRegionSchema } from './node/sprite-2d.ts';
export type { Sprite2DRegion } from './node/sprite-2d.ts';
export { ResourceManager } from './resource/manager.ts';
export { normalizeResourceDir, ResourceNotFoundError, resolveResourceUri } from './resource/uri.ts';
export type { NodeExtension, NodeViewBinder, NodeViewBindings, SceneView, SceneViewMap } from './scene/extension.ts';
export { Game_SceneCore, PackedScene };
export type {
  InstantiateOptions,
  LoadSceneOptions,
  MissingOverrideHandler,
  PackedInstantiateOptions,
  SerializeOptions,
} from './scene/scene.ts';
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
} from './scene/schema.ts';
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
} from './scene/schema.ts';
export { Type };

declare global {
  var $gameScene: Game_SceneCore;
  var ResourceManager: typeof SceneResourceManager;
}
