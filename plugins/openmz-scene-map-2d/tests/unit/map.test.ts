import { Container, Point, RenderLayer } from 'pixi.js';
import { afterEach, expect, expectTypeOf, it, vi } from 'vitest';
import { Game_SceneCore, Node, Node2D } from '@openmz/plugin-scene-core';
import { installSceneMap2D, setMapRoot } from '../../src/scene-map';
import type { MapSpriteView } from '../../src/map';

function setup() {
  class Oak extends Node2D {
    static override readonly type = 'Oak';
  }
  class MapSprite extends Container {
    anchor = new Point();
    z = 0;
  }
  const scene = new Game_SceneCore();
  scene.register(Oak);
  const camera = { x: 0, y: 0 };
  const destroyed = vi.fn();
  class MapSpriteset {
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
  vi.stubGlobal('PIXI', { RenderLayer });
  vi.stubGlobal('Sprite', MapSprite);
  class MapScene {
    _spriteset = new MapSpriteset();
    createSpriteset() {
      this._spriteset.initialize();
      this._spriteset.update();
    }
    update() {
      this._spriteset.update();
    }
    destroy() {
      this._spriteset.destroy();
    }
  }
  vi.stubGlobal('Scene_Map', MapScene);
  vi.stubGlobal('$gameMap', {
    mapId: () => 1,
    tileWidth: () => 48,
    tileHeight: () => 32,
    adjustX: (x: number) => x - camera.x,
    adjustY: (y: number) => y - camera.y,
  });
  installSceneMap2D();
  return { Oak, scene, camera, MapScene, MapSpriteset, destroyed };
}

afterEach(() => {
  setMapRoot(1, null);
  vi.unstubAllGlobals();
});

it('binds registered subtypes under offline groups, projects foot positions and rebinds after returning to the map', () => {
  const { Oak, scene, MapScene, camera } = setup();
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
  const root = new Node2D('area');
  const group = root.addChild(new Node('trees'));
  const pine = group.addChild(new Pine('pine'));
  root.x = 100;
  pine.x = 20;
  pine.y = 83;
  setMapRoot(1, root);
  const map = new MapScene();
  map.createSpriteset();
  const [{ sprite, promptLayer }] = views;
  expect(overlays[0]).toBe(views[0]);
  expect(map._spriteset._tilemap.children).toEqual([sprite]);
  expect([sprite.parent, sprite.anchor.x, sprite.anchor.y, sprite.z]).toEqual([map._spriteset._tilemap, 0.5, 1, 3]);
  expect(map._spriteset._baseSprite.children).toEqual([map._spriteset._tilemap, promptLayer]);
  expect([sprite.x, sprite.y]).toEqual([120, 83]);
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

it('mounts only the spriteset created by Scene_Map', () => {
  const { Oak, scene, MapScene, MapSpriteset } = setup();
  const bind = vi.fn();
  scene.extendNode('Oak', { views: { 'openmz-scene-map/2d': bind } });
  setMapRoot(1, new Oak('oak'));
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
  const { Oak, scene, MapScene } = setup();
  const debug = vi.fn();
  scene.extendNode('Oak', { views: { 'debug/bounds': debug } });
  const root = new Oak('logical');
  setMapRoot(1, root);
  const map = new MapScene();
  map.createSpriteset();
  expect(map._spriteset._tilemap.children).toHaveLength(0);
  expect(debug).not.toHaveBeenCalled();
  expect(scene.serialize(root).type).toBe('Oak');
  map.destroy();
});

it('accepts roots assigned after initialization, replaces and clears the active tree', () => {
  const { Oak, scene, MapScene } = setup();
  const clean = vi.fn();
  scene.extendNode('Oak', { views: { 'openmz-scene-map/2d': () => clean } });
  const map = new MapScene();
  map.createSpriteset();
  expect(map._spriteset._baseSprite.children).toEqual([map._spriteset._tilemap]);
  setMapRoot(1, new Oak('a'));
  map.update();
  const first = map._spriteset._tilemap.children[0];
  setMapRoot(1, new Oak('b'));
  map.update();
  expect(first.destroyed).toBe(true);
  expect(map._spriteset._tilemap.children).toHaveLength(1);
  setMapRoot(1, null);
  map.update();
  expect(map._spriteset._tilemap.children).toEqual([]);
  expect(map._spriteset._baseSprite.children).toEqual([map._spriteset._tilemap]);
  expect(clean).toHaveBeenCalledTimes(2);
  map.destroy();
});

it('detaches a pending bitmap before its node sprite is destroyed', () => {
  const { Oak, scene, MapScene } = setup();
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
  setMapRoot(1, new Oak('loading'));
  map.createSpriteset();
  const [sprite] = map._spriteset._tilemap.children;
  map.destroy();
  expect(loadPicture).toHaveBeenCalledWith('');
  expect(sprite).toHaveProperty('bitmap', blank);
  expect(sprite.destroyed).toBe(true);
});

it('releases partially bound views on failure and still runs engine destruction after a failing cleanup', () => {
  const { Oak, scene, MapScene, destroyed } = setup();
  const root = new Node('grove');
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
  setMapRoot(1, root);
  const map = new MapScene();
  expect(() => map.createSpriteset()).toThrow('bind failed');
  expect(map._spriteset._baseSprite.children).toEqual([map._spriteset._tilemap]);
  expect(map._spriteset._tilemap.children).toHaveLength(0);
  expect(released).toEqual(['a']);
  fail = false;
  map.update();
  expect(() => map.destroy()).toThrow(AggregateError);
  expect(released).toEqual(['a', 'a', 'b']);
  expect(destroyed).toHaveBeenCalledOnce();
});
