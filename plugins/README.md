# OpenMZ 插件

从 [`plugins` 分支](https://github.com/enpitsuLin/openmz/tree/plugins)下载构建好的 `.js` 文件，放入游戏工程的 `js/plugins/` 目录，再在插件管理器中启用。

| 插件                                                                                    | 构建产物                 | 用途                                                 |
| --------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------- |
| [OpenMzUpdater](./openmz-updater/README.md)（[English](./openmz-updater/README_en.md)） | `OpenMzUpdater.js`       | 在 NW.js 中检查并安装 OpenMZ 运行时更新              |
| [OpenMzPixi3D](./openmz-pixi-3d/)                                                       | `OpenMzPixi3D.js`        | 为插件提供 `PIXI3D` 全局对象                         |
| [OpenMzSceneCore](./openmz-scene-core/README.md)                                        | `OpenMzSceneCore.js`     | 提供场景节点树、序列化、`res://` 资源加载和视图扩展  |
| [OpenMzSceneMap2D](./openmz-scene-map-2d/README.md)                                     | `OpenMzSceneMap2D.js`    | 把二维节点视图、生命周期与存档持久化接入 `Scene_Map` |
| [OpenMzSceneSprite2D](./openmz-scene-sprite-2d/README.md)                               | `OpenMzSceneSprite2D.js` | 提供基于 `res://` 的可序列化二维精灵节点             |
| [OpenMzSceneDebug](./openmz-scene-debug/README.md)                                      | `OpenMzSceneDebug.js`    | 在测试游戏中检查地图通行、格子和场景节点             |

场景插件需将 `OpenMzSceneCore` 排在最前；如需在地图上渲染 `Sprite2D`，建议按 `OpenMzSceneCore` → `OpenMzSceneMap2D` → `OpenMzSceneSprite2D` 的顺序加载。

## 本地构建

在仓库根目录运行以下命令。各插件的产物位于各自的 `dist/` 目录。

```sh
pnpm build:sdk
pnpm --filter './plugins/*' run build
```
