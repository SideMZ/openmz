# OpenMzSceneCore

[← 返回插件目录](../README.md) · **简体中文** | [English](./README_en.md)

`OpenMzScene*` 系列插件的基础核心，提供与具体游戏场景解耦的节点树、TypeBox 属性 schema、Prefab 序列化、`res://` 资源加载层以及多通道视图扩展机制。

在插件管理器中，将 `OpenMzSceneCore` 排在所有依赖它的插件之前。通过 `OpenMz.SceneCore` 定义节点（内置 `Node`、`Node2D`、`Sprite2D`），通过 `$gameScene` 注册类型、导入导出场景数据和绑定视图通道；全局 `ResourceManager` 负责解析和加载 `res://` 资源。

## 离线场景树

`Node` 和 `Node2D` 已内置注册。同级节点的 `id` 必须唯一且非空（不含 `/`、`.`、`..`），支持通过 `getNode('group/oak')` 按相对路径查询。视图消费方（如地图渲染器或碰撞世界）可使用 `SceneTree2D` 订阅子树结构与属性变更，按脏区间增量同步世界变换与排序信息。

`Node2D` 在父节点的坐标系内先缩放（`scaleX/scaleY`，默认均为 `1`）、再旋转（`rotation`，弧度，默认 `0`）、最后平移（`x/y`，以像素为单位，支持小数）。`Sprite2D` 继承这些属性。子节点继承所有空间祖先的变换，跳过纯逻辑分组 `Node`。

`localTransform` 和 `worldTransform` 是二维仿射矩阵 `{ a, b, c, d, tx, ty }`。局部点 `(x, y)` 经矩阵映射为 `(a*x + c*y + tx, b*x + d*y + ty)`。`worldX/worldY` 是节点原点在整棵树中的坐标。场景序列化和世界变换都保留小数坐标，需要像素对齐时由渲染视图在绘制时处理。`SceneTree2D.sync(branch)` 只绑定该分支，回调中的 `worldTransform` 和 `worldX/worldY` 仍使用整棵树的世界空间。

回调中的矩阵是只读视图，后续同步会更新它。需要保留某一帧的矩阵时，复制 `{ ...data.worldTransform }`。`treeOrder` 是观察分支内的遍历序号。

用 `node.toGlobal(point)` 将局部点映射到世界，用 `branch.toLocal(point)` 将世界点映射到指定分支。节点或任一空间祖先的缩放轴为零时，`toLocal()` 抛出 `RangeError`。

`visible` 控制可见性。`renderLayer`（`'inherit' | 'below' | 'same' | 'above'`，默认 `'inherit'`，根回退 `'same'`）、`zIndex`（`-4096..4096`，默认 `0`）、`zAsRelative`（默认 `true`）与 `ySort`（默认 `false`）控制渲染层级与 Y 轴排序。对应的 `worldVisible/worldRenderLayer/worldZIndex/worldYSort` 包含空间祖先的影响。

```js
const root = $gameScene.instantiate({
  type: 'Node2D',
  id: 'tree',
  props: { x: 137, y: 92, visible: true },
  children: [{ type: 'Node2D', id: 'sign', props: { x: -4, y: 2, visible: true }, children: [] }],
});
const sign = root.getNode('sign');
root.x += 10;
root.visible = false;
// sign.x === -4; sign.worldX === 143; sign.worldY === 94; sign.worldVisible === false.
const json = JSON.stringify($gameScene.serialize(root));
const restored = $gameScene.instantiate(JSON.parse(json));
restored.activateTree();
restored.deactivateTree();
```

`instantiate()` 接受解析后的 JSON 数据，不读取文件、不加载贴图、不激活根节点。`serialize()` 默认返回完全展开的独立数据对象（适合存档），仅保存 `type`、`id`、导出属性 `props` 和有序 `children`；在实例化时传入 `{ trackInstance: true }` 后，调用 `serialize(node, { preserveInstances: true })` 可保留 Prefab 引用与差异覆盖（适合编辑器回写；默认 `trackInstance: false` 跳过 diff 快照构建，仅轻量保留来源 URI 供 `getInstanceScene()` 查询）。缺省属性使用构造器默认值，导出时会包含其当前值。

## 可复用场景（Prefab）

任何合法的 `SceneNodeData` JSON 都可以作为 Prefab 被其他场景通过 `scene` 字段引用，支持根节点 `props` 覆盖、按相对路径的 `overrides` 子节点属性覆盖、以及额外挂载的 `children`：

```js
// 异步加载并预加载所有嵌套引用的 Prefab（带循环引用检测）
const oakPrefab = await $gameScene.loadScene('res://data/prefabs/oak.json');

// 同步实例化，可直接覆盖根节点属性、子节点属性或附加额外子节点；
// 如需后续使用 serialize(..., { preserveInstances: true }) 输出差量，传入 trackInstance: true
const oak = oakPrefab.instantiate('oak_01', {
  props: { x: 144, y: 96 },
  overrides: { collider: { disabled: true } },
  trackInstance: true,
});

// 默认 serialize() 输出全展开树（用于游戏存档）；preserveInstances 保留引用与 diff（需 trackInstance: true）
const expanded = $gameScene.serialize(oak);
const preserved = $gameScene.serialize(oak, { preserveInstances: true });

// 也可手动注册内存模板、查询实例来源或解包为普通节点
$gameScene.registerScene('res://data/prefabs/custom.json', templateData);
$gameScene.getInstanceScene(oak); // 'res://data/prefabs/oak.json'
$gameScene.detachInstance(oak);
```

每个 `Game_SceneCore` 都有自己的 Prefab 和脚本。游戏和编辑器可以为同一 URI 或脚本名注册不同的定义。`$gameScene.unloadScene(uri)` 和 `$gameScene.unloadScript(source)` 移除本实例里的指定定义。`clearScenes()` 和 `clearScripts()` 分别清空本实例的模板和脚本。

`PackedScene` 按 URI 从创建它的场景实例读取当前模板。同一 URI 重新注册或重新加载后，已有句柄的 `data` 和 `instantiate()` 都会使用新模板。解包嵌套实例后，编辑器回写会展开受影响的祖先，并保留其他子实例的来源。

节点或脚本使用自定义 `normalize` 时，序列化器用 `normalized: true` 标记已经处理的属性。读档时仍会校验这些值。手写场景里的原始值和运行时赋值照常执行 `normalize`。

## `res://` 资源路径与统一加载层

插件参数 `resourceDir` 指定 `res://` 的基准目录，默认是工程根目录。运行时可读写 `ResourceManager.resourceDir`。所有 `load` 方法都返回 Promise。

- `ResourceManager.normalizeDir(dir)` 规范化基准目录。`ResourceManager.resolve(uri)` 按当前基准目录解析路径，拒绝 `..` 路径穿越。传入第二个参数可为本次解析指定目录。
- `loadText(path)`、`loadBinary(path)`、`loadJson(path)` 和 `loadOptionalJson(path)` 接受 `res://` 或工程 URL，同一文件的并发与后续读取共享原始内容。每次读取 JSON 或二进制数据都会得到独立的对象或缓冲区。传入 `{ reload: true }` 可重新读取文件。
- 插件启用后，MZ 的数据库、地图、加密图片和本地音频读取也使用这份文件缓存。引擎回调保留原有参数、HTTP 状态和响应正文。
- `ResourceManager.loadJson(uri)` 读取并解析 JSON。资源缺失时抛出 `ResourceNotFoundError`，可用 `ResourceManager.isNotFoundError(error)` 判断。`ResourceManager.loadOptionalJson(uri)` 在资源缺失时返回 `undefined`，其他错误（如 JSON 语法错误）仍会抛出。
- `ResourceManager.loadModule(uri)` 导入 ES 模块。`$gameScene.loadScript(uri)` 校验并缓存模块导出的节点脚本。
- `ResourceManager.loadTexture(uri)` 通过 `ImageManager.loadBitmapFromUrl()` 复用 MZ 的 Bitmap，并使用同一个图片源创建 `PIXI.Texture`。`loadAtlas(uri)` 读取图集 JSON，通过同一路径加载图片，再创建 `PIXI.Spritesheet`。图片解密由 MZ 处理，路径仍写 `.png`；不使用 `PIXI.Assets`。图集按 MZ 像素坐标解析，`meta.scale` 不会改变共享图片源的分辨率。
- 图片加载失败时显示 MZ 的重试界面，原 Promise 在重试成功后继续完成。换地图清理 Bitmap 后，相关纹理和图集缓存自动失效；系统图片仍遵循 MZ 的常驻规则。
- `ResourceManager.unload(uri)` 清除该文件的原始内容、模块、派生纹理和图集，并使各场景实例从该 URI 加载的模板和脚本失效。省略 URI 或调用 `clear()` 会清空全部资源缓存，并使各实例从文件加载的模板和脚本失效。切换 `resourceDir` 时会执行同样的清理。手工注册的定义一直保留到所属实例显式移除。
- `ImageManager` 持有共享 Bitmap。释放派生纹理或图集前应先移除使用它们的视图。取消正在加载的纹理或图集时，Promise 以 `AbortError` 拒绝。

读取优先使用 `fetch()`。本地宿主拒绝 `file:` 请求时，资源管理器会用 XHR 读取同一文件。HTTP 404 或本地读取失败时，`loadOptionalJson()` 返回 `undefined`。

## 自定义节点和材质数据

使用 `Node.make` 与 `Prop` 声明节点类型和可序列化字段的 TypeBox schema。`extends` 指定基类，默认为 `Node`。`Node.make` 会自动合并基类 `exports`、按默认值深拷贝初始化实例、在原型上生成带校验和 `propertyChanged` 通知的 getter/setter，并为 TypeScript 自动推导出完整的实例属性类型。

```js
const { Node, Node2D, Prop, material2DSchema } = OpenMz.SceneCore;

class Surface extends Node.make({
  type: 'Surface',
  extends: Node2D,
  exports: {
    material: Prop.meta(material2DSchema, { default: { textures: {} }, group: 'Rendering' }),
  },
}) {}

$gameScene.register(Surface);
const surface = new Surface('oak');
surface.material = {
  model: 'openmz-lighting/lit',
  textures: { baseColor: 'res://img/trees/oak.png', normal: 'res://img/trees/oak.normal.png' },
  params: { normalStrength: 0.8 },
};
const data = $gameScene.serialize(surface);
```

`Prop` 提供常用字段原语（`int`、`number`、`bool`、`string`、`resource`、`angle`、`color`、`enum`、`nullable`、`array`、`object`）和通用包装器 `Prop.meta(schema, opts)`，底层均返回标准 TypeBox schema，并支持通过 `'x-editor'` 附加编辑器元信息（可用 `getEditorMeta(schema)` 读取，或用 `$gameScene.getNodeSchema(type)` 获取完整节点对象 schema）。`OpenMz.SceneCore.sceneNodeDataSchema` 和 `OpenMz.SceneCore.material2DSchema` 是可复用的 TypeBox schema；`SceneNodeData` 与 `Material2D` 从它们推导。未声明的 `props`、不满足 schema 约束的值以及无法表示为 JSON 的导出值都会报错。

## 扩展已注册的节点

对 `Node.make` 导出的可变对象或数组，可以直接修改或删除嵌套字段。每次修改会校验整个属性，成功且值有变化时发出一次顶层 `propertyChanged`。例如修改 `material.textures.normal` 会通知订阅 `material` 的视图。数组的 `splice()` 等方法按最终结果校验。嵌套编辑使用规范化后的运行时值，整体赋值会执行该属性的 `normalize`。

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
2. **命名冲突**：扩展基类或子类时，不允许与目标原型成员（含继承成员）、已注册子类的原型成员、目标及已注册子类的静态 `exports` 字段或 `Node` 的保留成员冲突；后调用 `register()` 的节点类型同样会校验其 `exports` 及原型成员不与已安装的祖先扩展或 `Node` 保留成员冲突。
3. **多通道视图绑定（实例级隔离）**：视图钩子按 `Game_SceneCore` 实例和通道名精确隔离。创建视图的插件调用 `const bind = $gameScene.resolveNodeView(node, channel)` 先探知是否有匹配钩子，再按需分配视图并调用 `const unbind = bind(view)`（或直接调用 `$gameScene.bindNodeView(node, channel, view)`）。每次绑定先调用基类钩子、再调用子类钩子；同一类型按注册顺序绑定，逆序清理。

### 让 TypeScript 识别扩展成员与视图通道

宿主只需从模块具名导出 [`Surface`](./tests/fixtures/surface.ts)，不用预先声明 `normalMap`。[`lighting.ts`](./tests/fixtures/lighting.ts) 用 `satisfies ThisType<{ material: Material2D }>` 描述实现所需的 `this`，再将推导出的成员合并到宿主；同时可通过增强 `@openmz/plugin-scene-core` 的 `SceneViewMap` 让 `views` 与 `bindNodeView()` 自动推导通道对应的视图类型：

```ts
declare module '@openmz/plugin-scene-core' {
  interface SceneViewMap {
    'lighting/2d': LitSpriteView;
  }
}

type LightingMembers = typeof members;

declare module './surface' {
  interface Surface extends LightingMembers {}
}
```

## 信号、动作与可序列化连线（Godot 风格）

- **声明元信息**：`Node.make` 支持 `signals` 与 `actions` 字段，与 `exports` 一样自动沿继承链合并。`Node` 内置 `childAdded` / `childRemoved` / `propertyChanged` / `connectionsChanged` / `scriptChanged` 信号和 `setProp` / `toggleProp` / `removeSelf` 动作，`Node2D` 额外提供 `show` / `hide` / `toggleVisible` 动作。可通过 `getSignalDefs()` / `getActionDefs()` 查询节点当前合并后的信号与动作元信息。
- **节点级信号 API 与动态用户信号**：支持强类型的 `node.connect(signal, listener, { oneShot, deferred })`、`node.disconnect(...)`、`node.emitSignal(signal, ...args)` 与 `await node.waitFor(signal)`；延迟派发可通过 `flushDeferredSignals()` 同步刷新。运行时可通过 `node.addUserSignal(name, def)` / `node.removeUserSignal(name)` 动态增删实例级用户信号，并通过 `connectDynamic` / `disconnectDynamic` / `emitDynamic` / `waitForDynamic` / `getDynamicSignal` 按名称访问用户信号或脚本信号。
- **声明式连线与存档持久化**：在节点上调用 `owner.connectAction({ from, signal, to, action, args, oneShot, deferred }, { persistent? })` 或直接在场景 JSON 的 `connections` 字段中声明，按相对路径（`getNode`）绑定节点；支持 `replaceConnection` 原子替换、`disconnectAction` / `clearConnections` 断开，以及 `getIncomingConnections()` / `getOutgoingConnections()` 双向查询。类型和脚本声明的信号默认随 `serialize()` 保存。`addUserSignal()` 创建的信号只支持运行期连线，显式传入 `persistent: true` 会在建连时抛错。其他信号也可传入 `persistent: false` 以创建临时连线。`oneShot` 触发、脚本卸载或节点移出导致路径失效时会自动清理相关连线，同时保留整棵迁移子树内部的自洽连线。

## 节点挂载脚本（`script: { source, props? }`）

节点支持通过 `script: { source, props? }` 挂载自定义业务逻辑，将信号与动作能力开放给插件用户：

- **两种来源**：
  - 插件注册名：`$gameScene.registerScript('secretDoor', defineScript({ ... }))`，JSON 写 `{ "source": "secretDoor", "props": { "opened": false } }`。
  - `res://` ESM 模块：JSON 写 `{ "source": "res://scripts/secret-door.js", "props": { ... } }`，在 `loadScene()` / `preloadSceneRefs()` 与地图加载/读档阶段自动通过原生 `import()` 预加载（兼容 NW.js `chrome-extension://` 同源相对导入）。
- **脚本结构**：`defineScript({ target?, props?, signals?, setup?(ctx), onEnterTree?(ctx), onReady?(ctx), onExitTree?(ctx), actions? })`。
  - `props` 复用 `Prop` / TypeBox schema，自动校验并随场景和存档持久化；
  - 读档时先恢复子节点，再运行 `setup(ctx)` 重建每实例的 `ctx.state`。脚本创建持久子节点时按 ID 复用已有节点，例如 `ctx.getNode('label') ?? ctx.node.addChild(new Node2D('label'))`，以保留存档中的属性。
  - `ctx.connect(...)` 建立的监听在 `detachScript()` 时自动清理；
  - 脚本声明的 `signals` / `actions` 直接接入 `connections` 查找链。

## 生命周期

1. 离线组树只改变父子关系。激活后父节点先进入、子节点先就绪；退出时子节点先退出。重新激活会再次进入，但每个节点的 `onReady` 只调用一次。
2. `childAdded` 和 `childRemoved` 报告结构变化，不代表节点已激活。先通知订阅者，再按回调结束后的挂载位置处理生命周期。用 `connect(listener)` 订阅，调用其返回值取消订阅。
3. `parent` 和 `children` 只读；保留的 `children` 引用会随增删更新。通过 `addChild`、`addSibling`、`removeChild` 修改结构；将活动根作为子节点挂载前，先调用 `deactivateTree()`。
