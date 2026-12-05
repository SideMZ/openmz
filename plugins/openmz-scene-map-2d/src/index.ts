import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { installSceneMap2D } from './hooks.ts';
import { defaultScenePathTemplate } from './manager.ts';

export * from './api.ts';

definePlugin({
  base: ['OpenMzSceneCore'],
  orderAfter: ['OpenMzSceneCore'],
  plugindesc: {
    default: 'Adds SceneCore 2D nodes to the MZ map scene with lifecycle and save persistence.',
    zh: '为原版 Scene_Map 接入 SceneCore 二维节点、场景加载与存档持久化。',
  },
  author: 'OpenMZ',
});

const { scenePathTemplate } = defineParameters({
  scenePathTemplate: MZAnnotationType.String({
    default: defaultScenePathTemplate,
    text: {
      default: 'Map scene path template',
      zh: '地图场景路径模板',
    },
    desc: {
      default:
        'res:// path template for auto-loading map scene JSON files (%1 is the zero-padded map ID). Leave empty to disable auto-loading.',
      zh: '自动加载地图场景 JSON 的 res:// 路径模板（%1 为三位补零地图编号）。留空则关闭自动加载。',
    },
  }),
});

installSceneMap2D({ scenePathTemplate });
