import type { Node } from '@openmz/plugin-scene-core';
// Load the optional map plugin's Spriteset_Map declarations at type-check time.
import type {} from '@openmz/plugin-scene-map-2d';
import { inspectCell } from './inspect/map-cell.ts';
import { findNearestPassableTile } from './inspect/map-tree.ts';
import { isSpatialNode } from './inspect/node.ts';
import { pickCollisionNodeAt } from './overlay/collision-overlay.ts';
import { Sprite_MapDebug } from './overlay/map-debug-sprite.ts';
import type { DebugOverlayLayers } from './overlay/map-debug-sprite.ts';
import { resolveDebugLayerOrder, snapCameraPixel } from './runtime-globals.ts';
import {
  containsTouch,
  Window_DebugLayerDropdown,
  Window_DebugLayerTrigger,
  Window_DebugTabs,
  Window_MapDebug,
  Window_MapDebugActions,
  windowMargin,
} from './ui/map-debug-window.ts';
import { Window_MapTransferList, Window_MapTransferPreview } from './ui/map-transfer-window.ts';
import { Window_NodeInspector } from './ui/node-inspector-window.ts';

interface MapDebugCell {
  x: number;
  y: number;
}

interface MapDebugState {
  sprite: Sprite_MapDebug;
  tabs: Window_DebugTabs;
  layerTrigger: Window_DebugLayerTrigger;
  layerDropdown: Window_DebugLayerDropdown;
  mapWindow: Window_MapDebug;
  mapActions: Window_MapDebugActions;
  transferList: Window_MapTransferList;
  transferPreview: Window_MapTransferPreview;
  nodeWindow?: Window_NodeInspector;
  layers: DebugOverlayLayers;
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
  let pendingAutoPlaceMapId: number | undefined;
  let activeDebug: MapDebugState | undefined;
  let transferModalBlockingUpdate = false;
  const isTransferModalBlocking = (): boolean =>
    transferModalBlockingUpdate || Boolean(activeDebug?.transferList.visible);
  const layers: DebugOverlayLayers = {
    passage: true,
    regions: false,
    events: true,
    collision: true,
    tileCollision: true,
    views: true,
  };
  const toggle = (event: KeyboardEvent) => {
    if (event.code === key && !event.repeat) {
      event.preventDefault();
      enabled = !enabled;
    }
  };
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the scene receiver and earlier plugins.
  const { start, stop, update, isMapTouchOk, isMenuEnabled, onMapLoaded } = Scene_Map.prototype;
  // oxlint-disable-next-line typescript/unbound-method -- Preserve the player receiver and earlier plugins.
  const { canMove } = Game_Player.prototype;
  Game_Player.prototype.canMove = function () {
    if (isTransferModalBlocking()) {
      return false;
    }
    return canMove.call(this);
  };
  Scene_Map.prototype.onMapLoaded = function () {
    onMapLoaded.call(this);
    if (pendingAutoPlaceMapId === $gameMap.mapId()) {
      pendingAutoPlaceMapId = undefined;
      const { x, y } = findNearestPassableTile();
      $gamePlayer.locate(x, y);
    }
  };
  Scene_Map.prototype.start = function () {
    start.call(this);
    document.addEventListener('keydown', toggle);
  };
  Scene_Map.prototype.stop = function () {
    document.removeEventListener('keydown', toggle);
    destroyMapDebug(this);
    activeDebug = undefined;
    transferModalBlockingUpdate = false;
    stop.call(this);
  };
  Scene_Map.prototype.isMapTouchOk = function () {
    return !enabled && isMapTouchOk.call(this);
  };
  Scene_Map.prototype.isMenuEnabled = function () {
    if (isTransferModalBlocking()) {
      return false;
    }
    return isMenuEnabled ? isMenuEnabled.call(this) : true;
  };
  Scene_Map.prototype.update = function () {
    transferModalBlockingUpdate = Boolean(activeDebug?.transferList.visible);
    try {
      update.call(this);
    } finally {
      transferModalBlockingUpdate = false;
    }
    if (enabled && this.isActive()) {
      const debug = (this._mapDebug ??= createMapDebug(this, layers, (mapId, x, y) => {
        if (x !== undefined && y !== undefined) {
          pendingAutoPlaceMapId = undefined;
          $gamePlayer.reserveTransfer(mapId, x, y, 2, 0);
        } else {
          pendingAutoPlaceMapId = mapId;
          $gamePlayer.reserveTransfer(mapId, 0, 0, 2, 0);
        }
      }));
      activeDebug = debug;
      updateMapDebug(this, debug);
    } else {
      destroyMapDebug(this);
      activeDebug = undefined;
    }
  };
}

function createMapDebug(
  scene: Scene_Map,
  layers: DebugOverlayLayers,
  onTransfer: (mapId: number, x?: number, y?: number) => void,
): MapDebugState {
  const sprite = new Sprite_MapDebug();
  const host = scene._spriteset.ensureMapLayer?.('debug', resolveDebugLayerOrder()) ?? scene._spriteset._baseSprite;
  host.addChild(sprite);
  const width = Math.min(354, Graphics.boxWidth - windowMargin * 2);
  const triggerWidth = 128;
  const tabHeight = Window_DebugTabs.prototype.fittingHeight(1);
  const tabsWidth = Math.max(160, width - triggerWidth - windowMargin);
  const tabs = new Window_DebugTabs(new Rectangle(windowMargin, windowMargin, tabsWidth, tabHeight));
  tabs.deactivate();
  tabs.hide();
  const layerTrigger = new Window_DebugLayerTrigger(new Rectangle(windowMargin, windowMargin, triggerWidth, tabHeight));
  const layerDropdown = new Window_DebugLayerDropdown(new Rectangle(windowMargin, windowMargin, 176, 80));
  layerDropdown.hide();
  const mapWindow = new Window_MapDebug(new Rectangle(windowMargin, windowMargin, width, 72));
  const mapActions = new Window_MapDebugActions(new Rectangle(windowMargin, windowMargin, width, 48));
  const modalWidth = Math.min(720, Graphics.boxWidth - windowMargin * 4);
  const modalHeight = Math.min(460, Graphics.boxHeight - windowMargin * 6);
  const listWidth = Math.min(260, Math.floor(modalWidth * 0.38));
  const previewWidth = modalWidth - listWidth - 4;
  const transferList = new Window_MapTransferList(new Rectangle(windowMargin, windowMargin, listWidth, modalHeight));
  const closeTransferModal = (): void => {
    transferList.deactivate();
    transferList.hide();
    transferPreview.hide();
  };
  const transferPreview = new Window_MapTransferPreview(
    new Rectangle(windowMargin, windowMargin, previewWidth, modalHeight),
    (mapId, x, y) => {
      closeTransferModal();
      onTransfer(mapId, x, y);
    },
    closeTransferModal,
  );
  transferList.deactivate();
  transferList.hide();
  transferPreview.hide();
  transferList.setCursorChangeHandler((mapId) => {
    transferPreview.setMap(mapId);
  });
  transferList.setHandler('ok', () => {
    const mapId = transferList.selectedMapId();
    const pos = transferPreview.selectedPosition();
    closeTransferModal();
    if (mapId !== undefined) {
      onTransfer(mapId, pos?.x, pos?.y);
    }
  });
  transferList.setHandler('cancel', closeTransferModal);
  scene.addWindow(tabs);
  scene.addWindow(layerTrigger);
  scene.addWindow(mapWindow);
  scene.addWindow(mapActions);
  scene.addWindow(layerDropdown);
  scene.addWindow(transferList);
  scene.addWindow(transferPreview);
  const debug: MapDebugState = {
    sprite,
    tabs,
    layerTrigger,
    layerDropdown,
    mapWindow,
    mapActions,
    transferList,
    transferPreview,
    layers,
    onPointerMove: (event) => {
      const x = Graphics.pageToCanvasX(event.pageX);
      const y = Graphics.pageToCanvasY(event.pageY);
      if (debug.transferPreview.visible) {
        debug.transferPreview.handlePointerMove(x, y);
        return;
      }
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
    containsTouch(debug.tabs, x, y) ||
    containsTouch(debug.layerTrigger, x, y) ||
    containsTouch(debug.layerDropdown, x, y) ||
    containsTouch(debug.mapWindow, x, y) ||
    containsTouch(debug.mapActions, x, y) ||
    containsTouch(debug.transferList, x, y) ||
    containsTouch(debug.transferPreview, x, y) ||
    containsTouch(debug.nodeWindow, x, y)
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

function panelTopY(layerTrigger: Window_DebugLayerTrigger): number {
  return layerTrigger.y + layerTrigger.height + windowMargin;
}

function handlePopupInputs(debug: MapDebugState): boolean {
  const { layerTrigger, layerDropdown, transferList, transferPreview, layers } = debug;
  if (layerTrigger.handleClick()) {
    transferList.deactivate();
    transferList.hide();
    transferPreview.hide();
    layerDropdown.visible = !layerDropdown.visible;
    if (layerDropdown.visible) {
      layerDropdown.parent?.addChild(layerDropdown);
    }
    return true;
  }
  if (layerDropdown.visible) {
    if (layerDropdown.handleClick(layers)) {
      return true;
    }
    if (TouchInput.isTriggered()) {
      layerDropdown.visible = false;
      return true;
    }
  }
  if (transferList.visible) {
    if (transferPreview.handleClick()) {
      return true;
    }
    if (TouchInput.isTriggered() && !containsTouch(transferList) && !containsTouch(transferPreview)) {
      transferList.deactivate();
      transferList.hide();
      transferPreview.hide();
      return true;
    }
    return true;
  }
  return false;
}

function updateMapDebug(scene: Scene_Map, debug: MapDebugState): void {
  const origin = scene._spriteset._tilemap.origin;
  const camera = scene._spriteset.mapCamera;
  const popupConsumed = handlePopupInputs(debug);
  debug.sprite.updatePassage(origin, debug.layers, camera);
  updateMapDebugSelection(scene, debug, popupConsumed);
  const { x, y } = debug.pinnedCell ?? debug.hoveredCell ?? $gamePlayer;
  const valid = $gameMap.isValid(x, y);
  debug.sprite.updateCursor(origin, x, y, valid, camera);
  const canTeleport = valid && (x !== $gamePlayer.x || y !== $gamePlayer.y);
  if (debug.mapWindow.visible) {
    debug.mapActions.visible = true;
    if (!popupConsumed) {
      const action = debug.mapActions.handleClick();
      if (action === 'through') {
        $gamePlayer.setThrough(!$gamePlayer.isThrough());
      } else if (action === 'teleport' && canTeleport) {
        $gamePlayer.locate(x, y);
      } else if (action === 'mapTransfer') {
        if (debug.transferList.visible) {
          debug.transferList.deactivate();
          debug.transferList.hide();
          debug.transferPreview.hide();
        } else {
          debug.transferList.show();
          debug.transferPreview.show();
          debug.transferList.refreshList();
          debug.transferList.activate();
          debug.transferPreview.sync();
          debug.transferList.parent?.addChild(debug.transferList);
          debug.transferPreview.parent?.addChild(debug.transferPreview);
        }
      }
    }
    refreshMapDebugWindow(debug, x, y, valid);
    debug.mapActions.refresh($gamePlayer.isThrough(), debug.transferList.visible, canTeleport);
  } else {
    debug.mapActions.visible = false;
    if (debug.transferList.visible) {
      debug.transferList.deactivate();
      debug.transferList.hide();
      debug.transferPreview.hide();
    }
  }
  updateMapDebugWindowPlacement(debug);
}

function updateMapDebugSelection(scene: Scene_Map, debug: MapDebugState, inputConsumed: boolean): void {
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
      if (debug.layerDropdown.visible) {
        debug.layerDropdown.parent?.addChild(debug.layerDropdown);
      }
    } else {
      debug.tabs.selectSymbol('map');
    }
  }
  const { tabs, layerTrigger, layerDropdown, mapWindow, nodeWindow } = debug;
  tabs.visible = !!nodeWindow;
  const hasCollision = Boolean(globalThis.$gameMapCollision && spriteset.mapCamera);
  layerTrigger.x = tabs.visible ? tabs.x + tabs.width + windowMargin : windowMargin;
  layerTrigger.refresh(debug.layers, !!root, hasCollision, layerDropdown.visible);
  if (layerDropdown.visible) {
    layerDropdown.refresh(debug.layers, !!root, hasCollision);
  }
  const clickedTab = !inputConsumed && tabs.visible && TouchInput.isClicked() ? tabs.hitIndex() : -1;
  if (clickedTab >= 0) {
    tabs.select(clickedTab);
  }
  const showNodes = tabs.visible && tabs.currentSymbol() === 'nodes';
  mapWindow.visible = !showNodes;
  if (nodeWindow) {
    nodeWindow.visible = showNodes;
    if (!inputConsumed && showNodes && clickedTab < 0 && !nodeWindow.handlePropertiesClick()) {
      debug.selectedNode = nodeWindow.tree.clickedNode() ?? debug.selectedNode;
    }
  }
  let reveal = false;
  if (
    !inputConsumed &&
    TouchInput.isTriggered() &&
    !scene.isAnyButtonPressed() &&
    !isOverDebugWindow(debug, TouchInput.x, TouchInput.y)
  ) {
    const cell = mapDebugCellAt(spriteset, TouchInput.x, TouchInput.y);
    debug.hoveredCell = cell;
    let picked: Node | undefined = spriteset.pickSceneNode?.(TouchInput.x, TouchInput.y);
    if (!picked && debug.layers.collision && spriteset.mapCamera && globalThis.$gameMapCollision) {
      const local = spriteset._baseSprite.toLocal({ x: TouchInput.x, y: TouchInput.y });
      const worldPoint = spriteset.mapCamera.screenToWorld(local.x, local.y);
      picked = pickCollisionNodeAt(globalThis.$gameMapCollision, worldPoint.x, worldPoint.y);
    }
    debug.selectedNode = picked;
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
  const maxPanelHeight = Math.max(72, Graphics.boxHeight - panelTopY(layerTrigger) - windowMargin);
  debug.nodeWindow?.sync(selected, reveal, maxPanelHeight);
  const outlinedSprite = selected && isSpatialNode(selected) ? spriteset.getSceneNodeSprite?.(selected) : undefined;
  debug.sprite.updateSceneOverlays(root, spriteset.mapCamera, selected, outlinedSprite, debug.layers);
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

function updateMapDebugWindowPlacement({
  layerTrigger,
  layerDropdown,
  mapWindow,
  mapActions,
  transferList,
  transferPreview,
  nodeWindow,
}: MapDebugState): void {
  layerDropdown.x = Math.min(layerTrigger.x, Graphics.boxWidth - layerDropdown.width - windowMargin);
  layerDropdown.y = layerTrigger.y + layerTrigger.height + 2;
  const y = panelTopY(layerTrigger);
  if (nodeWindow?.visible) {
    nodeWindow.y = y;
    nodeWindow.scale.set(1);
  } else {
    const actionsReserve = mapActions.height + windowMargin;
    mapWindow.y = y;
    mapWindow.scale.set(
      Math.min(1, Math.max(0.4, (Graphics.boxHeight - mapWindow.y - actionsReserve - windowMargin) / mapWindow.height)),
    );
    mapActions.x = mapWindow.x;
    mapActions.y = mapWindow.y + mapWindow.height * mapWindow.scale.y + windowMargin;
  }
  const totalWidth = transferList.width + 4 + transferPreview.width;
  const modalX = Math.round((Graphics.boxWidth - totalWidth) / 2);
  const modalY = Math.round((Graphics.boxHeight - transferList.height) / 2);
  transferList.x = modalX;
  transferList.y = modalY;
  transferPreview.x = modalX + transferList.width + 4;
  transferPreview.y = modalY;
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
  debug.layerTrigger.destroy({ children: true });
  debug.layerDropdown.destroy({ children: true });
  debug.mapWindow.destroy({ children: true });
  debug.mapActions.destroy({ children: true });
  debug.transferList.destroy({ children: true });
  debug.transferPreview.destroy({ children: true });
  debug.nodeWindow?.destroy({ children: true });
  scene._mapDebug = undefined;
}
