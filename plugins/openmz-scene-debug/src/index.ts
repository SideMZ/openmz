import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { installMapDebug } from './hooks';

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
      '- With OpenMzSceneMap2D: adds the Scene Tree tab, click-to-pick sprites, and local/world property readout.',
      '- With OpenMzSceneCollision2D: draws SolidBody2D (red), TriggerArea2D (gold), events (green), player (cyan), and action probe (light green).',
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
      '- 联动 OpenMzSceneMap2D：增加「场景树」标签页、点击拾取精灵与局部/世界属性面板。',
      '- 联动 OpenMzSceneCollision2D：叠加碰撞线框（红：SolidBody2D，金：TriggerArea2D，绿：事件，青：玩家，浅绿：交互探测框）。',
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
