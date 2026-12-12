import { describe, expect, it, vi } from 'vitest';
import { inspectCell } from '../../src/inspect/map-cell.ts';
import { buildMapTreeEntries, findNearestPassableTile } from '../../src/inspect/map-tree.ts';

describe('map inspection', () => {
  it('includes event trigger and active self-switches in inspectCell', () => {
    vi.stubGlobal('$gameMap', {
      mapId: () => 3,
      regionId: () => 5,
      terrainTag: () => 2,
      isValid: () => true,
      roundXWithDirection: (x: number) => x,
      roundYWithDirection: (y: number) => y,
      isPassable: () => true,
      eventsXyNt: () => [],
      eventsXy: () => [
        {
          eventId: () => 7,
          event: () => ({ name: 'HiddenChest' }),
          _pageIndex: 0,
          _priorityType: 1,
          page: () => ({ trigger: 0 }),
          isThrough: () => false,
        },
      ],
    });
    vi.stubGlobal('$gamePlayer', {
      reverseDir: (d: number) => d,
      isCollidedWithVehicles: () => false,
    });
    vi.stubGlobal('$gameSelfSwitches', {
      value: ([, , key]: [number, number, string]) => key === 'A' || key === 'C',
    });

    const result = inspectCell(4, 5);
    expect(result.regionId).toBe(5);
    expect(result.terrainTag).toBe(2);
    expect(result.details).toBe('#7 HiddenChest · 第 1 页 · 同层 · 确定键 · 开关:AC');
    vi.unstubAllGlobals();
  });

  it('orders map tree entries by parent and order, and finds nearest passable tile', () => {
    const entries = buildMapTreeEntries([
      null,
      { id: 1, name: 'World', parentId: 0, order: 2, expanded: true, scrollX: 0, scrollY: 0 },
      { id: 2, name: 'Town', parentId: 1, order: 1, expanded: false, scrollX: 0, scrollY: 0 },
      { id: 3, name: 'Intro', parentId: 0, order: 1, expanded: false, scrollX: 0, scrollY: 0 },
      { id: 4, name: 'Inn', parentId: 2, order: 1, expanded: false, scrollX: 0, scrollY: 0 },
    ]);
    expect(entries).toEqual([
      { id: 3, name: 'Intro', depth: 0 },
      { id: 1, name: 'World', depth: 0 },
      { id: 2, name: 'Town', depth: 1 },
      { id: 4, name: 'Inn', depth: 2 },
    ]);

    vi.stubGlobal('$gameMap', {
      width: () => 5,
      height: () => 5,
      isValid: (x: number, y: number) => x >= 0 && y >= 0 && x < 5 && y < 5,
      isPassable: (x: number, y: number) => x === 3 && y === 2,
    });
    expect(findNearestPassableTile(2, 2)).toEqual({ x: 3, y: 2 });
    vi.unstubAllGlobals();
  });
});
