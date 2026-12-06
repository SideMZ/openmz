import { definePlugin } from '@openmz/plugin/macro';
import { installSceneMap2D } from './hooks.ts';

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

installSceneMap2D();
