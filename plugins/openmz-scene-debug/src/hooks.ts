import type { Node } from '@openmz/plugin-scene-core';
// Load the optional map plugin's Spriteset_Map declarations at type-check time.
import type {} from '@openmz/plugin-scene-map-2d';
import { inspectCell, isSpatialNode } from './inspection';
import { Sprite_MapDebug } from './overlay/map-debug-sprite';
import { resolveDebugLayerOrder, snapCameraPixel } from './runtime-globals';
import { containsTouch, Window_DebugTabs, Window_MapDebug, windowMargin } from './ui/map-debug-window';
import { Window_NodeInspector } from './ui/node-inspector-window';

interface MapDebugCell {
  x: number;
  y: number;
}

interface MapDebugState {
  sprite: Sprite_MapDebug;
  tabs: Window_DebugTabs;
  mapWindow: Window_MapDebug;
  nodeWindow?: Window_NodeInspector;
  hoveredCell?: MapDebugCell;
  pinnedCell?: MapDebugCell;
  selectedNode?: Node;
  onPointerMove: (event: PointerEvent) => void;
  onPointerLeave: () => void;
}

declare global {
  interface Scene_Map {
    _mapDebug?: MapDebugState;
  }
}

export function installMapDebug(key: string): void {
  let enabled = false;
  const toggle = (event: KeyboardEvent) => {
    if (event.code === key && !event.repeat) {
      event.preventDefault();
      enabled = !enabled;
    }
  };
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the scene receiver and earlier plugins.
  const { start, stop, update, isMapTouchOk } = Scene_Map.prototype;
  Scene_Map.prototype.start = function () {
    start.call(this);
    document.addEventListener('keydown', toggle);
  };
  Scene_Map.prototype.stop = function () {
    document.removeEventListener('keydown', toggle);
    destroyMapDebug(this);
    stop.call(this);
  };
  Scene_Map.prototype.isMapTouchOk = function () {
    return !enabled && isMapTouchOk.call(this);
  };
  Scene_Map.prototype.update = function () {
    update.call(this);
    if (enabled && this.isActive()) {
      const debug = (this._mapDebug ??= createMapDebug(this, key));
      updateMapDebug(this, debug);
    } else {
      destroyMapDebug(this);
    }
  };
}

function createMapDebug(scene: Scene_Map, key: string): MapDebugState {
  const sprite = new Sprite_MapDebug();
  const host = scene._spriteset.ensureMapLayer?.('debug', resolveDebugLayerOrder()) ?? scene._spriteset._baseSprite;
  host.addChild(sprite);
  const width = Math.min(354, Graphics.boxWidth - windowMargin * 2);
  const tabHeight = Window_DebugTabs.prototype.fittingHeight(1);
  const tabs = new Window_DebugTabs(new Rectangle(windowMargin, windowMargin, Math.min(240, width), tabHeight));
  tabs.deactivate();
  tabs.hide();
  const mapWindow = new Window_MapDebug(new Rectangle(windowMargin, windowMargin, width, 72), `地图调试  ·  ${key}`);
  scene.addWindow(tabs);
  scene.addWindow(mapWindow);
  const debug: MapDebugState = {
    sprite,
    tabs,
    mapWindow,
    onPointerMove: (event) => {
      const x = Graphics.pageToCanvasX(event.pageX);
      const y = Graphics.pageToCanvasY(event.pageY);
      if (isOverDebugWindow(debug, x, y)) {
        return;
      }
      debug.hoveredCell = Graphics.isInsideCanvas(x, y) ? mapDebugCellAt(scene._spriteset, x, y) : undefined;
    },
    onPointerLeave: () => {
      debug.hoveredCell = undefined;
    },
  };
  document.addEventListener('pointermove', debug.onPointerMove);
  document.addEventListener('pointerleave', debug.onPointerLeave);
  return debug;
}

function isOverDebugWindow(debug: MapDebugState, x: number, y: number): boolean {
  return (
    containsTouch(debug.tabs, x, y) || containsTouch(debug.mapWindow, x, y) || containsTouch(debug.nodeWindow, x, y)
  );
}

function mapDebugCellAt(spriteset: Spriteset_Map, canvasX: number, canvasY: number): MapDebugCell {
  const { _baseSprite, _tilemap, mapCamera } = spriteset;
  const local = _baseSprite.toLocal({ x: canvasX, y: canvasY });
  if (mapCamera) {
    return mapCamera.screenToTile(local.x, local.y);
  }
  return {
    x: $gameMap.roundX(Math.floor((local.x + snapCameraPixel(_tilemap.origin.x)) / $gameMap.tileWidth())),
    y: $gameMap.roundY(Math.floor((local.y + snapCameraPixel(_tilemap.origin.y)) / $gameMap.tileHeight())),
  };
}

function panelTopY(tabs: Window_DebugTabs): number {
  return tabs.visible ? tabs.y + tabs.height + windowMargin : windowMargin;
}

function updateMapDebug(scene: Scene_Map, debug: MapDebugState): void {
  const origin = scene._spriteset._tilemap.origin;
  const camera = scene._spriteset.mapCamera;
  debug.sprite.updatePassage(origin, camera);
  updateMapDebugSelection(scene, debug);
  const { x, y } = debug.pinnedCell ?? debug.hoveredCell ?? $gamePlayer;
  const valid = $gameMap.isValid(x, y);
  debug.sprite.updateCursor(origin, x, y, valid, camera);
  if (debug.mapWindow.visible) {
    refreshMapDebugWindow(debug, x, y, valid);
  }
  updateMapDebugWindowPlacement(debug);
}

function updateMapDebugSelection(scene: Scene_Map, debug: MapDebugState): void {
  const spriteset = scene._spriteset;
  const root = globalThis.$gameMapScenes?.currentRoot();
  if (root !== debug.nodeWindow?.tree.root) {
    debug.nodeWindow?.destroy({ children: true });
    debug.nodeWindow = undefined;
    debug.selectedNode = undefined;
    if (root) {
      const rect = new Rectangle(windowMargin, windowMargin, debug.mapWindow.width, Math.floor(Graphics.boxHeight / 3));
      debug.nodeWindow = new Window_NodeInspector(rect, root);
      scene.addWindow(debug.nodeWindow);
    } else {
      debug.tabs.selectSymbol('map');
    }
  }
  const { tabs, mapWindow, nodeWindow } = debug;
  tabs.visible = !!nodeWindow;
  const clickedTab = tabs.visible && TouchInput.isClicked() ? tabs.hitIndex() : -1;
  if (clickedTab >= 0) {
    tabs.select(clickedTab);
  }
  const showNodes = tabs.visible && tabs.currentSymbol() === 'nodes';
  mapWindow.visible = !showNodes;
  if (nodeWindow) {
    nodeWindow.visible = showNodes;
    if (showNodes && clickedTab < 0 && !nodeWindow.handlePropertiesClick()) {
      debug.selectedNode = nodeWindow.tree.clickedNode() ?? debug.selectedNode;
    }
  }
  let reveal = false;
  if (
    TouchInput.isTriggered() &&
    !scene.isAnyButtonPressed() &&
    !isOverDebugWindow(debug, TouchInput.x, TouchInput.y)
  ) {
    const cell = mapDebugCellAt(spriteset, TouchInput.x, TouchInput.y);
    debug.hoveredCell = cell;
    debug.selectedNode = spriteset.pickSceneNode?.(TouchInput.x, TouchInput.y);
    reveal = !!debug.selectedNode;
    if (!debug.selectedNode) {
      const alreadyPinned = debug.pinnedCell?.x === cell.x && debug.pinnedCell.y === cell.y;
      debug.pinnedCell = alreadyPinned || !$gameMap.isValid(cell.x, cell.y) ? undefined : cell;
    }
  }
  let ancestor = debug.selectedNode;
  while (ancestor?.parent) {
    ancestor = ancestor.parent;
  }
  if (ancestor !== root) {
    debug.selectedNode = undefined;
  }
  const selected = debug.selectedNode;
  const maxPanelHeight = Math.max(72, Graphics.boxHeight - panelTopY(tabs) - windowMargin);
  debug.nodeWindow?.sync(selected, reveal, maxPanelHeight);
  const outlinedSprite = selected && isSpatialNode(selected) ? spriteset.getSceneNodeSprite?.(selected) : undefined;
  debug.sprite.updateSceneOverlays(root, spriteset.mapCamera, selected, outlinedSprite);
}

function refreshMapDebugWindow(debug: MapDebugState, x: number, y: number, valid: boolean): void {
  if (!valid) {
    debug.mapWindow.refresh('地图范围外');
    return;
  }
  const { regionId, terrainTag, details, blockedSides } = inspectCell(x, y);
  debug.mapWindow.refresh(`(${x}, ${y})`, {
    icon: debug.pinnedCell ? 'locked' : 'tile',
    badges: [{ text: `区域 ${regionId}` }, { text: `地形 ${terrainTag}` }],
    details,
    blockedSides,
  });
}

function updateMapDebugWindowPlacement({ tabs, mapWindow, nodeWindow }: MapDebugState): void {
  const y = panelTopY(tabs);
  if (nodeWindow?.visible) {
    nodeWindow.y = y;
    nodeWindow.scale.set(1);
  } else {
    mapWindow.y = y;
    mapWindow.scale.set(Math.min(1, (Graphics.boxHeight - mapWindow.y - windowMargin) / mapWindow.height));
  }
}

function destroyMapDebug(scene: Scene_Map): void {
  const debug = scene._mapDebug;
  if (!debug) {
    return;
  }
  document.removeEventListener('pointermove', debug.onPointerMove);
  document.removeEventListener('pointerleave', debug.onPointerLeave);
  debug.sprite.destroy();
  debug.tabs.destroy({ children: true });
  debug.mapWindow.destroy({ children: true });
  debug.nodeWindow?.destroy({ children: true });
  scene._mapDebug = undefined;
}
