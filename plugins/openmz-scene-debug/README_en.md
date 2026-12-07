# OpenMzSceneDebug

[← Back to Plugins](../README_en.md) · [简体中文](./README.md) | **English**

The playtest map debugging overlay for the `OpenMzScene*` series, active only in playtest mode.

It can be enabled **standalone** to inspect passability, region IDs, and terrain tags on vanilla RPG Maker MZ maps. To also inspect scene node trees, pick node sprites on screen, or draw 2D collision wireframes, enable plugins in this order:

1. `OpenMzSceneCore`
2. `OpenMzSceneMap2D`
3. Node plugins (such as `OpenMzSceneSprite2D`)
4. `OpenMzSceneCollision2D` (optional)
5. `OpenMzSceneDebug`

When `OpenMzSceneMap2D` is active, the debug overlay mounts automatically on `Spriteset_Map.ensureMapLayer('debug', 400)` (`MAP_LAYER_ORDER.DEBUG`) and shares `spriteset.mapCamera` for pixel-locked alignment; otherwise it mounts directly on `_baseSprite`.

## Map Debugging in Playtest

1. **Toggle & Hotkey**: Press `F6` on the map to toggle the overlay (customize `KeyboardEvent.code` via the **Map debug key** parameter). Panel state is preserved when entering and returning from menus.
2. **Passability & Tile Inspection**: Red lines mark impassable tile edges and diagonal hatching marks fully blocked tiles. The cyan cursor follows the player by default; hover tiles with the mouse to preview, or click an empty tile to pin/unpin its coordinates. The map window marks pinned tiles with a lock icon, displays region and terrain badges, shows four-way passage arrows (cyan = passable, red bar = blocked), and lists blocking reasons and events below.
3. **Scene Tree & Property Inspector (with `OpenMzSceneMap2D`)**: When the current map has a scene root, **Map** and **Scene Tree** tabs appear above the window while preserving node selection, expansion state, and scroll offset across tab switches. Click the triangle next to a node to expand/collapse children, and scroll or drag long lists. Selecting a node opens a scrollable inspector footer showing its name, type, direct child count, full path, Prefab source, aligned 2D **Local**/**World** rows, plus schema-driven exported properties grouped by `x-editor` metadata, attached scripts, owned signal connections, and external incoming connections (auto-refreshing on runtime property, script, and connection changes). Non-readonly boolean properties (such as `visible`, `ySort`, and `disabled`) can be toggled directly by clicking.
4. **Screen Picking & Selection Highlighting (with `OpenMzSceneMap2D`)**: Clicking a scene node sprite on the map expands its ancestors, scrolls it into view, and outlines the sprite in gold. Selecting a collision node highlights its wireframes in bright yellow, and selecting a plain `Node2D` draws an anchor crosshair at its world position. Overlapping nodes are picked in top-to-bottom draw order; clicking empty map space clears the selection and inspects the tile. Arrow keys still move the player while browsing the tree.
5. **2D Collision Wireframes (with `OpenMzSceneCollision2D`)**: Pressing `F6` also overlays live 2D collision wireframes:
   - Red: Solid blocking shapes under `SolidBody2D`
   - Gold: Non-blocking trigger shapes under `TriggerArea2D`
   - Bright yellow: Currently selected collision container or shape
   - Green: Active event hitboxes
   - Cyan: Player hitbox
   - Light green: Player forward OK-button interaction probe
6. **Custom Debug View Channel (`'openmz-scene-debug/overlay'`)**: Any node plugin can register custom playtest debug visuals via `$gameScene.extendNode(type, { views: { 'openmz-scene-debug/overlay': (node, { container, camera }) => () => { ... } } })` without a runtime dependency on `OpenMzSceneDebug`. Views mount automatically with `SceneTree2D` and camera sync while `F6` is active and clean up on close.
