import { normalizeTilesetImageName, parseTileSelectors, TILESET_SLOT_SPECS } from '../tile/selector.ts';

const TILE_ID_A1 = 2048;

export interface TileYSortRule {
  readonly sortOffsetY: number;
  readonly sortRowOffset: number;
}

export interface TileYSortMappingConfig {
  readonly image: string;
  readonly tiles: string;
  readonly sortOffsetY?: number;
  readonly sortRowOffset?: number;
}

export interface CompiledTileYSortRules {
  readonly byTileId: ReadonlyMap<number, TileYSortRule>;
  readonly byAutotileKind: ReadonlyMap<
    number,
    { defaultRule?: TileYSortRule; byShape?: Array<TileYSortRule | undefined> }
  >;
}

/**
 * Manages tileset-image-based ySort rules for vanilla MZ tiles.
 * Supports both direct mappings and external rule sources (such as baked tile resources).
 */
export class TileYSortRegistry {
  #baseMappings: ReadonlyArray<TileYSortMappingConfig> = [];
  readonly #externalSources = new Map<string, ReadonlyArray<TileYSortMappingConfig>>();
  #revision = 0;
  #compiledKey = '';
  #compiled?: CompiledTileYSortRules;

  constructor(mappings: ReadonlyArray<TileYSortMappingConfig> = []) {
    this.setMappings(mappings);
  }

  get revision(): number {
    return this.#revision;
  }

  setMappings(mappings: ReadonlyArray<TileYSortMappingConfig>): void {
    this.#baseMappings = this.#normalize(mappings);
    this.#invalidate();
  }

  /** Register or replace ySort rules contributed by an external source (e.g. baked tile resources). */
  setExternalMappings(sourceId: string, mappings: ReadonlyArray<TileYSortMappingConfig>): void {
    const normalized = this.#normalize(mappings);
    if (normalized.length === 0) {
      if (!this.#externalSources.delete(sourceId)) {
        return;
      }
    } else {
      this.#externalSources.set(sourceId, normalized);
    }
    this.#invalidate();
  }

  clearExternalMappings(sourceId: string): void {
    if (this.#externalSources.delete(sourceId)) {
      this.#invalidate();
    }
  }

  getCompiledRules(tilesetNames: ReadonlyArray<string> | undefined): CompiledTileYSortRules | undefined {
    if (!tilesetNames || tilesetNames.length === 0) {
      return undefined;
    }
    const key = `${this.#revision}|${tilesetNames.join('|')}`;
    if (this.#compiledKey === key) {
      return this.#compiled;
    }

    const allMappings: Array<TileYSortMappingConfig> = [...this.#baseMappings];
    for (const entries of this.#externalSources.values()) {
      for (const entry of entries) {
        allMappings.push(entry);
      }
    }
    if (allMappings.length === 0) {
      this.#compiledKey = key;
      this.#compiled = undefined;
      return undefined;
    }

    const byTileId = new Map<number, TileYSortRule>();
    const byAutotileKind = new Map<
      number,
      { defaultRule?: TileYSortRule; byShape?: Array<TileYSortRule | undefined> }
    >();

    for (let slot = 0; slot < Math.min(tilesetNames.length, TILESET_SLOT_SPECS.length); slot++) {
      const imageName = normalizeTilesetImageName(tilesetNames[slot] ?? '');
      if (!imageName) {
        continue;
      }
      const spec = TILESET_SLOT_SPECS[slot];

      for (const mapping of allMappings) {
        if (mapping.image !== imageName) {
          continue;
        }
        const rule: TileYSortRule = {
          sortOffsetY: mapping.sortOffsetY ?? 0,
          sortRowOffset: Math.max(0, Math.trunc(mapping.sortRowOffset ?? 0)),
        };
        for (const selector of parseTileSelectors(mapping.tiles)) {
          if (selector.localIndex < 0 || selector.localIndex >= spec.maxEntries) {
            continue;
          }
          if (!spec.isAutotile) {
            byTileId.set(spec.baseId + selector.localIndex, rule);
            continue;
          }
          const kind = spec.baseId + selector.localIndex;
          let entry = byAutotileKind.get(kind);
          if (!entry) {
            entry = {};
            byAutotileKind.set(kind, entry);
          }
          if (selector.shapes && selector.shapes.length > 0) {
            entry.byShape ??= Array.from({ length: 48 });
            for (const s of selector.shapes) {
              entry.byShape[s] = rule;
            }
          } else {
            entry.defaultRule = rule;
          }
        }
      }
    }

    this.#compiledKey = key;
    this.#compiled = byTileId.size > 0 || byAutotileKind.size > 0 ? { byTileId, byAutotileKind } : undefined;
    return this.#compiled;
  }

  lookup(rules: CompiledTileYSortRules, tileId: number): TileYSortRule | undefined {
    if (tileId <= 0) {
      return undefined;
    }
    if (tileId >= TILE_ID_A1) {
      const kind = Math.floor((tileId - TILE_ID_A1) / 48);
      const entry = rules.byAutotileKind.get(kind);
      if (!entry) {
        return undefined;
      }
      const shape = (tileId - TILE_ID_A1) % 48;
      return entry.byShape?.[shape] ?? entry.defaultRule;
    }
    return rules.byTileId.get(tileId);
  }

  #normalize(mappings: ReadonlyArray<TileYSortMappingConfig>): Array<TileYSortMappingConfig> {
    const out: Array<TileYSortMappingConfig> = [];
    for (const entry of mappings) {
      const image = normalizeTilesetImageName(entry.image);
      const tiles = entry.tiles.trim();
      if (!image || !tiles) {
        continue;
      }
      out.push({
        image,
        tiles,
        sortOffsetY: Number.isFinite(entry.sortOffsetY) ? entry.sortOffsetY : 0,
        sortRowOffset: Number.isFinite(entry.sortRowOffset) ? Math.max(0, Math.trunc(entry.sortRowOffset ?? 0)) : 0,
      });
    }
    return out;
  }

  #invalidate(): void {
    this.#revision++;
    this.#compiledKey = '';
    this.#compiled = undefined;
  }
}

type YSortTileLayer = Tilemap['_lowerLayer'] & {
  _isSceneMapNode?: boolean;
  _sceneZIndex?: number;
  _sceneYSort?: boolean;
  _sceneSortY?: number;
  _sceneTreeOrder?: number;
  _ySortRow?: number;
  _ySortOffsetY?: number;
};

interface TilemapWithYSort extends Tilemap {
  _tileShader: PIXI.Shader;
  _ySortPool?: Array<YSortTileLayer>;
  _ySortActive?: Map<string, YSortTileLayer>;
  _ySortSpotRow?: number;
  _ySortLastRevision?: number;
  _ySortActiveRules?: CompiledTileYSortRules;
  _ySortStartY?: number;
}

function resolveCurrentTilesetNames(): ReadonlyArray<string> | undefined {
  return globalThis.$gameMap?.tileset?.()?.tilesetNames;
}

/**
 * Install `Tilemap` hooks that promote configured vanilla tiles (including autotiles) into
 * pooled `z = 3` `Tilemap.CombinedLayer` row buckets sorted via `compareTilemapChildren`.
 */
export function installTileYSort(registryProvider: () => TileYSortRegistry | undefined): void {
  // oxlint-disable-next-line typescript/unbound-method -- Preserve Tilemap prototype methods.
  const { _createLayers, _updateLayers, _addAllSpots, _addSpot, _addSpotTile, destroy } = Tilemap.prototype;

  Tilemap.prototype._createLayers = function (this: TilemapWithYSort) {
    _createLayers.call(this);
    this._ySortPool = [];
    this._ySortActive = new Map();
    this._ySortSpotRow = undefined;
    this._ySortLastRevision = -1;
    this._ySortActiveRules = undefined;
    this._ySortStartY = 0;
  };

  Tilemap.prototype._addAllSpots = function (this: TilemapWithYSort, startX, startY) {
    this._ySortStartY = startY;
    const registry = registryProvider();
    this._ySortActiveRules = registry?.getCompiledRules(resolveCurrentTilesetNames());
    this._ySortLastRevision = registry?.revision ?? -1;

    if (this._ySortActive) {
      this._ySortActive.clear();
    }
    if (this._ySortPool) {
      for (const layer of this._ySortPool) {
        layer.clear();
        layer.visible = false;
      }
    }

    _addAllSpots.call(this, startX, startY);
  };

  Tilemap.prototype._addSpot = function (this: TilemapWithYSort, startX, startY, x, y) {
    this._ySortSpotRow = y;
    try {
      _addSpot.call(this, startX, startY, x, y);
    } finally {
      this._ySortSpotRow = undefined;
    }
  };

  Tilemap.prototype._addSpotTile = function (this: TilemapWithYSort, tileId, dx, dy) {
    const rules = this._ySortActiveRules;
    const registry = registryProvider();
    const row = this._ySortSpotRow;
    if (rules && registry && row !== undefined) {
      const rule = registry.lookup(rules, tileId);
      if (rule) {
        const effectiveRow = row + rule.sortRowOffset;
        const key = `${effectiveRow}:${rule.sortOffsetY}`;
        const active = (this._ySortActive ??= new Map<string, YSortTileLayer>());
        let bucket = active.get(key);
        if (!bucket) {
          const pool = (this._ySortPool ??= []);
          const nextIndex = active.size;
          bucket = pool[nextIndex];
          if (!bucket) {
            const created: YSortTileLayer = new Tilemap.CombinedLayer(this._tileShader);
            created.z = 3;
            created._isSceneMapNode = true;
            created._sceneYSort = true;
            created._sceneZIndex = 0;
            pool.push(created);
            this.addChild(created);
            bucket = created;
          }
          bucket._ySortRow = effectiveRow;
          bucket._ySortOffsetY = rule.sortOffsetY;
          bucket._sceneTreeOrder = nextIndex;
          bucket.visible = true;
          active.set(key, bucket);
        }
        this._addTile(bucket, tileId, dx, dy);
        return;
      }
    }
    _addSpotTile.call(this, tileId, dx, dy);
  };

  Tilemap.prototype._updateLayers = function (this: TilemapWithYSort) {
    const registry = registryProvider();
    if (registry && this._ySortLastRevision !== registry.revision) {
      this._needsRepaint = true;
    }
    _updateLayers.call(this);

    const active = this._ySortActive;
    if (active && active.size > 0) {
      const ox = Math.ceil(this.origin.x);
      const oy = Math.ceil(this.origin.y);
      const startX = Math.floor((ox - this._margin) / this.tileWidth);
      const startY = this._ySortStartY ?? Math.floor((oy - this._margin) / this.tileHeight);
      const layerX = startX * this.tileWidth - ox;
      const layerY = startY * this.tileHeight - oy;

      for (const bucket of active.values()) {
        bucket.x = layerX;
        bucket.y = layerY;
        const effectiveRow = bucket._ySortRow ?? 0;
        const sortOffsetY = bucket._ySortOffsetY ?? 0;
        bucket._sceneSortY = (startY + effectiveRow + 1) * this.tileHeight - oy - sortOffsetY;
      }
      this._sortChildren();
    }
  };

  Tilemap.prototype.destroy = function (this: TilemapWithYSort) {
    if (this._ySortPool) {
      for (const layer of this._ySortPool) {
        layer.destroy();
      }
      this._ySortPool.length = 0;
    }
    this._ySortActive?.clear();
    this._ySortActiveRules = undefined;
    destroy.call(this);
  };
}
