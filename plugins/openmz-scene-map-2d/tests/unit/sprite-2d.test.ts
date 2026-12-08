import { Game_SceneCore, Sprite2D } from '@openmz/plugin-scene-core';
import { afterEach, assert, beforeAll, expect, it, vi } from 'vitest';
import { bindMapSprite } from '../../src/render/sprite-2d-view.ts';

const scene = new Game_SceneCore();
const crop = { x: 4, y: 8, width: 24, height: 32 };

beforeAll(() => {
  scene.extendNode<Sprite2D>(Sprite2D.type, { views: { 'openmz-scene-map/2d': bindMapSprite } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface TestRectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

class FakeRectangle implements TestRectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  constructor(x: number, y: number, width: number, height: number) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
  }
}

interface FakeTexture {
  readonly source: object;
  readonly frame: TestRectangle;
  readonly width: number;
  readonly height: number;
  readonly defaultAnchor?: { x: number; y: number };
  readonly destroy: ReturnType<typeof vi.fn>;
}

function makeBaseTexture(width: number, height: number, name: string): FakeTexture {
  return {
    source: { name },
    frame: new FakeRectangle(0, 0, width, height),
    width,
    height,
    destroy: vi.fn(),
  };
}

function setupView() {
  const emptyTexture: FakeTexture = {
    source: { name: 'empty' },
    frame: new FakeRectangle(0, 0, 0, 0),
    width: 0,
    height: 0,
    destroy: vi.fn(),
  };

  const createdTextures: Array<FakeTexture> = [];
  class FakePixiTexture implements FakeTexture {
    static readonly EMPTY = emptyTexture;
    readonly source: object;
    readonly frame: TestRectangle;
    readonly width: number;
    readonly height: number;
    readonly destroy = vi.fn();

    constructor({ source, frame }: { source: object; frame: TestRectangle }) {
      this.source = source;
      this.frame = frame;
      this.width = frame.width;
      this.height = frame.height;
      createdTextures.push(this);
    }
  }

  const displaySprites: Array<FakeDisplaySprite> = [];
  class FakeDisplaySprite {
    texture: FakeTexture;
    anchor = { set: vi.fn() };
    destroy = vi.fn();

    constructor(texture: FakeTexture = emptyTexture) {
      this.texture = texture;
      displaySprites.push(this);
    }
  }

  const pendingTextures = new Map<string, { resolve: (t: FakeTexture) => void; reject: (err: unknown) => void }>();
  const pendingAtlases = new Map<
    string,
    { resolve: (sheet: { textures: Record<string, FakeTexture> }) => void; reject: (err: unknown) => void }
  >();

  const loadTextureSpy = vi.fn(
    (uri: string) =>
      new Promise<FakeTexture>((resolve, reject) => {
        pendingTextures.set(uri, { resolve, reject });
      }),
  );
  const loadAtlasSpy = vi.fn(
    (uri: string) =>
      new Promise<{ textures: Record<string, FakeTexture> }>((resolve, reject) => {
        pendingAtlases.set(uri, { resolve, reject });
      }),
  );

  const cachedTextures = new Map<string, FakeTexture>();
  const cachedAtlases = new Map<string, { textures: Record<string, FakeTexture> }>();
  const getTextureSpy = vi.fn((uri: string) => cachedTextures.get(uri));
  const getAtlasSpy = vi.fn((uri: string) => cachedAtlases.get(uri));

  const catchException = vi.fn();
  vi.stubGlobal('ResourceManager', {
    getTexture: getTextureSpy,
    getAtlas: getAtlasSpy,
    loadTexture: loadTextureSpy,
    loadAtlas: loadAtlasSpy,
  });
  vi.stubGlobal('SceneManager', { catchException });
  vi.stubGlobal(
    'Sprite',
    class {
      visible = true;
      opacity = 255;
      rotation = 0;
      scale = { set: vi.fn() };
      addChild = vi.fn();
    },
  );
  vi.stubGlobal('PIXI', {
    RenderLayer: class {},
    Sprite: FakeDisplaySprite,
    Texture: FakePixiTexture,
    Rectangle: FakeRectangle,
  });

  const sprite = new Sprite();
  const view = { sprite, promptLayer: new PIXI.RenderLayer() };
  return {
    sprite,
    view,
    emptyTexture,
    displaySprites,
    createdTextures,
    pendingTextures,
    pendingAtlases,
    loadTextureSpy,
    loadAtlasSpy,
    catchException,
  };
}

it('registers Sprite2D as a built-in node and round-trips res:// texture, atlas and inherited visible', () => {
  const data = {
    type: 'Sprite2D',
    id: 'oak',
    props: {
      x: 128,
      y: 96,
      visible: false,
      renderLayer: 'below',
      zIndex: -5,
      zAsRelative: false,
      ySort: true,
      texture: 'res://img/pictures/Oak.png',
      atlas: '',
      opacity: 180,
      scaleX: -2,
      scaleY: 1,
      rotation: 0.5,
      columns: 3,
      rows: 2,
      frame: 5,
      region: crop,
    },
    children: [],
  };
  const restored = scene.instantiate(data);
  assert.instanceOf(restored, Sprite2D);
  expect(restored.gridFrameCount).toBe(6);
  expect(scene.serialize(restored)).toEqual(data);
  expect(() => scene.instantiate({ ...data, props: { texture: 'Oak' } })).toThrow(/res:\/\//u);
  expect(() => scene.instantiate({ ...data, props: { atlas: 'res://img/../bad.json' } })).toThrow(/Invalid path/u);
  expect(() => scene.instantiate({ ...data, props: { region: { ...crop, width: 0 } } })).toThrow(/Sprite2D.region/u);
  expect(() => scene.instantiate({ ...data, props: { frame: -1 } })).toThrow(/Sprite2D.frame/u);
  expect(() => scene.instantiate({ ...data, props: { columns: 0 } })).toThrow(/Sprite2D.columns/u);
});

it('renders whole textures and grid-sliced sub-textures while disposing replaced sub-textures without destroying shared sources', async () => {
  const { sprite, view, displaySprites, createdTextures, pendingTextures, loadTextureSpy } = setupView();
  const oakTex = makeBaseTexture(64, 80, 'oak');

  const node = new Sprite2D('oak');
  node.texture = 'res://img/pictures/Oak.png';
  node.columns = 2;
  node.rows = 2;
  node.frame = 3;
  node.region = crop;

  const unbind = scene.bindNodeView(node, 'openmz-scene-map/2d', view);
  const [display] = displaySprites;
  expect(node.gridFrameCount).toBe(4);
  expect(loadTextureSpy).toHaveBeenCalledExactlyOnceWith('res://img/pictures/Oak.png');

  pendingTextures.get('res://img/pictures/Oak.png')?.resolve(oakTex);
  await Promise.resolve();

  expect(display.texture.frame).toEqual(new FakeRectangle(16, 24, 12, 16));
  expect(display.texture.source).toBe(oakTex.source);
  expect(display.anchor.set).toHaveBeenLastCalledWith(0.5, 1);

  const firstFrameTex = createdTextures[0];
  node.frame = 1;
  expect(display.texture.frame).toEqual(new FakeRectangle(16, 8, 12, 16));
  expect(firstFrameTex.destroy).toHaveBeenCalledExactlyOnceWith(false);

  node.region = null;
  expect(display.texture.frame).toEqual(new FakeRectangle(32, 0, 32, 40));

  // Switching to 1x1 without region reuses the base texture directly.
  node.rows = 1;
  node.columns = 1;
  expect(display.texture).toBe(oakTex);

  node.columns = 2;
  expect(display.texture.frame).toEqual(new FakeRectangle(32, 0, 32, 80));
  const lastOwned = createdTextures.at(-1);

  // Display properties sync without overriding host sprite.visible (owned by MapRenderer).
  sprite.visible = false;
  node.visible = true;
  node.opacity = 128;
  node.scaleX = -2;
  node.scaleY = 1.5;
  node.rotation = 0.5;
  expect(sprite.visible).toBe(false);
  expect(sprite.opacity).toBe(128);
  expect(sprite.scale.set).toHaveBeenLastCalledWith(-2, 1.5);
  expect(sprite.rotation).toBe(0.5);

  unbind();
  expect(lastOwned?.destroy).toHaveBeenCalledExactlyOnceWith(false);
  expect(oakTex.destroy).not.toHaveBeenCalled();
  expect(display.destroy).toHaveBeenCalledOnce();
});

it('ignores stale texture/atlas loads after switching sources or unbinding and reports current load errors', async () => {
  const {
    view,
    emptyTexture,
    displaySprites,
    pendingTextures,
    pendingAtlases,
    loadTextureSpy,
    loadAtlasSpy,
    catchException,
  } = setupView();

  const oakTex = makeBaseTexture(64, 80, 'oak');
  const oakFrame: FakeTexture = { ...makeBaseTexture(32, 32, 'atlas'), defaultAnchor: { x: 0.35, y: 0.9 } };
  const lanternFrame: FakeTexture = { ...makeBaseTexture(24, 40, 'atlas'), defaultAnchor: { x: 0.6, y: 0.95 } };

  const node = new Sprite2D('atlas');
  node.texture = 'res://img/trees/Oak.png';
  node.atlas = 'res://img/atlas/old.json';
  node.frame = 'oak';

  const unbind = scene.bindNodeView(node, 'openmz-scene-map/2d', view);
  const [display] = displaySprites;

  node.atlas = 'res://img/atlas/packed.json';
  node.frame = 'lantern';

  // Stale atlas finishes after switching: ignored.
  pendingAtlases.get('res://img/atlas/old.json')?.resolve({ textures: { lantern: oakFrame } });
  await Promise.resolve();
  expect(display.texture).toBe(emptyTexture);

  pendingAtlases.get('res://img/atlas/packed.json')?.resolve({ textures: { oak: oakFrame, lantern: lanternFrame } });
  await Promise.resolve();
  expect(display.texture).toBe(lanternFrame);
  expect(display.anchor.set).toHaveBeenLastCalledWith(0.6, 0.95);

  node.frame = 'oak';
  expect(display.texture).toBe(oakFrame);
  expect(display.anchor.set).toHaveBeenLastCalledWith(0.35, 0.9);
  node.frame = 1;
  expect(display.texture).toBe(lanternFrame);

  // Clearing atlas switches back to texture.
  node.atlas = '';
  expect(loadTextureSpy).toHaveBeenLastCalledWith('res://img/trees/Oak.png');
  pendingTextures.get('res://img/trees/Oak.png')?.resolve(oakTex);
  await Promise.resolve();
  expect(display.texture).toBe(oakTex);

  // Failing current load reports through SceneManager.catchException.
  node.texture = 'res://img/trees/Broken.png';
  const loadError = new Error('network failed');
  pendingTextures.get('res://img/trees/Broken.png')?.reject(loadError);
  await Promise.resolve();
  await Promise.resolve();
  expect(catchException).toHaveBeenCalledExactlyOnceWith(loadError);

  node.texture = 'res://img/trees/Cancelled.png';
  pendingTextures.get('res://img/trees/Cancelled.png')?.reject(new DOMException('Unloaded', 'AbortError'));
  await Promise.resolve();
  expect(catchException).toHaveBeenCalledOnce();

  // Unbinding ignores any subsequent resolution or rejection.
  node.atlas = 'res://img/atlas/pending.json';
  unbind();
  pendingAtlases.get('res://img/atlas/pending.json')?.reject(new Error('stale'));
  await Promise.resolve();
  await Promise.resolve();
  expect(catchException).toHaveBeenCalledOnce();
  expect(loadAtlasSpy.mock.calls).toEqual([
    ['res://img/atlas/old.json'],
    ['res://img/atlas/packed.json'],
    ['res://img/atlas/pending.json'],
  ]);
});
