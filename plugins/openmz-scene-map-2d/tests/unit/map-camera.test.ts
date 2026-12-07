import { Container, RenderLayer } from 'pixi.js';
import { afterEach, expect, it, vi } from 'vitest';
import { MapCamera2D, snapCameraPixel } from '../../src/render/camera.ts';
import { MAP_LAYER_ORDER, MapLayerHost } from '../../src/render/layers.ts';

interface FakeMapOptions {
  width?: number;
  height?: number;
  tileWidth?: number;
  tileHeight?: number;
  displayX?: number;
  displayY?: number;
  loopHorizontal?: boolean;
  loopVertical?: boolean;
}

function createFakeMap(options: FakeMapOptions = {}) {
  const state = {
    width: options.width ?? 20,
    height: options.height ?? 15,
    tileWidth: options.tileWidth ?? 48,
    tileHeight: options.tileHeight ?? 48,
    displayX: options.displayX ?? 0,
    displayY: options.displayY ?? 0,
    loopHorizontal: options.loopHorizontal ?? false,
    loopVertical: options.loopVertical ?? false,
  };

  const map = {
    width: () => state.width,
    height: () => state.height,
    tileWidth: () => state.tileWidth,
    tileHeight: () => state.tileHeight,
    displayX: () => state.displayX,
    displayY: () => state.displayY,
    isLoopHorizontal: () => state.loopHorizontal,
    isLoopVertical: () => state.loopVertical,
    roundX(x: number) {
      return state.loopHorizontal ? ((x % state.width) + state.width) % state.width : x;
    },
    roundY(y: number) {
      return state.loopVertical ? ((y % state.height) + state.height) % state.height : y;
    },
    adjustX(x: number) {
      if (state.loopHorizontal && x < state.displayX - (state.width - 17) / 2) {
        return x - state.displayX + state.width;
      }
      return x - state.displayX;
    },
    adjustY(y: number) {
      if (state.loopVertical && y < state.displayY - (state.height - 13) / 2) {
        return y - state.displayY + state.height;
      }
      return y - state.displayY;
    },
  };

  return { map, state };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('tracks camera revision, quantization, viewBounds, and inverse tile projection', () => {
  vi.stubGlobal('Graphics', { width: 816, height: 624 });
  const { map, state } = createFakeMap({ width: 20, height: 15, tileWidth: 48, tileHeight: 48 });
  const camera = new MapCamera2D(map);

  expect(camera.sync()).toBe(true);
  expect(camera.changed).toBe(true);
  expect(camera.revision).toBe(1);
  expect(camera.viewBounds).toEqual({ minX: 0, minY: 0, maxX: 816, maxY: 624 });

  // Second sync with unchanged state is a no-op.
  expect(camera.sync()).toBe(false);
  expect(camera.changed).toBe(false);
  expect(camera.revision).toBe(1);

  // Repeating tile fraction snaps cleanly without 1px jitter.
  state.displayX = 100 / 48;
  state.displayY = 406 / 48;
  expect(camera.sync()).toBe(true);
  expect(camera.pixelX).toBe(100);
  expect(camera.pixelY).toBe(406);
  expect(camera.revision).toBe(2);
  expect(snapCameraPixel(0)).toBe(0);
  expect(camera.screenToWorld(20, 30)).toEqual({ x: 120, y: 436 });
  expect(camera.screenToTile(20, 30)).toEqual({ x: 2, y: 9 });
});

it('culls out-of-viewport circles and projects wrapped multi-copies on looping maps', () => {
  vi.stubGlobal('Graphics', { width: 816, height: 624 });
  const { map } = createFakeMap({
    width: 20,
    height: 15,
    tileWidth: 48,
    tileHeight: 48,
    loopHorizontal: true,
    loopVertical: false,
  });
  const camera = new MapCamera2D(map);
  camera.sync();
  // Map width = 960px, screenWidth = 816px, camera at [0, 816].

  // Case 1: Light near left edge with radius 200 wraps onto the right side too (2 copies).
  const bothSides: Array<[number, number]> = [];
  camera.forEachProjectedCircle(10, 100, 200, (x, y) => bothSides.push([x, y]));
  expect(bothSides).toEqual([
    [10, 100],
    [970, 100],
  ]);

  // Case 2: Light center off-screen right (x = 940), radius 120 bleeds into left edge (1 wrapped copy at x = -20).
  const bleedIn: Array<[number, number]> = [];
  camera.forEachProjectedCircle(940, 100, 120, (x, y) => bleedIn.push([x, y]));
  expect(bleedIn).toEqual([[-20, 100]]);

  // Case 3: Small light completely in the off-screen gap [816, 960] is culled.
  const culled: Array<[number, number]> = [];
  camera.forEachProjectedCircle(880, 100, 20, (x, y) => culled.push([x, y]));
  expect(culled).toEqual([]);

  // Case 4: Vertically non-looping light below screen is culled even though horizontally visible.
  const culledY: Array<[number, number]> = [];
  camera.forEachProjectedCircle(200, 700, 30, (x, y) => culledY.push([x, y]));
  expect(culledY).toEqual([]);
});

it('mounts MapLayerHost above Tilemap and sorts dynamically ensured layers by zIndex order', () => {
  vi.stubGlobal('PIXI', { Container, RenderLayer });
  const base = new Container();
  const parallax = new Container();
  const tilemap = new Container();
  const weather = new Container();
  base.addChild(parallax, tilemap, weather);

  const host = new MapLayerHost(base, tilemap);
  expect(base.children).toEqual([parallax, tilemap, host.root, weather]);
  expect(host.root.children).toEqual([host.promptLayer]);
  expect(host.get('prompt')).toBe(host.promptLayer);
  expect(host.promptLayer).toBeInstanceOf(RenderLayer);
  expect(host.promptLayer.zIndex).toBe(MAP_LAYER_ORDER.PROMPT);

  // Register layers out of order; host sorts them strictly by numeric order.
  const debug = host.ensure('debug', MAP_LAYER_ORDER.DEBUG);
  const fog = host.ensure('fog', 150);
  const lighting = host.ensure('lighting', MAP_LAYER_ORDER.ATMOSPHERE);
  const ground = host.ensure('ground', MAP_LAYER_ORDER.BELOW_ATMOSPHERE);

  expect(host.root.children.map((layer) => layer.label)).toEqual(['ground', 'lighting', 'fog', 'prompt', 'debug']);
  expect(host.ensure('lighting', 999)).toBe(lighting);
  expect(host.get('fog')).toBe(fog);
  expect(host.get('ground')).toBe(ground);
  expect(host.get('debug')).toBe(debug);
  expect(host.get('missing')).toBeUndefined();

  host.destroy();
  expect(host.root.destroyed).toBe(true);
  expect(host.promptLayer.destroyed).toBe(true);
  expect(lighting.destroyed).toBe(true);
  // Idempotent destroy does not throw.
  host.destroy();
});
