import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { installMapDebug } from './hooks.ts';

export * from './api.ts';

definePlugin({
  author: 'OpenMZ',
  orderAfter: ['OpenMzSceneMap2D', 'OpenMzSceneCollision2D'],
  plugindesc: {
    default:
      'Playtest overlay to inspect map passability, tile metadata, scene node trees, and 2D collision wireframes.',
    zh: '测试游戏地图调试工具：检查通行度、图块信息、场景节点树与二维碰撞线框。',
  },
  help: {
    default: [
      'OpenMzSceneDebug.js',
      '',
      'Active only in playtest mode. Works standalone on vanilla maps for tile and passability inspection.',
      'Place after OpenMzSceneMap2D and OpenMzSceneCollision2D to enable optional integrations:',
      '- With OpenMzSceneMap2D: adds the Scene Tree tab, click-to-pick sprites, scrollable schema-driven properties with boolean toggles, anchor/overlay highlights, and the "openmz-scene-debug/overlay" view channel.',
      '- With OpenMzSceneCollision2D: draws SolidBody2D (red), TriggerArea2D (gold), selected colliders (bright yellow), events (green), player (cyan), and action probe (light green).',
      '',
      'Controls:',
      '- Press F6 (configurable via "Map debug key") on the map to toggle the debug overlay.',
      '- Hover tiles to preview, click an empty tile to pin/unpin, or click a scene node sprite to inspect it.',
    ].join('\n'),
    zh: [
      'OpenMzSceneDebug.js',
      '',
      '仅在测试游戏模式下生效。可独立启用，用于检查普通地图的通行边、区域与地形标签。',
      '排在 OpenMzSceneMap2D 与 OpenMzSceneCollision2D 之后时自动开启联动功能：',
      '- 联动 OpenMzSceneMap2D：增加「场景树」标签页、点击拾取精灵、可滚动的 schema 属性面板（支持布尔字段点击切换）、锚点高亮以及 "openmz-scene-debug/overlay" 调试视图通道。',
      '- 联动 OpenMzSceneCollision2D：叠加碰撞线框（红：SolidBody2D，金：TriggerArea2D，亮黄：当前选中碰撞体，绿：事件，青：玩家，浅绿：交互探测框）。',
      '',
      '操作方式：',
      '- 进入地图后按 F6（可在「地图调试快捷键」参数中修改）开关调试面板。',
      '- 移动鼠标预览格子，点击空白格锁定/解锁，点击场景节点精灵自动展开并高亮选中。',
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
