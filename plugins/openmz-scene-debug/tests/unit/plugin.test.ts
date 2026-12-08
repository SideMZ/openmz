import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { rolldown } from 'rolldown';
import { expect, it } from 'vitest';
import config from '../../rolldown.config.ts';

const original = () => true;

interface DebugPluginSandbox {
  PluginManager: { parameters: () => Record<string, string> };
  Utils: { isOptionValid: (flag: string) => boolean };
  Scene_Map: {
    prototype: {
      start?: () => void;
      stop?: () => void;
      update?: () => void;
      isMapTouchOk: () => boolean;
      isMenuEnabled: () => boolean;
      onMapLoaded?: () => void;
    };
  };
  Game_Player: { prototype: { canMove: () => boolean } };
  Sprite: typeof Object;
  Window_HorzCommand: typeof Object;
  Window_Selectable: typeof Object;
  Window_Scrollable: typeof Object;
  Window_Base: typeof Object;
  document?: {
    addEventListener: (type: string, listener: (event: unknown) => void) => void;
    removeEventListener: (type: string, listener: (event: unknown) => void) => void;
  };
  TouchInput?: {
    x: number;
    y: number;
    isTriggered: () => boolean;
  };
  Graphics?: {
    boxWidth: number;
    boxHeight: number;
  };
  $gameMap?: {
    mapId: () => number;
    isValid: () => boolean;
    regionId: () => number;
    terrainTag: () => number;
    eventsXy: () => Array<unknown>;
    isPassable: () => boolean;
    roundXWithDirection: (x: number) => number;
    roundYWithDirection: (y: number) => number;
    eventsXyNt: () => Array<unknown>;
  };
  $gamePlayer?: {
    x: number;
    y: number;
    isThrough: () => boolean;
    isCollidedWithVehicles: () => boolean;
    reverseDir: (d: number) => number;
  };
  OpenMz?: { SceneDebug?: { DEBUG_OVERLAY_CHANNEL?: string } };
}

it('installs the standalone map hooks only in playtest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openmz-scene-debug-'));
  try {
    const file = join(dir, 'OpenMzSceneDebug.js');
    const { output: outputOptions, ...input } = config;
    const bundle = await rolldown(input);
    try {
      await bundle.write({ ...outputOptions, file });
    } finally {
      await bundle.close();
    }
    const script = await readFile(file, 'utf8');
    for (const playtest of [false, true]) {
      const prototype = { isMapTouchOk: original, isMenuEnabled: original };
      const sandbox: DebugPluginSandbox = {
        PluginManager: { parameters: () => ({}) },
        Utils: { isOptionValid: (flag: string) => playtest && flag === 'test' },
        Scene_Map: { prototype },
        Game_Player: { prototype: { canMove: original } },
        Sprite: Object,
        Window_HorzCommand: Object,
        Window_Selectable: Object,
        Window_Scrollable: Object,
        Window_Base: Object,
      };
      runInNewContext(script, sandbox);
      expect(prototype.isMapTouchOk === original).toBe(!playtest);
      expect(prototype.isMapTouchOk()).toBe(true);
      expect(prototype.isMenuEnabled === original).toBe(!playtest);
      expect(prototype.isMenuEnabled()).toBe(true);
      expect(sandbox.OpenMz?.SceneDebug?.DEBUG_OVERLAY_CHANNEL).toBe('openmz-scene-debug/overlay');
    }

    // Verify transfer modal blocks menu & player movement both while open and on the exact frame cancel closes it.
    let keydownListener: ((event: { code: string; repeat: boolean; preventDefault: () => void }) => void) | undefined;
    const observations: Array<{ menuEnabled: boolean; canMove: boolean }> = [];
    let simulateCancelDuringUpdate = false;
    const transferList = {
      visible: true,
      width: 200,
      height: 200,
      x: 0,
      y: 0,
      deactivate() {},
      hide() {
        this.visible = false;
      },
      destroy() {},
    };
    const transferPreview = {
      visible: true,
      width: 200,
      height: 200,
      x: 0,
      y: 0,
      handleClick: () => false,
      hide() {
        this.visible = false;
      },
      destroy() {},
    };
    const debugStub = {
      sprite: {
        updatePassage() {},
        updateSceneOverlays() {},
        updateCursor() {},
        setOutlinedSprite() {},
        parent: undefined,
        destroy() {},
      },
      tabs: { visible: false, width: 0, height: 0, x: 0, y: 0, currentSymbol: () => 'map', destroy() {} },
      layerTrigger: {
        visible: true,
        width: 120,
        height: 40,
        x: 0,
        y: 0,
        handleClick: () => false,
        refresh() {},
        destroy() {},
      },
      layerDropdown: { visible: false, width: 120, height: 80, x: 0, y: 0, destroy() {} },
      mapWindow: {
        visible: true,
        width: 300,
        height: 100,
        x: 0,
        y: 0,
        scale: { set() {} },
        refresh() {},
        destroy() {},
      },
      mapActions: {
        visible: true,
        width: 300,
        height: 48,
        x: 0,
        y: 0,
        handleClick: () => undefined,
        refresh() {},
        destroy() {},
      },
      transferList,
      transferPreview,
      layers: { passage: true, regions: false, events: true, collision: true, tileCollision: true, views: true },
      onPointerMove() {},
      onPointerLeave() {},
    };

    const playerProto = { canMove: original };
    class FakeMapScene {
      _mapDebug = debugStub;
      _spriteset = { _tilemap: { origin: { x: 0, y: 0 } } };
      isActive() {
        return true;
      }
      isAnyButtonPressed() {
        return false;
      }
      start() {}
      stop() {}
      update() {
        if (simulateCancelDuringUpdate) {
          // Mimic super.update() -> transferList cancel handler closing the modal before Scene_Map.updateCallMenu().
          transferList.hide();
          transferPreview.hide();
        }
        observations.push({
          menuEnabled: this.isMenuEnabled(),
          canMove: playerProto.canMove(),
        });
      }
      isMapTouchOk() {
        return true;
      }
      isMenuEnabled() {
        return true;
      }
      onMapLoaded() {}
    }
    const sandbox: DebugPluginSandbox = {
      PluginManager: { parameters: () => ({}) },
      Utils: { isOptionValid: (flag: string) => flag === 'test' },
      Scene_Map: FakeMapScene,
      Game_Player: { prototype: playerProto },
      Sprite: Object,
      Window_HorzCommand: Object,
      Window_Selectable: Object,
      Window_Scrollable: Object,
      Window_Base: Object,
      document: {
        addEventListener(type, listener) {
          if (type === 'keydown') {
            keydownListener = listener as typeof keydownListener;
          }
        },
        removeEventListener() {},
      },
      TouchInput: { x: 0, y: 0, isTriggered: () => false },
      Graphics: { boxWidth: 816, boxHeight: 624 },
      $gameMap: {
        mapId: () => 1,
        isValid: () => true,
        regionId: () => 0,
        terrainTag: () => 0,
        eventsXy: () => [],
        isPassable: () => true,
        roundXWithDirection: (x: number) => x,
        roundYWithDirection: (y: number) => y,
        eventsXyNt: () => [],
      },
      $gamePlayer: {
        x: 0,
        y: 0,
        isThrough: () => false,
        isCollidedWithVehicles: () => false,
        reverseDir: (d: number) => 10 - d,
      },
    };
    runInNewContext(script, sandbox);

    const fakeScene = new FakeMapScene();
    fakeScene.start();
    keydownListener?.({ code: 'F6', repeat: false, preventDefault() {} });

    // Frame 1: activates activeDebug (modal is open at end of frame 1).
    fakeScene.update();
    expect(fakeScene.isMenuEnabled()).toBe(false);
    expect(playerProto.canMove()).toBe(false);

    // Frame 2: cancel closes the transfer modal during super.update(); menu & movement must STILL be blocked this frame.
    simulateCancelDuringUpdate = true;
    fakeScene.update();
    expect(transferList.visible).toBe(false);
    expect(observations[1]).toEqual({ menuEnabled: false, canMove: false });

    // Frame 3: modal is closed before update begins; menu & movement are re-enabled.
    simulateCancelDuringUpdate = false;
    fakeScene.update();
    expect(observations[2]).toEqual({ menuEnabled: true, canMove: true });
    fakeScene.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
