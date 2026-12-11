# OpenMZ 插件

[← 返回首页](../README.md) · **简体中文** | [English](./README_en.md)

从 [`plugins` 分支](https://github.com/enpitsuLin/openmz/tree/plugins)下载构建好的 `.js` 文件，放入游戏工程的 `js/plugins/` 目录，再在插件管理器中启用。

## 插件清单

| 插件                                                                                               | 构建产物              | 依赖 | 用途                                                                                             |
| -------------------------------------------------------------------------------------------------- | --------------------- | ---- | ------------------------------------------------------------------------------------------------ |
| [OpenMzUpdater](./openmz-updater/README.md)（[English](./openmz-updater/README_en.md)）            | `OpenMzUpdater.js`    | 无   | 在 NW.js 中检查并安装 OpenMZ 运行时更新                                                          |
| [OpenMzPixi3D](./openmz-pixi-3d/)                                                                  | `OpenMzPixi3D.js`     | 无   | 为插件提供 `PIXI3D` 全局对象                                                                     |
| [OpenMzSceneCore](./openmz-scene-core/README.md)（[English](./openmz-scene-core/README_en.md)）    | `OpenMzSceneCore.js`  | 无   | 场景核心：节点树（`Node`/`Node2D`/`Sprite2D`）、Prefab 序列化、`res://` 资源加载与多通道视图扩展 |
| [OpenMzSceneDebug](./openmz-scene-debug/README.md)（[English](./openmz-scene-debug/README_en.md)） | `OpenMzSceneDebug.js` | 无   | 测试游戏中检查地图通行、区域、地形与事件，支持传送                                               |

## 地图场景开发

`OpenMzSceneCore` 提供节点树和资源加载，`OpenMzSceneDebug` 可独立用于测试游戏。新版地图运行时见[实现设计](../docs/scene-map-2d-design.md)。

## 本地构建

在仓库根目录运行以下命令，各插件产物输出到各自的 `dist/` 目录：

```sh
pnpm build:sdk
pnpm --filter './plugins/*' run build
```
