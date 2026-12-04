import { definePlugin } from '@openmz/plugin/macro';
import { bindMapSprite } from './map-view.ts';
import { Sprite2D } from './sprite-2d.ts';

export { Sprite2D } from './sprite-2d.ts';
export type { Sprite2DRegion } from './sprite-2d.ts';

definePlugin({
  base: ['OpenMzSceneCore', 'OpenMzSceneMap2D'],
  orderAfter: ['OpenMzSceneCore', 'OpenMzSceneMap2D'],
  plugindesc: {
    default: 'Adds a serializable Sprite2D node to OpenMZ maps.',
    zh: '为 OpenMZ 地图添加可序列化的 Sprite2D 节点。',
  },
  author: 'OpenMZ',
});

$gameScene.register(Sprite2D);
$gameScene.extendNode<Sprite2D>(Sprite2D.type, { views: { 'openmz-scene-map/2d': bindMapSprite } });
