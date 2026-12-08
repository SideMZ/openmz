import { Bounds, Container, Point, RenderLayer, Texture } from 'pixi.js';
import { afterEach, assert, expect, expectTypeOf, it, vi } from 'vitest';
import { Game_SceneCore, Node, Node2D, ResourceManager } from '@openmz/plugin-scene-core';
import type { AnyNodeScriptDef, JsonValue } from '@openmz/plugin-scene-core';
import type { MapSpriteView } from '../../src/render/renderer.ts';
import type { MapSceneSaveData } from '../../src/runtime/map-scenes.ts';

// RMMZ loads Sprite before evaluating plugins that subclass it.
class MapSprite extends Container {
  anchor = new Point();
  z = 0;
  spriteId = 0;
}

function makeCharacter(z: number, y: number, spriteId: number): Tilemap.Child {
  const char = new MapSprite();
  char.z = z;
  char.y = y;
  char.spriteId = spriteId;
  return char;
}
vi.stubGlobal('Sprite', MapSprite);
const { installSceneMap2D } = await import('../../src/runtime/hooks.ts');
const { compareTilemapChildren } = await import('../../src/render/renderer.ts');

function setup(mapMeta: Record<number, Record<string, string | boolean>> = {}) {
  class Oak extends Node2D {
    static override readonly type: string = 'Oak';
  }
  const scene = new Game_SceneCore();
  scene.register(Oak);
  const camera = { x: 0, y: 0 };
  const destroyed = vi.fn();
  const catchException = vi.fn();

  function setDataMap(mapId: number | null) {
    vi.stubGlobal('$dataMap', mapId === null ? null : { meta: mapMeta[mapId] ?? {} });
  }

  class MapSpriteset {
    declare readonly mapCamera: Spriteset_Map['mapCamera'];
    declare getMapLayer: Spriteset_Map['getMapLayer'];
    declare ensureMapLayer: Spriteset_Map['ensureMapLayer'];
    declare getSceneNodeSprite: Spriteset_Map['getSceneNodeSprite'];
    declare pickSceneNode: Spriteset_Map['pickSceneNode'];
    _baseSprite = new Container();
    _tilemap = new Container();
    initialize() {
      this._baseSprite.addChild(this._tilemap);
    }
    update() {}
    destroy() {
      destroyed();
      this._baseSprite.destroy({ children: true });
    }
  }

  let currentMapId = 1;
  class FakeGameMap {
    setup(mapId: number) {
      currentMapId = mapId;
      setDataMap(mapId);
    }
    mapId() {
      return currentMapId;
    }
    width() {
      return 20;
    }
    height() {
      return 15;
    }
    tileWidth() {
      return 48;
    }
    tileHeight() {
      return 32;
    }
    displayX() {
      return camera.x;
    }
    displayY() {
      return camera.y;
    }
    adjustX(x: number) {
      return x - camera.x;
    }
    adjustY(y: number) {
      return y - camera.y;
    }
    isLoopHorizontal() {
      return false;
    }
    isLoopVertical() {
      return false;
    }
    roundX(x: number) {
      return x;
    }
    roundY(y: number) {
      return y;
    }
    update(_sceneActive: boolean) {}
  }

  interface FakeSaveContents {
    mapId: number;
    openmzSceneMap2d?: MapSceneSaveData;
  }

  let gameMap = new FakeGameMap();
  const dataManager = {
    createGameObjects() {
      gameMap = new FakeGameMap();
      vi.stubGlobal('$gameMap', gameMap);
    },
    makeSaveContents(): FakeSaveContents {
      return { mapId: gameMap.mapId() };
    },
    extractSaveContents(contents: FakeSaveContents) {
      currentMapId = contents.mapId;
    },
  };

  class MapScene {
    _spriteset = new MapSpriteset();
    onMapLoaded() {
      setDataMap(gameMap.mapId());
      this.createSpriteset();
    }
    createSpriteset() {
      this._spriteset.initialize();
      this._spriteset.update();
    }
    isReady() {
      return true;
    }
    update() {
      this._spriteset.update();
    }
    destroy() {
      this._spriteset.destroy();
    }
  }

  vi.stubGlobal(
    'Tilemap',
    class {
      _compareChildOrder() {
        return 0;
      }
    },
  );
  vi.stubGlobal('Sprite', MapSprite);
  vi.stubGlobal('PIXI', { Container, RenderLayer });
  vi.stubGlobal('Graphics', { width: 816, height: 624 });
  vi.stubGlobal('Spriteset_Map', MapSpriteset);
  vi.stubGlobal('Game_Map', FakeGameMap);
  vi.stubGlobal('DataManager', dataManager);
  vi.stubGlobal('SceneManager', { catchException });
  vi.stubGlobal('Scene_Map', MapScene);
  vi.stubGlobal('$gameScene', scene);
  vi.stubGlobal('$gameMap', gameMap);
  vi.stubGlobal('$dataMap', null);

  vi.stubGlobal('$gameMapScenes', undefined);
  installSceneMap2D();
  dataManager.createGameObjects();

  function restoreRoot(type: string, id = 'map') {
    dataManager.extractSaveContents({
      mapId: 1,
      openmzSceneMap2d: { 1: { type, id, props: {}, children: [] } },
    });
    const root = $gameMapScenes.currentRoot();
    assert.isDefined(root);
    return root;
  }

  return {
    Oak,
    scene,
    camera,
    MapScene,
    MapSpriteset,
    destroyed,
    restoreRoot,
    dataManager,
    setDataMap,
    getGameMap: () => gameMap,
    catchException,
  };
}

afterEach(() => {
  ResourceManager.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('binds registered subtypes, projects foot positions and worldVisible, and rebinds after returning to the map', () => {
  const { Oak, scene, MapScene, camera, restoreRoot } = setup();
  class Pine extends Oak {}
  const views: Array<MapSpriteView> = [];
  const release = vi.fn();
  const overlays: Array<MapSpriteView> = [];
  scene.extendNode<InstanceType<typeof Oak>>('Oak', {
    views: {
      'openmz-scene-map/2d'(node, view) {
        expectTypeOf(node).toEqualTypeOf<InstanceType<typeof Oak>>();
        expectTypeOf(view).toEqualTypeOf<MapSpriteView>();
        views.push(view);
        return release;
      },
    },
  });
  scene.extendNode('Oak', {
    views: {
      'openmz-scene-map/2d'(_node, view) {
        overlays.push(view);
      },
    },
  });
  const root = restoreRoot('Node2D', 'area');
  assert.instanceOf(root, Node2D);
  const group = root.addChild(new Node('trees'));
  const pine = group.addChild(new Pine('pine'));
  root.x = 100;
  pine.x = 20;
  pine.y = 83;
  expect($gameMapScenes.root(1)).toBe(root);

  const map = new MapScene();
  map.createSpriteset();
  const [{ sprite, promptLayer }] = views;
  expect(overlays[0]).toBe(views[0]);
  expect(map._spriteset._tilemap.children).toEqual([sprite]);
  expect([sprite.parent, sprite.anchor.x, sprite.anchor.y, sprite.z, sprite.visible]).toEqual([
    map._spriteset._tilemap,
    0.5,
    1,
    3,
    true,
  ]);
  const layersRoot = map._spriteset._baseSprite.children[1];
  expect(map._spriteset._baseSprite.children).toEqual([map._spriteset._tilemap, layersRoot]);
  expect(map._spriteset.getMapLayer?.('prompt')).toBe(promptLayer);
  expect(layersRoot.children).toEqual([promptLayer]);
  expect([sprite.x, sprite.y]).toEqual([120, 83]);

  // Parent Node2D visibility propagates through logical Node groups.
  root.visible = false;
  // Scene_Map.terminate updates the spriteset directly before taking the menu snapshot.
  map._spriteset.update();
  expect(sprite.visible).toBe(false);
  root.visible = true;
  map.update();
  expect(sprite.visible).toBe(true);

  camera.x = 0.5;
  camera.y = 1;
  root.y = 4;
  map.update();
  expect([sprite.x, sprite.y]).toEqual([96, 55]);
  camera.x += 0.25 / 48;
  camera.y += 0.25 / 32;
  map.update();
  expect([sprite.x, sprite.y]).toEqual([95, 54]);
  root.removeChild(group);
  root.addChild(group);
  map.update();
  expect(views).toHaveLength(1);
  root.removeChild(group);
  map.update();
  expect(sprite.destroyed).toBe(true);
  expect(release).toHaveBeenCalledOnce();
  group.addChild(new Oak('detached'));
  map.update();
  expect(views).toHaveLength(1);
  root.addChild(group);
  map.update();
  expect(views).toHaveLength(3);
  expect(views[2].promptLayer).toBe(promptLayer);
  map.destroy();
  expect(promptLayer.destroyed).toBe(true);
  const returned = new MapScene();
  returned.createSpriteset();
  expect(returned._spriteset._tilemap.children).toHaveLength(2);
  expect(views[3].promptLayer).not.toBe(promptLayer);
  returned.destroy();
  expect(release).toHaveBeenCalledTimes(5);
});

it('exposes the sprite to plugins during binding and removes it before unbinding', () => {
  const { Oak, scene, MapScene, restoreRoot } = setup();
  const map = new MapScene();
  scene.extendNode<InstanceType<typeof Oak>>('Oak', {
    views: {
      'openmz-scene-map/2d'(node, { sprite }) {
        expect(map._spriteset.getSceneNodeSprite?.(node)).toBe(sprite);
        return () => expect(map._spriteset.getSceneNodeSprite?.(node)).toBeUndefined();
      },
    },
  });
  restoreRoot('Oak');
  map.createSpriteset();
  map.destroy();
});

it('reuses world positions on camera moves and updates only affected subtrees after reparenting', () => {
  const { Oak, scene, MapScene, camera, getGameMap, restoreRoot } = setup();
  scene.extendNode('Oak', { views: { 'openmz-scene-map/2d': vi.fn() } });
  const root = restoreRoot('Node');
  const grove = root.addChild(new Node2D('grove'));
  const first = grove.addChild(new Oak('first'));
  const second = grove.addChild(new Oak('second'));
  const hill = root.addChild(new Node2D('hill'));
  hill.x = 96;
  const map = new MapScene();
  map.createSpriteset();
  const [a, b] = map._spriteset._tilemap.children;
  const project = vi.spyOn(getGameMap(), 'adjustX');
  const readParent = vi.spyOn(grove, 'x', 'get');

  map.update();
  expect(project).not.toHaveBeenCalled();
  first.x = 12;
  map.update();
  expect(project).toHaveBeenCalledOnce();
  expect([a.x, b.x]).toEqual([12, 0]);

  camera.x = 0.5;
  map.update();
  expect([a.x, b.x]).toEqual([-12, -24]);
  expect(readParent).not.toHaveBeenCalled();

  project.mockClear();
  second.x = 24;
  grove.x = 48;
  map.update();
  expect(readParent).toHaveBeenCalledOnce();
  expect(project).toHaveBeenCalledTimes(2);
  expect([a.x, b.x]).toEqual([36, 48]);

  grove.removeChild(first);
  hill.addChild(first);
  map.update();
  expect(a.x).toBe(84);
  project.mockClear();
  hill.visible = false;
  map.update();
  expect(project).toHaveBeenCalledOnce();
  expect([a.visible, b.visible]).toEqual([false, true]);
  map.destroy();
});

it('loads map scenes declared in map note meta, skips unbound maps, and persists across saves', async () => {
  const { Oak, scene, MapScene, dataManager, getGameMap } = setup({
    1: { scene: ' res://data/scenes/Map001.json ' },
    2: { scene: 'res://data/scenes/Town.json' },
  });
  const events: Array<string> = [];
  class TracedOak extends Oak {
    static override readonly type = 'TracedOak';
    override onEnterTree(): void {
      events.push(`enter:${this.id}`);
    }
    override onReady(): void {
      events.push(`ready:${this.id}`);
    }
    override onExitTree(): void {
      events.push(`exit:${this.id}`);
    }
  }
  scene.register(TracedOak);
  const bound = vi.fn();
  scene.extendNode('TracedOak', { views: { 'openmz-scene-map/2d': bound } });

  const files = new Map<string, JsonValue>([
    [
      'res://data/scenes/Map001.json',
      {
        type: 'Node',
        id: 'map1',
        props: {},
        children: [{ type: 'TracedOak', id: 'oak1', props: { x: 48, y: 64, visible: true }, children: [] }],
      },
    ],
    [
      'res://data/scenes/Town.json',
      {
        type: 'Node',
        id: 'map2',
        props: {},
        children: [{ type: 'TracedOak', id: 'oak2', props: { x: 96, y: 32, visible: true }, children: [] }],
      },
    ],
  ]);

  let releaseMap1: (() => void) | undefined;
  const loadSpy = vi.spyOn(ResourceManager, 'loadJson').mockImplementation((uri: string) => {
    const data = files.get(uri);
    if (!data) {
      return Promise.reject(new Error(`Missing ${uri}`));
    }
    if (uri === 'res://data/scenes/Map001.json') {
      return new Promise((resolve) => {
        releaseMap1 = () => resolve(data);
      });
    }
    return Promise.resolve(data);
  });

  // Entering Map 1 triggers async scene load from <scene:...> and blocks Scene_Map.isReady until loaded.
  expect($gameMapScenes.currentRoot()).toBeUndefined();
  expect($gameMapScenes.root(2)).toBeUndefined();
  expect(loadSpy).not.toHaveBeenCalled();
  getGameMap().setup(1);
  const mapScene = new MapScene();
  mapScene.createSpriteset();
  expect(mapScene.isReady()).toBe(false);
  expect($gameMapScenes.currentRoot()).toBeUndefined();
  expect($gameMapScenes.root(1)).toBeUndefined();

  releaseMap1?.();
  await Promise.resolve();
  await Promise.resolve();
  expect(mapScene.isReady()).toBe(true);
  expect(events).toEqual(['enter:oak1', 'ready:oak1']);

  mapScene.update();
  expect(bound).toHaveBeenCalledTimes(1);

  // Pushing a menu destroys the spriteset view, then returning recreates it without deactivating the tree.
  mapScene.destroy();
  expect(events).toEqual(['enter:oak1', 'ready:oak1']);
  const returned = new MapScene();
  returned.onMapLoaded();
  expect(bound).toHaveBeenCalledTimes(2);
  expect(events).toEqual(['enter:oak1', 'ready:oak1']);

  // Mutate Map 1 state at runtime, then transfer to Map 2.
  const firstRoot = $gameMapScenes.currentRoot();
  const oak1 = firstRoot?.getNode('oak1');
  assert.instanceOf(oak1, TracedOak);
  oak1.x = 120;
  oak1.visible = false;

  getGameMap().setup(2);
  await Promise.resolve();
  await Promise.resolve();
  expect(events).toEqual(['enter:oak1', 'ready:oak1', 'exit:oak1', 'enter:oak2', 'ready:oak2']);

  expect($gameMapScenes.currentRoot()?.id).toBe('map2');
  expect($gameMapScenes.root(1)).toBe(firstRoot);

  // Map 3 has no <scene:...> meta tag, so it does not fetch anything.
  getGameMap().setup(3);
  await Promise.resolve();
  expect($gameMapScenes.root(3)).toBeUndefined();
  expect(events).toEqual(['enter:oak1', 'ready:oak1', 'exit:oak1', 'enter:oak2', 'ready:oak2', 'exit:oak2']);
  expect(loadSpy).toHaveBeenCalledTimes(2);

  // Switch back to Map 1 (already instantiated: re-enters without re-readying or re-fetching).
  getGameMap().setup(1);
  expect(events).toEqual([
    'enter:oak1',
    'ready:oak1',
    'exit:oak1',
    'enter:oak2',
    'ready:oak2',
    'exit:oak2',
    'enter:oak1',
  ]);
  expect(loadSpy.mock.calls.filter(([uri]) => uri === 'res://data/scenes/Map001.json')).toHaveLength(1);

  // Save game, reset via createGameObjects, then restore via extractSaveContents.
  const previousGame = $gameMapScenes;
  const saved = dataManager.makeSaveContents();
  events.length = 0;
  dataManager.createGameObjects();
  expect($gameMapScenes).not.toBe(previousGame);
  expect(previousGame.currentRoot()).toBeUndefined();
  expect(events).toEqual(['exit:oak1']);
  expect($gameMapScenes.root(1)).toBeUndefined();

  dataManager.extractSaveContents(saved);
  expect(events).toEqual(['exit:oak1', 'enter:oak1', 'ready:oak1']);
  expect($gameMapScenes.currentRoot()).toBe($gameMapScenes.root(1));
  const restoredOak1 = $gameMapScenes.currentRoot()?.getNode('oak1');
  assert.instanceOf(restoredOak1, TracedOak);
  expect([restoredOak1.x, restoredOak1.y, restoredOak1.visible]).toEqual([120, 64, false]);
  expect($gameMapScenes.root(2)?.getNode('oak2')).toBeInstanceOf(TracedOak);
  returned.destroy();
});

it.each(['resolve', 'reject'] as const)('ignores an old game load when it finishes with %s', async (result) => {
  const { dataManager, getGameMap, catchException, scene } = setup({
    1: { scene: 'res://data/scenes/Map001.json' },
  });
  let resolveOld!: (value: JsonValue) => void;
  let rejectOld!: (error: Error) => void;
  const oldLoad = new Promise<JsonValue>((resolve, reject) => {
    resolveOld = resolve;
    rejectOld = reject;
  });
  const data = { type: 'Oak', id: 'oak', props: {}, children: [] };
  vi.spyOn(ResourceManager, 'loadJson').mockReturnValueOnce(oldLoad).mockResolvedValueOnce(data);
  const instantiate = vi.spyOn(scene, 'instantiate');
  getGameMap().setup(1);
  const previous = $gameMapScenes;
  dataManager.createGameObjects();
  getGameMap().setup(1);
  if (result === 'resolve') {
    resolveOld(data);
  } else {
    rejectOld(new Error('obsolete load'));
  }
  await vi.waitFor(() => expect($gameMapScenes.currentRoot()?.id).toBe('oak'));
  expect(previous.root(1)).toBeUndefined();
  expect(instantiate).toHaveBeenCalledTimes(1);
  expect(catchException).not.toHaveBeenCalled();
});

it('reports a failed map load once even when the scene mounts its spriteset', async () => {
  const { MapScene, getGameMap, catchException } = setup({
    1: { scene: 'res://data/scenes/Map001.json' },
  });
  const error = new Error('Invalid map JSON');
  vi.spyOn(ResourceManager, 'loadJson').mockRejectedValue(error);
  getGameMap().setup(1);
  const map = new MapScene();
  map.createSpriteset();
  await vi.waitFor(() => expect(catchException).toHaveBeenCalledExactlyOnceWith(error));
  map.destroy();
});

it.each([{ scene: true }, { scene: '   ' }, { scene: 'data/scenes/Map001.json' }])(
  'reports invalid <scene:...> map meta tag %o',
  (meta) => {
    const { getGameMap, catchException } = setup({ 1: meta });
    const loadSpy = vi.spyOn(ResourceManager, 'loadJson');
    getGameMap().setup(1);
    expect(loadSpy).not.toHaveBeenCalled();
    expect(catchException).toHaveBeenCalledOnce();
    expect(catchException.mock.calls[0]?.[0]).toBeInstanceOf(TypeError);
  },
);

it('stores loaded scene roots by map ID', () => {
  const { dataManager, restoreRoot } = setup();
  restoreRoot('Node', 'forest');
  expect(dataManager.makeSaveContents().openmzSceneMap2d).toEqual({
    1: { type: 'Node', id: 'forest', props: {}, children: [] },
  });
});

it('loads the scene from map meta in Scene_Map.onMapLoaded when restoring a save without saved map scenes', async () => {
  const { dataManager, MapScene } = setup({ 1: { scene: 'res://data/scenes/Map001.json' } });
  const load = vi.spyOn(ResourceManager, 'loadJson').mockResolvedValueOnce({
    type: 'Oak',
    id: 'oak',
    props: {},
    children: [],
  });
  dataManager.extractSaveContents({ mapId: 1 });
  expect(load).not.toHaveBeenCalled();
  const map = new MapScene();
  map.onMapLoaded();
  expect(map.isReady()).toBe(false);
  await vi.waitFor(() => expect(map.isReady()).toBe(true));
  expect($gameMapScenes.root(1)?.id).toBe('oak');
  expect(load).toHaveBeenCalledExactlyOnceWith('res://data/scenes/Map001.json');
  map.destroy();
});

it('mounts only the spriteset created by Scene_Map', () => {
  const { scene, MapScene, MapSpriteset, restoreRoot } = setup();
  const bind = vi.fn();
  scene.extendNode('Oak', { views: { 'openmz-scene-map/2d': bind } });
  restoreRoot('Oak', 'oak');
  const other = new MapSpriteset();
  other.initialize();
  other.update();
  expect(bind).not.toHaveBeenCalled();
  const map = new MapScene();
  map.createSpriteset();
  expect(bind).toHaveBeenCalledOnce();
  expect(other._tilemap.children).toHaveLength(0);
  other.destroy();
  map.destroy();
});

it('keeps nodes with only unrelated channel hooks in the logical tree', () => {
  const { scene, MapScene, restoreRoot } = setup();
  const debug = vi.fn();
  scene.extendNode('Oak', { views: { 'debug/bounds': debug } });
  const root = restoreRoot('Oak', 'logical');
  const map = new MapScene();
  map.createSpriteset();
  expect(map._spriteset._tilemap.children).toHaveLength(0);
  expect(debug).not.toHaveBeenCalled();
  expect(scene.serialize(root).type).toBe('Oak');
  map.destroy();
});

it('rebinds a mounted spriteset when the game objects are recreated', () => {
  const { dataManager, scene, MapScene, restoreRoot } = setup();
  const clean = vi.fn();
  scene.extendNode('Oak', { views: { 'openmz-scene-map/2d': () => clean } });
  const map = new MapScene();
  map.createSpriteset();
  const layersRoot = map._spriteset._baseSprite.children[1];
  expect(map._spriteset._baseSprite.children).toEqual([map._spriteset._tilemap, layersRoot]);
  restoreRoot('Oak', 'a');
  map.update();
  const first = map._spriteset._tilemap.children[0];
  dataManager.createGameObjects();
  restoreRoot('Oak', 'b');
  map.update();
  expect(first.destroyed).toBe(true);
  expect(map._spriteset._tilemap.children).toHaveLength(1);
  dataManager.createGameObjects();
  map.update();
  expect(map._spriteset._tilemap.children).toEqual([]);
  expect(map._spriteset._baseSprite.children).toEqual([map._spriteset._tilemap, layersRoot]);
  expect(clean).toHaveBeenCalledTimes(2);
  map.destroy();
});

it('detaches a pending bitmap before its node sprite is destroyed', () => {
  const { scene, MapScene, restoreRoot } = setup();
  const pending = { isReady: () => false };
  const blank = { isReady: () => true };
  const loadPicture = vi.fn(() => blank);
  vi.stubGlobal('ImageManager', { loadPicture });
  scene.extendNode('Oak', {
    views: {
      'openmz-scene-map/2d'(_node, { sprite }) {
        Object.assign(sprite, { bitmap: pending });
      },
    },
  });
  const map = new MapScene();
  restoreRoot('Oak', 'loading');
  map.createSpriteset();
  const [sprite] = map._spriteset._tilemap.children;
  map.destroy();
  expect(loadPicture).toHaveBeenCalledWith('');
  expect(sprite).toHaveProperty('bitmap', blank);
  expect(sprite.destroyed).toBe(true);
});

it('releases partially bound views on failure and still runs engine destruction after a failing cleanup', () => {
  const { Oak, scene, MapScene, destroyed, restoreRoot } = setup();
  const root = restoreRoot('Node', 'grove');
  root.addChild(new Oak('a'));
  root.addChild(new Oak('b'));
  let fail = true;
  const released: Array<string> = [];
  scene.extendNode('Oak', {
    views: {
      'openmz-scene-map/2d'(node) {
        if (node.id === 'b' && fail) {
          throw new Error('bind failed');
        }
        return () => {
          released.push(node.id);
          if (!fail) {
            throw new Error('cleanup failed');
          }
        };
      },
    },
  });
  const map = new MapScene();
  expect(() => map.createSpriteset()).toThrow('bind failed');
  expect(map._spriteset._baseSprite.children).toHaveLength(2);
  expect(map._spriteset._tilemap.children).toHaveLength(0);
  expect(released).toEqual(['a']);
  fail = false;
  map.update();
  expect(() => map.destroy()).toThrow(AggregateError);
  expect(released).toEqual(['a', 'a', 'b']);
  expect(destroyed).toHaveBeenCalledOnce();
});

it('preloads referenced prefabs when loading a static map scene and saves expanded state', async () => {
  const { Oak, scene, MapScene, dataManager, getGameMap } = setup({
    1: { scene: 'res://data/scenes/Map001.json' },
  });
  const bound = vi.fn();
  scene.extendNode('Oak', { views: { 'openmz-scene-map/2d': bound } });

  const files = new Map<string, JsonValue>([
    [
      'res://data/prefabs/oak.json',
      {
        type: 'Node2D',
        id: 'oak_prefab',
        props: { x: 0, y: 0, visible: true },
        children: [{ type: 'Oak', id: 'trunk', props: { x: 4, y: 8, visible: true }, children: [] }],
      },
    ],
    [
      'res://data/scenes/Map001.json',
      {
        type: 'Node',
        id: 'map1',
        props: {},
        children: [
          {
            id: 'oak_01',
            scene: 'res://data/prefabs/oak.json',
            props: { x: 100, y: 50 },
            overrides: { trunk: { visible: false } },
          },
        ],
      },
    ],
  ]);

  vi.spyOn(ResourceManager, 'loadJson').mockImplementation((uri: string) => {
    const value = files.get(uri);
    return value ? Promise.resolve(structuredClone(value)) : Promise.reject(new Error(`Missing ${uri}`));
  });

  getGameMap().setup(1);
  const mapScene = new MapScene();
  mapScene.createSpriteset();
  await vi.waitFor(() => expect(mapScene.isReady()).toBe(true));

  mapScene.update();
  expect(bound).toHaveBeenCalledTimes(1);

  const trunk = $gameMapScenes.currentRoot()?.getNode('oak_01/trunk');
  assert.instanceOf(trunk, Oak);
  expect([trunk.worldX, trunk.worldY, trunk.visible]).toEqual([104, 58, false]);

  // Saved map data is expanded and restores synchronously without re-fetching prefabs.
  const saved = dataManager.makeSaveContents();
  scene.clearScenes();
  dataManager.createGameObjects();
  dataManager.extractSaveContents(saved);
  const restoredTrunk = $gameMapScenes.currentRoot()?.getNode('oak_01/trunk');
  assert.instanceOf(restoredTrunk, Oak);
  expect([restoredTrunk.worldX, restoredTrunk.worldY, restoredTrunk.visible]).toEqual([104, 58, false]);
  mapScene.destroy();
});

it('picks the topmost overlapping node according to tilemap draw order (renderLayer, zIndex, ySort, treeOrder)', () => {
  const { Oak, scene, MapScene, restoreRoot } = setup();
  const bounds = new Bounds(0, 0, 32, 32);
  scene.extendNode('Oak', {
    views: {
      'openmz-scene-map/2d'(_node, { sprite }) {
        vi.spyOn(sprite, 'getBounds').mockReturnValue(bounds);
      },
    },
  });
  const root = restoreRoot('Node', 'map');
  const ground = root.addChild(new Oak('ground'));
  ground.renderLayer = 'below';
  ground.zIndex = 100;
  const standingBack = root.addChild(new Oak('standingBack'));
  standingBack.renderLayer = 'same';
  standingBack.ySort = true;
  standingBack.y = 100;
  const standingFront = root.addChild(new Oak('standingFront'));
  standingFront.renderLayer = 'same';
  standingFront.ySort = true;
  standingFront.y = 200;

  const map = new MapScene();
  map.createSpriteset();

  // Higher renderLayer ('same') beats lower renderLayer ('below') even with a smaller zIndex,
  // and within ySort, larger Y draws on top.
  expect(map._spriteset.pickSceneNode?.(10, 20)).toBe(standingFront);

  // Raising zIndex on standingBack puts it above standingFront on the same renderLayer.
  standingBack.zIndex = 5;
  map.update();
  expect(map._spriteset.pickSceneNode?.(10, 20)).toBe(standingBack);

  // Promoting ground to 'above' beats both 'same' nodes.
  ground.renderLayer = 'above';
  map.update();
  expect(map._spriteset.pickSceneNode?.(10, 20)).toBe(ground);
  map.destroy();
});

it('sorts scene sprites with vanilla characters by renderLayer, worldZIndex, ySort rigid subtrees, and tree order', () => {
  const { Oak, scene, MapScene, restoreRoot } = setup();
  scene.extendNode('Oak', { views: { 'openmz-scene-map/2d': vi.fn() } });
  const root = restoreRoot('Node', 'map');

  // Ground layer (below, ySort = false): ordered by zIndex then treeOrder regardless of y.
  const ground = root.addChild(new Node2D('ground'));
  ground.renderLayer = 'below';
  const carpet = ground.addChild(new Oak('carpet'));
  carpet.y = 300;
  carpet.zIndex = -10;
  const leaf = ground.addChild(new Oak('leaf'));
  leaf.y = 100; // higher on screen than carpet, still draws after carpet!
  leaf.zIndex = 0;
  const flower = ground.addChild(new Oak('flower'));
  flower.y = 50; // higher on screen than leaf, still draws after leaf by tree order!
  flower.zIndex = 0;

  // World layer (same, ySort = true): rigid building prefab shares foot Y against player, sorts internally by tree order.
  const world = root.addChild(new Node2D('world'));
  world.renderLayer = 'same';
  world.ySort = true;

  const house = world.addChild(new Node2D('house'));
  house.y = 200; // house foot at y = 200, ySort = false -> rigid visual unit
  const wall = house.addChild(new Oak('wall'));
  wall.y = 0;
  const roof = house.addChild(new Oak('roof'));
  roof.y = -96; // visually at y = 104, but shares house sortY = 200!
  const sign = house.addChild(new Oak('sign'));
  sign.y = -48; // visually at y = 152, shares house sortY = 200, draws after roof by tree order!

  const canopy = root.addChild(new Oak('canopy'));
  canopy.renderLayer = 'above';
  canopy.y = 10;

  const map = new MapScene();
  map.createSpriteset();

  const spriteOf = (node: Node2D): Tilemap.Child => {
    const sprite = map._spriteset.getSceneNodeSprite?.(node);
    assert.isDefined(sprite);
    return sprite;
  };
  expect(Tilemap.prototype._compareChildOrder).toBe(compareTilemapChildren);
  const playerBehind = makeCharacter(3, 150, 10);
  const playerFront = makeCharacter(3, 220, 11);

  const orderWithPlayerBehind = [
    spriteOf(canopy),
    spriteOf(sign),
    spriteOf(roof),
    spriteOf(wall),
    playerBehind,
    spriteOf(flower),
    spriteOf(leaf),
    spriteOf(carpet),
  ].sort(compareTilemapChildren);

  expect(orderWithPlayerBehind).toEqual([
    spriteOf(carpet),
    spriteOf(leaf),
    spriteOf(flower),
    playerBehind,
    spriteOf(wall),
    spriteOf(roof),
    spriteOf(sign),
    spriteOf(canopy),
  ]);

  const orderWithPlayerFront = [spriteOf(sign), spriteOf(roof), spriteOf(wall), playerFront].sort(
    compareTilemapChildren,
  );
  expect(orderWithPlayerFront).toEqual([spriteOf(wall), spriteOf(roof), spriteOf(sign), playerFront]);

  map.destroy();
});

it('keeps adjacent building sprites seam-free when camera display coordinates land on repeating tile fractions', () => {
  const { Oak, scene, MapScene, camera, getGameMap, restoreRoot } = setup();
  scene.extendNode('Oak', { views: { 'openmz-scene-map/2d': vi.fn() } });
  vi.spyOn(getGameMap(), 'tileHeight').mockReturnValue(48);

  const root = restoreRoot('Node2D', 'inn');
  const roof = root.addChild(new Oak('roof'));
  roof.y = 624;
  const eaves = root.addChild(new Oak('eaves'));
  eaves.y = 672;
  const wall = root.addChild(new Oak('wall'));
  wall.y = 720;

  const map = new MapScene();
  map.createSpriteset();

  const roofSprite = map._spriteset.getSceneNodeSprite?.(roof);
  const eavesSprite = map._spriteset.getSceneNodeSprite?.(eaves);
  const wallSprite = map._spriteset.getSceneNodeSprite?.(wall);
  assert.isDefined(roofSprite);
  assert.isDefined(eavesSprite);
  assert.isDefined(wallSprite);

  // Reproduces pushing up against the inn wall collider (foot y = 742 => displayY = 406 / 48).
  for (let pixelY = 380; pixelY <= 430; pixelY++) {
    camera.y = pixelY / 48;
    map.update();
    expect(eavesSprite.y - roofSprite.y).toBe(48);
    expect(wallSprite.y - roofSprite.y).toBe(96);
  }

  map.destroy();
});

it('preloads deduplicated texture resources during map activation and mounts synchronously in Scene_Map.isReady', async () => {
  const { Prop } = await import('@openmz/plugin-scene-core');
  const { scene, MapScene, getGameMap } = setup({
    1: { scene: 'res://data/scenes/Map001.json' },
  });
  const TexturedProp = Node.make({
    type: 'TexturedProp',
    extends: Node2D,
    exports: {
      texture: Prop.resource({ default: '', kind: 'texture' }),
    },
  });
  scene.register(TexturedProp);

  let resolveTexture!: (value: Texture) => void;
  const loadedTexture = Texture.EMPTY;
  const getTexture = vi.spyOn(ResourceManager, 'getTexture').mockReturnValue(undefined);
  const loadTexture = vi.spyOn(ResourceManager, 'loadTexture').mockImplementation(
    () =>
      new Promise<Texture>((resolve) => {
        resolveTexture = (value) => {
          getTexture.mockReturnValue(value);
          resolve(value);
        };
      }),
  );

  const bound = vi.fn();
  scene.extendNode('TexturedProp', {
    views: {
      'openmz-scene-map/2d'() {
        bound();
      },
    },
  });
  vi.spyOn(ResourceManager, 'loadJson').mockResolvedValueOnce({
    type: 'Node',
    id: 'map1',
    props: {},
    children: [
      { type: 'TexturedProp', id: 'a', props: { texture: 'res://img/trees/Oak.png' }, children: [] },
      { type: 'TexturedProp', id: 'b', props: { texture: 'res://img/trees/Oak.png' }, children: [] },
    ],
  });

  getGameMap().setup(1);
  const mapScene = new MapScene();
  mapScene.createSpriteset();

  // Deduplicated texture load starts before Scene_Map.isReady returns true.
  await vi.waitFor(() => expect(loadTexture).toHaveBeenCalledExactlyOnceWith('res://img/trees/Oak.png'));
  expect(mapScene.isReady()).toBe(false);
  expect(bound).not.toHaveBeenCalled();

  resolveTexture(loadedTexture);
  await vi.waitFor(() => expect(mapScene.isReady()).toBe(true));
  // Scene tree is mounted synchronously inside isReady(), before start() or update().
  expect(bound).toHaveBeenCalledTimes(2);
  expect(mapScene._spriteset._tilemap.children).toHaveLength(2);
  mapScene.destroy();
});

it('cancels map resource preloading without reporting a loading error', async () => {
  const { scene } = setup();
  const { Game_MapScenes } = await import('../../src/runtime/map-scenes.ts');
  const maps = new Game_MapScenes(scene);
  vi.spyOn(ResourceManager, 'loadJson').mockResolvedValue({
    type: 'Sprite2D',
    id: 'hero',
    props: { texture: 'res://img/hero.png' },
    children: [],
  });
  vi.spyOn(ResourceManager, 'getTexture').mockReturnValue(undefined);
  vi.spyOn(ResourceManager, 'loadTexture').mockRejectedValue(new DOMException('Unloaded', 'AbortError'));
  await expect(maps.activateMap(1, 'res://scene.json')).resolves.toBeUndefined();
  expect(maps.status).toBe('idle');
  expect(maps.isReady(1)).toBe(true);
});

it('renders wrapped sprite copies across looping map seams and hides clones when away from edges', () => {
  const { Oak, scene, MapScene, camera, getGameMap, restoreRoot } = setup();
  const map = getGameMap();
  vi.spyOn(map, 'width').mockReturnValue(17);
  vi.spyOn(map, 'height').mockReturnValue(13);
  vi.spyOn(map, 'tileWidth').mockReturnValue(48);
  vi.spyOn(map, 'tileHeight').mockReturnValue(48);
  vi.spyOn(map, 'isLoopHorizontal').mockReturnValue(true);
  vi.spyOn(map, 'isLoopVertical').mockReturnValue(true);

  const localBounds = new Bounds(-24, -48, 24, 0);
  const cleanup = vi.fn();
  scene.extendNode('Oak', {
    views: {
      'openmz-scene-map/2d'(_node, { sprite }) {
        vi.spyOn(sprite, 'getLocalBounds').mockReturnValue(localBounds);
        return cleanup;
      },
    },
  });

  const root = restoreRoot('Node2D', 'loopMap');
  const sign = root.addChild(new Oak('sign'));
  sign.x = 216;
  sign.y = 168;

  // Position camera so y=168 straddles the top/bottom seam (top copy at y=12, bottom copy at y=636).
  camera.x = 0;
  camera.y = 156 / 48;

  const mapScene = new MapScene();
  mapScene.createSpriteset();

  const visibleChildren = () => mapScene._spriteset._tilemap.children.filter((child) => child.visible);
  expect(visibleChildren().map((child) => [child.x, child.y])).toEqual([
    [216, 12],
    [216, 636],
  ]);

  // Scroll away from the seam so only one copy is visible -> wrap clone hides cleanly.
  camera.y = 0;
  mapScene.update();
  expect(visibleChildren().map((child) => [child.x, child.y])).toEqual([[216, 168]]);

  // Scroll to corner seam (both X and Y straddle) -> 4 visible copies (primary + 3 clones).
  camera.x = 210 / 48;
  camera.y = 156 / 48;
  mapScene.update();
  expect(visibleChildren()).toHaveLength(4);

  // Destroying spriteset cleans up primary and all clones.
  mapScene.destroy();
  expect(cleanup).toHaveBeenCalledTimes(4);
});

it('drives node onUpdate with configurable fixedDeltaTime and timeScale', () => {
  const { scene, getGameMap, restoreRoot } = setup();
  const seen: Array<number> = [];
  class TickerNode extends Node2D {
    static override readonly type = 'TickerNode';
    override onUpdate(dt: number): void {
      seen.push(dt);
    }
  }
  scene.register(TickerNode);

  const root = restoreRoot('Node2D', 'root');
  root.addChild(new TickerNode('ticker'));

  const map = getGameMap();
  expect($gameMapScenes.fixedDeltaTime).toBeCloseTo(1 / 60, 10);
  expect($gameMapScenes.timeScale).toBe(1);

  map.update(true);
  expect(seen).toEqual([1 / 60]);

  map.update(false);
  expect(seen).toHaveLength(1);

  $gameMapScenes.timeScale = 0.5;
  map.update(true);
  expect(seen[1]).toBeCloseTo(1 / 120, 10);

  $gameMapScenes.timeScale = 0;
  map.update(true);
  expect(seen).toHaveLength(2);

  $gameMapScenes.fixedDeltaTime = 1 / 120;
  $gameMapScenes.timeScale = 2;
  map.update(true);
  expect(seen[2]).toBeCloseTo(1 / 60, 10);

  expect(() => {
    $gameMapScenes.fixedDeltaTime = 0;
  }).toThrow(RangeError);
  expect(() => {
    $gameMapScenes.fixedDeltaTime = Number.NaN;
  }).toThrow(RangeError);
  expect(() => {
    $gameMapScenes.timeScale = -1;
  }).toThrow(RangeError);
  expect(() => {
    $gameMapScenes.update(-0.1);
  }).toThrow(RangeError);

  $gameMapScenes.reset();
  expect($gameMapScenes.timeScale).toBe(1);
  expect($gameMapScenes.fixedDeltaTime).toBeCloseTo(1 / 120, 10);
});

it('blocks Scene_Map.isReady and prevents Scene_Map.onMapLoaded from overwriting a save while restoring uncached scripts', async () => {
  const { Prop } = await import('@openmz/plugin-scene-core');
  const { scene, MapScene, dataManager, catchException } = setup({
    1: { scene: 'res://data/scenes/Map001.json' },
  });
  const ScriptedProp = Node.make({
    type: 'ScriptedProp',
    extends: Node2D,
    exports: {
      texture: Prop.resource({ default: '', kind: 'texture' }),
    },
  });
  scene.register(ScriptedProp);

  const bound = vi.fn();
  scene.extendNode('ScriptedProp', {
    views: {
      'openmz-scene-map/2d'() {
        bound();
      },
    },
  });

  const scriptReady = vi.fn();
  let resolveScript!: (value: AnyNodeScriptDef) => void;
  const loadScript = vi.spyOn(ResourceManager, 'loadScript').mockImplementation(
    () =>
      new Promise<AnyNodeScriptDef>((resolve) => {
        resolveScript = resolve;
      }),
  );

  let resolveTexture!: (value: Texture) => void;
  const getTexture = vi.spyOn(ResourceManager, 'getTexture').mockReturnValue(undefined);
  const loadTexture = vi.spyOn(ResourceManager, 'loadTexture').mockImplementation(
    () =>
      new Promise<Texture>((resolve) => {
        resolveTexture = (value) => {
          getTexture.mockReturnValue(value);
          resolve(value);
        };
      }),
  );

  const loadJson = vi.spyOn(ResourceManager, 'loadJson');

  dataManager.extractSaveContents({
    mapId: 1,
    openmzSceneMap2d: {
      1: {
        type: 'Node',
        id: 'map1',
        props: {},
        children: [
          {
            type: 'ScriptedProp',
            id: 'chest',
            props: { x: 144, y: 96, visible: true, texture: 'res://img/props/Chest.png' },
            script: { source: 'res://data/scripts/chest.js', props: { opened: true } },
            children: [],
          },
        ],
      },
    },
  });

  // Cold-start load enters Scene_Map while the saved script is still loading.
  const mapScene = new MapScene();
  mapScene.onMapLoaded();
  expect(loadScript).toHaveBeenCalledExactlyOnceWith('res://data/scripts/chest.js', undefined);
  expect(loadJson).not.toHaveBeenCalled();
  expect(mapScene.isReady()).toBe(false);
  expect($gameMapScenes.root(1)).toBeUndefined();

  // Finish loading script: tree is instantiated, texture preload begins, isReady stays false with no flicker.
  resolveScript({
    props: { opened: Prop.bool({ default: false }) },
    onReady(ctx) {
      scriptReady(ctx.props.opened);
    },
  });
  await vi.waitFor(() => expect(loadTexture).toHaveBeenCalledExactlyOnceWith('res://img/props/Chest.png'));
  expect(loadJson).not.toHaveBeenCalled();
  expect(mapScene.isReady()).toBe(false);
  expect(bound).not.toHaveBeenCalled();

  // Finish loading texture: Scene_Map becomes ready and mounts the restored saved tree.
  resolveTexture(Texture.EMPTY);
  await vi.waitFor(() => expect(mapScene.isReady()).toBe(true));
  expect(loadJson).not.toHaveBeenCalled();
  expect(scriptReady).toHaveBeenCalledExactlyOnceWith(true);
  expect(bound).toHaveBeenCalledTimes(1);
  expect($gameMapScenes.currentRoot()?.getNode('chest')?.scriptProps).toEqual({ opened: true });
  expect(catchException).not.toHaveBeenCalled();
  mapScene.destroy();
});

it('loads an unsaved current map from map meta after restoring uncached scripts for other saved maps', async () => {
  const { MapScene, dataManager, catchException } = setup({
    1: { scene: 'res://data/scenes/Map001.json' },
  });

  let resolveScript!: (value: AnyNodeScriptDef) => void;
  vi.spyOn(ResourceManager, 'loadScript').mockImplementation(
    () =>
      new Promise<AnyNodeScriptDef>((resolve) => {
        resolveScript = resolve;
      }),
  );
  const loadJson = vi.spyOn(ResourceManager, 'loadJson').mockResolvedValueOnce({
    type: 'Oak',
    id: 'fresh_map1',
    props: {},
    children: [],
  });

  dataManager.extractSaveContents({
    mapId: 1,
    openmzSceneMap2d: {
      2: {
        type: 'Oak',
        id: 'saved_map2',
        props: {},
        script: { source: 'res://data/scripts/map2.js' },
        children: [],
      },
    },
  });

  const mapScene = new MapScene();
  mapScene.onMapLoaded();
  expect(mapScene.isReady()).toBe(false);
  expect(loadJson).not.toHaveBeenCalled();

  resolveScript({});
  await vi.waitFor(() => expect(mapScene.isReady()).toBe(true));
  expect(loadJson).toHaveBeenCalledExactlyOnceWith('res://data/scenes/Map001.json');
  expect($gameMapScenes.root(1)?.id).toBe('fresh_map1');
  expect($gameMapScenes.root(2)?.id).toBe('saved_map2');
  expect(catchException).not.toHaveBeenCalled();
  mapScene.destroy();
});

it.each(['resolve', 'reject'] as const)(
  'ignores an obsolete cold-start save restore when its script load finishes with %s',
  async (result) => {
    const { dataManager, catchException } = setup();
    let resolveScript!: (value: AnyNodeScriptDef) => void;
    let rejectScript!: (error: Error) => void;
    vi.spyOn(ResourceManager, 'loadScript').mockImplementationOnce(
      () =>
        new Promise<AnyNodeScriptDef>((resolve, reject) => {
          resolveScript = resolve;
          rejectScript = reject;
        }),
    );

    const previous = $gameMapScenes;
    dataManager.extractSaveContents({
      mapId: 1,
      openmzSceneMap2d: {
        1: {
          type: 'Oak',
          id: 'stale_oak',
          props: {},
          script: { source: 'res://data/scripts/stale.js' },
          children: [],
        },
      },
    });
    expect(previous.isReady(1)).toBe(false);

    // Start a new game before the old save's script finishes loading.
    dataManager.createGameObjects();
    expect($gameMapScenes.isReady(1)).toBe(true);

    if (result === 'resolve') {
      resolveScript({});
    } else {
      rejectScript(new Error('obsolete script load'));
    }
    await Promise.resolve();
    await Promise.resolve();
    expect(previous.root(1)).toBeUndefined();
    expect($gameMapScenes.root(1)).toBeUndefined();
    expect(catchException).not.toHaveBeenCalled();
  },
);

it('routes synchronous save validation and onEnterTree errors through async rejections', async () => {
  const { scene, dataManager, catchException, MapScene } = setup({
    1: { scene: 'res://data/scenes/Map001.json' },
  });

  dataManager.createGameObjects();
  const corruptedContents = { mapId: 1 };
  Reflect.set(corruptedContents, 'openmzSceneMap2d', 'corrupted-save-payload');
  expect(() => dataManager.extractSaveContents(corruptedContents)).not.toThrow();
  await Promise.resolve();
  expect(catchException).toHaveBeenCalledWith(expect.any(TypeError));

  catchException.mockClear();
  class BoomNode extends Node2D {
    static override readonly type = 'BoomNode';

    override onEnterTree(): void {
      throw new Error('boom on enter');
    }
  }
  scene.register(BoomNode);

  dataManager.createGameObjects();
  await expect(
    $gameMapScenes.restoreSaveData(
      {
        1: {
          type: 'BoomNode',
          id: 'boom',
          props: {},
          children: [],
        },
      },
      1,
    ),
  ).rejects.toThrow('boom on enter');

  catchException.mockClear();
  const map = new MapScene();
  map.onMapLoaded();
  await Promise.resolve();
  expect(catchException).not.toHaveBeenCalled();
});

it('does not read stale $dataMap when mid-game save script restore finishes before Scene_Map.onMapLoaded', async () => {
  const { MapScene, dataManager, getGameMap, catchException } = setup({
    1: { scene: 'res://data/scenes/Map001.json' },
    2: { scene: 'res://data/scenes/Map002.json' },
  });

  const loadJson = vi.spyOn(ResourceManager, 'loadJson').mockImplementation((uri: string) => {
    if (uri === 'res://data/scenes/Map001.json') {
      return Promise.resolve({ type: 'Oak', id: 'map1_oak', props: {}, children: [] });
    }
    if (uri === 'res://data/scenes/Map002.json') {
      return Promise.resolve({ type: 'Oak', id: 'map2_oak', props: {}, children: [] });
    }
    return Promise.reject(new Error(`Unexpected scene load: ${uri}`));
  });

  // Start on Map 1 so globalThis.$dataMap holds Map 1's <scene:...> tag.
  getGameMap().setup(1);
  await vi.waitFor(() => expect($gameMapScenes.root(1)?.id).toBe('map1_oak'));
  loadJson.mockClear();

  let resolveScript!: (value: AnyNodeScriptDef) => void;
  vi.spyOn(ResourceManager, 'loadScript').mockImplementationOnce(
    () =>
      new Promise<AnyNodeScriptDef>((resolve) => {
        resolveScript = resolve;
      }),
  );

  // Load a save whose current map is Map 2 (unsaved), while Map 3 has an uncached script.
  // Before Scene_Map.onMapLoaded runs, globalThis.$dataMap STILL points to Map 1!
  dataManager.createGameObjects();
  dataManager.extractSaveContents({
    mapId: 2,
    openmzSceneMap2d: {
      3: {
        type: 'Oak',
        id: 'saved_map3',
        props: {},
        script: { source: 'res://data/scripts/map3.js' },
        children: [],
      },
    },
  });

  // Script finishes BEFORE Map 2's $dataMap has loaded: must NOT load Map 1's scene as Map 2.
  resolveScript({});
  await vi.waitFor(() => expect($gameMapScenes.root(3)?.id).toBe('saved_map3'));
  await Promise.resolve();
  expect(loadJson).not.toHaveBeenCalled();
  expect($gameMapScenes.root(2)).toBeUndefined();

  // Now Scene_Map loads Map 2's $dataMap and calls onMapLoaded(): Map 2's scene loads accurately.
  const mapScene = new MapScene();
  mapScene.onMapLoaded();
  await vi.waitFor(() => expect(mapScene.isReady()).toBe(true));
  expect(loadJson).toHaveBeenCalledExactlyOnceWith('res://data/scenes/Map002.json');
  expect($gameMapScenes.root(2)?.id).toBe('map2_oak');
  expect(catchException).not.toHaveBeenCalled();
  mapScene.destroy();
});
