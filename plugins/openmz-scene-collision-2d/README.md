# OpenMzSceneCollision2D

[← 返回插件目录](../README.md) · **简体中文** | [English](./README_en.md)

`OpenMzScene*` 系列的二维碰撞与像素级移动插件，依赖 `OpenMzSceneCore` 与 `OpenMzSceneMap2D`，提供两层二维碰撞节点体系（语义容器 + 几何形状）、空间哈希索引、射线检测、玩家 8 方向像素级移动、事件像素级移动/触发器以及测试游戏调试线框支持。

在插件管理器中按以下顺序启用：

1. `OpenMzSceneCore`
2. `OpenMzSceneMap2D`
3. 节点插件（如 `OpenMzSceneSprite2D`）
4. `OpenMzSceneCollision2D`
5. `OpenMzSceneDebug`（可选）

## 两层碰撞节点体系

碰撞节点分为**语义容器**与**纯几何形状**两层，均继承自 `Node2D`，自动继承相对偏移、世界坐标和 `worldVisible` 级联，并随 `$gameMapScenes` 自动存入 MZ 存档。

### 语义容器（`SolidBody2D` / `TriggerArea2D`）

- `SolidBody2D`：实体阻挡体，阻挡角色、事件与射线；内置 `enable` / `disable` / `toggleDisabled` 动作。
- `TriggerArea2D`：非阻挡触发区，旗下无论挂多少个子形状，都作为同一个区域直接在该节点上发射 `bodyEntered` / `bodyExited` 信号（支持场景 JSON `connections` 连线，随存档自动恢复）。

| 属性       | 默认值  | 用途                                           |
| ---------- | ------- | ---------------------------------------------- |
| `layer`    | `1`     | 碰撞层级（位掩码）                             |
| `mask`     | `1`     | 碰撞过滤掩码（位掩码）                         |
| `disabled` | `false` | 为 `true` 时整组移出碰撞索引，修改会随存档保存 |

### 几何形状（挂在 `SolidBody2D` 或 `TriggerArea2D` 下）

- `RectShape2D`：`width`、`height`、`anchorX`、`anchorY`、`angle`（非 0 时自动按旋转矩形求解）
- `CircleShape2D`：`radius`、`anchorX`、`anchorY`
- `CapsuleShape2D`：`width`、`height`、`anchorX`、`anchorY`、`angle`（适合 3/4 视角扁脚底、圆桌、喷泉、倒木与斜栅栏）
- `PolygonShape2D`：`points`（≥3 顶点凸多边形，相对节点局部原点）、`angle`
- `PolylineShape2D`：`points`（≥2 顶点折线）、`closed`、`thickness`（适合视差地图墙体、悬崖与河岸轮廓）

```json
{
  "type": "Sprite2D",
  "id": "oak",
  "props": { "x": 168, "y": 144, "texture": "res://img/pictures/Oak.png" },
  "children": [
    {
      "type": "SolidBody2D",
      "id": "trunk",
      "children": [{ "type": "CapsuleShape2D", "id": "base", "props": { "width": 32, "height": 18, "y": -2 } }]
    }
  ]
}
```

## 插件参数

参数按功能分为三组：

- **碰撞世界**：`spatialCellSize`（空间哈希网格单元像素大小）。
- **像素移动**：`enablePixelMovement`（启用玩家像素移动）、`cornerNudge`（拐角自动偏移）、`normalizeDiagonal`（斜向速度归一化）、`followerSpacing`（像素移动模式下相邻跟随者的图块间距，默认 `1`）。
- **角色碰撞盒与触发**：`playerHitbox`（玩家碰撞盒结构体）、`eventHitbox`（未配置 `<hitbox:...>` 标签的事件默认碰撞盒结构体）、`actionReach`（确定键前方探测距离）、`touchExpand`（接触事件外扩像素）。其中 `CharacterHitbox` 结构体包含 `shape`、`radius`、`width`、`height`、`offsetX`、`offsetY` 与 `mask`。

## 事件备注与页面注释碰撞盒

事件默认使用插件参数 `eventHitbox` 配置的脚底碰撞盒，可在事件备注或当前活动页的「注释」指令中通过标签覆写（活动页注释优先于事件备注）：

- `<hitbox:circle radius=16 offsetX=0 offsetY=-2 mask=1>`
- `<hitbox:rect width=36 height=20 offsetX=0 offsetY=0 mask=1>`
- `<hitbox:capsule width=28 height=14 offsetX=0 offsetY=0 mask=1>`
- `<hitbox:none>`（取消该事件的实体碰撞盒）

## 插件命令（事件/角色像素移动）

插件提供 5 个内置命令，角色 ID 约定与原版一致（`-1` 玩家、`0` 本事件、`>0` 指定事件 ID）：

- **按像素相对移动角色/事件（`MoveByPixels`）**：按相对位移 `(dx, dy)` 平滑移动，支持 `ignoreCollision`、`skippable` 与 `wait`。
- **移动角色/事件到像素坐标（`MoveToPixel`）**：平滑移动脚底中央到指定地图像素 `(x, y)`。
- **向指定角色像素追踪移动（`MoveTowardCharacter`）**：支持 `targetId`、`stopDistance`、`maxDistance`、`skippable`、`wait`。
- **停止像素移动（`StopPixelMove`）**：立即取消当前像素移动任务。
- **设置角色/事件像素坐标（`SetPixelPosition`）**：瞬间将角色定位到指定地图像素坐标。

## 节点信号与脚本 API

- `area.bodyEntered.connect((body) => { ... })` / `area.bodyExited`（或在场景 JSON `connections` 中声明 `{ from, signal: 'bodyEntered', to, action, args }`）：监听或声明式连接 `TriggerArea2D` 的进入/离开信号。
- `$gameMapCollision.queryColliders(shape, options)` / `moveAndSlide(shape, dx, dy, options)` / `canSweep(shape, dx, dy, options)` / `raycast(ox, oy, dx, dy, maxDist, options)`：直接查询场景碰撞体、扫掠探测、射线检测与图块通行度。
- `character.moveByPixelVector(dx, dy)` / `character.moveTowardPixel(x, y)` / `character.startPixelMoveBy(dx, dy)`：在事件脚本中驱动像素移动。

## 测试游戏碰撞调试

同时启用 `OpenMzSceneDebug` 时，在测试游戏中按 `F6` 打开地图调试面板会自动叠加显示碰撞线框：

- 红色：`SolidBody2D` 下的实体形状
- 金色：`TriggerArea2D` 下的触发区形状
- 绿色：活动事件碰撞盒
- 青色 / 浅绿：玩家碰撞盒与前方确定键交互探测框
