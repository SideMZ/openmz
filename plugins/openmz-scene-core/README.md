# OpenMzSceneCore

在插件管理器中，将 `OpenMzSceneCore` 排在依赖它的插件之前。依赖插件通过 `OpenMz.SceneCore.Node` 定义节点，由场景显式启停根节点：

```js
class ActorNode extends OpenMz.SceneCore.Node {
  static type = 'actor';
  type = ActorNode.type;
}

$gameScene.register(ActorNode);
const root = new ActorNode('root');
root.addChild(new ActorNode('player'));
root.activateTree();
// When the owning scene ends:
root.deactivateTree();
```

1. 离线组树只改变父子关系。激活后父节点先进入、子节点先就绪；退出时子节点先退出。重新激活会再次进入，但每个节点的 `onReady` 只调用一次。
2. `childAdded` 和 `childRemoved` 报告结构变化，不代表节点已激活。先通知订阅者，再按回调结束后的挂载位置处理生命周期。用 `connect(listener)` 订阅，调用其返回值取消订阅。
3. `parent` 和 `children` 只读；保留的 `children` 引用会随增删更新。通过 `addChild`、`addSibling`、`removeChild` 修改结构；将活动根作为子节点挂载前，先调用 `deactivateTree()`。
