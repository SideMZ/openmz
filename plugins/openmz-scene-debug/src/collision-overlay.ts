import type { CollisionShape } from '@openmz/plugin-scene-collision-2d';

interface OverlayStyle {
  readonly stroke: number;
  readonly fill: string;
  readonly width: number;
}

const SOLID_STYLE: OverlayStyle = { stroke: 0xff_5c_5c, fill: 'rgba(255, 92, 92, 0.16)', width: 1.5 };
const TRIGGER_STYLE: OverlayStyle = { stroke: 0xff_c8_45, fill: 'rgba(255, 200, 69, 0.16)', width: 1.5 };
const EVENT_STYLE: OverlayStyle = { stroke: 0x6b_e6_75, fill: 'rgba(107, 230, 117, 0.14)', width: 1.5 };
const PLAYER_STYLE: OverlayStyle = { stroke: 0x56_e5_ff, fill: 'rgba(86, 229, 255, 0.2)', width: 2 };
const ACTION_PROBE_STYLE: OverlayStyle = { stroke: 0xa6_ff_78, fill: 'rgba(166, 255, 120, 0.08)', width: 1 };

function drawShape(
  graphics: PIXI.Graphics,
  shape: CollisionShape,
  tw: number,
  th: number,
  style: OverlayStyle,
): void {
  if (shape.kind === 'circle') {
    const sx = Math.floor($gameMap.adjustX(shape.cx / tw) * tw);
    const sy = Math.floor($gameMap.adjustY(shape.cy / th) * th);
    graphics
      .circle(sx, sy, shape.radius)
      .fill(style.fill)
      .stroke({ color: style.stroke, width: style.width, alpha: 0.9 });
    return;
  }

  const sx = Math.floor($gameMap.adjustX(shape.minX / tw) * tw);
  const sy = Math.floor($gameMap.adjustY(shape.minY / th) * th);
  const w = shape.maxX - shape.minX;
  const h = shape.maxY - shape.minY;
  graphics
    .rect(sx, sy, w, h)
    .fill(style.fill)
    .stroke({ color: style.stroke, width: style.width, alpha: 0.9 });
}

function drawActionProbe(
  graphics: PIXI.Graphics,
  actorShape: CollisionShape,
  direction: RMMZ.Direction,
  reachPx: number,
  tw: number,
  th: number,
): void {
  const minX = actorShape.kind === 'rect' ? actorShape.minX : actorShape.cx - actorShape.radius;
  const minY = actorShape.kind === 'rect' ? actorShape.minY : actorShape.cy - actorShape.radius;
  const maxX = actorShape.kind === 'rect' ? actorShape.maxX : actorShape.cx + actorShape.radius;
  const maxY = actorShape.kind === 'rect' ? actorShape.maxY : actorShape.cy + actorShape.radius;
  const reach = Math.max(1, reachPx);

  const probe: CollisionShape =
    direction === 8
      ? { kind: 'rect', minX, minY: minY - reach, maxX, maxY: minY }
      : direction === 2
        ? { kind: 'rect', minX, minY: maxY, maxX, maxY: maxY + reach }
        : direction === 4
          ? { kind: 'rect', minX: minX - reach, minY, maxX: minX, maxY }
          : { kind: 'rect', minX: maxX, minY, maxX: maxX + reach, maxY };

  drawShape(graphics, probe, tw, th, ACTION_PROBE_STYLE);
}

/**
 * Draw active SceneCollision2D colliders, event hitboxes, player hitbox and action probe
 * when `OpenMzSceneCollision2D` is loaded. No-ops gracefully when the plugin is absent.
 */
export function drawCollisionOverlay(graphics: PIXI.Graphics): void {
  graphics.clear();
  const world = globalThis.$gameMapCollision;
  if (!world) {
    return;
  }

  const tw = $gameMap.tileWidth();
  const th = $gameMap.tileHeight();

  world.forEachActiveCollider((node, shape) => {
    drawShape(graphics, shape, tw, th, node.isTrigger ? TRIGGER_STYLE : SOLID_STYLE);
  });

  for (const event of $gameMap.events()) {
    if (event._erased || event._pageIndex < 0 || !event.hasPixelHitbox?.()) {
      continue;
    }
    const shape = event.getCollisionShape?.();
    if (shape) {
      drawShape(graphics, shape, tw, th, EVENT_STYLE);
    }
  }

  const playerShape = $gamePlayer.getCollisionShape?.();
  if (playerShape) {
    drawShape(graphics, playerShape, tw, th, PLAYER_STYLE);
    drawActionProbe(graphics, playerShape, $gamePlayer.direction(), world.actionReach, tw, th);
  }
}
