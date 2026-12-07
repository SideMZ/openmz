/** Small epsilon subtracted before `Math.ceil` so repeating tile fractions snap cleanly to integer camera pixels. */
export const CAMERA_SNAP_EPSILON = 1e-9;

/** Quantize a floating-point camera origin (in pixels) to match `Game_CharacterBase.screenX/screenY`. */
export function snapCameraPixel(origin: number): number {
  return Math.ceil(origin - CAMERA_SNAP_EPSILON) + 0;
}

/** Axis-aligned rectangle in map world pixel coordinates. */
export interface MapCameraRect {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** 2D coordinate pair returned by camera projection helpers. */
export interface MapCameraPoint {
  readonly x: number;
  readonly y: number;
}

/** Minimal `Game_Map` surface required by `MapCamera2D` for quantization, wrap projection, and inverse mapping. */
export interface MapCameraSource {
  width(): number;
  height(): number;
  tileWidth(): number;
  tileHeight(): number;
  displayX(): number;
  displayY(): number;
  isLoopHorizontal(): boolean;
  isLoopVertical(): boolean;
  roundX(x: number): number;
  roundY(y: number): number;
  adjustX(x: number): number;
  adjustY(y: number): number;
}

/** Read-only per-frame map camera snapshot shared by `MapRenderer`, overlays, and extension plugins. */
export interface ReadonlyMapCamera2D {
  /** Whether camera parameters or viewport size changed on the most recent `sync()`. */
  readonly changed: boolean;
  /** Monotonically increasing revision counter incremented whenever the camera snapshot changes. */
  readonly revision: number;
  /** Map tile width in pixels. */
  readonly tileWidth: number;
  /** Map tile height in pixels. */
  readonly tileHeight: number;
  /** Current map `displayX()` in tiles. */
  readonly displayX: number;
  /** Current map `displayY()` in tiles. */
  readonly displayY: number;
  /** Quantized camera top-left X coordinate in world pixels. */
  readonly pixelX: number;
  /** Quantized camera top-left Y coordinate in world pixels. */
  readonly pixelY: number;
  /** Current viewport width in pixels. */
  readonly screenWidth: number;
  /** Current viewport height in pixels. */
  readonly screenHeight: number;
  /** Total map width in pixels (`map.width() * tileWidth`). */
  readonly mapPixelWidth: number;
  /** Total map height in pixels (`map.height() * tileHeight`). */
  readonly mapPixelHeight: number;
  /** Whether the map loops horizontally. */
  readonly loopHorizontal: boolean;
  /** Whether the map loops vertically. */
  readonly loopVertical: boolean;
  /** Unwrapped viewport bounds in world pixel coordinates. */
  readonly viewBounds: Readonly<MapCameraRect>;

  /** Project a single world pixel X coordinate into screen space, accounting for horizontal map looping. */
  projectX(worldX: number): number;
  /** Project a single world pixel Y coordinate into screen space, accounting for vertical map looping. */
  projectY(worldY: number): number;
  /**
   * Cull and project a world-space AABB into screen space.
   * Invokes `visitor` zero times when off-screen, once on non-looping maps, or multiple times when
   * the bounds wrap across looping map boundaries.
   */
  forEachProjectedBounds(
    worldX: number,
    worldY: number,
    bounds: Readonly<MapCameraRect>,
    visitor: (screenX: number, screenY: number) => void,
  ): void;
  /**
   * Cull and project a world-space circle (e.g. light radius or circular collider) into screen space.
   * Invokes `visitor` for each visible wrapped copy without allocating intermediate arrays.
   */
  forEachProjectedCircle(
    worldX: number,
    worldY: number,
    radius: number,
    visitor: (screenX: number, screenY: number) => void,
  ): void;
  /** Convert screen coordinates (local to `_baseSprite`) to unwrapped world pixel coordinates. */
  screenToWorld(screenX: number, screenY: number): MapCameraPoint;
  /** Convert screen coordinates (local to `_baseSprite`) to wrapped map tile coordinates. */
  screenToTile(screenX: number, screenY: number): MapCameraPoint;
}

function projectAxis(
  coord: number,
  tileSize: number,
  display: number,
  cameraPixel: number,
  adjustedTile: number,
): number {
  const wrapTiles = Math.round(adjustedTile - (coord / tileSize - display));
  return Math.floor(coord) + wrapTiles * tileSize - cameraPixel;
}

function resolveAxisWrapRange(
  minWorld: number,
  maxWorld: number,
  cameraPixel: number,
  viewportSize: number,
  mapPixelSize: number,
  loop: boolean,
): readonly [minK: number, maxK: number] {
  const baseMin = Math.floor(minWorld) - cameraPixel;
  const baseMax = Math.floor(maxWorld) - cameraPixel;
  if (!loop || mapPixelSize <= 0) {
    return baseMax >= 0 && baseMin <= viewportSize ? [0, 0] : [1, 0];
  }
  const minK = Math.ceil(-baseMax / mapPixelSize) + 0;
  const maxK = Math.floor((viewportSize - baseMin) / mapPixelSize) + 0;
  return [minK, maxK];
}

/** Shared per-frame map camera snapshot with pixel quantization, wrap projection, and frustum culling. */
export class MapCamera2D implements ReadonlyMapCamera2D {
  #map: MapCameraSource;
  #changed = false;
  #revision = 0;
  #tileWidth = 0;
  #tileHeight = 0;
  #displayX = 0;
  #displayY = 0;
  #pixelX = 0;
  #pixelY = 0;
  #screenWidth = 0;
  #screenHeight = 0;
  #mapPixelWidth = 0;
  #mapPixelHeight = 0;
  #loopHorizontal = false;
  #loopVertical = false;
  #viewBounds: MapCameraRect = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

  constructor(map: MapCameraSource) {
    this.#map = map;
  }

  get changed(): boolean {
    return this.#changed;
  }

  get revision(): number {
    return this.#revision;
  }

  get tileWidth(): number {
    return this.#tileWidth;
  }

  get tileHeight(): number {
    return this.#tileHeight;
  }

  get displayX(): number {
    return this.#displayX;
  }

  get displayY(): number {
    return this.#displayY;
  }

  get pixelX(): number {
    return this.#pixelX;
  }

  get pixelY(): number {
    return this.#pixelY;
  }

  get screenWidth(): number {
    return this.#screenWidth;
  }

  get screenHeight(): number {
    return this.#screenHeight;
  }

  get mapPixelWidth(): number {
    return this.#mapPixelWidth;
  }

  get mapPixelHeight(): number {
    return this.#mapPixelHeight;
  }

  get loopHorizontal(): boolean {
    return this.#loopHorizontal;
  }

  get loopVertical(): boolean {
    return this.#loopVertical;
  }

  get viewBounds(): Readonly<MapCameraRect> {
    return this.#viewBounds;
  }

  /**
   * Refresh the camera snapshot from `map` and viewport dimensions.
   * Returns `true` when any camera or viewport parameter changed since the previous sync.
   */
  sync(map: MapCameraSource = this.#map, screenWidth = Graphics.width, screenHeight = Graphics.height): boolean {
    const tileWidth = map.tileWidth();
    const tileHeight = map.tileHeight();
    const displayX = map.displayX();
    const displayY = map.displayY();
    const mapPixelWidth = map.width() * tileWidth;
    const mapPixelHeight = map.height() * tileHeight;
    const loopHorizontal = map.isLoopHorizontal();
    const loopVertical = map.isLoopVertical();

    if (
      this.#revision > 0 &&
      this.#map === map &&
      this.#displayX === displayX &&
      this.#displayY === displayY &&
      this.#tileWidth === tileWidth &&
      this.#tileHeight === tileHeight &&
      this.#screenWidth === screenWidth &&
      this.#screenHeight === screenHeight &&
      this.#mapPixelWidth === mapPixelWidth &&
      this.#mapPixelHeight === mapPixelHeight &&
      this.#loopHorizontal === loopHorizontal &&
      this.#loopVertical === loopVertical
    ) {
      this.#changed = false;
      return false;
    }

    // Quantize the camera once per frame (matching Game_CharacterBase.screenX/screenY between pixels)
    // so adjacent sprites and overlays never split by 1px due to floating-point rounding.
    const pixelX = snapCameraPixel(displayX * tileWidth);
    const pixelY = snapCameraPixel(displayY * tileHeight);
    this.#map = map;
    this.#tileWidth = tileWidth;
    this.#tileHeight = tileHeight;
    this.#displayX = displayX;
    this.#displayY = displayY;
    this.#pixelX = pixelX;
    this.#pixelY = pixelY;
    this.#screenWidth = screenWidth;
    this.#screenHeight = screenHeight;
    this.#mapPixelWidth = mapPixelWidth;
    this.#mapPixelHeight = mapPixelHeight;
    this.#loopHorizontal = loopHorizontal;
    this.#loopVertical = loopVertical;
    this.#viewBounds = {
      minX: pixelX,
      minY: pixelY,
      maxX: pixelX + screenWidth,
      maxY: pixelY + screenHeight,
    };
    this.#revision++;
    this.#changed = true;
    return true;
  }

  projectX(worldX: number): number {
    return projectAxis(
      worldX,
      this.#tileWidth,
      this.#displayX,
      this.#pixelX,
      this.#map.adjustX(worldX / this.#tileWidth),
    );
  }

  projectY(worldY: number): number {
    return projectAxis(
      worldY,
      this.#tileHeight,
      this.#displayY,
      this.#pixelY,
      this.#map.adjustY(worldY / this.#tileHeight),
    );
  }

  forEachProjectedBounds(
    worldX: number,
    worldY: number,
    bounds: Readonly<MapCameraRect>,
    visitor: (screenX: number, screenY: number) => void,
  ): void {
    this.#forEachProjectedRange(worldX, worldY, bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, visitor);
  }

  forEachProjectedCircle(
    worldX: number,
    worldY: number,
    radius: number,
    visitor: (screenX: number, screenY: number) => void,
  ): void {
    if (radius < 0) {
      return;
    }
    this.#forEachProjectedRange(
      worldX,
      worldY,
      worldX - radius,
      worldY - radius,
      worldX + radius,
      worldY + radius,
      visitor,
    );
  }

  screenToWorld(screenX: number, screenY: number): MapCameraPoint {
    return {
      x: screenX + this.#pixelX,
      y: screenY + this.#pixelY,
    };
  }

  screenToTile(screenX: number, screenY: number): MapCameraPoint {
    return {
      x: this.#map.roundX(Math.floor((screenX + this.#pixelX) / this.#tileWidth)),
      y: this.#map.roundY(Math.floor((screenY + this.#pixelY) / this.#tileHeight)),
    };
  }

  #forEachProjectedRange(
    worldX: number,
    worldY: number,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (screenX: number, screenY: number) => void,
  ): void {
    const [minKx, maxKx] = resolveAxisWrapRange(
      minX,
      maxX,
      this.#pixelX,
      this.#screenWidth,
      this.#mapPixelWidth,
      this.#loopHorizontal,
    );
    if (minKx > maxKx) {
      return;
    }
    const [minKy, maxKy] = resolveAxisWrapRange(
      minY,
      maxY,
      this.#pixelY,
      this.#screenHeight,
      this.#mapPixelHeight,
      this.#loopVertical,
    );
    if (minKy > maxKy) {
      return;
    }
    const baseX = Math.floor(worldX) - this.#pixelX;
    const baseY = Math.floor(worldY) - this.#pixelY;
    for (let kx = minKx; kx <= maxKx; kx++) {
      const sx = baseX + kx * this.#mapPixelWidth;
      for (let ky = minKy; ky <= maxKy; ky++) {
        visitor(sx, baseY + ky * this.#mapPixelHeight);
      }
    }
  }
}
