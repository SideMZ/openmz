# OpenMZ Plugins

[← Back to Home](../README_en.md) · [简体中文](./README.md) | **English**

Download prebuilt `.js` files from the [`plugins` branch](https://github.com/enpitsuLin/openmz/tree/plugins), place them in your project's `js/plugins/` directory, and enable them in the Plugin Manager.

## Plugin Catalog

| Plugin                                                                                         | Build Output          | Dependencies | Purpose                                                                                                                                |
| ---------------------------------------------------------------------------------------------- | --------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| [OpenMzUpdater](./openmz-updater/README_en.md) ([中文](./openmz-updater/README.md))            | `OpenMzUpdater.js`    | None         | Check and install OpenMZ runtime updates inside NW.js                                                                                  |
| [OpenMzPixi3D](./openmz-pixi-3d/)                                                              | `OpenMzPixi3D.js`     | None         | Expose the `PIXI3D` global object for plugins                                                                                          |
| [OpenMzSceneCore](./openmz-scene-core/README_en.md) ([中文](./openmz-scene-core/README.md))    | `OpenMzSceneCore.js`  | None         | Scene core: node tree (`Node`/`Node2D`/`Sprite2D`), Prefab serialization, `res://` resource loading, and multi-channel view extensions |
| [OpenMzSceneDebug](./openmz-scene-debug/README_en.md) ([中文](./openmz-scene-debug/README.md)) | `OpenMzSceneDebug.js` | None         | Playtest inspector for passability, tiles, events and map transfers                                                                    |

## Map scene development

`OpenMzSceneCore` supplies the node tree and resource loader. `OpenMzSceneDebug` runs independently in playtest. The replacement map runtime is described in the [implementation design (Chinese)](../docs/scene-map-2d-design.md).

## Building Locally

Run the following commands from the repository root. Built plugin scripts are emitted into each plugin's `dist/` directory:

```sh
pnpm build:sdk
pnpm --filter './plugins/*' run build
```
