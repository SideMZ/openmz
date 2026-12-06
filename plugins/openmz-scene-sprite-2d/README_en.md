# OpenMzSceneSprite2D

[← Back to Plugins](../README_en.md) · [简体中文](./README.md) | **English**

The 2D sprite node plugin of the `OpenMzScene*` series. It provides a serializable `Sprite2D` node built on `res://` paths, supporting single textures, grid frame slicing, pixel regions, TexturePacker atlases, and automatic decryption of encrypted MZ images.

Enable `OpenMzSceneSprite2D` after `OpenMzSceneCore` in the Plugin Manager. When `OpenMzSceneMap2D` is also enabled, `Sprite2D` renders automatically on `Scene_Map` via the `openmz-scene-map/2d` channel; it can also be reused offline or in other custom view channels.

## Quick Start

Place a two-frame horizontal spritesheet at `img/pictures/OakAtlas.png`, save the following scene to `data/scenes/Map001.json`, and add `<scene:res://data/scenes/Map001.json>` to Map 1's Note box. With `OpenMzSceneMap2D` enabled, entering Map 1 displays the first frame at `(168, 144)`. Change `frame` to `1` to display the second frame.

```json
{
  "type": "Sprite2D",
  "id": "oak",
  "props": {
    "x": 168,
    "y": 144,
    "texture": "res://img/pictures/OakAtlas.png",
    "columns": 2,
    "frame": 0
  },
  "children": []
}
```

## Exported Properties

`Sprite2D` extends `Node2D`, so it also inherits `renderLayer`, `zIndex`, `zAsRelative`, and `ySort` ordering properties in addition to the table below:

| Property           | Default | Description                                                                                                   |
| ------------------ | ------- | ------------------------------------------------------------------------------------------------------------- |
| `x`, `y`           | `0`     | Inherited from `Node2D`; integer pixels relative to parent, aligned to bottom-center                          |
| `visible`          | `true`  | Inherited from `Node2D`; participates in hierarchical `worldVisible` cascading                                |
| `texture`          | `''`    | `res://` URI for a single texture; empty string clears the texture                                            |
| `atlas`            | `''`    | `res://` URI for a PixiJS spritesheet JSON; takes priority over `texture` when set                            |
| `opacity`          | `255`   | Opacity from `0` to `255`                                                                                     |
| `scaleX`, `scaleY` | `1`     | Scale factors; negative values flip along that axis                                                           |
| `rotation`         | `0`     | Rotation angle in radians                                                                                     |
| `columns`, `rows`  | `1`     | Positive integer grid dimensions for slicing a single texture                                                 |
| `frame`            | `0`     | 0-based frame index, or frame name when using an atlas                                                        |
| `region`           | `null`  | Optional pixel rectangle `{ x, y, width, height }` within which grid frames are sliced in single-texture mode |

In single-texture mode, images load via `ResourceManager.loadTexture(uri)`. `gridFrameCount` returns `columns * rows`. Grid frames are ordered left-to-right, top-to-bottom with frame dimensions floored to integer pixels; out-of-range frame indices clamp to the last frame.

All `res://` texture and atlas paths resolve relative to `resourceDir`. When MZ image encryption is enabled, keep writing `.png` paths in `texture` and in atlas `meta.image`—the plugin reads and decrypts `.png_` automatically.

## Variable-Size Atlases

Place a TexturePacker-style JSON and the image referenced by `meta.image` in your project, then configure the node properties as follows:

```json
{ "x": 168, "y": 144, "atlas": "res://img/pictures/characters.json", "frame": "walk_01.png" }
```

Atlases load via `ResourceManager.loadAtlas(uri)` and honor PixiJS trim offsets, source sizes, and rotation metadata. Frames with an explicit `anchor` use it; otherwise they align to bottom-center. Assign a frame name to `frame` at runtime to switch frames. Numeric indices select frames in atlas enumeration order (clamping to the last frame if out of range), while unknown frame names render blank. Setting `atlas` to `''` falls back to `texture`.

All properties above are persisted by `$gameScene.serialize(root)`. In JavaScript, instantiate nodes via `OpenMz.SceneSprite2D.Sprite2D`; in TypeScript, import `Sprite2D` and `Sprite2DRegion` from `@openmz/plugin-scene-sprite-2d`.
