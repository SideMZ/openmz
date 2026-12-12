export interface MapTreeEntry {
  readonly id: number;
  readonly name: string;
  readonly depth: number;
}

export function buildMapTreeEntries(mapInfos: ReadonlyArray<RMMZ.DataMapInfo | null>): Array<MapTreeEntry> {
  const children = new Map<number, Array<RMMZ.DataMapInfo>>();
  const validIds = new Set<number>();
  for (const info of mapInfos) {
    if (info) {
      validIds.add(info.id);
    }
  }
  for (const info of mapInfos) {
    if (!info) {
      continue;
    }
    const parentId = info.parentId && validIds.has(info.parentId) ? info.parentId : 0;
    const list = children.get(parentId);
    if (list) {
      list.push(info);
    } else {
      children.set(parentId, [info]);
    }
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.order - b.order || a.id - b.id);
  }
  const result: Array<MapTreeEntry> = [];
  const visit = (parentId: number, depth: number): void => {
    const list = children.get(parentId);
    if (!list) {
      return;
    }
    for (const info of list) {
      result.push({ id: info.id, name: info.name, depth });
      visit(info.id, depth + 1);
    }
  };
  visit(0, 0);
  return result;
}

function isTileWalkable(x: number, y: number): boolean {
  return (
    $gameMap.isValid(x, y) &&
    ($gameMap.isPassable(x, y, 2) ||
      $gameMap.isPassable(x, y, 4) ||
      $gameMap.isPassable(x, y, 6) ||
      $gameMap.isPassable(x, y, 8))
  );
}

export function findNearestPassableTile(
  startX = Math.floor($gameMap.width() / 2),
  startY = Math.floor($gameMap.height() / 2),
) {
  const width = $gameMap.width();
  const height = $gameMap.height();
  if (isTileWalkable(startX, startY)) {
    return { x: startX, y: startY };
  }
  const maxRadius = Math.max(width, height);
  for (let radius = 1; radius <= maxRadius; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) {
          continue;
        }
        const x = startX + dx;
        const y = startY + dy;
        if (isTileWalkable(x, y)) {
          return { x, y };
        }
      }
    }
  }
  return { x: Math.max(0, Math.min(width - 1, startX)), y: Math.max(0, Math.min(height - 1, startY)) };
}
