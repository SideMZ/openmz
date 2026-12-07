const SHEET_COLUMNS = 8;
const TILE_ID_A1 = 2048;

interface SlotSpec {
  readonly isAutotile: boolean;
  readonly maxEntries: number;
  readonly baseId: number;
}

const SLOT_SPECS: ReadonlyArray<SlotSpec> = Object.freeze([
  { isAutotile: true, maxEntries: 16, baseId: 0 },
  { isAutotile: true, maxEntries: 32, baseId: 16 },
  { isAutotile: true, maxEntries: 32, baseId: 48 },
  { isAutotile: true, maxEntries: 48, baseId: 80 },
  { isAutotile: false, maxEntries: 128, baseId: 1536 },
  { isAutotile: false, maxEntries: 256, baseId: 0 },
  { isAutotile: false, maxEntries: 256, baseId: 256 },
  { isAutotile: false, maxEntries: 256, baseId: 512 },
  { isAutotile: false, maxEntries: 256, baseId: 768 },
]);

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

interface ParsedSelector {
  readonly localIndex: number;
  readonly shapes?: ReadonlyArray<number>;
}

const COORD_RE = /^(\d+),(\d+)$/;
const INDEX_RE = /^#(\d+)$/;
const SHAPE_NUM_RE = /^(\d+)$/;
const SHAPE_RANGE_RE = /^(\d+)\.\.(\d+)$/;

function normalizeImageName(name: string): string {
  return name.trim().replace(/\.png$/i, '');
}

function parseShapeFilter(raw: string): Array<number> {
  const rangeMatch = SHAPE_RANGE_RE.exec(raw);
  if (rangeMatch) {
    const start = Math.min(Number(rangeMatch[1]), Number(rangeMatch[2]));
    const end = Math.max(Number(rangeMatch[1]), Number(rangeMatch[2]));
    const out: Array<number> = [];
    for (let s = Math.max(0, start); s <= Math.min(47, end); s++) {
      out.push(s);
    }
    return out;
  }
  const singleMatch = SHAPE_NUM_RE.exec(raw);
  if (singleMatch) {
    const shape = Number(singleMatch[1]);
    return shape >= 0 && shape <= 47 ? [shape] : [];
  }
  return [];
}

function parseTileSelectors(expression: string): Array<ParsedSelector> {
  const trimmed = expression.trim();
  if (!trimmed) {
    return [];
  }
  const tokens = trimmed.split(/[\s;]+/).filter((part) => part.length > 0);
  const results: Array<ParsedSelector> = [];

  for (const token of tokens) {
    let base = token;
    let shapes: Array<number> | undefined;
    const lastHash = token.lastIndexOf('#');
    if (lastHash > 0) {
      base = token.slice(0, lastHash);
      shapes = parseShapeFilter(token.slice(lastHash + 1));
    }

    if (base.startsWith('#')) {
      const body = base.slice(1);
      const rangeMatch = SHAPE_RANGE_RE.exec(body);
      if (rangeMatch) {
        const start = Math.min(Number(rangeMatch[1]), Number(rangeMatch[2]));
        const end = Math.max(Number(rangeMatch[1]), Number(rangeMatch[2]));
        for (let i = start; i <= end; i++) {
          results.push(shapes ? { localIndex: i, shapes } : { localIndex: i });
        }
        continue;
      }
      const singleMatch = INDEX_RE.exec(base);
      if (singleMatch) {
        results.push(shapes ? { localIndex: Number(singleMatch[1]), shapes } : { localIndex: Number(singleMatch[1]) });
      }
      continue;
    }

    const parts = base.split('..');
    if (parts.length === 1) {
      const match = COORD_RE.exec(parts[0]);
      if (match) {
        const col = Number(match[1]);
        const row = Number(match[2]);
        if (col >= 0 && col < SHEET_COLUMNS) {
          const localIndex = row * SHEET_COLUMNS + col;
          results.push(shapes ? { localIndex, shapes } : { localIndex });
        }
      }
    } else if (parts.length === 2) {
      const a = COORD_RE.exec(parts[0]);
      const b = COORD_RE.exec(parts[1]);
      if (a && b) {
        const minCol = Math.min(Number(a[1]), Number(b[1]));
        const maxCol = Math.max(Number(a[1]), Number(b[1]));
        const minRow = Math.min(Number(a[2]), Number(b[2]));
        const maxRow = Math.max(Number(a[2]), Number(b[2]));
        for (let row = minRow; row <= maxRow; row++) {
          for (let col = minCol; col <= maxCol; col++) {
            if (col >= 0 && col < SHEET_COLUMNS) {
              const localIndex = row * SHEET_COLUMNS + col;
              results.push(shapes ? { localIndex, shapes } : { localIndex });
            }
          }
        }
      }
    }
  }

  return results;
}

/**
 * Manages tileset-image-based ySort rules for vanilla MZ tiles.
 * Supports both plugin-parameter mappings and external plugin sources (such as OpenMzSceneCollision2D).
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

  /** Register or replace ySort rules contributed by an external plugin (e.g. OpenMzSceneCollision2D). */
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

    for (let slot = 0; slot < Math.min(tilesetNames.length, SLOT_SPECS.length); slot++) {
      const imageName = normalizeImageName(tilesetNames[slot] ?? '');
      if (!imageName) {
        continue;
      }
      const spec = SLOT_SPECS[slot];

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
      const image = normalizeImageName(entry.image);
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
