import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { installMapDebug } from './hooks.ts';

definePlugin({
  author: 'OpenMZ',
  plugindesc: {
    default: 'Playtest map inspector for passability, regions, terrain tags, events and transfers.',
    zh: '测试游戏地图调试工具：检查通行度、区域、地形标签和事件，支持地图传送。',
  },
  help: {
    default: [
      'OpenMzSceneDebug.js',
      '',
      'Active only in playtest mode. Works standalone on vanilla maps for tile and passability inspection.',
      'Controls:',
      '- Press F6 (configurable via "Map debug key") on the map to toggle the debug overlay.',
      '- Hover tiles to preview, click a tile to pin or unpin it.',
    ].join('\n'),
    zh: [
      'OpenMzSceneDebug.js',
      '',
      '仅在测试游戏模式下生效。可独立启用，用于检查普通地图的通行边、区域与地形标签。',
      '操作方式：',
      '- 进入地图后按 F6（可在「地图调试快捷键」参数中修改）开关调试面板。',
      '- 移动鼠标预览格子，点击格子锁定或解锁。',
    ].join('\n'),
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
