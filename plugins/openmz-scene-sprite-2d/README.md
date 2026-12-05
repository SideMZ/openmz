# OpenMzSceneSprite2D

在插件管理器中启用 `OpenMzSceneCore` 后即可启用 `OpenMzSceneSprite2D`（配合 `OpenMzSceneMap2D` 时自动在地图上渲染，也支持在离线或其它视图通道中独立复用 `Sprite2D` 节点）。

把一张横排两帧的 `OakAtlas.png` 放到工程的 `img/pictures/` 后，下面的代码会在 1 号地图的 `(168, 144)` 显示第一帧：

```js
const oak = $gameScene.instantiate({
  type: 'Sprite2D',
  id: 'oak',
  props: {
    x: 168,
    y: 144,
    texture: 'res://img/pictures/OakAtlas.png',
    columns: 2,
    rows: 1,
    frame: 0,
  },
  children: [],
});
OpenMz.SceneMap2D.setMapRoot(1, oak);
oak.frame = 1; // Show the second frame.
```

| 属性               | 默认值 | 用途                                                            |
| ------------------ | ------ | --------------------------------------------------------------- |
| `x`、`y`           | `0`    | 继承自 `Node2D`，相对父节点的整数像素，图片底部中央对齐到该位置 |
| `visible`          | `true` | 继承自 `Node2D`，参与层级 `worldVisible` 级联                   |
| `texture`          | `''`   | `res://` 单图资源 URI；空字符串清空贴图                         |
| `atlas`            | `''`   | `res://` PixiJS 图集 JSON 资源 URI；设置后优先使用图集          |
| `opacity`          | `255`  | 不透明度，范围为 0 到 255                                       |
| `scaleX`、`scaleY` | `1`    | 缩放倍数，负值沿对应轴翻转                                      |
| `rotation`         | `0`    | 旋转角度，单位为弧度                                            |
| `columns`、`rows`  | `1`    | 单图网格切分的列数和行数，均为正整数                            |
| `frame`            | `0`    | 从 0 开始的帧编号，或图集中的帧名称                             |
| `region`           | `null` | 单图模式下指定像素矩形 `{ x, y, width, height }` 内划分网格帧   |

单图模式下，插件通过 `ResourceManager.loadTexture(uri)` 加载图片。`gridFrameCount` 返回 `columns * rows`。网格帧从左到右、从上到下排列，每帧尺寸向下取整到像素。帧编号超出网格时显示最后一帧。

单图和图集的 `res://` 路径都相对于 `resourceDir`。开启 MZ 图片加密后，`texture` 和图集的 `meta.image` 仍填写 `.png` 路径，插件自动读取对应的 `.png_` 文件。

## 不等尺寸图集

把 TexturePacker 风格的 JSON 和 `meta.image` 指定的图片放在工程中，节点的 JSON 属性可以写成下面这样：

```json
{ "x": 168, "y": 144, "atlas": "res://img/pictures/characters.json", "frame": "walk_01.png" }
```

插件通过 `ResourceManager.loadAtlas(uri)` 加载图集，使用 PixiJS 解析的裁切偏移、原始尺寸和旋转信息。帧有 `anchor` 时使用该锚点，否则默认对齐底部中央。运行时给 `frame` 赋帧名称即可切换。数字按图集帧的枚举顺序选择，超出时显示最后一帧，名称找不到时画面为空。把 `atlas` 设为空字符串会切回 `texture`。

表中的属性会随 `$gameScene.serialize(root)` 保存。JavaScript 可通过 `OpenMz.SceneSprite2D.Sprite2D` 创建节点，TypeScript 可从 `@openmz/plugin-scene-sprite-2d` 导入同名类。
