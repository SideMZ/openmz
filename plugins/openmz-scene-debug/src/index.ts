import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { installMapDebug } from './map-debug';

definePlugin({
  author: 'OpenMZ',
  orderAfter: ['OpenMzSceneMap2D', 'OpenMzSceneCollision2D'],
  plugindesc: {
    default: 'Inspect map passage, tiles, scene nodes and 2D colliders in playtest.',
    zh: '在测试游戏中检查地图通行、格子、场景节点和二维碰撞盒。',
  },
});

const { debugKey } = defineParameters({
  debugKey: MZAnnotationType.String({
    default: 'F6',
    text: { default: 'Map debug key', zh: '地图调试快捷键' },
    desc: { default: 'KeyboardEvent.code in playtest.', zh: '测试游戏中使用的 KeyboardEvent.code。' },
  }),
});

if (Utils.isOptionValid('test')) {
  installMapDebug(debugKey);
}
