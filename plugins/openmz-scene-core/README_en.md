# OpenMzSceneCore

[← Back to Plugins](../README_en.md) · [简体中文](./README.md) | **English**

The foundational kernel of the `OpenMzScene*` plugin series. It provides a scene-agnostic node tree, TypeBox property schemas, Prefab serialization, a unified `res://` resource loading layer, and multi-channel view extensions.

Place `OpenMzSceneCore` above all plugins that depend on it in the Plugin Manager. Define node classes via `OpenMz.SceneCore` (with built-in `Node`, `Node2D`, and `Sprite2D`), register types, serialize/instantiate scene data, and bind view channels via `$gameScene`, and resolve/load `res://` assets via the global `ResourceManager`.

## Offline Scene Tree

`Node` and `Node2D` are registered out of the box. Sibling node `id` values must be unique and non-empty (without `/`, `.`, or `..`), enabling relative path lookups via `getNode('group/oak')`. View consumers (such as map renderers or collision worlds) can use `SceneTree2D` to subscribe to structural and property changes and incrementally sync world transforms and ordering metadata across dirty subtrees.

`Node2D` maps local points into the parent's coordinate space by applying scale (`scaleX/scaleY`, both default to `1`), rotation (`rotation` in radians, default `0`), then translation (`x/y` in pixels, including fractional values). `Sprite2D` inherits these properties. Children inherit transforms from all spatial ancestors across logical `Node` groups.

`localTransform` and `worldTransform` are 2D affine matrices with fields `{ a, b, c, d, tx, ty }`. Each matrix maps a point `(x, y)` to `(a*x + c*y + tx, b*x + d*y + ty)`. `worldX/worldY` locate the node's origin in the full tree. Scene serialization and world transforms preserve fractional coordinates. Render views can snap to pixels when drawing. `SceneTree2D.sync(branch)` binds views within that branch. Its callbacks receive `worldTransform` and `worldX/worldY` in the same world space as the full tree.

The callback matrix is a read-only view updated by subsequent syncs. Copy `{ ...data.worldTransform }` to retain a frame's matrix. `treeOrder` is the traversal index within the observed branch.

Use `node.toGlobal(point)` to map a local point into the world and `branch.toLocal(point)` to map a world point into a chosen branch. `toLocal()` throws a `RangeError` if either scale axis is zero on the node or any spatial ancestor.

`visible` controls visibility. `renderLayer` (`'inherit' | 'below' | 'same' | 'above'`, default `'inherit'`, falling back to `'same'` at the root), `zIndex` (`-4096..4096`, default `0`), `zAsRelative` (default `true`), and `ySort` (default `false`) control render layering and Y-axis sorting. The corresponding `worldVisible/worldRenderLayer/worldZIndex/worldYSort` values include the effects of spatial ancestors.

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

`instantiate()` takes parsed JSON data without reading files, loading textures, or activating the root node. By default, `serialize()` returns a fully expanded standalone data object (ideal for save files) containing only `type`, `id`, exported `props`, and ordered `children`. Pass `{ trackInstance: true }` during instantiation to record descendant diff baselines so `serialize(node, { preserveInstances: true })` preserves Prefab references and property overrides (ideal for editor round-trips); by default (`trackInstance: false`), diff snapshots are skipped while the lightweight scene URI is still kept for `getInstanceScene()`. Omitted properties use constructor defaults and are included with their current values on export.

## Reusable Scenes (Prefabs)

Any valid `SceneNodeData` JSON can be referenced as a Prefab by another scene via the `scene` field, supporting root `props` overrides, relative-path child `overrides`, and extra attached `children`:

```js
// Asynchronously load and preload all nested Prefab references (with cycle detection)
const oakPrefab = await $gameScene.loadScene('res://data/prefabs/oak.json');

// Synchronously instantiate with optional root props, child overrides, or extra children;
// pass trackInstance: true if you plan to call serialize(..., { preserveInstances: true })
const oak = oakPrefab.instantiate('oak_01', {
  props: { x: 144, y: 96 },
  overrides: { collider: { disabled: true } },
  trackInstance: true,
});

// serialize() outputs an expanded tree by default (for saves); preserveInstances keeps refs & diffs (requires trackInstance: true)
const expanded = $gameScene.serialize(oak);
const preserved = $gameScene.serialize(oak, { preserveInstances: true });

// Register in-memory templates, inspect instance source, or detach into plain nodes
$gameScene.registerScene('res://data/prefabs/custom.json', templateData);
$gameScene.getInstanceScene(oak); // 'res://data/prefabs/oak.json'
$gameScene.detachInstance(oak);
```

Each `Game_SceneCore` owns its Prefabs and scripts. The game and an editor preview can register different definitions under the same URI or script name. `$gameScene.unloadScene(uri)` and `$gameScene.unloadScript(source)` remove individual definitions from that instance. `clearScenes()` and `clearScripts()` clear its templates and scripts respectively.

A `PackedScene` reads the current template for its URI from the scene core that created it. Reloading or registering the URI updates both `data` and `instantiate()` on existing handles. Unpacking a nested instance expands the affected ancestors on editor writeback and preserves references to other child instances.

When node or script properties use a custom `normalize`, the serializer marks processed values with `normalized: true`. Restoring these values still validates them. Authored scene inputs and whole-property assignments run `normalize` as usual.

Mutable objects and arrays exported by `Node.make` support nested assignment and deletion. Each edit validates the entire property and emits one top-level `propertyChanged` when the value changes. Editing `material.textures.normal` therefore updates views subscribed to `material`. Array methods such as `splice()` validate their final result. Nested edits operate on normalized runtime values.

## `res://` Resource Paths & Unified Loading

The `resourceDir` plugin parameter sets the base directory for `res://` URIs (defaulting to the project root) and can be read or updated at runtime via `ResourceManager.resourceDir`. All `load*` methods return Promises.

- `ResourceManager.normalizeDir(dir)` normalizes a base directory. `ResourceManager.resolve(uri)` resolves a URI against the current base directory and rejects `..` path traversal (pass a second argument to override the base directory for that call).
- `loadText(path)`, `loadBinary(path)`, `loadJson(path)`, and `loadOptionalJson(path)` accept a `res://` URI or a project URL. Concurrent and subsequent reads share the file contents. Each JSON or binary read returns a separate object or buffer. Pass `{ reload: true }` to read the file again.
- MZ database, map, encrypted image, and local audio loaders use the same file cache when the plugin is active. Engine callbacks receive their original arguments, HTTP status, and payload.
- `ResourceManager.loadJson(uri)` reads and parses JSON, throwing `ResourceNotFoundError` when missing (checkable via `ResourceManager.isNotFoundError(error)`). `ResourceManager.loadOptionalJson(uri)` returns `undefined` when missing while still throwing on other errors such as malformed JSON.
- `ResourceManager.loadModule(uri)` imports an ES module. `$gameScene.loadScript(uri)` validates and caches its exported node script.
- `ResourceManager.loadTexture(uri)` reuses the Bitmap from `ImageManager.loadBitmapFromUrl()` and creates a `PIXI.Texture` sharing its image source. `loadAtlas(uri)` reads the atlas JSON, loads its image through the same path, and creates a `PIXI.Spritesheet`. MZ handles image decryption; keep using `.png` paths. Neither method uses `PIXI.Assets`. Atlas frames use MZ pixel coordinates; `meta.scale` does not change the shared image source’s resolution.
- Image failures show the MZ retry screen; the original Promise completes after a successful retry. Clearing bitmaps on map transfer invalidates their derived textures and atlases. System images retain MZ’s persistent cache behavior.
- `ResourceManager.unload(uri)` evicts the file contents, module, derived texture, and atlas and invalidates file-backed templates and scripts loaded from that URI in every scene core. Omitting the URI or calling `clear()` clears all resource caches and invalidates every core’s file-backed templates and scripts. Changing `resourceDir` performs the same cleanup. Manual registrations last until their owning core removes them.
- `ImageManager` owns the shared bitmaps. Remove views using derived textures and atlases before releasing them. Cancelled texture and atlas requests reject with `AbortError`.

The manager uses `fetch()` and falls back to XHR if the local host rejects a `file:` fetch. An HTTP 404 or failed local read makes `loadOptionalJson()` return `undefined`.

## Custom Nodes & Material Data

Use `Node.make` and `Prop` to declare node types and TypeBox schemas for serializable properties. `extends` specifies the base class (defaulting to `Node`). `Node.make` automatically merges base `exports`, initializes instances by deep-cloning defaults, installs validated getters/setters on the prototype that emit `propertyChanged`, and infers full TypeScript instance property types.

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

`Prop` provides common primitives (`int`, `number`, `bool`, `string`, `resource`, `angle`, `color`, `enum`, `nullable`, `array`, `object`) and the generic wrapper `Prop.meta(schema, opts)`. All return standard TypeBox schemas and support `'x-editor'` metadata (read via `getEditorMeta(schema)` or inspect a node's full object schema via `$gameScene.getNodeSchema(type)`). `OpenMz.SceneCore.sceneNodeDataSchema` and `OpenMz.SceneCore.material2DSchema` are reusable TypeBox schemas from which `SceneNodeData` and `Material2D` are derived. Undeclared `props`, schema violations, and non-JSON-serializable values all throw errors.

## Extending Registered Nodes

Node plugins register types first, and extension plugins call `$gameScene.extendNode(type, extension)` without subclassing or introducing a dependency from the node plugin to the extension plugin:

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

1. **Prototype Members**: `members` accepts getters/setters and methods installed on the target prototype, immediately available to existing instances, new instances, and subclasses without being added to `exports`. In the example above, only `material.textures.normal` is serialized. Never store per-instance state on the prototype.
2. **Conflict Checks**: Extending a base or derived type forbids collisions with target prototype members (including inherited ones), registered subclass prototype members, static `exports` on the target or registered subclasses, or reserved `Node` members. Types registered later via `register()` are checked against already-installed ancestor extensions and reserved `Node` members as well.
3. **Multi-Channel View Binding (Instance-Isolated)**: View hooks are isolated per `Game_SceneCore` instance and channel name. View creators call `const bind = $gameScene.resolveNodeView(node, channel)` to check for matching hooks before allocating a view, then call `const unbind = bind(view)` (or call `$gameScene.bindNodeView(node, channel, view)` directly). Base hooks run before subclass hooks; hooks on the same type bind in registration order and clean up in reverse order.

### TypeScript Augmentation for Extensions & View Channels

The host module only needs a named export of [`Surface`](./tests/fixtures/surface.ts) without pre-declaring `normalMap`. [`lighting.ts`](./tests/fixtures/lighting.ts) uses `satisfies ThisType<{ material: Material2D }>` to type the implementation's `this` and merges the inferred members into the host, while augmenting `SceneViewMap` in `@openmz/plugin-scene-core` so `views` and `bindNodeView()` infer the view type automatically:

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

## Signals, Actions & Serializable Connections (Godot-style)

- **Declarative Metadata**: `Node.make` supports `signals` and `actions` fields that merge down the inheritance chain just like `exports`. `Node` provides built-in `childAdded` / `childRemoved` / `propertyChanged` / `connectionsChanged` / `scriptChanged` signals and `setProp` / `toggleProp` / `removeSelf` actions, while `Node2D` adds `show` / `hide` / `toggleVisible`. Call `getSignalDefs()` / `getActionDefs()` to introspect all merged signal and action metadata on a node.
- **Node Signal API & Dynamic User Signals**: Supports strongly typed `node.connect(signal, listener, { oneShot, deferred })`, `node.disconnect(...)`, `node.emitSignal(signal, ...args)`, and `await node.waitFor(signal)`; deferred deliveries can be flushed synchronously via `flushDeferredSignals()`. At runtime, use `node.addUserSignal(name, def)` / `node.removeUserSignal(name)` to add or remove per-instance user signals, and use `connectDynamic` / `disconnectDynamic` / `emitDynamic` / `waitForDynamic` / `getDynamicSignal` to work with user or script signals by name.
- **Declarative Connections & Save Persistence**: Call `owner.connectAction({ from, signal, to, action, args, oneShot, deferred }, { persistent? })` or declare a `connections` array directly in scene JSON to wire nodes by relative path (`getNode`). Supports atomic updates via `replaceConnection`, disconnection via `disconnectAction` / `clearConnections`, and bidirectional inspection via `getIncomingConnections()` / `getOutgoingConnections()`. Connections to type- and script-declared signals are persistent by default. Signals created by `addUserSignal()` only support runtime connections. Passing `{ persistent: true }` for one throws at connection time. Pass `{ persistent: false }` to make other connections temporary. Connections are automatically cleaned up when `oneShot` fires, when a script is detached/replaced, or when `removeChild` breaks a cross-tree path—while intact connections inside a detached subtree are preserved for reparenting.

## Attached Node Scripts (`script: { source, props? }`)

Nodes support attaching custom behavior via `script: { source, props? }`, exposing signals and actions to plugin users:

- **Two Sources**:
  - Registered script names: `$gameScene.registerScript('secretDoor', defineScript({ ... }))`, referenced in JSON as `{ "source": "secretDoor", "props": { "opened": false } }`.
  - `res://` ESM modules: referenced in JSON as `{ "source": "res://scripts/secret-door.js", "props": { ... } }`, automatically preloaded via native `import()` during `loadScene()` / `preloadSceneRefs()` and map load/save restoration (compatible with NW.js `chrome-extension://` same-origin relative imports).
- **Script Definition**: `defineScript({ target?, props?, signals?, setup?(ctx), onEnterTree?(ctx), onReady?(ctx), onUpdate?(ctx, dt), onExitTree?(ctx), actions? })`.
  - `props` reuse `Prop` / TypeBox schemas, validating values automatically and persisting with scenes and save files;
  - Loading a save restores children before running `setup(ctx)` to rebuild each instance’s `ctx.state`. Reuse persistent children by ID to retain their saved properties, for example `ctx.getNode('label') ?? ctx.node.addChild(new Node2D('label'))`.
  - Subscriptions created via `ctx.connect(...)` are automatically cleaned up on `detachScript()`;
  - Script-declared `signals` and `actions` plug directly into the `connections` lookup chain.

## Lifecycle

1. Offline tree edits only change parent-child links. On activation, parents enter before children and children become ready before parents; on deactivation, children exit before parents. Re-activating re-enters nodes, while `onReady` runs at most once per node.
2. `childAdded` and `childRemoved` report structural changes regardless of activation state. Subscribers run first, and lifecycle transitions follow based on the final attachment state after callbacks finish. Subscribe with `connect(listener)` and call its returned disposer to unsubscribe.
3. `parent` and `children` are read-only; retained `children` references update in place on mutations. Modify structure through `addChild`, `addSibling`, and `removeChild`; call `deactivateTree()` before reparenting an active root as a child.
