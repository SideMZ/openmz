# OpenMzSceneCore

在插件管理器中，将 `OpenMzSceneCore` 排在依赖它的插件之前。通过 `OpenMz.SceneCore` 定义节点，通过 `$gameScene` 注册类型、导入和导出场景数据。

## 离线场景树

`Node` 和 `Node2D` 已注册。`Node2D.x/y` 是相对父节点的整数像素；只读的 `worldX/worldY` 累加祖先位置，跳过没有坐标的 `Node` 分组。

```js
const root = $gameScene.instantiate({
  type: 'Node2D',
  id: 'tree',
  props: { x: 137, y: 92 },
  children: [{ type: 'Node2D', id: 'sign', props: { x: -4, y: 2 }, children: [] }],
});
const sign = root.getChild('sign');
root.x += 10;
// sign.x === -4; sign.worldX === 143; sign.worldY === 94.
const json = JSON.stringify($gameScene.serialize(root));
const restored = $gameScene.instantiate(JSON.parse(json));
restored.activateTree();
restored.deactivateTree();
```

`instantiate()` 接受解析后的 JSON 数据，不读取文件、不加载贴图、不激活根节点。`serialize()` 返回独立的数据对象；仅保存 `type`、`id`、导出属性 `props` 和有序 `children`。缺省属性使用构造器默认值，导出时会包含其当前值。

## 自定义节点和材质数据

用静态 `type` 声明注册名，静态 `exports` 列出要保存的实例属性。子类要扩充字段时保留 `super.exports`。恢复属性会经过普通 setter，与代码赋值遵循同样的规则。

```js
class Surface extends OpenMz.SceneCore.Node2D {
  static type = 'Surface';
  static exports = [...super.exports, 'material'];
  material = { textures: {} };
}

$gameScene.register(Surface);
const surface = new Surface('oak');
surface.material = {
  model: 'openmz-lighting/lit',
  textures: { baseColor: 'res://img/trees/oak.png', normal: 'res://img/trees/oak.normal.png' },
  params: { normalStrength: 0.8 },
};
const data = $gameScene.serialize(surface);
```

`OpenMz.SceneCore.sceneNodeDataSchema` 和 `OpenMz.SceneCore.material2DSchema` 是可复用的 TypeBox schema；`SceneNodeData` 与 `Material2D` 从它们推导。`Material2D` 是纯数据协议：`textures` 保存贴图路径，`model` 和 `params` 可省略。不需要注册材质模型即可往返保存；节点类型则必须注册。未声明的 `props` 和无法表示为 JSON 的导出值会报错。

## 扩展已注册的节点

节点插件先注册类型，扩展插件再调用 `$gameScene.extendNode(type, extension)`。下面的扩展针对上例的 `Surface`，不创建子类，也不要求节点插件依赖扩展插件：

```js
const litViews = new Map();
$gameScene.extendNode('Surface', {
  members: {
    get normalMap() {
      return this.material.textures.normal ?? '';
    },
    set normalMap(path) {
      this.material.textures.normal = path;
    },
    clearNormalMap() {
      delete this.material.textures.normal;
    },
  },
  views: {
    'openmz-scene-map/2d'(node, view) {
      litViews.set(view, node);
      return () => litViews.delete(view);
    },
  },
});

surface.normalMap = 'res://img/trees/oak.normal.png';
```

1. **类型扩展**：`members` 接受 getter/setter 和方法。它们装在目标原型上，已有实例、新实例和子类都能使用；不会加入 `exports`。上例仍只保存 `material.textures.normal` 一份数据。不要用原型保存实例状态。
2. **命名冲突**：扩展基类或子类时，不允许与目标原型成员（含继承成员）、已注册子类的原型成员、目标及已注册子类的静态 `exports` 字段或 `Node` 的保留成员冲突；后调用 `register()` 的节点类型同样会校验其 `exports` 及原型成员不与已安装的祖先扩展或 `Node` 保留成员冲突。注册时不执行 getter，也不构造探测实例；宿主未导出的实例自有字段会按 JavaScript 规则遮蔽同名原型成员。
3. **多通道视图绑定**：视图绑定按非空字符串通道名（如 `'openmz-scene-map/2d'`、`'openmz-debug/bounds'`）精确隔离。创建视图的插件调用 `const unbind = $gameScene.bindNodeView(node, channel, view)`，在销毁该视图前调用 `unbind()`。每次绑定只触发对应通道的钩子，先调用基类钩子，再调用子类钩子；同一类型按注册顺序绑定，逆序清理。重建视图只需重新绑定，不必再次注册扩展。

视图创建者也可以先调用 `const bind = OpenMz.SceneCore.resolveNodeView(node, channel)`。有匹配的钩子时，返回的 `bind(view)` 接受该通道的视图对象，并返回本次绑定的清理函数；没有匹配时返回 `undefined`，可以跳过视图分配。解析只读取当前原型链上的钩子。

`members` 和 `views` 都是可选项。核心不创建视图，也不会在节点进出树时隐式调用视图钩子。TypeScript 插件可通过增强 `SceneViewMap` 为通道声明视图类型，或用 `extendNode<Surface, { 'custom/view': ViewType }>()` 标注成员中的 `this` 及通道视图参数。

### 让 TypeScript 识别扩展成员与视图通道

宿主只需从模块具名导出 [`Surface`](./tests/fixtures/surface.ts)，不用预先声明 `normalMap`。[`lighting.ts`](./tests/fixtures/lighting.ts) 用 `satisfies ThisType<{ material: Material2D }>` 描述实现所需的 `this`，再将推导出的成员合并到宿主；同时可通过增强 `SceneViewMap` 让 `views` 与 `bindNodeView()` 自动推导通道对应的视图类型。这里不依赖增强后的 `Surface`，避免循环推导：

```ts
declare module './node-extension' {
  interface SceneViewMap {
    'lighting/2d': LitSpriteView;
  }
}

type LightingMembers = typeof members;

declare module './surface' {
  interface Surface extends LightingMembers {}
}
```

`declare module` 指向声明对应类型或接口的模块。消费方的 TypeScript 工程纳入 Lighting 的类型后，原有和新建的 `Surface` 都有补全，`bindNodeView(surface, 'lighting/2d', view)` 也会校验 `view` 类型；这不会安装运行时成员，游戏里仍需按顺序加载插件并执行 `extendNode()`。

## 生命周期

1. 离线组树只改变父子关系。激活后父节点先进入、子节点先就绪；退出时子节点先退出。重新激活会再次进入，但每个节点的 `onReady` 只调用一次。
2. `childAdded` 和 `childRemoved` 报告结构变化，不代表节点已激活。先通知订阅者，再按回调结束后的挂载位置处理生命周期。用 `connect(listener)` 订阅，调用其返回值取消订阅。
3. `parent` 和 `children` 只读；保留的 `children` 引用会随增删更新。通过 `addChild`、`addSibling`、`removeChild` 修改结构；将活动根作为子节点挂载前，先调用 `deactivateTree()`。
