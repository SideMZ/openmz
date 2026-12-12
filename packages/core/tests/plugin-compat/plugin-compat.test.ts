import type { Point as PixiPoint, VERSION as pixiVersion } from 'pixi.js';
import type {} from '@vitest/browser-playwright';
import { assert, expect, onTestFinished, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import pixiPackage from '../../node_modules/pixi.js/package.json';

// Compare the original engine with the published prototype runtime in classic-script iframes.
type GameBitmap = {
  width: number;
  height: number;
  context: CanvasRenderingContext2D;
  mzkp_isTextPicture?: boolean;
  fillAll(color: string): void;
  getPixel(x: number, y: number): string;
  destroy(): void;
};

type ClickableSprite = {
  width: number;
  height: number;
  visible: boolean;
  toGlobal(point: { x: number; y: number }): { x: number; y: number };
};

type LegacySprite = {
  parent: object | null;
  position: { x: number; set(x: number, y: number): void };
  worldTransform: { tx: number };
  anchor: { x: number };
  getLocalBounds(): { x: number; width: number };
  setFrame(x: number, y: number, width: number, height: number): void;
};

type GameScene = {
  isStarted(): boolean;
  isBusy(): boolean;
};

type FileScene = GameScene & {
  _listWindow: {
    y: number;
    height: number;
    maxCols(): number;
    savefileId(): number;
    selectSavefile(id: number): void;
    mzkp_statusWindow: {
      y: number;
      _savefileId: number;
      position: { x: number };
      worldTransform: { tx: number };
    };
  };
};

type Scenes = {
  Scene_Title: GameScene & { commandNewGame(): void };
  Scene_Map: GameScene & {
    _menuButton?: ClickableSprite;
    _spriteset: {
      _pictureContainer: {
        children: Array<
          ClickableSprite & {
            _pictureId: number;
            bitmap: GameBitmap | null;
          }
        >;
      };
    };
    callMenu(): void;
  };
  Scene_Menu: GameScene & {
    _commandWindow: {
      isOpen(): boolean;
      maxCols(): number;
      width: number;
      y: number;
      height: number;
    };
    _statusWindow: { y: number };
    commandSave(): void;
  };
  Scene_Save: FileScene;
  Scene_Load: FileScene;
  LegacyScene: GameScene & {
    sprite: LegacySprite;
    addChild(sprite: LegacySprite): void;
  };
};

type GameWindow = Window & {
  PIXI: { VERSION: typeof pixiVersion; Point: typeof PixiPoint };
  Bitmap: {
    new (width: number, height: number): GameBitmap;
    snap(scene: GameScene): GameBitmap;
  };
  SceneManager: {
    _scene: GameScene | null;
    goto(scene: new () => GameScene): void;
  };
  Scene_Base: { prototype: { initialize(): void } };
  Scene_Load: new () => FileScene;
  Sprite: { prototype: { initialize(bitmap: GameBitmap): void } };
  Point: {
    new (x?: number, y?: number): { x: number; y: number };
    prototype: { initialize(x?: number, y?: number): void };
  };
  Rectangle: {
    new (
      x?: number,
      y?: number,
      width?: number,
      height?: number,
    ): {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    prototype: { initialize(x?: number, y?: number, width?: number, height?: number): void };
  };
  Tilemap: {
    prototype: { initialize(): void };
    Layer: { prototype: { initialize(...args: Array<unknown>): void } };
    CombinedLayer: { prototype: { initialize(...args: Array<unknown>): void } };
  };
  ScreenSprite: { prototype: { initialize(): void } };
  WindowLayer: { prototype: { initialize(): void } };
  Weather: { prototype: { initialize(): void } };
  ColorFilter: { prototype: { initialize(): void } };
  Sprite_Animation: { prototype: { initialize(): void } };
  Window_Base: abstract new (...args: Array<never>) => object;
  Game_Interpreter: new () => {
    setup(commands: Array<ReturnType<typeof eventCommand>>): void;
    update(): void;
  };
  Graphics: { boxWidth: number };
  PluginManager: { parameters(name: string): Record<string, string> };
  $gamePlayer: {
    x: number;
    y: number;
    canPass(x: number, y: number, direction: number): boolean;
    moveStraight(direction: number): void;
    isMoving(): boolean;
  };
  $gameVariables: { value(id: number): number };
  $gameSwitches: { value(id: number): boolean };
  $dataCommonEvents: Array<unknown>;
};

const pluginName = 'OpenMZCompatibilityProbe';

function waitForGame<T>(win: Window, condition: () => T, stage: string) {
  return vi.waitUntil(
    () => {
      const error = win.document.querySelector('#errorPrinter')?.textContent?.trim();
      if (error) {
        throw new Error(error);
      }
      return condition();
    },
    { timeout: 10_000, message: `Waiting for ${stage}` },
  );
}

function isGameWindow(win: Window): win is GameWindow {
  return 'PIXI' in win && 'SceneManager' in win;
}

function isNamedScene<Name extends keyof Scenes>(
  scene: GameScene | null | undefined,
  name: Name,
): scene is Scenes[Name] {
  return scene?.constructor.name === name;
}

function waitForScene<Name extends keyof Scenes>(game: GameWindow, name: Name) {
  return waitForGame(
    game,
    () => {
      const scene = game.SceneManager._scene;
      if (isNamedScene(scene, name) && scene.isStarted() && !scene.isBusy()) {
        return scene;
      }
    },
    name,
  );
}

interface LegacyConstructor<Args extends Array<unknown>, Instance extends object, Proto extends object = Instance> {
  new (...args: Args): Instance;
  prototype: Proto;
}

function isLegacyConstructor<Args extends Array<unknown>, Instance extends object, Proto extends object = Instance>(
  fn: (this: Instance, ...args: Args) => void,
): fn is LegacyConstructor<Args, Instance, Proto> & ((this: Instance, ...args: Args) => void) {
  return typeof fn === 'function' && 'prototype' in fn;
}

interface LegacyBasePrototype {
  initialize(...args: Array<never>): void;
}

function defineLegacyConstructor<Args extends Array<unknown>, Instance extends object, Proto extends object = Instance>(
  ctor: (this: Instance, ...args: Args) => void,
  basePrototype: LegacyBasePrototype,
): LegacyConstructor<Args, Instance, Proto> {
  assert(isLegacyConstructor<Args, Instance, Proto>(ctor));
  ctor.prototype = Object.create(basePrototype);
  ctor.prototype.constructor = ctor;
  return ctor;
}

function eventCommand(code: number, ...parameters: Array<unknown>) {
  return { code, indent: 0, parameters };
}

function runEventCommands(game: GameWindow, ...commands: Array<ReturnType<typeof eventCommand>>) {
  const interpreter = new game.Game_Interpreter();
  interpreter.setup([...commands, eventCommand(0)]);
  interpreter.update();
}

async function clickSprite(game: GameWindow, iframe: HTMLIFrameElement, sprite: ClickableSprite) {
  const canvas = game.document.querySelector<HTMLCanvasElement>('#gameCanvas');
  assert(canvas);
  canvas.dataset.testid = 'game-canvas';
  const center = sprite.toGlobal(new game.PIXI.Point(sprite.width / 2, sprite.height / 2));
  const bounds = canvas.getBoundingClientRect();
  const frame = page.frameLocator(page.elementLocator(iframe));
  // The transparent game video sits above the canvas. Input is handled on document.
  await frame.getByTestId('game-canvas').click({
    force: true,
    position: {
      x: (center.x * bounds.width) / canvas.width,
      y: (center.y * bounds.height) / canvas.height,
    },
  });
}

const engines = [
  { engine: 'stock', pixiVersion: '5.3.12' },
  { engine: 'openmz', pixiVersion: pixiPackage.version },
];

async function openGame({ engine, pixiVersion }: (typeof engines)[number]) {
  const iframe = document.createElement('iframe');
  iframe.title = `${engine} test game`;
  iframe.src = `/__plugin-compat__/${engine}/index.html`;
  iframe.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0';
  document.body.append(iframe);
  onTestFinished(() => iframe.remove());
  iframe.focus();

  const contentWindow = iframe.contentWindow;
  assert(contentWindow);
  const game = await waitForGame(
    contentWindow,
    () => (isGameWindow(contentWindow) ? contentWindow : undefined),
    'game globals',
  );
  const title = await waitForScene(game, 'Scene_Title');
  expect(game.PIXI.VERSION).toBe(pixiVersion);
  title.commandNewGame();
  const map = await waitForScene(game, 'Scene_Map');
  return { game, iframe, map };
}

test.each(engines)(
  '$engine runs plugin hooks, clickable text pictures, and AltMenuScreen',
  async (engine) => {
    const { game, iframe, map } = await openGame(engine);
    expect(game.PluginManager.parameters(pluginName).stepVariable).toBe('2');

    const player = game.$gamePlayer;
    const direction = [2, 4, 6, 8].find((direction) => player.canPass(player.x, player.y, direction));
    assert(direction !== undefined);
    const steps = game.$gameVariables.value(2);
    const position = [player.x, player.y];
    player.moveStraight(direction);
    expect([player.x, player.y]).not.toEqual(position);
    expect(game.$gameVariables.value(2)).toBe(steps + 1);
    await waitForGame(game, () => !player.isMoving(), 'player to finish moving');

    expect(game.$gameSwitches.value(1)).toBe(false);
    runEventCommands(
      game,
      eventCommand(357, pluginName, 'setSwitch', 'Set switch', {
        switchId: '1',
      }),
    );
    expect(game.$gameSwitches.value(1)).toBe(true);

    const commonEventId = 1;
    const pictureId = 1;
    game.$dataCommonEvents[commonEventId] = {
      id: commonEventId,
      name: 'Picture clicked',
      trigger: 0,
      switchId: 1,
      list: [eventCommand(121, 2, 2, 0), eventCommand(0)],
    };
    runEventCommands(
      game,
      eventCommand(357, 'TextPicture', 'set', 'Set Text Picture', {
        text: 'Plugin test',
      }),
      eventCommand(231, pictureId, '', 0, 0, 120, 120, 100, 100, 255, 0),
      eventCommand(357, 'ButtonPicture', 'set', 'Set Button Picture', {
        pictureId: String(pictureId),
        commonEventId: String(commonEventId),
      }),
    );
    const picture = map._spriteset._pictureContainer.children.find((sprite) => sprite._pictureId === pictureId);
    assert(picture);
    const { width, height, context } = await waitForGame(
      game,
      () => {
        const bitmap = picture.bitmap;
        return bitmap?.mzkp_isTextPicture && bitmap;
      },
      'TextPicture to create a bitmap',
    );
    const pixels = context.getImageData(0, 0, width, height).data;
    expect(pixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);

    expect(game.$gameSwitches.value(2)).toBe(false);
    await clickSprite(game, iframe, picture);
    await waitForGame(game, () => game.$gameSwitches.value(2), 'ButtonPicture to run its common event');

    const menuButton = await waitForGame(game, () => map._menuButton?.visible && map._menuButton, 'map menu button');
    await clickSprite(game, iframe, menuButton);
    const menu = await waitForScene(game, 'Scene_Menu');
    await waitForGame(game, () => menu._commandWindow.isOpen(), 'menu command window');
    expect(menu._commandWindow.maxCols()).toBe(4);
    expect(menu._commandWindow.width).toBe(game.Graphics.boxWidth);
    expect(menu._statusWindow.y).toBe(menu._commandWindow.y + menu._commandWindow.height);
  },
  30_000,
);

async function checkSavefileLayout(game: GameWindow, sceneName: 'Scene_Save' | 'Scene_Load') {
  const scene = await waitForScene(game, sceneName);
  const list = scene._listWindow;
  const status = list.mzkp_statusWindow;
  expect(list.maxCols()).toBe(4);
  expect(status).toBeInstanceOf(game.Window_Base);
  expect(status.y).toBe(list.y + list.height);
  expect(status._savefileId).toBe(list.savefileId());

  list.selectSavefile(list.savefileId() === 2 ? 1 : 2);
  expect(status._savefileId).toBe(list.savefileId());

  const previousX = status.worldTransform.tx;
  status.position.x += 8;
  await waitForGame(game, () => status.worldTransform.tx === previousX + 8, 'savefile window transform');
}

test.each(engines)(
  '$engine opens the AltSaveScreen save and load layouts',
  async (engine) => {
    const { game, map } = await openGame(engine);
    map.callMenu();
    const menu = await waitForScene(game, 'Scene_Menu');
    menu.commandSave();
    await checkSavefileLayout(game, 'Scene_Save');
    game.SceneManager.goto(game.Scene_Load);
    await checkSavefileLayout(game, 'Scene_Load');
  },
  30_000,
);

test('exposes vanilla prototype initializers to OpenMZ plugins', async () => {
  const { game } = await openGame({ engine: 'openmz', pixiVersion: pixiPackage.version });
  for (const group of ['core', 'managers', 'objects', 'scenes', 'sprites', 'windows']) {
    const response = await fetch(`/__plugin-compat__/stock/js/rmmz_${group}.js`);
    expect(response.ok).toBe(true);
    const stock = await response.text();
    for (const [, name] of stock.matchAll(/^([A-Z][\w.]*)\.prototype\.initialize =/gm)) {
      if (name !== 'Tilemap.Renderer') {
        const ctor = name.split('.').reduce<object>((owner, key) => {
          const member: unknown = Object.getOwnPropertyDescriptor(owner, key)?.value;
          assert(typeof member === 'function', name);
          return member;
        }, game);
        assert('prototype' in ctor, name);
        expect(typeof Object.getOwnPropertyDescriptor(ctor.prototype, 'initialize')?.value, name).toBe('function');
      }
    }
  }
}, 30_000);

test.each(engines)(
  '$engine constructs and renders prototype-based scenes and sprites',
  async (engine) => {
    const { game } = await openGame(engine);

    const LegacySprite = defineLegacyConstructor(function LegacySprite(this: LegacySprite, bitmap: GameBitmap) {
      game.Sprite.prototype.initialize.call(this, bitmap);
    }, game.Sprite.prototype);

    const LegacyScene = defineLegacyConstructor<[], Scenes['LegacyScene'], Scenes['LegacyScene'] & { create(): void }>(
      function LegacyScene(this: Scenes['LegacyScene']) {
        game.Scene_Base.prototype.initialize.call(this);
      },
      game.Scene_Base.prototype,
    );
    LegacyScene.prototype.create = function () {
      const bitmap = new game.Bitmap(8, 8);
      bitmap.fillAll('#ff0000');
      this.sprite = new LegacySprite(bitmap);
      this.sprite.position.set(80, 60);
      this.addChild(this.sprite);
    };

    game.SceneManager.goto(LegacyScene);
    const scene = await waitForScene(game, 'LegacyScene');
    const sprite = scene.sprite;
    expect(sprite).toBeInstanceOf(game.Sprite);
    expect(sprite.parent).toBe(scene);
    expect(sprite.getLocalBounds().width).toBe(8);

    sprite.anchor.x = 0.5;
    expect(sprite.getLocalBounds().x).toBe(-4);
    sprite.setFrame(0, 0, 4, 8);
    expect(sprite.getLocalBounds().width).toBe(4);
    expect(sprite.getLocalBounds().x).toBe(-2);
    sprite.position.x += 8;
    await waitForGame(game, () => sprite.worldTransform.tx === 88, 'legacy sprite transform');

    const snapshot = game.Bitmap.snap(scene);
    try {
      expect(snapshot.getPixel(88, 61)).toBe('#ff0000');
    } finally {
      snapshot.destroy();
    }

    const LegacyPoint = defineLegacyConstructor(function LegacyPoint(
      this: { x: number; y: number },
      x: number,
      y: number,
    ) {
      game.Point.prototype.initialize.call(this, x, y);
    }, game.Point.prototype);
    const legacyPoint = new LegacyPoint(12, 34);
    expect(legacyPoint).toBeInstanceOf(game.Point);
    expect([legacyPoint.x, legacyPoint.y]).toEqual([12, 34]);

    const LegacyScreenSprite = defineLegacyConstructor(function LegacyScreenSprite(this: { opacity: number }) {
      game.ScreenSprite.prototype.initialize.call(this);
    }, game.ScreenSprite.prototype);
    const legacyScreen = new LegacyScreenSprite();
    expect(legacyScreen).toBeInstanceOf(game.ScreenSprite);
    expect(legacyScreen.opacity).toBe(0);
  },
  30_000,
);
