import { buildMapTreeEntries } from '../inspect/map-tree.ts';
import type { MapTreeEntry } from '../inspect/map-tree.ts';
import { containsTouch } from './map-debug-window.ts';

const PREVIEW_PADDING = 10;
const HEADER_HEIGHT = 26;
const FOOTER_HEIGHT = 34;

const mapDataCache = new Map<number, RMMZ.DataMap>();

function loadMapPreviewData(mapId: number, onReady: (id: number, data: RMMZ.DataMap | undefined) => void): void {
  if (mapId === $gameMap.mapId() && $dataMap) {
    onReady(mapId, $dataMap);
    return;
  }
  const cached = mapDataCache.get(mapId);
  if (cached) {
    onReady(mapId, cached);
    return;
  }
  const filename = `data/Map${String(mapId).padStart(3, '0')}.json`;
  const xhr = new XMLHttpRequest();
  xhr.open('GET', filename);
  xhr.overrideMimeType('application/json');
  xhr.onload = () => {
    if (xhr.status < 400) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Trust RMMZ map JSON schema.
      const data = JSON.parse(xhr.responseText) as RMMZ.DataMap;
      mapDataCache.set(mapId, data);
      onReady(mapId, data);
    } else {
      onReady(mapId, undefined);
    }
  };
  xhr.onerror = () => onReady(mapId, undefined);
  xhr.send();
}

function isMapDataTilePassable(mapData: RMMZ.DataMap, flags: ReadonlyArray<number>, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= mapData.width || y >= mapData.height) {
    return false;
  }
  const size = mapData.width * mapData.height;
  for (let z = 3; z >= 0; z--) {
    const tileId = mapData.data[(z * mapData.height + y) * mapData.width + x] ?? 0;
    if (tileId === 0) {
      continue;
    }
    const flag = flags[tileId] ?? 0;
    if ((flag & 0x10) !== 0) {
      continue;
    }
    return (flag & 0x0f) !== 0x0f;
  }
  return size > 0;
}

export function findPassableTileInMapData(mapData: RMMZ.DataMap) {
  const flags = $dataTilesets[mapData.tilesetId]?.flags ?? [];
  const startX = Math.floor(mapData.width / 2);
  const startY = Math.floor(mapData.height / 2);
  if (isMapDataTilePassable(mapData, flags, startX, startY)) {
    return { x: startX, y: startY };
  }
  const maxRadius = Math.max(mapData.width, mapData.height);
  for (let radius = 1; radius <= maxRadius; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) {
          continue;
        }
        const x = startX + dx;
        const y = startY + dy;
        if (isMapDataTilePassable(mapData, flags, x, y)) {
          return { x, y };
        }
      }
    }
  }
  return { x: startX, y: startY };
}

function drawPreviewTile(
  ctx: CanvasRenderingContext2D,
  bitmaps: ReadonlyArray<Bitmap | undefined>,
  tileId: number,
  dx: number,
  dy: number,
  cellSize: number,
): void {
  const tileW = $gameMap.tileWidth();
  const tileH = $gameMap.tileHeight();
  if (!Tilemap.isAutotile(tileId)) {
    const setNumber = Tilemap.isTileA5(tileId) ? 4 : 5 + Math.floor(tileId / 256);
    const bitmap = bitmaps[setNumber];
    if (!bitmap?.isReady()) {
      return;
    }
    const sx = ((Math.floor(tileId / 128) % 2) * 8 + (tileId % 8)) * tileW;
    const sy = (Math.floor((tileId % 256) / 8) % 16) * tileH;
    ctx.drawImage(bitmap.canvas, sx, sy, tileW, tileH, dx, dy, cellSize, cellSize);
    return;
  }
  const kind = Tilemap.getAutotileKind(tileId);
  const shape = Tilemap.getAutotileShape(tileId);
  const tx = kind % 8;
  const ty = Math.floor(kind / 8);
  let setNumber = 0;
  let bx = 0;
  let by = 0;
  let autotileTable = Tilemap.FLOOR_AUTOTILE_TABLE;
  if (Tilemap.isTileA1(tileId)) {
    setNumber = 0;
    if (kind === 0) {
      bx = 0;
      by = 0;
    } else if (kind === 1) {
      bx = 0;
      by = 3;
    } else if (kind === 2) {
      bx = 6;
      by = 0;
    } else if (kind === 3) {
      bx = 6;
      by = 3;
    } else {
      bx = Math.floor(tx / 4) * 8;
      by = ty * 6 + (Math.floor(tx / 2) % 2) * 3;
      if (kind % 2 === 0) {
        bx += 0;
      } else {
        bx += 6;
        autotileTable = Tilemap.WATERFALL_AUTOTILE_TABLE;
      }
    }
  } else if (Tilemap.isTileA2(tileId)) {
    setNumber = 1;
    bx = tx * 2;
    by = (ty - 2) * 3;
  } else if (Tilemap.isTileA3(tileId)) {
    setNumber = 2;
    bx = tx * 2;
    by = (ty - 6) * 2;
    autotileTable = Tilemap.WALL_AUTOTILE_TABLE;
  } else if (Tilemap.isTileA4(tileId)) {
    setNumber = 3;
    bx = tx * 2;
    by = Math.floor((ty - 10) * 2.5 + (ty % 2 === 1 ? 0.5 : 0));
    if (ty % 2 === 1) {
      autotileTable = Tilemap.WALL_AUTOTILE_TABLE;
    }
  }
  const bitmap = bitmaps[setNumber];
  if (!bitmap?.isReady()) {
    return;
  }
  const table = autotileTable[shape] ?? autotileTable[0];
  const w1 = tileW / 2;
  const h1 = tileH / 2;
  const half = cellSize / 2;
  for (let i = 0; i < 4; i++) {
    const qsx = table[i][0];
    const qsy = table[i][1];
    const sx = (bx * 2 + qsx) * w1;
    const sy = (by * 2 + qsy) * h1;
    const qdx = dx + (i % 2) * half;
    const qdy = dy + Math.floor(i / 2) * half;
    ctx.drawImage(bitmap.canvas, sx, sy, w1, h1, qdx, qdy, half, half);
  }
}

export class Window_MapTransferList extends Window_Selectable {
  private _maps: Array<MapTreeEntry> = [];
  #onCursorChange?: (mapId: number | undefined) => void;

  setCursorChangeHandler(handler: (mapId: number | undefined) => void): void {
    this.#onCursorChange = handler;
  }

  override itemHeight(): number {
    return 30;
  }

  override maxItems(): number {
    return this._maps?.length ?? 0;
  }

  override resetFontSettings(): void {
    super.resetFontSettings();
    this.contents.fontSize = Math.round(this.contents.fontSize * 0.72);
  }

  override select(index: number): void {
    const previous = this.index();
    super.select(index);
    if (index !== previous) {
      this.#onCursorChange?.(this.selectedMapId());
    }
  }

  refreshList(): void {
    const maps = buildMapTreeEntries($dataMapInfos);
    this._maps = maps;
    this.createContents();
    this.refresh();
    const currentIndex = maps.findIndex((entry) => entry.id === $gameMap.mapId());
    this.forceSelect(currentIndex >= 0 ? currentIndex : 0);
    this.#onCursorChange?.(this.selectedMapId());
  }

  override drawItem(index: number): void {
    const entry = this._maps[index];
    if (!entry) {
      return;
    }
    const rect = this.itemLineRect(index);
    const indent = Math.min(entry.depth, 5) * 12;
    const prefix = entry.depth > 0 ? '└ ' : '';
    const isCurrent = entry.id === $gameMap.mapId();
    const idWidth = 36;
    this.changeTextColor(ColorManager.dimColor1());
    this.drawText(`#${entry.id}`, rect.x + indent, rect.y, idWidth, 'left');
    this.changeTextColor(isCurrent ? ColorManager.systemColor() : ColorManager.normalColor());
    const nameX = rect.x + indent + idWidth;
    const tag = isCurrent ? ' *' : '';
    this.drawText(
      `${prefix}${entry.name || '(未命名)'}${tag}`,
      nameX,
      rect.y,
      Math.max(24, rect.width - indent - idWidth),
      'left',
    );
  }

  selectedMapId(): number | undefined {
    return this._maps[this.index()]?.id;
  }
}

interface ButtonHitbox {
  id: 'confirm' | 'cancel';
  x: number;
  y: number;
  width: number;
  height: number;
}

export class Window_MapTransferPreview extends Window_Base {
  readonly #drawing = new Bitmap(1, 1);
  readonly #mapBitmap = new Bitmap(1, 1);
  readonly #onConfirm: (mapId: number, x: number, y: number) => void;
  readonly #onCancel: () => void;
  #mapId?: number;
  #mapData?: RMMZ.DataMap;
  #loading = false;
  #renderedKey = '';
  #selectedCell = { x: 0, y: 0 };
  #hoveredCell?: { x: number; y: number };
  #previewRect = { x: 0, y: 0, width: 0, height: 0, cellSize: 1 };
  #buttons: Array<ButtonHitbox> = [];
  #dirty = true;

  constructor(rect: Rectangle, onConfirm: (mapId: number, x: number, y: number) => void, onCancel: () => void) {
    super(rect);
    this.#onConfirm = onConfirm;
    this.#onCancel = onCancel;
  }

  override updatePadding(): void {
    this.padding = PREVIEW_PADDING;
  }

  setMap(mapId: number | undefined): void {
    if (mapId === this.#mapId) {
      return;
    }
    this.#mapId = mapId;
    this.#mapData = undefined;
    this.#hoveredCell = undefined;
    this.#renderedKey = '';
    this.#dirty = true;
    if (mapId === undefined) {
      this.#loading = false;
      this.sync();
      return;
    }
    this.#loading = true;
    this.sync();
    loadMapPreviewData(mapId, (loadedId, data) => {
      if (loadedId !== this.#mapId) {
        return;
      }
      this.#loading = false;
      this.#mapData = data;
      if (data) {
        this.#selectedCell = findPassableTileInMapData(data);
      }
      this.#renderedKey = '';
      this.#dirty = true;
      this.sync();
    });
  }

  selectedPosition(): { x: number; y: number } | undefined {
    return this.#mapData ? this.#selectedCell : undefined;
  }

  handlePointerMove(canvasX: number, canvasY: number): void {
    if (!this.visible || !this.#mapData) {
      return;
    }
    const cell = this.#cellAtCanvas(canvasX, canvasY);
    if (cell?.x !== this.#hoveredCell?.x || cell?.y !== this.#hoveredCell?.y) {
      this.#hoveredCell = cell;
      this.#dirty = true;
      this.sync();
    }
  }

  handleClick(): boolean {
    if (!this.visible || !TouchInput.isTriggered() || !containsTouch(this)) {
      return false;
    }
    const local = this.toLocal({ x: TouchInput.x, y: TouchInput.y });
    const cx = local.x - this.padding;
    const cy = local.y - this.padding;
    for (const button of this.#buttons) {
      if (cx >= button.x && cy >= button.y && cx < button.x + button.width && cy < button.y + button.height) {
        if (button.id === 'confirm' && this.#mapId !== undefined) {
          this.#onConfirm(this.#mapId, this.#selectedCell.x, this.#selectedCell.y);
        } else if (button.id === 'cancel') {
          this.#onCancel();
        }
        return true;
      }
    }
    const cell = this.#cellAtCanvas(TouchInput.x, TouchInput.y);
    if (cell && this.#mapId !== undefined) {
      if (cell.x === this.#selectedCell.x && cell.y === this.#selectedCell.y) {
        this.#onConfirm(this.#mapId, cell.x, cell.y);
        return true;
      }
      this.#selectedCell = cell;
      this.#dirty = true;
      this.sync();
      return true;
    }
    return false;
  }

  #cellAtCanvas(canvasX: number, canvasY: number): { x: number; y: number } | undefined {
    const data = this.#mapData;
    if (!data) {
      return undefined;
    }
    const local = this.toLocal({ x: canvasX, y: canvasY });
    const cx = local.x - this.padding;
    const cy = local.y - this.padding;
    const { x, y, width, height, cellSize } = this.#previewRect;
    if (cx < x || cy < y || cx >= x + width || cy >= y + height) {
      return undefined;
    }
    const tx = Math.floor((cx - x) / cellSize);
    const ty = Math.floor((cy - y) / cellSize);
    if (tx < 0 || ty < 0 || tx >= data.width || ty >= data.height) {
      return undefined;
    }
    return { x: tx, y: ty };
  }

  sync(): void {
    if (!this.#dirty) {
      return;
    }
    this.#dirty = false;
    const contents = this.contents;
    const { width, height } = contents;
    const fontSize = Math.round($gameSystem.mainFontSize() * 0.7);
    contents.fontSize = fontSize;
    const drawing = this.#drawing;
    drawing.resize(width, height);
    drawing.context.clearRect(0, 0, width, height);
    drawing.fontFace = contents.fontFace;
    drawing.fontSize = fontSize;
    drawing.outlineColor = ColorManager.outlineColor();

    const mapName = this.#mapId ? $dataMapInfos[this.#mapId]?.name || '(未命名)' : '';
    const data = this.#mapData;
    const title = this.#loading
      ? `#${this.#mapId} ${mapName} · 加载中...`
      : data
        ? `#${this.#mapId} ${mapName} (${data.width}×${data.height})`
        : '请选择目标地图';
    drawing.textColor = ColorManager.systemColor();
    drawing.drawText(title, 0, 0, width - 130, HEADER_HEIGHT, 'left');

    if (data) {
      drawing.textColor = ColorManager.normalColor();
      drawing.drawText(
        `落点 (${this.#selectedCell.x}, ${this.#selectedCell.y})`,
        width - 130,
        0,
        130,
        HEADER_HEIGHT,
        'right',
      );

      const availW = width;
      const availH = Math.max(40, height - HEADER_HEIGHT - FOOTER_HEIGHT);
      const cellSize = Math.max(2, Math.min(24, Math.min(availW / data.width, availH / data.height)));
      const drawW = Math.round(data.width * cellSize);
      const drawH = Math.round(data.height * cellSize);
      const drawX = Math.round((availW - drawW) / 2);
      const drawY = HEADER_HEIGHT + Math.round((availH - drawH) / 2);
      this.#previewRect = { x: drawX, y: drawY, width: drawW, height: drawH, cellSize };

      this.#ensureMapBitmap(data, drawW, drawH, cellSize);
      drawing.context.fillStyle = '#0c1218';
      drawing.context.fillRect(drawX - 1, drawY - 1, drawW + 2, drawH + 2);
      drawing.context.drawImage(this.#mapBitmap.canvas, 0, 0, drawW, drawH, drawX, drawY, drawW, drawH);

      if (this.#hoveredCell) {
        const hx = drawX + this.#hoveredCell.x * cellSize;
        const hy = drawY + this.#hoveredCell.y * cellSize;
        drawing.context.strokeStyle = 'rgba(255, 255, 255, 0.75)';
        drawing.context.lineWidth = 1;
        drawing.context.strokeRect(hx + 0.5, hy + 0.5, Math.max(2, cellSize - 1), Math.max(2, cellSize - 1));
      }

      const sx = drawX + this.#selectedCell.x * cellSize;
      const sy = drawY + this.#selectedCell.y * cellSize;
      const box = Math.max(4, cellSize);
      drawing.context.strokeStyle = '#84f4ff';
      drawing.context.lineWidth = 2;
      drawing.context.strokeRect(sx, sy, box, box);
      drawing.context.fillStyle = 'rgba(132, 244, 255, 0.35)';
      drawing.context.fillRect(sx, sy, box, box);
    } else {
      this.#previewRect = { x: 0, y: 0, width: 0, height: 0, cellSize: 1 };
    }

    const footerY = height - FOOTER_HEIGHT + 4;
    const btnH = FOOTER_HEIGHT - 6;
    const cancelW = 64;
    const confirmW = 112;
    const cancelX = width - cancelW;
    const confirmX = cancelX - confirmW - 6;
    this.#buttons = [
      { id: 'confirm', x: confirmX, y: footerY, width: confirmW, height: btnH },
      { id: 'cancel', x: cancelX, y: footerY, width: cancelW, height: btnH },
    ];

    const inspectCell = this.#hoveredCell ?? (data ? this.#selectedCell : undefined);
    const eventAtCell =
      inspectCell && data
        ? data.events.find((ev) => ev && ev.x === inspectCell.x && ev.y === inspectCell.y)
        : undefined;
    const footerHint = inspectCell
      ? eventAtCell
        ? `(${inspectCell.x}, ${inspectCell.y}) #${eventAtCell.id} ${eventAtCell.name}`
        : `(${inspectCell.x}, ${inspectCell.y}) 点击选点 / 双击传送`
      : '';
    drawing.textColor = ColorManager.dimColor1();
    drawing.drawText(footerHint, 0, footerY, Math.max(20, confirmX - 8), btnH, 'left');

    for (const button of this.#buttons) {
      const isConfirm = button.id === 'confirm';
      const enabled = !isConfirm || Boolean(this.#mapId);
      drawing.fillRect(
        button.x,
        button.y,
        button.width,
        button.height,
        isConfirm && enabled ? 'rgba(54, 148, 173, 0.55)' : 'rgba(20, 32, 44, 0.8)',
      );
      drawing.context.strokeStyle = isConfirm && enabled ? 'rgba(132, 244, 255, 0.85)' : 'rgba(120, 150, 180, 0.45)';
      drawing.context.lineWidth = 1;
      drawing.context.strokeRect(button.x + 0.5, button.y + 0.5, button.width - 1, button.height - 1);
      drawing.textColor = enabled ? ColorManager.normalColor() : ColorManager.dimColor1();
      const label = isConfirm ? '传送到此格' : '取消';
      drawing.drawText(label, button.x + 2, button.y, button.width - 4, button.height, 'center');
    }

    contents.context.clearRect(0, 0, width, height);
    contents.context.drawImage(drawing.canvas, 0, 0);
    contents.textureSource.update();
  }

  #ensureMapBitmap(data: RMMZ.DataMap, drawW: number, drawH: number, cellSize: number): void {
    const tileset = $dataTilesets[data.tilesetId];
    const bitmaps = (tileset?.tilesetNames ?? []).map((name) => (name ? ImageManager.loadTileset(name) : undefined));
    let waiting = false;
    for (const bitmap of bitmaps) {
      if (bitmap && !bitmap.isReady()) {
        waiting = true;
        bitmap.addLoadListener(() => {
          this.#renderedKey = '';
          this.#dirty = true;
          this.sync();
        });
      }
    }
    const key = `${this.#mapId}:${drawW}x${drawH}:${waiting ? 0 : 1}`;
    if (this.#renderedKey === key) {
      return;
    }
    this.#renderedKey = key;
    this.#mapBitmap.resize(drawW, drawH);
    const ctx = this.#mapBitmap.context;
    ctx.clearRect(0, 0, drawW, drawH);
    ctx.imageSmoothingEnabled = cellSize >= 12;
    for (let y = 0; y < data.height; y++) {
      for (let x = 0; x < data.width; x++) {
        const dx = x * cellSize;
        const dy = y * cellSize;
        for (let z = 0; z < 4; z++) {
          const tileId = data.data[(z * data.height + y) * data.width + x] ?? 0;
          if (tileId > 0) {
            drawPreviewTile(ctx, bitmaps, tileId, dx, dy, cellSize);
          }
        }
      }
    }
    for (const ev of data.events) {
      if (!ev) {
        continue;
      }
      const ex = ev.x * cellSize;
      const ey = ev.y * cellSize;
      const size = Math.max(3, cellSize * 0.75);
      const offset = (cellSize - size) / 2;
      ctx.fillStyle = 'rgba(199, 125, 255, 0.85)';
      ctx.fillRect(ex + offset, ey + offset, size, size);
    }
  }

  override destroy(options?: PIXI.DestroyOptions): void {
    this.#drawing.destroy();
    this.#mapBitmap.destroy();
    super.destroy(options);
  }
}
