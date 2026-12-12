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

export function drawRegions(graphics: PIXI.Graphics, left: number, top: number, columns: number, rows: number): void {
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
      const regionId = $gameMap.regionId(x, y);
      if (regionId <= 0) {
        continue;
      }
      const hue = Math.round((regionId * 137.508) % 360);
      const px = column * w;
      const py = row * h;
      graphics
        .rect(px + 2, py + 2, w - 4, h - 4)
        .fill(`hsla(${hue}, 80%, 56%, 0.24)`)
        .stroke({ color: `hsl(${hue}, 85%, 65%)`, width: 1.5, alpha: 0.75 });
    }
  }
}

export function drawInvisibleEvents(
  graphics: PIXI.Graphics,
  left: number,
  top: number,
  columns: number,
  rows: number,
): void {
  const w = $gameMap.tileWidth();
  const h = $gameMap.tileHeight();
  const corner = Math.max(5, Math.min(10, Math.floor(Math.min(w, h) * 0.22)));
  graphics.clear();
  let count = 0;
  for (const event of $gameMap.events()) {
    if (event._erased || event._pageIndex < 0) {
      continue;
    }
    if (event.characterName() || event.tileId() > 0) {
      continue;
    }
    const col = event.x - left;
    const row = event.y - top;
    if (col < 0 || col >= columns || row < 0 || row >= rows) {
      continue;
    }
    const px = col * w + 3;
    const py = row * h + 3;
    const rw = w - 6;
    const rh = h - 6;
    graphics
      .moveTo(px, py + corner)
      .lineTo(px, py)
      .lineTo(px + corner, py)
      .moveTo(px + rw - corner, py)
      .lineTo(px + rw, py)
      .lineTo(px + rw, py + corner)
      .moveTo(px + rw, py + rh - corner)
      .lineTo(px + rw, py + rh)
      .lineTo(px + rw - corner, py + rh)
      .moveTo(px + corner, py + rh)
      .lineTo(px, py + rh)
      .lineTo(px, py + rh - corner)
      .circle(px + rw / 2, py + rh / 2, 2.5);
    count++;
  }
  if (count > 0) {
    graphics.stroke({ color: '#c77dff', width: 1.75, alpha: 0.9 });
  }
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
  const triggerNames = ['确定键', '玩家接触', '事件接触', '自动执行', '并行处理'];
  const selfSwitchKeys = ['A', 'B', 'C', 'D'] as const;
  const mapId = $gameMap.mapId();
  for (const event of $gameMap.eventsXy(x, y)) {
    const page = event._pageIndex < 0 ? '无活动页' : `第 ${event._pageIndex + 1} 页`;
    const priority = ['下层', '同层', '上层'][event._priorityType];
    const trigger = event._pageIndex >= 0 ? triggerNames[event.page()?.trigger ?? -1] : undefined;
    const activeSwitches = selfSwitchKeys.filter((key) => $gameSelfSwitches.value([mapId, event.eventId(), key]));
    const parts = [`#${event.eventId()} ${event.event().name}`, page, priority];
    if (trigger) {
      parts.push(trigger);
    }
    if (event.isThrough()) {
      parts.push('穿透');
    }
    if (activeSwitches.length) {
      parts.push(`开关:${activeSwitches.join('')}`);
    }
    lines.push(parts.join(' · '));
  }
  return { regionId, terrainTag, details: lines.join('\n'), blockedSides };
}
