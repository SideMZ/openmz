# OpenMzSceneMap2D

为原版 `Scene_Map` 接入 SceneCore 的二维节点，提供基于地图备注的场景 JSON 绑定加载、地图切换生命周期驱动、MZ 存档持久化以及脚底 Y 轴遮挡投影。插件管理器依次启用 `OpenMzSceneCore`、`OpenMzSceneMap2D` 和提供节点的插件。

## 场景绑定、生命周期与存档

- **地图备注绑定场景**：在地图属性的备注栏写入 `<scene:res://...>` 即可为该地图绑定静态场景 JSON（例如 `<scene:res://data/scenes/Map001.json>`）。首次进入地图时，管理器通过 `ResourceManager.loadJson(uri)` 读取场景数据并调用 `$gameScene.instantiate(data)` 创建节点树；未写 `<scene:...>` 标签的地图不会发起加载。
- **生命周期驱动**：换图时，`Game_Map.setup` 通知 `$gameMapScenes` 停用旧地图根节点并激活新地图。读档时，`$gameMapScenes` 恢复节点树并激活当前地图；如果存档没有当前地图的记录，则在 `Scene_Map.onMapLoaded` 读取当前地图的 `<scene:...>` 备注并加载。`Scene_Map` 将视图挂载到自己的 `Spriteset_Map`，进入菜单或战斗时只销毁视图，地图逻辑树保持活跃。
- **存档持久化**：通过 `DataManager.makeSaveContents` / `extractSaveContents` 自动随 MZ 存档序列化与恢复所有已装载或修改过的地图场景树。新游戏和读档都会通过 `DataManager.createGameObjects` 创建本局的 `Game_MapScenes` 实例。

## 在 1 号地图放置橡树

在节点插件中注册 `Oak` 类型和地图视图，将橡树图片放在工程的 `img/pictures/Oak.png`。

```js
const { Node2D } = OpenMz.SceneCore;

class Oak extends Node2D {
  static type = 'Oak';
}
$gameScene.register(Oak);

$gameScene.extendNode('Oak', {
  views: {
    'openmz-scene-map/2d'(node, { sprite }) {
      sprite.bitmap = ImageManager.loadPicture('Oak');
    },
  },
});
```

将以下内容保存到 `data/scenes/Map001.json`，并在 1 号地图的备注栏中添加 `<scene:res://data/scenes/Map001.json>`。首次进入 1 号地图时，插件会在地图像素坐标 `(168, 144)` 显示橡树。

```json
{
  "type": "Oak",
  "id": "oak",
  "props": { "x": 168, "y": 144 },
  "children": []
}
```

`MapRenderer` 为拥有 `openmz-scene-map/2d` 钩子的 `Node2D` 实例创建一个精灵，子类继承视图钩子，多个扩展共享同一个精灵。默认锚点为 `(0.5, 1)`，并根据 `Node2D` 的 `worldRenderLayer`（`below` → `z=1`、`same` → `z=3`、`above` → `z=5`）、`worldZIndex`、`ySort` 与场景树顺序参与 `Tilemap` 排序：开启 `ySort` 的容器内子节点按各自脚底 `worldY` 与角色/事件前后遮挡，未开启 `ySort` 的子树保持固定树顺序（或作为整体共享父级排序基准 Y）。修改节点变换或层级属性后，下一次更新会从父到子重算受影响分支。仅镜头移动时，渲染器复用地图坐标换算屏幕位置。

## 在事件脚本中查询场景

`$gameMapScenes.currentRoot()` 返回当前激活地图的根节点。`$gameMapScenes.root(mapId)` 查询本局已加载或从存档恢复的地图，包括已经离开的地图。两个方法都是同步查询，找不到根节点时返回 `undefined`，查询本身不会加载资源或切换地图。

上例中的橡树是 1 号地图的根节点。在该地图的事件脚本中可以直接隐藏它，修改会随游戏存档保存。

```js
const oak = $gameMapScenes.currentRoot();
if (oak?.id === 'oak') oak.visible = false;
```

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

移除节点和销毁地图视图都会执行绑定返回的清理函数。TypeScript 插件可从 `@openmz/plugin-scene-map-2d` 导入 `MapSpriteView`、`Game_MapScenes` 与 `MapSceneSaveData` 类型。
