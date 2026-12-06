import type { Node, Node2D } from '@openmz/plugin-scene-core';

const sides = [
  { direction: 8, label: '上', x1: 0, y1: 0, x2: 1, y2: 0 },
  { direction: 6, label: '右', x1: 1, y1: 0, x2: 1, y2: 1 },
  { direction: 2, label: '下', x1: 0, y1: 1, x2: 1, y2: 1 },
  { direction: 4, label: '左', x1: 0, y1: 0, x2: 0, y2: 1 },
] as const;
type Direction = (typeof sides)[number]['direction'];
const blockedColor = '#ff625e';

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
  graphics.stroke({ color: blockedColor, width: 2, alpha: 0.85 });
}

export function drawPassage(bitmap: Bitmap, x: number, y: number, size: number, blockedSides: number): void {
  const context = bitmap.context;
  context.save();
  context.translate(x + size / 2, y + size / 2);
  context.scale(size / 56, size / 56);
  context.fillStyle = '#18232d';
  context.fillRect(-28, -28, 56, 56);
  context.fillStyle = '#405361';
  context.fillRect(-7, -7, 14, 14);
  context.lineWidth = 2.5;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (let index = 0; index < sides.length; index++) {
    context.beginPath();
    if (blockedSides & (1 << index)) {
      context.strokeStyle = blockedColor;
      context.moveTo(-6, -20);
      context.lineTo(6, -20);
    } else {
      context.strokeStyle = '#84f4ff';
      context.moveTo(0, -11);
      context.lineTo(0, -23);
      context.moveTo(-4, -19);
      context.lineTo(0, -23);
      context.lineTo(4, -19);
    }
    context.stroke();
    context.rotate(Math.PI / 2);
  }
  context.restore();
  bitmap.textureSource.update();
}

function stepBlock(x: number, y: number, direction: Direction): string | undefined {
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
  return undefined;
}

export function inspectCell(x: number, y: number) {
  const regionId = $gameMap.regionId(x, y);
  const terrainTag = $gameMap.terrainTag(x, y);
  const blockedDirections = new Map<string, string>();
  let blockedSides = 0;
  for (const [index, { direction, label }] of sides.entries()) {
    const reason = stepBlock(x, y, direction);
    if (reason) {
      blockedSides |= 1 << index;
      const labels = blockedDirections.get(reason);
      blockedDirections.set(reason, labels ? `${labels}、${label}` : label);
    }
  }
  const lines: Array<string> = [];
  if (blockedDirections.size) {
    const blocks = Array.from(blockedDirections, ([reason, labels]) => `${labels} ${reason}`);
    lines.push(blocks.join(' · '));
  }
  for (const event of $gameMap.eventsXy(x, y)) {
    const page = event._pageIndex < 0 ? '无活动页' : `第 ${event._pageIndex + 1} 页`;
    const priority = ['下层', '同层', '上层'][event._priorityType];
    lines.push(
      `#${event.eventId()} ${event.event().name} · ${page} · ${priority}${event.isThrough() ? ' · 穿透' : ''}`,
    );
  }
  return { regionId, terrainTag, details: lines.join('\n'), blockedSides };
}

export function isSpatialNode(node: Node): node is Node2D {
  const spatialType = $gameScene.registry.get('Node2D');
  // oxlint-disable-next-line @nkzw/no-instanceof -- Use the optional scene plugin's registered class.
  return !!spatialType && node instanceof spatialType;
}

interface NodeField {
  label: string;
  value: string;
  visible?: boolean;
}

const renderLayerLabels = {
  below: '人物下方',
  same: '与人物同层',
  above: '人物上方',
} as const;

export function inspectNode(node: Node) {
  const fields: Array<NodeField> = [];
  if (isSpatialNode(node)) {
    const layerLabel = renderLayerLabels[node.worldRenderLayer];
    const orderParts = [layerLabel, `zIndex ${node.worldZIndex}`];
    if (node.worldYSort) {
      orderParts.push('Y排序');
    }
    fields.push(
      { label: '局部', value: `(${node.x}, ${node.y}) px`, visible: node.visible },
      { label: '世界', value: `(${node.worldX}, ${node.worldY}) px`, visible: node.worldVisible },
      { label: '层级', value: orderParts.join(' · ') },
    );
  }
  if (node.parent) {
    const path = [];
    for (let ancestor: Node | undefined = node; ancestor; ancestor = ancestor.parent) {
      path.push(ancestor.id);
    }
    fields.push({ label: '路径', value: path.reverse().join('/') });
  }
  const source = $gameScene.getInstanceScene(node);
  if (source) {
    fields.push({ label: '来源', value: source });
  }
  return { name: node.id, metadata: `${node.type} · ${node.children.length} 个子节点`, fields };
}
