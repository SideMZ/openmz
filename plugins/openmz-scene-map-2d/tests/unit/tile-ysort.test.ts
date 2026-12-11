import { afterEach, describe, expect, it, vi } from 'vitest';
import { installTileYSort, TileYSortRegistry } from '../../src/tile/ysort.ts';

vi.stubGlobal('Sprite', class {});
const { compareTilemapChildren } = await import('../../src/render/renderer.ts');

class MockCombinedLayer {
  z = 0;
  x = 0;
  y = 0;
  spriteId = 0;
  visible = true;
  destroyed = false;
  tiles: Array<{ tileId: number; dx: number; dy: number }> = [];
  _isSceneMapNode?: boolean;
  _sceneZIndex?: number;
  _sceneYSort?: boolean;
  _sceneSortY?: number;
  _sceneTreeOrder?: number;

  clear(): void {
    this.tiles.length = 0;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

describe('TileYSortRegistry & Tilemap ySort promotion', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('compiles slot-independent rules for normal tiles, autotiles, and external sources', () => {
    const registry = new TileYSortRegistry([
      { image: 'Outside_A2', tiles: '6,0', sortOffsetY: 8 },
      { image: 'Outside_B', tiles: '0,3', sortOffsetY: 6, sortRowOffset: 0 },
    ]);

    // A2 slot 1 (base kind 16): localIndex 6 -> kind 22 -> tileId = 2048 + 22 * 48 = 3104
    const fenceTile = 2048 + 22 * 48 + 16;
    // B mounted in slot C (base 256): localIndex 24 -> tileId = 280
    const streetlightInC = 256 + 24;

    const rules = registry.getCompiledRules(['', 'Outside_A2', '', '', '', '', 'Outside_B', '', '']);
    expect(rules).toBeDefined();
    expect(registry.lookup(rules!, fenceTile)).toEqual({ sortOffsetY: 8, sortRowOffset: 0 });
    expect(registry.lookup(rules!, streetlightInC)).toEqual({ sortOffsetY: 6, sortRowOffset: 0 });

    registry.setExternalMappings('openmz-scene-collision-2d', [
      { image: 'Outside_A2', tiles: '6,0#47', sortOffsetY: 12, sortRowOffset: 0 },
    ]);
    const updated = registry.getCompiledRules(['', 'Outside_A2', '', '', '', '', 'Outside_B', '', '']);
    expect(registry.lookup(updated!, 2048 + 22 * 48 + 47)).toEqual({ sortOffsetY: 12, sortRowOffset: 0 });
    expect(registry.lookup(updated!, fenceTile)).toEqual({ sortOffsetY: 8, sortRowOffset: 0 });
  });

  it('promotes ySort tiles into pooled z=3 layers, merges multi-row tall objects, and sorts against characters', () => {
    class MockTilemap {
      static CombinedLayer = MockCombinedLayer;
      origin = { x: 0, y: 0 };
      tileWidth = 48;
      tileHeight = 48;
      _margin = 0;
      _needsRepaint = true;
      _tileShader = {};
      _lowerLayer!: MockCombinedLayer;
      _upperLayer!: MockCombinedLayer;
      children: Array<MockCombinedLayer | { z: number; y: number; spriteId: number }> = [];
      spots: Array<{ mx: number; my: number; tiles: Array<number> }> = [];

      addChild(child: MockCombinedLayer | { z: number; y: number; spriteId: number }): void {
        this.children.push(child);
      }

      _createLayers(): void {
        this._lowerLayer = new MockCombinedLayer();
        this._lowerLayer.z = 0;
        this._upperLayer = new MockCombinedLayer();
        this._upperLayer.z = 4;
        this.addChild(this._lowerLayer);
        this.addChild(this._upperLayer);
      }

      _addAllSpots(startX: number, startY: number): void {
        this._lowerLayer.clear();
        this._upperLayer.clear();
        for (const spot of this.spots) {
          this._addSpot(startX, startY, spot.mx - startX, spot.my - startY);
        }
      }

      _addSpot(startX: number, startY: number, x: number, y: number): void {
        const spot = this.spots.find((s) => s.mx === startX + x && s.my === startY + y);
        if (!spot) {
          return;
        }
        for (const tileId of spot.tiles) {
          this._addSpotTile(tileId, x * this.tileWidth, y * this.tileHeight);
        }
      }

      _addSpotTile(tileId: number, dx: number, dy: number): void {
        this._addTile(this._lowerLayer, tileId, dx, dy);
      }

      _addTile(layer: MockCombinedLayer, tileId: number, dx: number, dy: number): void {
        layer.tiles.push({ tileId, dx, dy });
      }

      _updateLayers(): void {
        const ox = Math.ceil(this.origin.x);
        const oy = Math.ceil(this.origin.y);
        const startX = Math.floor((ox - this._margin) / this.tileWidth);
        const startY = Math.floor((oy - this._margin) / this.tileHeight);
        this._lowerLayer.x = startX * this.tileWidth - ox;
        this._lowerLayer.y = startY * this.tileHeight - oy;
        this._upperLayer.x = startX * this.tileWidth - ox;
        this._upperLayer.y = startY * this.tileHeight - oy;
        if (this._needsRepaint) {
          this._addAllSpots(startX, startY);
          this._needsRepaint = false;
        }
        this._sortChildren();
      }

      _sortChildren(): void {
        this.children.sort(compareTilemapChildren);
      }

      destroy(): void {
        this._lowerLayer.destroy();
        this._upperLayer.destroy();
      }
    }

    vi.stubGlobal('Tilemap', MockTilemap);
    vi.stubGlobal('$gameMap', {
      tileset: () => ({ tilesetNames: ['', 'Outside_A2', '', '', '', 'Outside_B', '', '', ''] }),
    });

    const registry = new TileYSortRegistry([
      { image: 'Outside_A2', tiles: '6,0', sortOffsetY: 8, sortRowOffset: 0 }, // fence base
      { image: 'Outside_B', tiles: '0,2', sortOffsetY: 8, sortRowOffset: 1 }, // tall lamp top -> aligns to row below
      { image: 'Outside_B', tiles: '0,3', sortOffsetY: 8, sortRowOffset: 0 }, // tall lamp base
    ]);
    installTileYSort(() => registry);

    const tilemap = new MockTilemap();
    tilemap._createLayers();

    const fenceTile = 2048 + 22 * 48 + 32; // A2 fencepost (6,0)
    const lampTop = 16; // B (0,2)
    const lampBase = 24; // B (0,3)
    const grassTile = 2048 + 16 * 48; // A2 meadow (0,0) - stays in _lowerLayer

    // Row 2: fence + lampBase; Row 1: lampTop (sortRowOffset=1 merges into Row 2 bucket!)
    tilemap.spots = [
      { mx: 1, my: 1, tiles: [grassTile, lampTop] },
      { mx: 1, my: 2, tiles: [grassTile, lampBase] },
      { mx: 2, my: 2, tiles: [grassTile, fenceTile] },
    ];

    const playerBehind = { z: 3, y: 120, spriteId: 1 }; // above row 2 sort line (3 * 48 - 8 = 136)
    const playerInFront = { z: 3, y: 150, spriteId: 2 }; // below row 2 sort line (136)
    tilemap.addChild(playerBehind);
    tilemap.addChild(playerInFront);

    tilemap._updateLayers();

    // Grass remained in _lowerLayer, while fence + lampTop + lampBase merged into ONE pooled z=3 bucket!
    expect(tilemap._lowerLayer.tiles.map((t) => t.tileId)).toEqual([grassTile, grassTile, grassTile]);
    const ySortLayers = tilemap.children.filter((c): c is MockCombinedLayer => 'tiles' in c && c.z === 3);
    expect(ySortLayers).toHaveLength(1);
    expect(ySortLayers[0].tiles.map((t) => t.tileId)).toEqual([lampTop, lampBase, fenceTile]);

    // Draw order at z=3: playerBehind (y=120) -> ySort bucket (sortY=136) -> playerInFront (y=150)
    const z3Order = tilemap.children.filter((c) => c.z === 3);
    expect(z3Order[0]).toBe(playerBehind);
    expect(z3Order[1]).toBe(ySortLayers[0]);
    expect(z3Order[2]).toBe(playerInFront);

    // Scroll the sort line from 136 to 126, past the character at y=130.
    playerBehind.y = 130;
    tilemap.origin.y = 10;
    tilemap._updateLayers();
    expect(tilemap.children.filter((child) => child.z === 3)).toEqual([ySortLayers[0], playerBehind, playerInFront]);

    tilemap.destroy();
    expect(ySortLayers[0].destroyed).toBe(true);
  });
});
