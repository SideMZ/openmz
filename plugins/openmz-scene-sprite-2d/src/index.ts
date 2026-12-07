import { definePlugin } from '@openmz/plugin/macro';
import { Sprite2D } from './node/sprite-2d.ts';
import { bindMapSprite } from './view/map-2d.ts';

export * from './api.ts';

definePlugin({
  author: 'OpenMZ',
  base: ['OpenMzSceneCore'],
  orderAfter: ['OpenMzSceneCore'],
  plugindesc: {
    default:
      'Adds a serializable Sprite2D node supporting res:// textures, grid frames, regions, and TexturePacker atlases.',
    zh: '为 OpenMZ 场景提供可序列化的 Sprite2D 节点，支持 res:// 单图、网格切帧、区域裁切与图集。',
  },
  help: {
    default: [
      'OpenMzSceneSprite2D.js',
      '',
      'Requires OpenMzSceneCore placed above this plugin.',
      'Enable OpenMzSceneMap2D to render Sprite2D nodes automatically on Scene_Map.',
      '',
      'Node type: Sprite2D (extends Node2D)',
      '- Single texture: texture (res://...), columns, rows, frame (0-based index), region ({ x, y, width, height }).',
      '- Atlas mode: atlas (res://...json), frame (frame name or index); takes priority over texture.',
      '- Appearance & transform: opacity (0-255), scaleX, scaleY, rotation (rad), plus Node2D ordering props.',
      '- Encrypted MZ images (.png_) are decrypted automatically when referenced as .png.',
    ].join('\n'),
    zh: [
      'OpenMzSceneSprite2D.js',
      '',
      '依赖 OpenMzSceneCore，需将其排在本插件之前。',
      '配合 OpenMzSceneMap2D 启用时，Sprite2D 节点会自动渲染到地图场景中；也可离线或在其他视图通道中复用。',
      '',
      '节点类型：Sprite2D（继承自 Node2D）',
      '- 单图模式：texture（res://...）、columns、rows、frame（从 0 开始的帧号）、region（像素裁切矩形）。',
      '- 图集模式：atlas（res://...json）、frame（帧名或序号），设置后优先于 texture。',
      '- 外观与变换：opacity（0-255）、scaleX、scaleY、rotation（弧度），并继承 Node2D 坐标与层级排序属性。',
      '- 开启 MZ 图片加密后仍填 .png 路径，插件自动解密对应的 .png_。',
    ].join('\n'),
  },
});

$gameScene.register(Sprite2D);
$gameScene.extendNode<Sprite2D>(Sprite2D.type, { views: { 'openmz-scene-map/2d': bindMapSprite } });
