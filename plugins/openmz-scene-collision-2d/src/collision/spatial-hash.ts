import type { AABB } from './shapes.ts';

interface CellRange {
  readonly minCx: number;
  readonly maxCx: number;
  readonly minCy: number;
  readonly maxCy: number;
}

export class SpatialHash<T> {
  readonly #cellSize: number;
  readonly #cells = new Map<string, Set<T>>();
  readonly #entries = new Map<T, CellRange>();

  constructor(cellSize = 96) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError(`SpatialHash cellSize must be a positive finite number, received ${String(cellSize)}.`);
    }
    this.#cellSize = cellSize;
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
    const range = this.#rangeFor(bounds);
    this.#entries.set(item, range);
    this.#addToCells(item, range);
  }

  update(item: T, bounds: AABB): void {
    const next = this.#rangeFor(bounds);
    const prev = this.#entries.get(item);
    if (!prev) {
      this.#entries.set(item, next);
      this.#addToCells(item, next);
      return;
    }
    if (
      prev.minCx === next.minCx &&
      prev.maxCx === next.maxCx &&
      prev.minCy === next.minCy &&
      prev.maxCy === next.maxCy
    ) {
      return;
    }
    this.#removeFromCells(item, prev);
    this.#entries.set(item, next);
    this.#addToCells(item, next);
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
    const results = new Set<T>();
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.#cells.get(`${cx},${cy}`);
        if (bucket) {
          for (const item of bucket) {
            results.add(item);
          }
        }
      }
    }
    return [...results];
  }

  clear(): void {
    this.#cells.clear();
    this.#entries.clear();
  }

  #rangeFor(bounds: AABB): CellRange {
    const inv = 1 / this.#cellSize;
    return {
      minCx: Math.floor(bounds.minX * inv),
      maxCx: Math.floor(bounds.maxX * inv),
      minCy: Math.floor(bounds.minY * inv),
      maxCy: Math.floor(bounds.maxY * inv),
    };
  }

  #addToCells(item: T, range: CellRange): void {
    for (let cy = range.minCy; cy <= range.maxCy; cy++) {
      for (let cx = range.minCx; cx <= range.maxCx; cx++) {
        const key = `${cx},${cy}`;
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
      for (let cx = range.minCx; cx <= range.maxCx; cx++) {
        const key = `${cx},${cy}`;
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
