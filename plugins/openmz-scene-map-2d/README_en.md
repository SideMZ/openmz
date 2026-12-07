# OpenMzSceneMap2D

[← Back to Plugins](../README_en.md) · [简体中文](./README.md) | **English**

The 2D map runtime of the `OpenMzScene*` plugin series. It integrates `OpenMzSceneCore` 2D node trees into vanilla `Scene_Map` with map-note scene binding, map-switch lifecycle management, MZ save persistence, foot-based Y-axis Tilemap sorting, a shared quantized map camera, an ordered overlay layer host, two-tier 2D collision nodes and tile rules (collisions + tile ySort), spatial hashing and raycasting, and optional 8-direction pixel movement and triggers.

Enable `OpenMzSceneCore` first, then `OpenMzSceneMap2D`, followed by any custom node plugins and the optional `OpenMzSceneDebug`. `Sprite2D` and its map renderer view are built in out of the box.

## Scene Binding, Lifecycle & Save Persistence

- **Map Note Binding**: Add `<scene:res://...>` to a map's Note box (for example `<scene:res://data/scenes/Map001.json>`) to bind a static scene JSON. On first entry to that map, `$gameMapScenes` loads the JSON via `ResourceManager.loadJson(uri)` and instantiates the tree with `$gameScene.instantiate(data)`. Maps without a `<scene:...>` tag perform no load.
- **Lifecycle Management**: On map transfer, `Game_Map.setup` tells `$gameMapScenes` to deactivate the previous map root and activate the new map. On loading a save, `$gameMapScenes` restores all saved trees and activates the current map; if the save has no record for the current map, `Scene_Map.onMapLoaded` reads its `<scene:...>` note tag and loads it. `Scene_Map` mounts views onto its `Spriteset_Map`; entering menus or battles destroys only the views while the logical map tree stays active.
- **Fixed Logic Step Updates**: When `sceneActive` is true, `Game_Map.update(sceneActive)` calls `$gameMapScenes.update()` to drive node and script `onUpdate(dt)` hooks on a fixed 60Hz logic step in seconds (aligned with MZ's `SceneManager.determineRepeatNumber`). Adjust `$gameMapScenes.fixedDeltaTime` (default `1 / 60`) for custom logic tick rates, or `$gameMapScenes.timeScale` (default `1`; set `0` to pause scene tree updates, automatically reset to `1` on new game/save load) for slow motion or local pausing.
- **Save Persistence**: Hooks `DataManager.makeSaveContents` / `extractSaveContents` to automatically serialize and restore every loaded or modified map scene tree with MZ saves. New games and save loads create a fresh `Game_MapScenes` instance in `DataManager.createGameObjects`.

## Placing an Oak Tree on Map 1

Register an `Oak` node type and its map view in a node plugin, and place the tree image at `img/pictures/Oak.png`:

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

Save the following JSON to `data/scenes/Map001.json` and add `<scene:res://data/scenes/Map001.json>` to Map 1's Note box. Entering Map 1 displays the oak tree at map pixel coordinates `(168, 144)`:

```json
{
  "type": "Oak",
  "id": "oak",
  "props": { "x": 168, "y": 144 },
  "children": []
}
```

`MapRenderer` creates one sprite per `Node2D` that has an `openmz-scene-map/2d` view hook; subclasses inherit hooks and multiple extensions share the same sprite. The default anchor is `(0.5, 1)`, and sprites participate in `Tilemap` sorting using `worldRenderLayer` (`below` → `z=1`, `same` → `z=3`, `above` → `z=5`), `worldZIndex`, `ySort`, and tree order: children inside a `ySort` container depth-sort against characters and events by their foot `worldY`, while non-`ySort` subtrees preserve fixed tree order (or share an ancestor's sort Y as a group). Transform or ordering changes recompute only the affected subtree on the next update; camera-only movement reuses cached world coordinates to project screen positions.

## Querying Scenes in Event Scripts

`$gameMapScenes.currentRoot()` returns the active map's root node, and `$gameMapScenes.root(mapId)` looks up any map loaded or restored from a save during the current session (including maps you have already left). Both are synchronous, return `undefined` if not found, and never trigger loading or map switches.

In the example above, the oak is Map 1's root node. An event script on that map can hide it directly, and the change is persisted in MZ saves:

```js
const oak = $gameMapScenes.currentRoot();
if (oak?.id === 'oak') oak.visible = false;
```

## Shared Camera, Overlay Layer Host & Node Picking

`OpenMzSceneMap2D` exposes shared map infrastructure on `Spriteset_Map` for lighting, effects, debug, and custom extension plugins:

- **Shared Map Camera (`spriteset.mapCamera`)**: A read-only `MapCamera2D` snapshot synced once per frame before `MapRenderer.update()`. It quantizes `pixelX`/`pixelY` and `viewBounds` to match vanilla character pixel rounding so sprites and overlays stay pixel-locked without 1px jitter. Provides looping-map projection and frustum culling (`projectX`, `projectY`, `forEachProjectedBounds`, `forEachProjectedCircle`) plus inverse screen mapping (`screenToWorld`, `screenToTile`).
- **Ordered Overlay Layer Host (`spriteset.ensureMapLayer(id, order)` / `getMapLayer(id)`)**: Manages `zIndex`-sorted overlay containers mounted directly above `_tilemap`, with recommended `MAP_LAYER_ORDER` bands:
  - `BELOW_ATMOSPHERE` (`0`): Ground decals or map-surface effects
  - `ATMOSPHERE` (`100`): Lighting, fog, shadows, and ambient atmosphere passes
  - `EFFECTS` (`200`): Emissive effects and particles rendered above atmosphere
  - `PROMPT` (`300`): Built-in `promptLayer` (`PIXI.RenderLayer`) for interaction prompts and overhead world UI
  - `DEBUG` (`400`): Playtest debug overlays (used by `OpenMzSceneDebug`)
- **Sprite Lookup & Screen Picking**: `spriteset.getSceneNodeSprite(node)` returns the `Sprite` currently bound to a mounted `Node2D`; `spriteset.pickSceneNode(x, y)` hit-tests mounted scene node sprites at screen coordinates `(x, y)` in top-to-bottom draw order.

### Showing an Interaction Icon Above the Tree

Views bind on the `openmz-scene-map/2d` channel and receive `{ sprite, promptLayer }`, where `promptLayer` is hosted at `MAP_LAYER_ORDER.PROMPT` and shared across the current map instance. The extension below attaches a gold dot above every oak tree that moves with the tree and renders above the map and atmosphere but below windows:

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

Both node removal and map view teardown run the cleanup function returned by the view hook. TypeScript plugins can import `MapCamera2D`, `ReadonlyMapCamera2D`, `MapLayerHost`, `MAP_LAYER_ORDER`, `MapRenderer`, `MapSpriteView`, `Game_MapScenes`, and `MapSceneSaveData` from `@openmz/plugin-scene-map-2d`.
