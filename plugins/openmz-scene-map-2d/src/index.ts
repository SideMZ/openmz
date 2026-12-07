import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { Sprite2D } from '@openmz/plugin-scene-core';
import { registerCollisionPluginCommands } from './commands.ts';
import { installSceneMap2D } from './hooks.ts';
import { defaultCharacterHitbox } from './movement/character-hitbox.ts';
import type { CharacterHitboxConfig, CharacterHitboxShape } from './movement/character-hitbox.ts';
import { installEventCollisionAndTriggers } from './movement/event.ts';
import type { PixelMovementOptions } from './movement/options.ts';
import { installPixelMoveTasks } from './movement/pixel-move-task.ts';
import { installPlayerPixelMovement } from './movement/player.ts';
import { SolidBody2D, TriggerArea2D } from './node/collision-object.ts';
import { CapsuleShape2D, CircleShape2D, PolygonShape2D, PolylineShape2D, RectShape2D } from './node/shape-nodes.ts';
import { TileCollider2D } from './node/tile-collider.ts';
import { bindMapSprite } from './render/sprite-2d-view.ts';
import type { TileCollisionMappingConfig } from './tile/registry.ts';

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

const characterHitboxFields = {
  shape: MZAnnotationType.Select(
    [
      { value: 'circle', option: { default: 'Circle', zh: '圆形' } },
      { value: 'rect', option: { default: 'Rectangle', zh: '矩形' } },
      { value: 'capsule', option: { default: 'Capsule', zh: '胶囊体' } },
    ],
    {
      default: defaultCharacterHitbox.shape,
      text: { default: 'Shape', zh: '碰撞盒形状' },
      desc: { default: 'Collision shape anchored at the character feet.', zh: '锚定在角色脚底的碰撞盒形状。' },
    },
  ),
  radius: MZAnnotationType.Number({
    default: defaultCharacterHitbox.radius,
    min: 4,
    text: { default: 'Circle radius (px)', zh: '圆形半径（像素）' },
    desc: { default: 'Radius in pixels when using a circle hitbox.', zh: '使用圆形碰撞盒时的像素半径。' },
  }),
  width: MZAnnotationType.Number({
    default: defaultCharacterHitbox.width,
    min: 4,
    text: { default: 'Rect/capsule width (px)', zh: '矩形/胶囊体宽度（像素）' },
    desc: {
      default: 'Width in pixels when using a rectangle or capsule hitbox.',
      zh: '使用矩形或胶囊体碰撞盒时的像素宽度。',
    },
  }),
  height: MZAnnotationType.Number({
    default: defaultCharacterHitbox.height,
    min: 4,
    text: { default: 'Rect/capsule height (px)', zh: '矩形/胶囊体高度（像素）' },
    desc: {
      default: 'Height in pixels when using a rectangle or capsule hitbox.',
      zh: '使用矩形或胶囊体碰撞盒时的像素高度。',
    },
  }),
  offsetX: MZAnnotationType.Number({
    default: defaultCharacterHitbox.offsetX,
    text: { default: 'Offset X (px)', zh: '水平偏移 X（像素）' },
    desc: {
      default: 'Horizontal offset in pixels relative to the character foot center.',
      zh: '相对角色脚底中央的水平像素偏移。',
    },
  }),
  offsetY: MZAnnotationType.Number({
    default: defaultCharacterHitbox.offsetY,
    text: { default: 'Offset Y (px)', zh: '垂直偏移 Y（像素）' },
    desc: {
      default: 'Vertical offset in pixels relative to the character foot center.',
      zh: '相对角色脚底中央的垂直像素偏移。',
    },
  }),
  mask: MZAnnotationType.Number({
    default: defaultCharacterHitbox.mask,
    min: 0,
    max: 2_147_483_647,
    decimals: 0,
    text: { default: 'Collision mask', zh: '碰撞掩码' },
    desc: {
      default: 'Bitmask of collision layers this character interacts with (2147483647 = all layers).',
      zh: '角色交互的碰撞层级位掩码（2147483647 表示全部层级）。',
    },
  }),
};

const tileCollisionMappingFields = {
  image: MZAnnotationType.File({
    dir: 'img/tilesets',
    default: '',
    text: { default: 'Tileset image', zh: '图块图片' },
    desc: {
      default: 'Tileset image asset under img/tilesets/ (matches tilesetNames).',
      zh: '位于 img/tilesets/ 下的图块图片资源（与图块集 tilesetNames 一致）。',
    },
  }),
  resource: MZAnnotationType.String({
    default: '',
    text: { default: 'Node JSON resource (res://...)', zh: '节点资源路径（res://...）' },
    desc: {
      default: 'Scene node JSON URI (e.g. res://data/tilesets/Outside_B.json).',
      zh: '标准场景节点 JSON 资源路径（如 res://data/tilesets/Outside_B.json）。',
    },
  }),
  tiles: MZAnnotationType.String({
    default: '',
    text: { default: 'Tile coords (optional)', zh: '图块坐标（可选）' },
    desc: {
      default:
        'Leave empty for full-sheet TileCollider2D JSON, or set e.g. "2,3" / "0,2..3,4" for a single-tile prefab.',
      zh: '留空表示整张图块映射（JSON 内含 TileCollider2D）；填写如 "2,3" 或 "0,2..3,4" 则绑定单图块预制体。',
    },
  }),
  mode: MZAnnotationType.Select(
    [
      { value: 'replace', option: { default: 'Replace passability', zh: '替换原版通行度' } },
      { value: 'add', option: { default: 'Add to passability', zh: '叠加原版通行度' } },
    ],
    {
      default: 'replace',
      text: { default: 'Passability mode', zh: '通行度合并模式' },
      desc: {
        default: 'Whether custom shapes replace or add to vanilla tile passability on that tile layer.',
        zh: '自定义形状是替换还是叠加该图块层的原版通行度。',
      },
    },
  ),
};

const {
  spatialCellSize,
  tileCollisions: rawTileCollisions,
  enablePixelMovement,
  cornerNudge,
  normalizeDiagonal,
  followerSpacing,
  playerHitbox: rawPlayerHitbox,
  eventHitbox: rawEventHitbox,
  actionReach,
  touchExpand,
} = defineParameters({
  collision: MZAnnotationType.Group({
    text: { default: 'Collision & Tile Rules', zh: '碰撞世界与图块规则' },
  }),
  spatialCellSize: MZAnnotationType.Number({
    parent: 'collision',
    default: 96,
    min: 16,
    text: { default: 'Spatial hash cell size (px)', zh: '空间网格单元尺寸（像素）' },
    desc: {
      default: 'Cell size in pixels for the 2D collision spatial hash grid.',
      zh: '二维碰撞空间哈希网格的单元像素大小。',
    },
  }),
  tileCollisions: MZAnnotationType.Array(MZAnnotationType.Struct('TileCollisionMapping', tileCollisionMappingFields), {
    parent: 'collision',
    default: [],
    text: { default: 'Tileset resource mappings', zh: '图块规则资源映射' },
    desc: {
      default: 'Map tileset image assets to OpenMZ scene node JSON resources (TileCollider2D / ySort).',
      zh: '将 img/tilesets 下的图块图片映射到 OpenMZ 节点 JSON 资源（支持碰撞形状与图块 Y 排序）。',
    },
  }),
  movement: MZAnnotationType.Group({
    text: { default: 'Pixel Movement', zh: '像素移动' },
  }),
  enablePixelMovement: MZAnnotationType.Boolean({
    parent: 'movement',
    default: true,
    text: { default: 'Enable pixel movement', zh: '启用玩家像素级移动' },
    desc: {
      default: 'Enable 8-direction pixel-level movement with collision sliding for the player.',
      zh: '为玩家启用支持碰撞贴墙滑动的 8 方向像素级移动。',
    },
  }),
  cornerNudge: MZAnnotationType.Number({
    parent: 'movement',
    default: 6,
    min: 0,
    max: 24,
    text: { default: 'Corner nudge (px)', zh: '拐角自动偏移（像素）' },
    desc: {
      default: 'Maximum sideways nudge in pixels when grazing a wall corner.',
      zh: '沿单轴移动蹭到墙角时的最大自动侧移像素。',
    },
  }),
  normalizeDiagonal: MZAnnotationType.Boolean({
    parent: 'movement',
    default: true,
    text: { default: 'Normalize diagonal speed', zh: '斜向移动速度归一化' },
    desc: {
      default: 'Keep diagonal movement speed equal to cardinal speed.',
      zh: '保持斜向移动速度与四向移动速度一致。',
    },
  }),
  followerSpacing: MZAnnotationType.Number({
    parent: 'movement',
    default: 1,
    min: 0.1,
    max: 4,
    decimals: 2,
    text: { default: 'Follower spacing (tiles)', zh: '跟随者间距（图块）' },
    desc: {
      default: 'Trail distance in tiles between consecutive followers in pixel-movement mode.',
      zh: '像素移动模式下相邻跟随者之间的路径间距（单位：图块）。',
    },
  }),
  hitboxes: MZAnnotationType.Group({
    text: { default: 'Character Hitboxes & Triggers', zh: '角色碰撞盒与触发' },
  }),
  playerHitbox: MZAnnotationType.Struct('CharacterHitbox', characterHitboxFields, {
    parent: 'hitboxes',
    default: { ...defaultCharacterHitbox },
    text: { default: 'Player hitbox', zh: '玩家碰撞盒' },
    desc: {
      default: 'Default collision hitbox anchored at the player feet.',
      zh: '锚定在玩家脚底的默认碰撞盒配置。',
    },
  }),
  eventHitbox: MZAnnotationType.Struct('CharacterHitbox', characterHitboxFields, {
    parent: 'hitboxes',
    default: { ...defaultCharacterHitbox },
    text: { default: 'Default event hitbox', zh: '事件默认碰撞盒' },
    desc: {
      default: 'Default collision hitbox for map events without a <hitbox:...> tag.',
      zh: '未设置 <hitbox:...> 标签的地图事件默认使用的碰撞盒配置。',
    },
  }),
  actionReach: MZAnnotationType.Number({
    parent: 'hitboxes',
    default: 16,
    min: 2,
    text: { default: 'Action interaction reach (px)', zh: '按键交互前方探测距离（像素）' },
    desc: {
      default: 'Forward probe distance in pixels when pressing the OK button.',
      zh: '按下确定键时向角色前方投射的像素交互探测距离。',
    },
  }),
  touchExpand: MZAnnotationType.Number({
    parent: 'hitboxes',
    default: 2,
    min: 0,
    max: 16,
    text: { default: 'Touch trigger expand (px)', zh: '接触事件探测外扩（像素）' },
    desc: {
      default: 'Extra pixels around the hitbox for flush-contact touch event triggers.',
      zh: '用于检测贴边接触事件的碰撞盒外扩像素。',
    },
  }),
});

function toHitboxConfig(raw: typeof rawPlayerHitbox): CharacterHitboxConfig {
  const shape: CharacterHitboxShape = raw.shape === 'rect' || raw.shape === 'capsule' ? raw.shape : 'circle';
  return Object.freeze({
    shape,
    radius: raw.radius,
    width: raw.width,
    height: raw.height,
    offsetX: raw.offsetX,
    offsetY: raw.offsetY,
    mask: raw.mask,
  });
}

const movementOptions: PixelMovementOptions = {
  enabled: enablePixelMovement,
  playerHitbox: toHitboxConfig(rawPlayerHitbox),
  eventHitbox: toHitboxConfig(rawEventHitbox),
  cornerNudge,
  normalizeDiagonal,
  followerSpacing,
};

const tileCollisions: ReadonlyArray<TileCollisionMappingConfig> = rawTileCollisions.map((entry) => ({
  image: entry.image,
  resource: entry.resource,
  tiles: entry.tiles,
  mode: entry.mode === 'add' ? 'add' : 'replace',
}));

$gameScene.extendNode<Sprite2D>(Sprite2D.type, { views: { 'openmz-scene-map/2d': bindMapSprite } });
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
