import type { Node, Node2D } from '@openmz/plugin-scene-core';

const sides = [
  { direction: 8, label: '上', x1: 0, y1: 0, x2: 1, y2: 0 },
  { direction: 6, label: '右', x1: 1, y1: 0, x2: 1, y2: 1 },
  { direction: 2, label: '下', x1: 0, y1: 1, x2: 1, y2: 1 },
  { direction: 4, label: '左', x1: 0, y1: 0, x2: 0, y2: 1 },
] as const;
type Direction = (typeof sides)[number]['direction'];

function terrainBlock(x: number, y: number, direction: Direction): string | undefined {
  const nx = $gameMap.roundXWithDirection(x, direction);
  const ny = $gameMap.roundYWithDirection(y, direction);
  if (!$gameMap.isValid(nx, ny)) {
    return '地图边界';
  }
  if (!$gameMap.isPassable(x, y, direction)) {
    return '本格禁止离开';
  }
  if (!$gameMap.isPassable(nx, ny, $gamePlayer.reverseDir(direction))) {
    return '邻格禁止进入';
  }
  return undefined;
}

export function drawBoundaries(
  graphics: PIXI.Graphics,
  left: number,
  top: number,
  columns: number,
  rows: number,
): void {
  const w = $gameMap.tileWidth();
  const h = $gameMap.tileHeight();
  graphics.clear();
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = $gameMap.roundX(left + column);
      const y = $gameMap.roundY(top + row);
      if (!$gameMap.isValid(x, y)) {
        continue;
      }
      const px = column * w;
      const py = row * h;
      let blocked = 0;
      for (const side of sides) {
        if (terrainBlock(x, y, side.direction)) {
          graphics.moveTo(px + side.x1 * w, py + side.y1 * h).lineTo(px + side.x2 * w, py + side.y2 * h);
          blocked++;
        }
      }
      if (blocked === 4) {
        graphics.moveTo(px, py + h / 2).lineTo(px + w / 2, py);
        graphics.moveTo(px, py + h).lineTo(px + w, py);
        graphics.moveTo(px + w / 2, py + h).lineTo(px + w, py + h / 2);
      }
    }
  }
  graphics.stroke({ color: 0xff_62_5e, width: 2, alpha: 0.85 });
}

function stepDescription(x: number, y: number, direction: Direction): string {
  const blocked = terrainBlock(x, y, direction);
  if (blocked) {
    return blocked;
  }
  const nx = $gameMap.roundXWithDirection(x, direction);
  const ny = $gameMap.roundYWithDirection(y, direction);
  const events = $gameMap.eventsXyNt(nx, ny).filter((event) => event.isNormalPriority());
  if (events.length) {
    return `事件 ${events.map((event) => `#${event.eventId()}`).join('、')} 占用`;
  }
  if ($gamePlayer.isCollidedWithVehicles(nx, ny)) {
    return '载具占用';
  }
  return '可通行';
}

export function inspectCell(x: number, y: number): string {
  const lines = [`格子 (${x}, ${y})    区域 ${$gameMap.regionId(x, y)}    地形 ${$gameMap.terrainTag(x, y)}`];
  for (const side of sides) {
    lines.push(`${side.label}    ${stepDescription(x, y, side.direction)}`);
  }
  for (const event of $gameMap.eventsXy(x, y)) {
    const page = event._pageIndex < 0 ? '无活动页' : `第 ${event._pageIndex + 1} 页`;
    const priority = ['下层', '同层', '上层'][event._priorityType];
    lines.push(
      `#${event.eventId()} ${event.event().name} · ${page} · ${priority}${event.isThrough() ? ' · 穿透' : ''}`,
    );
  }
  return lines.join('\n');
}

export function inspectNode(node: Node2D): string {
  const path = [];
  for (let ancestor: Node | undefined = node; ancestor; ancestor = ancestor.parent) {
    path.push(ancestor.id);
  }
  return [
    node.type,
    path.reverse().join('/'),
    `局部 (${node.x}, ${node.y})    世界 (${node.worldX}, ${node.worldY})`,
    `自身${node.visible ? '可见' : '隐藏'}    继承后${node.worldVisible ? '可见' : '隐藏'}`,
  ].join('\n');
}
