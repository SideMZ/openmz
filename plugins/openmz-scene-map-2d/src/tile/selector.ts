const SHEET_COLUMNS = 8;

export type TileCollisionMode = 'replace' | 'add';

export interface ParsedTileSelector {
  readonly localIndex: number;
  readonly shapes?: ReadonlyArray<number>;
}

export interface TilesetSlotSpec {
  readonly slot: number;
  readonly isAutotile: boolean;
  readonly maxRows: number;
  readonly maxEntries: number;
  readonly baseId: number;
}

/**
 * MZ `tilesetNames[0..8]` slot specifications:
 * 0: A1, 1: A2, 2: A3, 3: A4, 4: A5, 5: B, 6: C, 7: D, 8: E.
 */
export const TILESET_SLOT_SPECS: ReadonlyArray<TilesetSlotSpec> = Object.freeze([
  { slot: 0, isAutotile: true, maxRows: 2, maxEntries: 16, baseId: 0 },
  { slot: 1, isAutotile: true, maxRows: 4, maxEntries: 32, baseId: 16 },
  { slot: 2, isAutotile: true, maxRows: 4, maxEntries: 32, baseId: 48 },
  { slot: 3, isAutotile: true, maxRows: 6, maxEntries: 48, baseId: 80 },
  { slot: 4, isAutotile: false, maxRows: 16, maxEntries: 128, baseId: 1536 },
  { slot: 5, isAutotile: false, maxRows: 32, maxEntries: 256, baseId: 0 },
  { slot: 6, isAutotile: false, maxRows: 32, maxEntries: 256, baseId: 256 },
  { slot: 7, isAutotile: false, maxRows: 32, maxEntries: 256, baseId: 512 },
  { slot: 8, isAutotile: false, maxRows: 32, maxEntries: 256, baseId: 768 },
]);

const COORD_RE = /^(\d+),(\d+)$/;
const INDEX_RE = /^#(\d+)$/;
const SHAPE_NUM_RE = /^(\d+)$/;
const SHAPE_RANGE_RE = /^(\d+)\.\.(\d+)$/;

export function normalizeTilesetImageName(name: string): string {
  return name.trim().replace(/\.png$/i, '');
}

function parseShapeFilter(raw: string): Array<number> {
  const rangeMatch = SHAPE_RANGE_RE.exec(raw);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    if (start < 0 || end > 47) {
      throw new RangeError(`Autotile shape range "${raw}" is out of bounds (expected 0..47).`);
    }
    const result: Array<number> = [];
    for (let s = start; s <= end; s++) {
      result.push(s);
    }
    return result;
  }
  const singleMatch = SHAPE_NUM_RE.exec(raw);
  if (singleMatch) {
    const shape = Number(singleMatch[1]);
    if (shape < 0 || shape > 47) {
      throw new RangeError(`Autotile shape "${raw}" is out of bounds (expected 0..47).`);
    }
    return [shape];
  }
  throw new SyntaxError(`Invalid autotile shape selector "${raw}".`);
}

function parseGridCoord(raw: string) {
  const match = COORD_RE.exec(raw);
  if (!match) {
    throw new SyntaxError(`Invalid tile coordinate "${raw}" (expected "col,row").`);
  }
  const col = Number(match[1]);
  const row = Number(match[2]);
  if (col < 0 || col >= SHEET_COLUMNS) {
    throw new RangeError(`Tile column ${col} in "${raw}" is out of bounds (expected 0..${SHEET_COLUMNS - 1}).`);
  }
  return { col, row };
}

function parseSingleToken(token: string): Array<ParsedTileSelector> {
  // Separate optional autotile shape suffix:
  // - "2,3#46" or "0,1#16..19" -> base "2,3", shape "46"
  // - "#26#46" or "#26..30#46..47" -> base "#26", shape "46"
  // - "#26" or "#26..30" -> direct index (no shape suffix)
  let base = token;
  let shapes: Array<number> | undefined;

  const lastHash = token.lastIndexOf('#');
  if (lastHash > 0) {
    base = token.slice(0, lastHash);
    shapes = parseShapeFilter(token.slice(lastHash + 1));
  }

  const results: Array<ParsedTileSelector> = [];
  if (base.startsWith('#')) {
    const body = base.slice(1);
    const rangeMatch = SHAPE_RANGE_RE.exec(body);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      const start = Math.min(a, b);
      const end = Math.max(a, b);
      for (let index = start; index <= end; index++) {
        results.push(shapes ? { localIndex: index, shapes } : { localIndex: index });
      }
      return results;
    }
    const singleMatch = INDEX_RE.exec(base);
    if (!singleMatch) {
      throw new SyntaxError(`Invalid tile index selector "${token}".`);
    }
    const index = Number(singleMatch[1]);
    results.push(shapes ? { localIndex: index, shapes } : { localIndex: index });
    return results;
  }

  const rangeParts = base.split('..');
  if (rangeParts.length === 1) {
    const { col, row } = parseGridCoord(rangeParts[0]);
    const localIndex = row * SHEET_COLUMNS + col;
    results.push(shapes ? { localIndex, shapes } : { localIndex });
    return results;
  }

  if (rangeParts.length === 2) {
    const start = parseGridCoord(rangeParts[0]);
    const end = parseGridCoord(rangeParts[1]);
    const minCol = Math.min(start.col, end.col);
    const maxCol = Math.max(start.col, end.col);
    const minRow = Math.min(start.row, end.row);
    const maxRow = Math.max(start.row, end.row);
    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const localIndex = row * SHEET_COLUMNS + col;
        results.push(shapes ? { localIndex, shapes } : { localIndex });
      }
    }
    return results;
  }

  throw new SyntaxError(`Invalid tile selector "${token}".`);
}

/**
 * Parse a `tiles` expression into normalized local tile indices (and optional autotile shapes).
 *
 * Supported tokens (separated by whitespace or `;`):
 * - Single grid cell: `"2,3"`
 * - Grid rectangle: `"0,2..3,4"` (reversed endpoints auto-normalized)
 * - Direct local index / range: `"#26"`, `"#26..30"`
 * - Autotile shape filter suffix: `"0,1#46"`, `"0,1#16..19"`
 */
export function parseTileSelectors(expression: string): Array<ParsedTileSelector> {
  const trimmed = expression.trim();
  if (!trimmed) {
    return [];
  }

  const tokens = trimmed.split(/[\s;]+/).filter((part) => part.length > 0);
  const byIndex = new Map<number, { allShapes: boolean; shapes: Set<number> }>();

  for (const token of tokens) {
    for (const item of parseSingleToken(token)) {
      let bucket = byIndex.get(item.localIndex);
      if (!bucket) {
        bucket = { allShapes: false, shapes: new Set<number>() };
        byIndex.set(item.localIndex, bucket);
      }
      if (!item.shapes) {
        bucket.allShapes = true;
      } else {
        for (const s of item.shapes) {
          bucket.shapes.add(s);
        }
      }
    }
  }

  const output: Array<ParsedTileSelector> = [];
  for (const [localIndex, bucket] of byIndex) {
    if (bucket.allShapes) {
      output.push({ localIndex });
    } else {
      output.push({ localIndex, shapes: [...bucket.shapes].toSorted((a, b) => a - b) });
    }
  }
  return output;
}
