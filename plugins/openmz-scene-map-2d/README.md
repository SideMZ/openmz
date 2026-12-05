# OpenMzSceneMap2D

为原版 `Scene_Map` 接入 SceneCore 的二维节点，提供地图场景 JSON 自动加载、地图切换生命周期驱动、MZ 存档持久化以及脚底 Y 轴遮挡投影。插件管理器依次启用 `OpenMzSceneCore`、`OpenMzSceneMap2D` 和提供节点的插件。

## 自动加载、生命周期与存档

- **静态场景 JSON** 的路径由插件参数 `scenePathTemplate` 指定，默认为 `res://data/scenes/Map%1.json`（`%1` 替换为三位补零地图编号，留空可禁用自动加载）。首次进入地图时，管理器通过 `ResourceManager.loadOptionalJson(uri)` 读取场景数据，再调用 `$gameScene.instantiate(data)` 创建节点树。文件缺失时跳过。
- **生命周期驱动**：换图时，`Game_Map.setup` 通知 `MapSceneManager` 停用旧地图根节点并激活新地图。读档时，管理器恢复节点树并激活当前地图；如果存档没有当前地图的记录，则按路径模板加载。`Scene_Map` 将视图挂载到自己的 `Spriteset_Map`，进入菜单或战斗时只销毁视图，地图逻辑树保持活跃。
- **存档持久化**：通过 `DataManager.makeSaveContents` / `extractSaveContents` 自动随 MZ 存档序列化与恢复所有已装载或修改过的地图场景树；新游戏或读档前通过 `DataManager.createGameObjects` 重置状态。

## 手动控制与在地图上放一棵橡树

也可以通过 `OpenMz.SceneMap2D.setMapRoot(mapId, root)` / `getMapRoot(mapId)` 手动读写某张地图的根节点：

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

1. 在首次挂载地图前声明视图。`MapRenderer` 为拥有 `openmz-scene-map/2d` 钩子的 `Node2D` 实例创建一个精灵，子类继承视图钩子，多个扩展共享同一个精灵。默认锚点为 `(0.5, 1)`、`z = 3`。修改节点的 `x`、`y` 或 `visible` 后，下一次更新会从父到子重算受影响分支的地图坐标和可见性。仅镜头移动时，渲染器复用地图坐标换算屏幕位置。每个精灵独立参与地图遮挡排序。
2. `setMapRoot(mapId, root)` 会覆盖该地图的自动加载树；若该地图当前处于活跃状态，会自动反激活旧树并激活新树。传 `null` 可清除该地图的树。清除状态会随存档保留，即使静态场景 JSON 存在，读档后该地图也会保持为空，直到再次为它指定根节点。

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

移除节点、替换根和销毁地图都会执行绑定返回的清理函数。TypeScript 插件可从 `@openmz/plugin-scene-map-2d` 导入 `MapSpriteView`、`MapSceneManager` 与 `MapSceneSaveData` 类型。
