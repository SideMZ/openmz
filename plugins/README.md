# OpenMZ 插件

[← 返回首页](../README.md) · **简体中文** | [English](./README_en.md)

从 [`plugins` 分支](https://github.com/enpitsuLin/openmz/tree/plugins)下载构建好的 `.js` 文件，放入游戏工程的 `js/plugins/` 目录，再在插件管理器中启用。

## 插件清单

| 插件                                                                                                                   | 构建产物                    | 依赖                                  | 用途                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------- | ------------------------------------------------------------------------ |
| [OpenMzUpdater](./openmz-updater/README.md)（[English](./openmz-updater/README_en.md)）                                | `OpenMzUpdater.js`          | 无                                    | 在 NW.js 中检查并安装 OpenMZ 运行时更新                                  |
| [OpenMzPixi3D](./openmz-pixi-3d/)                                                                                      | `OpenMzPixi3D.js`           | 无                                    | 为插件提供 `PIXI3D` 全局对象                                             |
| [OpenMzSceneCore](./openmz-scene-core/README.md)（[English](./openmz-scene-core/README_en.md)）                        | `OpenMzSceneCore.js`        | 无                                    | 场景核心：节点树、Prefab 序列化、`res://` 资源加载与多通道视图扩展       |
| [OpenMzSceneMap2D](./openmz-scene-map-2d/README.md)（[English](./openmz-scene-map-2d/README_en.md)）                   | `OpenMzSceneMap2D.js`       | `OpenMzSceneCore`                     | 地图运行时宿主：场景生命周期、存档持久化、Tilemap 排序、共享相机与叠加层 |
| [OpenMzSceneSprite2D](./openmz-scene-sprite-2d/README.md)（[English](./openmz-scene-sprite-2d/README_en.md)）          | `OpenMzSceneSprite2D.js`    | `OpenMzSceneCore`                     | 可序列化 `Sprite2D` 节点，支持 `res://` 单图、网格切帧、区域裁切与图集   |
| [OpenMzSceneCollision2D](./openmz-scene-collision-2d/README.md)（[English](./openmz-scene-collision-2d/README_en.md)） | `OpenMzSceneCollision2D.js` | `OpenMzSceneCore`、`OpenMzSceneMap2D` | 两层二维碰撞节点、空间哈希、射线检测与玩家/事件像素级移动                |
| [OpenMzSceneDebug](./openmz-scene-debug/README.md)（[English](./openmz-scene-debug/README_en.md)）                     | `OpenMzSceneDebug.js`       | 无（可选联动）                        | 测试游戏调试面板：检查地图通行、图块信息、场景节点树与二维碰撞线框       |

## `OpenMzScene*` 系列架构与加载顺序

场景系列插件采用四层解耦设计，各层通过全局对象、视图通道与 `Spriteset_Map` 扩展协作：

1. **核心内核层（`OpenMzSceneCore`）**：提供与具体场景无关的节点树（`Node` / `Node2D` / `SceneTree2D`）、TypeBox 属性 schema、Prefab 序列化、`ResourceManager` 与 `$gameScene` 视图扩展机制。
2. **地图宿主层（`OpenMzSceneMap2D`）**：把二维场景树接入原版 `Scene_Map`，管理 `<scene:res://...>` 加载、切换生命周期、MZ 存档持久化、`openmz-scene-map/2d` 视图通道、共享相机快照（`MapCamera2D`）以及命名叠加层主机（`MapLayerHost`）。
3. **节点与玩法扩展层（`OpenMzSceneSprite2D`、`OpenMzSceneCollision2D` 及自定义插件）**：向 `$gameScene` 注册具体节点类型（如 `Sprite2D`、`SolidBody2D`、`TriggerArea2D` 与各类几何形状），并按需挂载到地图视图通道或碰撞世界。
4. **开发调试层（`OpenMzSceneDebug`）**：仅在测试游戏中激活。可独立检查普通地图通行度；排在 `OpenMzSceneMap2D` 和 `OpenMzSceneCollision2D` 之后时，自动开启场景树检查器、点击拾取精灵与碰撞线框叠加。

推荐在插件管理器中按以下顺序启用：

1. `OpenMzSceneCore`
2. `OpenMzSceneMap2D`
3. 节点插件（如 `OpenMzSceneSprite2D` 及自定义节点插件）
4. `OpenMzSceneCollision2D`
5. `OpenMzSceneDebug`（可选）

## 本地构建

在仓库根目录运行以下命令，各插件产物输出到各自的 `dist/` 目录：

```sh
pnpm build:sdk
pnpm --filter './plugins/*' run build
```
