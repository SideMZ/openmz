import type { CollisionShape } from '@openmz/plugin-scene-collision-2d';

interface OverlayStyle {
  readonly stroke: number;
  readonly fill: string;
  readonly width: number;
}

const CAMERA_SNAP_EPSILON = 1e-9;

const SOLID_STYLE: OverlayStyle = { stroke: 0xff_5c_5c, fill: 'rgba(255, 92, 92, 0.16)', width: 1.5 };
const TRIGGER_STYLE: OverlayStyle = { stroke: 0xff_c8_45, fill: 'rgba(255, 200, 69, 0.16)', width: 1.5 };
const EVENT_STYLE: OverlayStyle = { stroke: 0x6b_e6_75, fill: 'rgba(107, 230, 117, 0.14)', width: 1.5 };
const PLAYER_STYLE: OverlayStyle = { stroke: 0x56_e5_ff, fill: 'rgba(86, 229, 255, 0.2)', width: 2 };
const ACTION_PROBE_STYLE: OverlayStyle = { stroke: 0xa6_ff_78, fill: 'rgba(166, 255, 120, 0.08)', width: 1 };

function actionProbe(actorShape: CollisionShape, direction: RMMZ.Direction, reachPx: number): CollisionShape {
  const minX = actorShape.kind === 'rect' ? actorShape.minX : actorShape.cx - actorShape.radius;
  const minY = actorShape.kind === 'rect' ? actorShape.minY : actorShape.cy - actorShape.radius;
  const maxX = actorShape.kind === 'rect' ? actorShape.maxX : actorShape.cx + actorShape.radius;
  const maxY = actorShape.kind === 'rect' ? actorShape.maxY : actorShape.cy + actorShape.radius;
  const reach = Math.max(1, reachPx);

  if (direction === 8) {
    return { kind: 'rect', minX, minY: minY - reach, maxX, maxY: minY };
  }
  if (direction === 2) {
    return { kind: 'rect', minX, minY: maxY, maxX, maxY: maxY + reach };
  }
  if (direction === 4) {
    return { kind: 'rect', minX: minX - reach, minY, maxX: minX, maxY };
  }
  return { kind: 'rect', minX: maxX, minY, maxX: maxX + reach, maxY };
}

interface ShapeView {
  readonly graphics: PIXI.Graphics;
  kind: CollisionShape['kind'];
  width: number;
  height: number;
  style: OverlayStyle;
}

interface CameraProjection {
  readonly displayX: number;
  readonly displayY: number;
  readonly pixelX: number;
  readonly pixelY: number;
  readonly tw: number;
  readonly th: number;
}

function projectAxis(coord: number, tileSize: number, display: number, cameraPixel: number, adjustedTile: number): number {
  const wrapTiles = Math.round(adjustedTile - (coord / tileSize - display));
  return Math.floor(coord) + wrapTiles * tileSize - cameraPixel;
}

export class CollisionOverlay {
  readonly container = new PIXI.Container({ eventMode: 'none' });
  readonly #shapes: Array<ShapeView> = [];
  #shapeCount = 0;

  update(tw: number, th: number): void {
    const world = globalThis.$gameMapCollision;
    this.container.visible = Boolean(world);
    if (!world) {
      return;
    }

    const displayX = $gameMap.displayX();
    const displayY = $gameMap.displayY();
    const camera: CameraProjection = {
      displayX,
      displayY,
      pixelX: Math.ceil(displayX * tw - CAMERA_SNAP_EPSILON) + 0,
      pixelY: Math.ceil(displayY * th - CAMERA_SNAP_EPSILON) + 0,
      tw,
      th,
    };

    this.#shapeCount = 0;
    world.forEachActiveCollider((node, shape) => {
      this.#drawShape(shape, camera, node.isTrigger ? TRIGGER_STYLE : SOLID_STYLE);
    });

    for (const event of $gameMap.events()) {
      if (event._erased || event._pageIndex < 0 || !event.hasPixelHitbox?.()) {
        continue;
      }
      const shape = event.getCollisionShape?.();
      if (shape) {
        this.#drawShape(shape, camera, EVENT_STYLE);
      }
    }

    const playerShape = $gamePlayer.getCollisionShape?.();
    if (playerShape) {
      this.#drawShape(playerShape, camera, PLAYER_STYLE);
      this.#drawShape(actionProbe(playerShape, $gamePlayer.direction(), world.actionReach), camera, ACTION_PROBE_STYLE);
    }

    while (this.#shapes.length > this.#shapeCount) {
      this.#shapes.pop()?.graphics.destroy();
    }
  }

  #drawShape(shape: CollisionShape, camera: CameraProjection, style: OverlayStyle): void {
    const circle = shape.kind === 'circle';
    const x = circle ? shape.cx : shape.minX;
    const y = circle ? shape.cy : shape.minY;
    const width = circle ? shape.radius : shape.maxX - shape.minX;
    const height = circle ? shape.radius : shape.maxY - shape.minY;
    const index = this.#shapeCount++;
    const current = this.#shapes[index];
    const graphics = current?.graphics ?? this.container.addChild(new PIXI.Graphics());
    if (
      current?.kind !== shape.kind ||
      current.width !== width ||
      current.height !== height ||
      current.style !== style
    ) {
      graphics.clear();
      if (circle) {
        graphics.circle(0, 0, shape.radius);
      } else {
        graphics.rect(0, 0, width, height);
      }
      graphics.fill(style.fill).stroke({ color: style.stroke, width: style.width, alpha: 0.9 });
      this.#shapes[index] = { graphics, kind: shape.kind, width, height, style };
    }
    const { displayX, displayY, pixelX, pixelY, tw, th } = camera;
    graphics.position.set(
      projectAxis(x, tw, displayX, pixelX, $gameMap.adjustX(x / tw)),
      projectAxis(y, th, displayY, pixelY, $gameMap.adjustY(y / th)),
    );
  }
}
