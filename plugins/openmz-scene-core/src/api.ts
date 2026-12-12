import { Type } from 'typebox';
import type { ResourceManager as SceneResourceManager } from './resource/manager.ts';
import { Game_SceneCore, PackedScene } from './scene/scene.ts';
import { SceneSerializer } from './scene/serializer.ts';

export { Control, CONTROL_MOUSE_FILTERS } from './node/control.ts';
export type { ControlMouseFilter, ControlRect } from './node/control.ts';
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
export { Sprite2D, sprite2DRegionSchema } from './node/sprite-2d.ts';
export type { Sprite2DRegion } from './node/sprite-2d.ts';
export type { Point2D, Transform2D } from './node/transform-2d.ts';
export { ResourceManager } from './resource/manager.ts';
export type { LoadResourceOptions } from './resource/manager.ts';
export { normalizeResourceDir, ResourceNotFoundError, resolveResourceUri } from './resource/uri.ts';
export type { NodeExtension, NodeViewBinder, NodeViewBindings, SceneView, SceneViewMap } from './scene/extension.ts';
export { NodeRegistry } from './scene/registry.ts';
export type { NodeResources } from './scene/registry.ts';
export { Game_SceneCore, PackedScene, SceneSerializer };
export type {
  InstantiateOptions,
  LoadSceneOptions,
  MissingOverrideHandler,
  PackedInstantiateOptions,
  SerializeOptions,
} from './scene/scene.ts';
export { SceneTree2D, SceneTree2DHost } from './scene/scene-tree-2d.ts';
export type { WorldTransform } from './scene/scene-tree-2d.ts';
export {
  cloneNodeScript,
  cloneSignalConnection,
  collectSceneRefs,
  collectScriptRefs,
  isSceneInstanceData,
  isScriptUri,
  material2DSchema,
  nodeScriptSchema,
  readParsedSceneData,
  readSceneData,
  sceneNodeDataSchema,
  signalConnectionEqual,
  signalConnectionSchema,
} from './schema/schema.ts';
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
} from './schema/schema.ts';
export type {
  DefinedNodeActions,
  DefinedNodeConstructor,
  DefinedNodeExports,
  DefinedNodeInstance,
  DefinedNodeSignals,
  DefineNodeOptions,
} from './script/define-node.ts';
export { getEditorMeta, Prop } from './script/props.ts';
export type {
  EditorFieldMeta,
  EditorResourceMeta,
  ExportedProps,
  NodeExports,
  PropMetaOptions,
  PropNumberOptions,
  PropResourceOptions,
  PropStringOptions,
} from './script/props.ts';
export { defineScript, validateNodeScriptDef } from './script/script.ts';
export type { AnyNodeScriptDef, NodeScriptAction, NodeScriptContext, NodeScriptDef } from './script/script.ts';
export * from './signal/signal.ts';
export { Type };

declare global {
  var $gameScene: Game_SceneCore;
  var ResourceManager: typeof SceneResourceManager;
}
