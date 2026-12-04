# OpenMzSceneSprite2D

在插件管理器中依次启用 `OpenMzSceneCore`、`OpenMzSceneMap2D` 和 `OpenMzSceneSprite2D`。插件会注册 `Sprite2D` 节点及其地图视图。把 `Oak.png` 放到工程的 `img/pictures/` 后，下面的代码会在 1 号地图的 `(168, 144)` 放置一棵橡树。

```js
const oak = $gameScene.instantiate({
  type: 'Sprite2D',
  id: 'oak',
  props: { x: 168, y: 144, picture: 'Oak' },
  children: [],
});
OpenMz.SceneMap2D.setMapRoot(1, oak);

// The mounted view updates when the node changes.
oak.opacity = 192;
```

| 属性               | 默认值 | 用途                                                                                     |
| ------------------ | ------ | ---------------------------------------------------------------------------------------- |
| `x`、`y`           | `0`    | 相对父节点的整数像素，图片底部中央对齐到该位置                                           |
| `picture`          | `''`   | `img/pictures/` 下的图片名，省略 `.png`。空字符串清空图片                                |
| `visible`          | `true` | 是否显示                                                                                 |
| `opacity`          | `255`  | 不透明度，范围为 0 到 255                                                                |
| `scaleX`、`scaleY` | `1`    | 缩放倍数，负值沿对应轴翻转                                                               |
| `rotation`         | `0`    | 旋转角度，单位为弧度                                                                     |
| `frame`            | `null` | 整张图片，或指定裁剪矩形 `{ x, y, width, height }`。裁剪坐标为非负整数像素，宽高为正整数 |

以上属性会随 `$gameScene.serialize(root)` 保存。更新裁剪时给 `frame` 赋一个新矩形，设为 `null` 恢复整张图。JavaScript 可通过 `OpenMz.SceneSprite2D.Sprite2D` 创建节点，TypeScript 可从 `@openmz/plugin-scene-sprite-2d` 导入同名类。
