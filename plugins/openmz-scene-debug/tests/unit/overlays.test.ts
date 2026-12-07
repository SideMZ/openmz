import {
  buildActionProbeShape,
  MapCollisionWorld,
  RectShape2D,
  shapeBounds,
  SolidBody2D,
  TileCollider2D,
  TileCollisionRegistry,
} from '@openmz/plugin-scene-collision-2d';
import { Game_SceneCore, Node2D, SceneTree2D } from '@openmz/plugin-scene-core';
import type { ReadonlyMapCamera2D } from '@openmz/plugin-scene-map-2d';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEBUG_OVERLAY_CHANNEL } from '../../src/api.ts';
import { CollisionOverlay, pickCollisionNodeAt, pointInCollisionShape } from '../../src/overlay/collision-overlay.ts';
import { NodeDebugOverlayHost } from '../../src/overlay/node-debug-overlay.ts';

const createdContainers: Array<MockContainer> = [];
const createdGraphics: Array<MockGraphics> = [];

class MockContainer {
  visible = true;
  alpha = 1;
  eventMode?: string;
  children: Array<MockContainer> = [];
  destroyed = false;
  position = {
    x: 0,
    y: 0,
    set(x: number, y: number) {
      this.x = x;
      this.y = y;
    },
  };

  constructor() {
    createdContainers.push(this);
  }

  addChild<T extends MockContainer>(...items: Array<T>): T {
    this.children.push(...items);
    return items[0];
  }

  destroy(): void {
    this.destroyed = true;
    this.children.length = 0;
  }
}

class MockGraphics extends MockContainer {
  lastStroke?: { color: number; width: number; alpha: number };

  constructor() {
    super();
    createdGraphics.push(this);
  }

  clear() {
    return this;
  }

  rect() {
    return this;
  }

  circle() {
    return this;
  }

  moveTo() {
    return this;
  }

  lineTo() {
    return this;
  }

  arc() {
    return this;
  }

  closePath() {
    return this;
  }

  poly() {
    return this;
  }

  fill() {
    return this;
  }

  stroke(style: { color: number; width: number; alpha: number }) {
    this.lastStroke = style;
    return this;
  }
}

function createCamera(pixelX = 0, pixelY = 0, revision = 1) {
  const state = { pixelX, pixelY, revision };
  const camera: ReadonlyMapCamera2D & { moveTo(px: number, py: number): void } = {
    get changed() {
      return false;
    },
    get revision() {
      return state.revision;
    },
    tileWidth: 48,
    tileHeight: 48,
    get displayX() {
      return state.pixelX / 48;
    },
    get displayY() {
      return state.pixelY / 48;
    },
    get pixelX() {
      return state.pixelX;
    },
    get pixelY() {
      return state.pixelY;
    },
    screenWidth: 816,
    screenHeight: 624,
    mapPixelWidth: 960,
    mapPixelHeight: 960,
    loopHorizontal: false,
    loopVertical: false,
    get viewBounds() {
      return { minX: state.pixelX, minY: state.pixelY, maxX: state.pixelX + 816, maxY: state.pixelY + 624 };
    },
    projectX: (worldX) => Math.floor(worldX) - state.pixelX,
    projectY: (worldY) => Math.floor(worldY) - state.pixelY,
    forEachProjectedBounds: (worldX, worldY, _bounds, visitor) => {
      visitor(Math.floor(worldX) - state.pixelX, Math.floor(worldY) - state.pixelY);
    },
    forEachProjectedCircle: (worldX, worldY, _radius, visitor) => {
      visitor(Math.floor(worldX) - state.pixelX, Math.floor(worldY) - state.pixelY);
    },
    screenToWorld: (sx, sy) => ({ x: sx + state.pixelX, y: sy + state.pixelY }),
    screenToTile: (sx, sy) => ({ x: Math.floor((sx + state.pixelX) / 48), y: Math.floor((sy + state.pixelY) / 48) }),
    moveTo(px: number, py: number) {
      state.pixelX = px;
      state.pixelY = py;
      state.revision++;
    },
  };
  return camera;
}

describe('debug overlays and custom debug view channel', () => {
  beforeEach(() => {
    createdContainers.length = 0;
    createdGraphics.length = 0;
    vi.stubGlobal('PIXI', {
      Container: MockContainer,
      Graphics: MockGraphics,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reuses SceneCollision2D helpers and highlights selected collider nodes', () => {
    const root = new Node2D('root');
    const body = new SolidBody2D('solid');
    const rect = new RectShape2D('box');
    rect.width = 40;
    rect.height = 20;
    body.addChild(rect);
    root.addChild(body);
    root.activateTree();

    const world = new MapCollisionWorld({ rootProvider: () => root, actionReach: 16 });
    vi.stubGlobal('$gameMapCollision', world);
    vi.stubGlobal('$gameMap', { events: () => [] });
    vi.stubGlobal('$gamePlayer', {
      direction: () => 2 as RMMZ.Direction,
      getCollisionShape: () => ({ kind: 'circle' as const, cx: 100, cy: 100, radius: 12 }),
    });

    const boundsSpy = vi.fn(shapeBounds);
    const probeSpy = vi.fn(buildActionProbeShape);
    vi.stubGlobal('OpenMz', {
      SceneCollision2D: {
        shapeBounds: boundsSpy,
        buildActionProbeShape: probeSpy,
      },
    });

    const overlay = new CollisionOverlay();
    const camera = createCamera();
    expect(overlay.update(camera, undefined)).toBe(false);
    expect(probeSpy).toHaveBeenCalledTimes(1);

    expect(overlay.update(camera, body)).toBe(true);
    expect(createdGraphics.at(-1)?.lastStroke?.color).toBe(0xff_f0_66);
    expect(createdGraphics.at(-1)?.alpha).toBe(1);
    // Player and action probe shapes are dimmed while a node is selected.
    expect(createdGraphics[0]?.alpha).toBe(0.25);

    expect(overlay.update(camera, rect)).toBe(true);
    expect(overlay.update(camera, root)).toBe(false);
    expect(pickCollisionNodeAt(world, 0, 0, shapeBounds)).toBe(rect);
    expect(pickCollisionNodeAt(world, 200, 200, shapeBounds)).toBeUndefined();
    expect(
      pointInCollisionShape(
        {
          kind: 'polygon',
          vertices: [
            { x: 0, y: 0 },
            { x: 20, y: 0 },
            { x: 10, y: 20 },
          ],
          normals: [],
        },
        10,
        8,
        shapeBounds,
      ),
    ).toBe(true);
    world.dispose();
  });

  it('binds and cleans up openmz-scene-debug/overlay node views with camera sync', () => {
    const scene = new Game_SceneCore();
    class LightNode extends Node2D {
      static override readonly type = 'LightNode';
    }
    scene.register(LightNode);
    const unbind = vi.fn();
    const bound = vi.fn((_node: LightNode, view: { container: PIXI.Container; camera: ReadonlyMapCamera2D }) => {
      expect(view.camera.tileWidth).toBe(48);
      return unbind;
    });
    scene.extendNode<LightNode>(LightNode.type, {
      views: { [DEBUG_OVERLAY_CHANNEL]: bound },
    });

    vi.stubGlobal('$gameScene', scene);
    vi.stubGlobal('OpenMz', { SceneCore: { SceneTree2D } });

    const root = new Node2D('root');
    const light = new LightNode('torch');
    light.x = 120;
    light.y = 80;
    root.addChild(light);
    root.activateTree();

    const camera = createCamera(20, 10, 1);
    const host = new NodeDebugOverlayHost();
    host.update(root, camera);
    expect(bound).toHaveBeenCalledTimes(1);

    // Index 0 is host.container; index 1 is the bound node view container.
    const viewContainer = createdContainers[1];
    expect(viewContainer.position.x).toBe(100);
    expect(viewContainer.position.y).toBe(70);
    expect(viewContainer.visible).toBe(true);

    light.visible = false;
    camera.moveTo(40, 15);
    host.update(root, camera);
    expect(bound).toHaveBeenCalledTimes(1);
    expect(viewContainer.position.x).toBe(80);
    expect(viewContainer.position.y).toBe(65);
    expect(viewContainer.visible).toBe(false);

    host.destroy();
    expect(unbind).toHaveBeenCalledTimes(1);
    expect(viewContainer.destroyed).toBe(true);
  });

  it('renders vanilla passability and custom tile collision obstacles with distinct styles', () => {
    const template = new TileCollider2D('custom-tile');
    template.tiles = '1,0';
    template.mode = 'replace';
    const body = new SolidBody2D('body');
    const rect = new RectShape2D('rect');
    rect.x = 24;
    rect.y = 48;
    rect.width = 48;
    rect.height = 24;
    body.addChild(rect);
    template.addChild(body);

    const registry = new TileCollisionRegistry([
      { image: 'Outside_B', resource: 'res://data/tilesets/Outside_B.json' },
    ]);
    registry.registerTemplateNode('res://data/tilesets/Outside_B.json', template);

    const tileMap = {
      tileWidth: () => 48,
      tileHeight: () => 48,
      width: () => 2,
      height: () => 1,
      isValid: (x: number, y: number) => x >= 0 && y >= 0 && x < 2 && y < 1,
      isPassable: (x: number) => x !== 0,
      tileset: () => ({ tilesetNames: ['', '', '', '', '', 'Outside_B', '', '', ''] }),
      tilesetFlags: () => [0x0f, 0x0f],
      allTiles: (x: number) => [x === 1 ? 1 : 0],
    };

    const world = new MapCollisionWorld({ tileMapProvider: () => tileMap, tileCollisionRegistry: registry });
    vi.stubGlobal('$gameMapCollision', world);
    vi.stubGlobal('$gameMap', { events: () => [] });
    vi.stubGlobal('$gamePlayer', {});
    vi.stubGlobal('OpenMz', { SceneCollision2D: { shapeBounds, buildActionProbeShape } });

    const overlay = new CollisionOverlay();
    const camera = createCamera();
    Object.defineProperty(camera, 'viewBounds', {
      get: () => ({ minX: 0, minY: 0, maxX: 96, maxY: 48 }),
    });

    overlay.update(camera, undefined, { showSceneColliders: false, showTileCollisions: true });
    const colors = createdGraphics.map((g) => g.lastStroke?.color);
    expect(colors).toContain(0x80_b8_c8);
    expect(colors).toContain(0xff_8a_3d);

    overlay.update(camera, undefined, { showSceneColliders: false, showTileCollisions: false });
    expect(overlay.container.visible).toBe(false);
    world.dispose();
  });
});
