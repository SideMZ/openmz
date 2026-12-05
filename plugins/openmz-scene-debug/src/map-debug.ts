import type { Node } from '@openmz/plugin-scene-core';
// Load the optional map plugin's Spriteset_Map declarations at type-check time.
import type {} from '@openmz/plugin-scene-map-2d';
import { containsTouch, Window_MapDebug, windowMargin } from './debug-window';
import { inspectCell, isSpatialNode } from './inspection';
import { Window_NodeInspector } from './node-tree-window';
import { Sprite_MapDebug } from './sprite-map-debug';

interface MapDebugCell {
  x: number;
  y: number;
}

interface MapDebugState {
  sprite: Sprite_MapDebug;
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
  scene._spriteset._baseSprite.addChild(sprite);
  const debug: MapDebugState = {
    sprite,
    mapWindow: createDebugWindow(scene, `地图调试  ·  ${key}`),
    onPointerMove: (event) => {
      const x = Graphics.pageToCanvasX(event.pageX);
      const y = Graphics.pageToCanvasY(event.pageY);
      if (containsTouch(debug.nodeWindow, x, y) || containsTouch(debug.mapWindow, x, y)) {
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

function createDebugWindow(scene: Scene_Map, title: string): Window_MapDebug {
  const width = Math.min(354, Graphics.boxWidth - windowMargin * 2);
  const rect = new Rectangle(windowMargin, windowMargin, width, 72);
  const window = new Window_MapDebug(rect, title);
  scene.addWindow(window);
  return window;
}

function mapDebugCellAt(spriteset: Spriteset_Map, canvasX: number, canvasY: number): MapDebugCell {
  const { _baseSprite, _tilemap } = spriteset;
  const local = _baseSprite.toLocal({ x: canvasX, y: canvasY });
  return {
    x: $gameMap.roundX(Math.floor((local.x + Math.ceil(_tilemap.origin.x)) / $gameMap.tileWidth())),
    y: $gameMap.roundY(Math.floor((local.y + Math.ceil(_tilemap.origin.y)) / $gameMap.tileHeight())),
  };
}

function updateMapDebug(scene: Scene_Map, debug: MapDebugState): void {
  const origin = scene._spriteset._tilemap.origin;
  debug.sprite.updatePassage(origin);
  updateMapDebugSelection(scene, debug);
  const { x, y } = debug.pinnedCell ?? debug.hoveredCell ?? $gamePlayer;
  const valid = $gameMap.isValid(x, y);
  debug.sprite.updateCursor(origin, x, y, valid);
  refreshMapDebugWindow(debug, x, y, valid);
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
    }
  }
  debug.selectedNode = debug.nodeWindow?.tree.clickedNode() ?? debug.selectedNode;
  let reveal = false;
  if (
    TouchInput.isTriggered() &&
    !scene.isAnyButtonPressed() &&
    !containsTouch(debug.mapWindow) &&
    !containsTouch(debug.nodeWindow)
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
  debug.nodeWindow?.sync(selected, reveal);
  debug.sprite.setOutlinedSprite(
    selected && isSpatialNode(selected) ? spriteset.getSceneNodeSprite?.(selected) : undefined,
  );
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

function updateMapDebugWindowPlacement({ mapWindow, nodeWindow }: MapDebugState): void {
  const height = mapWindow.height + (nodeWindow?.height ?? 0);
  const gap = nodeWindow ? windowMargin : 0;
  const scale = Math.min(1, (Graphics.boxHeight - windowMargin * 2 - gap) / height);
  mapWindow.scale.set(scale);
  if (nodeWindow) {
    nodeWindow.scale.set(scale);
    nodeWindow.y = mapWindow.y + mapWindow.height * scale + gap;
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
  debug.mapWindow.destroy({ children: true });
  debug.nodeWindow?.destroy({ children: true });
  scene._mapDebug = undefined;
}
