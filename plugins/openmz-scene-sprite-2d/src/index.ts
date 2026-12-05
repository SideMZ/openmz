import { definePlugin } from '@openmz/plugin/macro';
import { Sprite2D } from './sprite-2d.ts';
import { bindMapSprite } from './views/map-2d.ts';

export * from './api.ts';

definePlugin({
  base: ['OpenMzSceneCore'],
  orderAfter: ['OpenMzSceneCore'],
  plugindesc: {
    default: 'Adds a serializable Sprite2D node for OpenMZ scenes.',
    zh: '为 OpenMZ 场景添加可序列化的 Sprite2D 节点。',
  },
  author: 'OpenMZ',
});

$gameScene.register(Sprite2D);
$gameScene.extendNode<Sprite2D>(Sprite2D.type, { views: { 'openmz-scene-map/2d': bindMapSprite } });
