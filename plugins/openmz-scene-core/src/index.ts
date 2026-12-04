import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { Game_SceneCore } from './core/scene';

definePlugin({
  default: { plugindesc: 'Scene core for OpenMZ.', author: 'OpenMZ' },
  zh: { plugindesc: 'OpenMZ 场景核心插件。' },
});

const { resourceDir } = defineParameters({
  resourceDir: MZAnnotationType.String({
    default: '',
    text: {
      default: 'Resource directory',
      zh: '资源目录',
    },
    desc: {
      default:
        'The directory where the resources are located. Used for resolving res:// resource paths. Defaults to the project root directory.',
      zh: '资源所在的目录。用于 res:// 资源路径的解析。默认为项目根目录。',
    },
  }),
});

export { Game_SceneCore };
export * from './core/node';
export { Node2D } from './core/node-2d';
export type { NodeExtension, NodeViewBinder, NodeViewBindings, SceneView, SceneViewMap } from './core/node-extension';
export { material2DSchema, sceneNodeDataSchema } from './core/scene-data';
export type { JsonObject, JsonValue, Material2D, SceneNodeData } from './core/scene-data';
export * from './core/signal';

globalThis.$gameScene = new Game_SceneCore(resourceDir);

declare global {
  var $gameScene: Game_SceneCore;
}
