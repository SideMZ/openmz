import type { AABB } from '../geometry/shapes.ts';

interface CellRange {
  readonly minCx: number;
  readonly maxCx: number;
  readonly minCy: number;
  readonly maxCy: number;
}

// Pack signed 26-bit cell coordinates into an exact IEEE-754 safe integer key (supports ±33.5M cells per axis).
const CELL_OFFSET = 33_554_432;
const CELL_STRIDE = 67_108_864;

function cellKey(cx: number, cy: number): number {
  return (cy + CELL_OFFSET) * CELL_STRIDE + (cx + CELL_OFFSET);
}

export class SpatialHash<T> {
  readonly #invCellSize: number;
  readonly #cells = new Map<number, Set<T>>();
  readonly #entries = new Map<T, CellRange>();
  readonly #scratchRange = {
    minCx: 0,
    maxCx: 0,
    minCy: 0,
    maxCy: 0,
  };
  readonly #querySeen = new Set<T>();
  #visiting = false;

  constructor(cellSize = 96) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError(`SpatialHash cellSize must be a positive finite number, received ${String(cellSize)}.`);
    }
    this.#invCellSize = 1 / cellSize;
  }

  get size(): number {
    return this.#entries.size;
  }

  insert(item: T, bounds: AABB): void {
    const existing = this.#entries.get(item);
    if (existing) {
      this.update(item, bounds);
      return;
    }
    const range = { ...this.#rangeFor(bounds) };
    this.#entries.set(item, range);
    this.#addToCells(item, range);
  }

  update(item: T, bounds: AABB): void {
    const { minCx, maxCx, minCy, maxCy } = this.#rangeFor(bounds);
    const prev = this.#entries.get(item);
    if (!prev) {
      const range = { minCx, maxCx, minCy, maxCy };
      this.#entries.set(item, range);
      this.#addToCells(item, range);
      return;
    }
    if (prev.minCx === minCx && prev.maxCx === maxCx && prev.minCy === minCy && prev.maxCy === maxCy) {
      return;
    }
    this.#removeFromCells(item, prev);
    const nextRange = { minCx, maxCx, minCy, maxCy };
    this.#entries.set(item, nextRange);
    this.#addToCells(item, nextRange);
  }

  remove(item: T): void {
    const prev = this.#entries.get(item);
    if (!prev) {
      return;
    }
    this.#entries.delete(item);
    this.#removeFromCells(item, prev);
  }

  query(bounds: AABB): Array<T> {
    if (this.#entries.size === 0) {
      return [];
    }
    const { minCx, maxCx, minCy, maxCy } = this.#rangeFor(bounds);
    if (minCx === maxCx && minCy === maxCy) {
      const bucket = this.#cells.get(cellKey(minCx, minCy));
      return bucket ? [...bucket] : [];
    }
    const results = new Set<T>();
    for (let cy = minCy; cy <= maxCy; cy++) {
      const rowBase = (cy + CELL_OFFSET) * CELL_STRIDE;
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.#cells.get(rowBase + (cx + CELL_OFFSET));
        if (bucket) {
          for (const item of bucket) {
            results.add(item);
          }
        }
      }
    }
    return [...results];
  }

  forEachInBounds(bounds: AABB, visitor: (item: T) => void): void {
    if (this.#entries.size === 0) {
      return;
    }
    const { minCx, maxCx, minCy, maxCy } = this.#rangeFor(bounds);
    if (minCx === maxCx && minCy === maxCy) {
      const bucket = this.#cells.get(cellKey(minCx, minCy));
      if (bucket) {
        for (const item of bucket) {
          visitor(item);
        }
      }
      return;
    }
    const seen = this.#visiting ? new Set<T>() : this.#querySeen;
    const ownsSeen = !this.#visiting;
    if (ownsSeen) {
      this.#visiting = true;
    }
    try {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const rowBase = (cy + CELL_OFFSET) * CELL_STRIDE;
        for (let cx = minCx; cx <= maxCx; cx++) {
          const bucket = this.#cells.get(rowBase + (cx + CELL_OFFSET));
          if (bucket) {
            for (const item of bucket) {
              if (!seen.has(item)) {
                seen.add(item);
                visitor(item);
              }
            }
          }
        }
      }
    } finally {
      if (ownsSeen) {
        seen.clear();
        this.#visiting = false;
      }
    }
  }

  clear(): void {
    this.#cells.clear();
    this.#entries.clear();
  }

  #rangeFor(bounds: AABB): CellRange {
    const inv = this.#invCellSize;
    const range = this.#scratchRange;
    range.minCx = Math.floor(bounds.minX * inv);
    range.maxCx = Math.floor(bounds.maxX * inv);
    range.minCy = Math.floor(bounds.minY * inv);
    range.maxCy = Math.floor(bounds.maxY * inv);
    return range;
  }

  #addToCells(item: T, range: CellRange): void {
    for (let cy = range.minCy; cy <= range.maxCy; cy++) {
      const rowBase = (cy + CELL_OFFSET) * CELL_STRIDE;
      for (let cx = range.minCx; cx <= range.maxCx; cx++) {
        const key = rowBase + (cx + CELL_OFFSET);
        let bucket = this.#cells.get(key);
        if (!bucket) {
          bucket = new Set();
          this.#cells.set(key, bucket);
        }
        bucket.add(item);
      }
    }
  }

  #removeFromCells(item: T, range: CellRange): void {
    for (let cy = range.minCy; cy <= range.maxCy; cy++) {
      const rowBase = (cy + CELL_OFFSET) * CELL_STRIDE;
      for (let cx = range.minCx; cx <= range.maxCx; cx++) {
        const key = rowBase + (cx + CELL_OFFSET);
        const bucket = this.#cells.get(key);
        if (!bucket) {
          continue;
        }
        bucket.delete(item);
        if (bucket.size === 0) {
          this.#cells.delete(key);
        }
      }
    }
  }
}
