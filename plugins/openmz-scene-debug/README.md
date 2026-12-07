# OpenMzSceneDebug

[← 返回插件目录](../README.md) · **简体中文** | [English](./README_en.md)

`OpenMzScene*` 系列的测试游戏地图调试工具，仅在测试游戏模式下激活。

可**独立启用**以检查普通 RPG Maker MZ 地图的通行度、区域与地形标签；如需查看场景节点树、点击拾取精灵或叠加二维碰撞线框，在插件管理器中按以下顺序启用：

1. `OpenMzSceneCore`
2. `OpenMzSceneMap2D`
3. 节点插件（如 `OpenMzSceneSprite2D`）
4. `OpenMzSceneCollision2D`（可选）
5. `OpenMzSceneDebug`

启用 `OpenMzSceneMap2D` 时，调试覆盖层会自动挂载到 `Spriteset_Map.ensureMapLayer('debug', 400)`（对应 `MAP_LAYER_ORDER.DEBUG`）并复用 `spriteset.mapCamera` 与地图保持逐像素对齐；未启用时则直接挂载到 `_baseSprite`。

## 测试游戏中的地图调试

1. **开关与快捷键**：进入地图后按 `F6` 开关面板，可在插件参数「地图调试快捷键」中修改 `KeyboardEvent.code`。进入菜单再返回时会恢复面板。
2. **通行度与格子检查**：红线标记禁止步行跨越的边，斜纹标记四面封闭的格子。青框默认跟随玩家；移动鼠标可预览格子，点击空白格会锁定其地图坐标，再次点击同一格解除锁定。地图窗口用坐标旁的锁形图标标记已锁定的格子，区域和地形各占一个数值块；右侧四向图用青色箭头表示可通行，用红色挡线表示受阻，阻挡原因和事件显示在下方。
3. **场景树与属性检查器（联动 `OpenMzSceneMap2D`）**：当前地图存在场景根节点时，窗口上方显示「地图」和「场景树」标签页，切换时保留节点选择、展开状态和滚动位置。点击节点左侧三角展开或折叠子节点，支持滚轮与拖动浏览。选中节点后，底部可滚动属性面板展示节点名称、类型、直接子节点数、完整路径、Prefab 来源、二维局部/世界摘要，并按 `exports` 与 `x-editor` 元数据自动分组展示导出属性、脚本参数、本节点信号连线与外部入向连线（运行时变更属性、脚本或连线时自动刷新）；非只读布尔字段（如 `visible`、`ySort`、`disabled`）支持直接点击切换。
4. **屏幕拾取与多态高亮（联动 `OpenMzSceneMap2D`）**：点击地图上的场景节点精灵会自动展开祖先分支、滚动到对应行，并用金色描边标出精灵；在场景树中选中碰撞节点时加粗高亮对应碰撞线框，选中无精灵且无碰撞体的 `Node2D` 时在世界坐标处绘制十字锚点。重叠节点按绘制顺序从上往下拾取；点击地图空白处可取消选择并检查格子。浏览场景树时仍可用方向键移动。
5. **二维碰撞线框（联动 `OpenMzSceneCollision2D`）**：同时启用 `OpenMzSceneCollision2D` 时，按 `F6` 会同步叠加二维碰撞线框：
   - 红色：`SolidBody2D` 下的实体阻挡形状
   - 金色：`TriggerArea2D` 下的非阻挡触发区形状
   - 亮黄色：场景树中当前选中的碰撞容器或形状
   - 绿色：活动事件碰撞盒
   - 青色：玩家碰撞盒
   - 浅绿色：玩家前方确定键交互探测框
6. **自定义调试视图通道（`'openmz-scene-debug/overlay'`）**：任意节点插件可通过 `$gameScene.extendNode(type, { views: { 'openmz-scene-debug/overlay': (node, { container, camera }) => () => { ... } } })` 注册测试调试叠加图形，无需对 `OpenMzSceneDebug` 产生运行时依赖；开启 `F6` 时自动随场景树与相机同步挂载，关闭时自动清理。
