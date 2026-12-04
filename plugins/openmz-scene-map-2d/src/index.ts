import { definePlugin } from '@openmz/plugin/macro';
import { installSceneMap2D } from './scene-map.ts';

export { setMapRoot } from './scene-map.ts';
export type { MapSpriteView } from './map.ts';

definePlugin({
  base: ['OpenMzSceneCore'],
  orderAfter: ['OpenMzSceneCore'],
  plugindesc: {
    default: 'Adds SceneCore 2D nodes to the MZ map scene.',
    zh: '为原版 Scene_Map 接入 SceneCore 的二维节点。',
  },
  author: 'OpenMZ',
});

installSceneMap2D();
