# OpenMzSceneMap2D

为原版 `Scene_Map` 接入 SceneCore 的二维节点，让新增物体与原版角色按脚底位置互相遮挡。插件在 `Scene_Map.createSpriteset()` 返回后挂载视图，跟随该场景自己的 spriteset 更新与释放。插件管理器依次启用 `OpenMzSceneCore`、`OpenMzSceneMap2D` 和提供节点的插件。

## 在地图上放一棵橡树

在节点插件中注册数据类型，在视图插件中声明 `openmz-scene-map/2d` 钩子，由地图代码选择场景根。下面的例子使用 `img/pictures/Oak.png`；坐标单位为地图像素，原点在地图左上角，位置对应图像底部中央。

```js
const { Node, Node2D } = OpenMz.SceneCore;

// Node plugin
class Oak extends Node2D {
  static type = 'Oak';
}
$gameScene.register(Oak);

// View plugin
$gameScene.extendNode('Oak', {
  views: {
    'openmz-scene-map/2d'(node, { sprite }) {
      sprite.bitmap = ImageManager.loadPicture('Oak');
    },
  },
});

// Map setup
const root = new Node('forest');
const oak = root.addChild(new Oak('oak'));
oak.x = 168;
oak.y = 144;
OpenMz.SceneMap2D.setMapRoot(1, root);
```

1. 在首次挂载地图前声明视图。SceneMap2D 为拥有 `openmz-scene-map/2d` 钩子的 `Node2D` 实例创建一个精灵，子类继承视图钩子，多个扩展共享同一个精灵。默认锚点为 `(0.5, 1)`、`z = 3`。其他节点仍可分组，祖先的 `Node2D` 坐标会累加到子节点。
2. `setMapRoot(mapId, root)` 记住调用方提供的树。地图显示期间也可以替换根，或调用 `setMapRoot(mapId, null)` 清除映射。根、子树和坐标的变化在地图下一次更新时反映到画面。离开再回来会为同一棵树创建新视图。
3. 调用方负责根节点的激活与数据持久化。映射保存在游戏进程内；项目若在读档或开始新游戏时创建新的树，应重新设置对应的根。

## 在树上方显示交互图标

显示对象绑定到 `openmz-scene-map/2d` 通道。每次绑定收到 `{ sprite, promptLayer }`，其中 `promptLayer` 由当前地图实例共享。下面的扩展给每棵橡树加一个金色圆点，随树移动，在地图之后、窗口之前绘制。

```js
$gameScene.extendNode('Oak', {
  views: {
    'openmz-scene-map/2d'(node, { sprite, promptLayer }) {
      const icon = new PIXI.Graphics().circle(0, 0, 5).fill(0xffbe32);
      icon.y = -48;
      sprite.addChild(icon);
      promptLayer.attach(icon);
      return () => {
        promptLayer.detach(icon);
        icon.destroy();
      };
    },
  },
});
```

在地图首次挂载前安装视图钩子。移除节点、替换根和销毁地图都会执行绑定返回的清理函数。TypeScript 插件可从 `@openmz/plugin-scene-map-2d` 导入 `MapSpriteView` 类型。
