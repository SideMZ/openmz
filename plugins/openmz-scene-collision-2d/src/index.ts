import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { SolidBody2D, TriggerArea2D } from './collision/collision-object.ts';
import {
  CapsuleShape2D,
  CircleShape2D,
  PolygonShape2D,
  PolylineShape2D,
  RectShape2D,
} from './collision/shape-nodes.ts';
import { registerCollisionPluginCommands } from './commands.ts';
import { installSceneCollision2D } from './hooks.ts';
import { defaultCharacterHitbox } from './movement/character-hitbox.ts';
import type { CharacterHitboxConfig, CharacterHitboxShape } from './movement/character-hitbox.ts';
import { installEventCollisionAndTriggers } from './movement/event.ts';
import { installPixelMoveTasks } from './movement/pixel-move-task.ts';
import type { PixelMovementOptions } from './movement/options.ts';
import { installPlayerPixelMovement } from './movement/player.ts';

export * from './api.ts';

definePlugin({
  base: ['OpenMzSceneCore', 'OpenMzSceneMap2D'],
  orderAfter: ['OpenMzSceneCore', 'OpenMzSceneMap2D'],
  plugindesc: {
    default: 'Adds 2D collision nodes, spatial indexing, and pixel-level character/event movement for OpenMZ scenes.',
    zh: '为 OpenMZ 场景添加二维碰撞节点、空间索引与角色/事件像素级移动。',
  },
  author: 'OpenMZ',
});

const {
  spatialCellSize,
  enablePixelMovement,
  playerHitboxShape,
  playerHitboxRadius,
  playerHitboxWidth,
  playerHitboxHeight,
  cornerNudge,
  normalizeDiagonal,
  actionReach,
  touchExpand,
} = defineParameters({
  spatialCellSize: MZAnnotationType.Number({
    default: 96,
    min: 16,
    text: { default: 'Spatial hash cell size (px)', zh: '空间网格单元尺寸（像素）' },
    desc: {
      default: 'Cell size in pixels for the 2D collision spatial hash grid.',
      zh: '二维碰撞空间哈希网格的单元像素大小。',
    },
  }),
  enablePixelMovement: MZAnnotationType.Boolean({
    default: true,
    text: { default: 'Enable pixel movement', zh: '启用玩家像素级移动' },
    desc: {
      default: 'Enable 8-direction pixel-level movement with collision sliding for the player.',
      zh: '为玩家启用支持碰撞贴墙滑动的 8 方向像素级移动。',
    },
  }),
  playerHitboxShape: MZAnnotationType.Select(
    [
      { value: 'circle', option: { default: 'Circle', zh: '圆形' } },
      { value: 'rect', option: { default: 'Rectangle', zh: '矩形' } },
      { value: 'capsule', option: { default: 'Capsule', zh: '胶囊体' } },
    ],
    {
      default: 'circle',
      text: { default: 'Player hitbox shape', zh: '玩家碰撞盒形状' },
      desc: { default: 'Collision shape anchored at the player feet.', zh: '锚定在玩家脚底的碰撞盒形状。' },
    },
  ),
  playerHitboxRadius: MZAnnotationType.Number({
    default: defaultCharacterHitbox.radius,
    min: 4,
    text: { default: 'Player circle radius (px)', zh: '玩家圆形碰撞半径（像素）' },
    desc: { default: 'Radius in pixels when using a circle hitbox.', zh: '使用圆形碰撞盒时的像素半径。' },
  }),
  playerHitboxWidth: MZAnnotationType.Number({
    default: defaultCharacterHitbox.width,
    min: 4,
    text: { default: 'Player rect/capsule width (px)', zh: '玩家矩形/胶囊体宽度（像素）' },
    desc: {
      default: 'Width in pixels when using a rectangle or capsule hitbox.',
      zh: '使用矩形或胶囊体碰撞盒时的像素宽度。',
    },
  }),
  playerHitboxHeight: MZAnnotationType.Number({
    default: defaultCharacterHitbox.height,
    min: 4,
    text: { default: 'Player rect/capsule height (px)', zh: '玩家矩形/胶囊体高度（像素）' },
    desc: {
      default: 'Height in pixels when using a rectangle or capsule hitbox.',
      zh: '使用矩形或胶囊体碰撞盒时的像素高度。',
    },
  }),
  cornerNudge: MZAnnotationType.Number({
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
    default: true,
    text: { default: 'Normalize diagonal speed', zh: '斜向移动速度归一化' },
    desc: {
      default: 'Keep diagonal movement speed equal to cardinal speed.',
      zh: '保持斜向移动速度与四向移动速度一致。',
    },
  }),
  actionReach: MZAnnotationType.Number({
    default: 16,
    min: 2,
    text: { default: 'Action interaction reach (px)', zh: '按键交互前方探测距离（像素）' },
    desc: {
      default: 'Forward probe distance in pixels when pressing the OK button.',
      zh: '按下确定键时向角色前方投射的像素交互探测距离。',
    },
  }),
  touchExpand: MZAnnotationType.Number({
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

const shapeKind: CharacterHitboxShape =
  playerHitboxShape === 'rect' || playerHitboxShape === 'capsule' ? playerHitboxShape : 'circle';
const playerHitbox: CharacterHitboxConfig = Object.freeze({
  ...defaultCharacterHitbox,
  shape: shapeKind,
  radius: playerHitboxRadius,
  width: playerHitboxWidth,
  height: playerHitboxHeight,
});

const movementOptions: PixelMovementOptions = {
  enabled: enablePixelMovement,
  playerHitbox,
  eventHitbox: defaultCharacterHitbox,
  cornerNudge,
  normalizeDiagonal,
};

$gameScene.register(SolidBody2D);
$gameScene.register(TriggerArea2D);
$gameScene.register(RectShape2D);
$gameScene.register(CircleShape2D);
$gameScene.register(CapsuleShape2D);
$gameScene.register(PolygonShape2D);
$gameScene.register(PolylineShape2D);
installSceneCollision2D(spatialCellSize, actionReach);
installPlayerPixelMovement(movementOptions);
installEventCollisionAndTriggers(movementOptions, actionReach, touchExpand);
installPixelMoveTasks();
registerCollisionPluginCommands();
