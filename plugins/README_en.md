# OpenMZ Plugins

[← Back to Home](../README_en.md) · [简体中文](./README.md) | **English**

Download prebuilt `.js` files from the [`plugins` branch](https://github.com/enpitsuLin/openmz/tree/plugins), place them in your project's `js/plugins/` directory, and enable them in the Plugin Manager.

## Plugin Catalog

| Plugin                                                                                                             | Build Output                | Dependencies                          | Purpose                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [OpenMzUpdater](./openmz-updater/README_en.md) ([中文](./openmz-updater/README.md))                                | `OpenMzUpdater.js`          | None                                  | Check and install OpenMZ runtime updates inside NW.js                                                     |
| [OpenMzPixi3D](./openmz-pixi-3d/)                                                                                  | `OpenMzPixi3D.js`           | None                                  | Expose the `PIXI3D` global object for plugins                                                             |
| [OpenMzSceneCore](./openmz-scene-core/README_en.md) ([中文](./openmz-scene-core/README.md))                        | `OpenMzSceneCore.js`        | None                                  | Scene core: node tree, Prefab serialization, `res://` resource loading, and multi-channel view extensions |
| [OpenMzSceneMap2D](./openmz-scene-map-2d/README_en.md) ([中文](./openmz-scene-map-2d/README.md))                   | `OpenMzSceneMap2D.js`       | `OpenMzSceneCore`                     | Map runtime host: scene lifecycle, save persistence, Tilemap sorting, shared camera, and overlay layers   |
| [OpenMzSceneSprite2D](./openmz-scene-sprite-2d/README_en.md) ([中文](./openmz-scene-sprite-2d/README.md))          | `OpenMzSceneSprite2D.js`    | `OpenMzSceneCore`                     | Serializable `Sprite2D` node supporting `res://` textures, grid frames, regions, and atlases              |
| [OpenMzSceneCollision2D](./openmz-scene-collision-2d/README_en.md) ([中文](./openmz-scene-collision-2d/README.md)) | `OpenMzSceneCollision2D.js` | `OpenMzSceneCore`, `OpenMzSceneMap2D` | Two-tier 2D collision nodes, spatial hashing, raycasting, and pixel-level character/event movement        |
| [OpenMzSceneDebug](./openmz-scene-debug/README_en.md) ([中文](./openmz-scene-debug/README.md))                     | `OpenMzSceneDebug.js`       | None (optional integrations)          | Playtest debug overlay: map passability, tile inspection, scene node trees, and 2D collision wireframes   |

## `OpenMzScene*` Architecture & Load Order

The scene plugin family is structured in four decoupled layers that collaborate via globals, view channels, and `Spriteset_Map` extensions:

1. **Core Kernel (`OpenMzSceneCore`)**: Provides the scene-agnostic node tree (`Node` / `Node2D` / `SceneTree2D`), TypeBox property schemas, Prefab serialization, `ResourceManager`, and `$gameScene` view-extension binding.
2. **Map Runtime Host (`OpenMzSceneMap2D`)**: Integrates 2D scene trees into vanilla `Scene_Map`, managing `<scene:res://...>` loading, map-switch lifecycle, MZ save persistence, the `openmz-scene-map/2d` view channel, the shared quantized camera (`MapCamera2D`), and ordered overlay layers (`MapLayerHost`).
3. **Node & Gameplay Extensions (`OpenMzSceneSprite2D`, `OpenMzSceneCollision2D`, and custom plugins)**: Register concrete node types (`Sprite2D`, `SolidBody2D`, `TriggerArea2D`, and geometry shapes) with `$gameScene` and attach to map view channels or the collision world as needed.
4. **Playtest Debugging (`OpenMzSceneDebug`)**: Active only in playtest mode. Works standalone for vanilla map passability inspection; when placed after `OpenMzSceneMap2D` and `OpenMzSceneCollision2D`, automatically enables the scene tree inspector, sprite picking, and collision wireframes.

Recommended load order in the Plugin Manager:

1. `OpenMzSceneCore`
2. `OpenMzSceneMap2D`
3. Node plugins (such as `OpenMzSceneSprite2D` and custom node plugins)
4. `OpenMzSceneCollision2D`
5. `OpenMzSceneDebug` (optional)

## Building Locally

Run the following commands from the repository root. Built plugin scripts are emitted into each plugin's `dist/` directory:

```sh
pnpm build:sdk
pnpm --filter './plugins/*' run build
```
