# OpenMzSceneCollision2D

为 `OpenMzSceneCore` 与 `OpenMzSceneMap2D` 提供二维节点碰撞体、空间哈希索引、玩家 8 方向像素级移动、事件像素级移动/触发器以及测试游戏调试线框。

在插件管理器中按以下顺序启用：

1. `OpenMzSceneCore`
2. `OpenMzSceneMap2D`
3. 节点插件（如 `OpenMzSceneSprite2D`）
4. `OpenMzSceneCollision2D`
5. `OpenMzSceneDebug`（可选）

## 在场景树中添加 `Collider2D`

`Collider2D` 继承自 `Node2D`，可作为子节点挂在任意 `Node2D` 或 `Sprite2D` 下，自动继承相对偏移、世界坐标和 `worldVisible` 级联，并随 `$gameMapScenes` 自动存入 MZ 存档。

```json
{
  "type": "Sprite2D",
  "id": "oak",
  "props": { "x": 168, "y": 144, "texture": "res://img/pictures/Oak.png" },
  "children": [
    {
      "type": "Collider2D",
      "id": "trunk",
      "props": { "shape": "circle", "radius": 14, "y": -2 }
    }
  ]
}
```

| 属性                 | 默认值         | 用途                                                          |
| -------------------- | -------------- | ------------------------------------------------------------- |
| `shape`              | `'rect'`       | 形状：`'rect'` 或 `'circle'`                                  |
| `width`、`height`    | `32`、`24`     | 矩形碰撞体宽高（像素）                                        |
| `radius`             | `16`           | 圆形碰撞体半径（像素）                                        |
| `anchorX`、`anchorY` | `0.5`、`1`     | 锚点（0–1），默认脚底中央，与 `MapRenderer` 对齐              |
| `layer`、`mask`      | `1`、`1`       | 碰撞层级与掩码（位掩码）                                      |
| `disabled`           | `false`        | 为 `true` 时临时移出碰撞索引，修改会随存档保存                |
| `isTrigger`          | `false`        | 为 `true` 时不阻挡移动，改为触发 `triggerEntered`/`Exited` 信号 |

## 事件备注与页面注释碰撞盒

事件默认使用统一脚底碰撞盒，可在事件备注或当前活动页的「注释」指令中通过标签覆写（活动页注释优先于事件备注）：

- `<hitbox:circle radius=16 offsetX=0 offsetY=-2 mask=1>`
- `<hitbox:rect width=36 height=20 offsetX=0 offsetY=0 mask=1>`
- `<hitbox:none>`（取消该事件的实体碰撞盒）

## 插件命令（事件/角色像素移动）

插件提供 5 个内置命令，角色 ID 约定与原版一致（`-1` 玩家、`0` 本事件、`>0` 指定事件 ID）：

- **按像素相对移动角色/事件（`MoveByPixels`）**：按相对位移 `(dx, dy)` 平滑移动，支持 `ignoreCollision`、`skippable` 与 `wait`。
- **移动角色/事件到像素坐标（`MoveToPixel`）**：平滑移动脚底中央到指定地图像素 `(x, y)`。
- **向指定角色像素追踪移动（`MoveTowardCharacter`）**：支持 `targetId`、`stopDistance`、`maxDistance`、`skippable`、`wait`。
- **停止像素移动（`StopPixelMove`）**：立即取消当前像素移动任务。
- **设置角色/事件像素坐标（`SetPixelPosition`）**：瞬间将角色定位到指定地图像素坐标。

## 脚本 API

- `$gameMapCollision.triggerEntered.connect((collider, body) => { ... })` / `triggerExited`：监听进入或离开 `isTrigger = true` 的 `Collider2D`。
- `$gameMapCollision.queryColliders(shape, options)` / `moveAndSlide(shape, dx, dy, options)`：直接查询场景碰撞体与图块通行度。
- `character.moveByPixelVector(dx, dy)` / `character.moveTowardPixel(x, y)` / `character.startPixelMoveBy(dx, dy)`：在事件脚本中驱动像素移动。

## 测试游戏碰撞调试

同时启用 `OpenMzSceneDebug` 时，在测试游戏中按 `F6` 打开地图调试面板会自动叠加显示碰撞线框：

- 红色：实体 `Collider2D`
- 金色：触发区 `Collider2D`（`isTrigger`）
- 绿色：活动事件碰撞盒
- 青色 / 浅绿：玩家碰撞盒与前方确定键交互探测框
