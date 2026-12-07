import { definePlugin } from '@openmz/plugin/macro';
import { Sprite2D } from '@openmz/plugin-scene-core';
import { installEventCollisionAndTriggers } from './movement/event.ts';
import { installPixelMoveTasks } from './movement/pixel-move-task.ts';
import { installPlayerPixelMovement } from './movement/player.ts';
import { CollisionObject2D, SolidBody2D, TriggerArea2D } from './node/collision-object.ts';
import { CapsuleShape2D, CircleShape2D, PolygonShape2D, PolylineShape2D, RectShape2D } from './node/shape-nodes.ts';
import { TileCollider2D } from './node/tile-collider.ts';
import { readSceneMap2DParameters } from './parameters.ts';
import { bindMapSprite } from './render/sprite-2d-view.ts';
import { registerCollisionPluginCommands } from './runtime/commands.ts';
import { installSceneMap2D } from './runtime/hooks.ts';

export * from './api.ts';

definePlugin({
  author: 'OpenMZ',
  base: ['OpenMzSceneCore'],
  orderAfter: ['OpenMzSceneCore'],
  plugindesc: {
    default:
      'Scene_Map 2D runtime for SceneCore: lifecycle, save persistence, camera, overlay layers, 2D collisions, tile ySort, and pixel movement.',
    zh: '为 Scene_Map 提供完整的二维场景运行时：生命周期与存档持久化、共享相机与叠加层、二维碰撞与图块 Y 排序，以及角色/事件像素级移动。',
  },
  help: {
    default: [
      'OpenMzSceneMap2D.js',
      '',
      'Requires OpenMzSceneCore placed above this plugin.',
      'Recommended load order: OpenMzSceneCore -> OpenMzSceneMap2D -> Node plugins -> OpenMzSceneDebug.',
      '',
      'Map note tag:',
      '  <scene:res://data/scenes/Map001.json>',
      'Loads and mounts the scene JSON on first map entry and persists changes in MZ saves.',
      '',
      'Two-tier collision nodes:',
      '- Semantic containers: SolidBody2D (blocking) / TriggerArea2D (non-blocking trigger).',
      '- Geometry shapes (children of containers): RectShape2D, CircleShape2D, CapsuleShape2D, PolygonShape2D, PolylineShape2D.',
      '- Tile rules: TileCollider2D (supports tile collision shapes, autotile edge insets, and tile ySort).',
      '',
      'Event hitbox note / active-page comment tags (comment overrides note):',
      '  <hitbox:circle radius=16 offsetX=0 offsetY=-2 mask=1>',
      '  <hitbox:rect width=36 height=20 offsetX=0 offsetY=0 mask=1>',
      '  <hitbox:capsule width=28 height=14 offsetX=0 offsetY=0 mask=1>',
      '  <hitbox:none>',
      '',
      'Plugin commands: MoveByPixels, MoveToPixel, MoveTowardCharacter, StopPixelMove, SetPixelPosition.',
      'Key globals & extensions:',
      '- $gameMapScenes: query currentRoot() or root(mapId), tileYSort, fixedDeltaTime (default 1/60s) / timeScale.',
      '- $gameMapCollision: queryColliders, moveAndSlide, canSweep, raycast, and trigger tracking.',
      '- Spriteset_Map.mapCamera / ensureMapLayer(id, order) / pickSceneNode(x, y) / getSceneNodeSprite(node).',
      '- View channel "openmz-scene-map/2d": receives { sprite, promptLayer } for Tilemap-sorted 2D views.',
    ].join('\n'),
    zh: [
      'OpenMzSceneMap2D.js',
      '',
      '依赖 OpenMzSceneCore，需将其排在本插件之前。',
      '推荐加载顺序：OpenMzSceneCore -> OpenMzSceneMap2D -> 节点插件 -> OpenMzSceneDebug。',
      '',
      '地图备注标签：',
      '  <scene:res://data/scenes/Map001.json>',
      '首次进入地图时自动加载并挂载场景 JSON，且所有修改会随 MZ 存档自动持久化。',
      '',
      '两层碰撞与图块规则节点体系：',
      '- 语义容器：SolidBody2D（实体阻挡）/ TriggerArea2D（非阻挡触发区，发射 bodyEntered / bodyExited）。',
      '- 几何形状（挂在容器下）：RectShape2D、CircleShape2D、CapsuleShape2D、PolygonShape2D、PolylineShape2D。',
      '- 图块规则：TileCollider2D（统一配置图块碰撞、自动图块边缘缩进与图块 Y 排序）。',
      '',
      '事件备注或当前活动页「注释」标签（活动页注释优先于事件备注）：',
      '  <hitbox:circle radius=16 offsetX=0 offsetY=-2 mask=1>',
      '  <hitbox:rect width=36 height=20 offsetX=0 offsetY=0 mask=1>',
      '  <hitbox:capsule width=28 height=14 offsetX=0 offsetY=0 mask=1>',
      '  <hitbox:none>',
      '',
      '插件命令：MoveByPixels、MoveToPixel、MoveTowardCharacter、StopPixelMove、SetPixelPosition。',
      '主要接口与扩展：',
      '- $gameMapScenes：查询 currentRoot() / root(mapId)、tileYSort，以及 fixedDeltaTime / timeScale。',
      '- $gameMapCollision：queryColliders、moveAndSlide、canSweep、raycast 与触发区跟踪。',
      '- Spriteset_Map.mapCamera / ensureMapLayer(id, order) / pickSceneNode(x, y) / getSceneNodeSprite(node)。',
      '- 视图通道 "openmz-scene-map/2d"：向节点扩展提供 { sprite, promptLayer } 并接入 Tilemap 排序。',
    ].join('\n'),
  },
});

const { spatialCellSize, actionReach, touchExpand, tileCollisions, movementOptions } = readSceneMap2DParameters();

$gameScene.extendNode<Sprite2D>(Sprite2D.type, { views: { 'openmz-scene-map/2d': bindMapSprite } });
$gameScene.register(CollisionObject2D);
$gameScene.register(SolidBody2D);
$gameScene.register(TriggerArea2D);
$gameScene.register(RectShape2D);
$gameScene.register(CircleShape2D);
$gameScene.register(CapsuleShape2D);
$gameScene.register(PolygonShape2D);
$gameScene.register(PolylineShape2D);
$gameScene.register(TileCollider2D);
installSceneMap2D({ spatialCellSize, actionReach, tileCollisions });
installPlayerPixelMovement(movementOptions);
installEventCollisionAndTriggers(movementOptions, actionReach, touchExpand);
installPixelMoveTasks();
registerCollisionPluginCommands();
