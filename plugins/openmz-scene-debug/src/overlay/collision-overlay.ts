import type { AABB, CollisionShape } from '@openmz/plugin-scene-collision-2d';
import type { ReadonlyMapCamera2D } from '@openmz/plugin-scene-map-2d';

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

function boundsOf(shape: CollisionShape): AABB {
  if (shape.kind === 'rect') {
    return { minX: shape.minX, minY: shape.minY, maxX: shape.maxX, maxY: shape.maxY };
  }
  if (shape.kind === 'circle') {
    return {
      minX: shape.cx - shape.radius,
      minY: shape.cy - shape.radius,
      maxX: shape.cx + shape.radius,
      maxY: shape.cy + shape.radius,
    };
  }
  if (shape.kind === 'capsule') {
    return {
      minX: Math.min(shape.ax, shape.bx) - shape.radius,
      minY: Math.min(shape.ay, shape.by) - shape.radius,
      maxX: Math.max(shape.ax, shape.bx) + shape.radius,
      maxY: Math.max(shape.ay, shape.by) + shape.radius,
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const v of shape.vertices) {
    if (v.x < minX) {
      minX = v.x;
    }
    if (v.y < minY) {
      minY = v.y;
    }
    if (v.x > maxX) {
      maxX = v.x;
    }
    if (v.y > maxY) {
      maxY = v.y;
    }
  }
  return { minX, minY, maxX, maxY };
}

function actionProbe(actorShape: CollisionShape, direction: RMMZ.Direction, reachPx: number): CollisionShape {
  const { minX, minY, maxX, maxY } = boundsOf(actorShape);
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
  key: string;
  style: OverlayStyle;
}

export class CollisionOverlay {
  readonly container = new PIXI.Container({ eventMode: 'none' });
  readonly #shapes: Array<ShapeView> = [];
  #shapeCount = 0;

  update(camera?: ReadonlyMapCamera2D): void {
    const world = globalThis.$gameMapCollision;
    const active = Boolean(world && camera);
    this.container.visible = active;
    if (!world || !camera) {
      return;
    }

    this.#shapeCount = 0;
    world.forEachActiveCollider((owner, shape) => {
      this.#drawShape(shape, camera, owner.isTrigger ? TRIGGER_STYLE : SOLID_STYLE);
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

  #drawShape(shape: CollisionShape, camera: ReadonlyMapCamera2D, style: OverlayStyle): void {
    if (shape.kind === 'circle') {
      const key = `c:${shape.radius}`;
      camera.forEachProjectedCircle(shape.cx, shape.cy, shape.radius, (sx, sy) => {
        this.#drawGraphic(key, sx, sy, style, (g) => {
          g.circle(0, 0, shape.radius);
        });
      });
      return;
    }

    if (shape.kind === 'rect') {
      const width = shape.maxX - shape.minX;
      const height = shape.maxY - shape.minY;
      const key = `r:${width},${height}`;
      camera.forEachProjectedBounds(shape.minX, shape.minY, shape, (sx, sy) => {
        this.#drawGraphic(key, sx, sy, style, (g) => {
          g.rect(0, 0, width, height);
        });
      });
      return;
    }

    if (shape.kind === 'capsule') {
      const bounds = boundsOf(shape);
      const ax = shape.ax - bounds.minX;
      const ay = shape.ay - bounds.minY;
      const bx = shape.bx - bounds.minX;
      const by = shape.by - bounds.minY;
      const r = shape.radius;
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      const key = `k:${ax.toFixed(1)},${ay.toFixed(1)},${bx.toFixed(1)},${by.toFixed(1)},${r.toFixed(1)}`;
      camera.forEachProjectedBounds(bounds.minX, bounds.minY, bounds, (sx, sy) => {
        this.#drawGraphic(key, sx, sy, style, (g) => {
          if (len <= 1e-6) {
            g.circle(ax, ay, Math.max(0.5, r));
          } else if (r <= 0.5) {
            g.moveTo(ax, ay).lineTo(bx, by);
          } else {
            const angle = Math.atan2(dy, dx);
            const nx = (-dy / len) * r;
            const ny = (dx / len) * r;
            g.moveTo(ax + nx, ay + ny)
              .lineTo(bx + nx, by + ny)
              .arc(bx, by, r, angle + Math.PI * 0.5, angle - Math.PI * 0.5, true)
              .lineTo(ax - nx, ay - ny)
              .arc(ax, ay, r, angle - Math.PI * 0.5, angle + Math.PI * 0.5, true)
              .closePath();
          }
        });
      });
      return;
    }

    // Convex polygon
    const bounds = boundsOf(shape);
    const localPts: Array<number> = [];
    for (const v of shape.vertices) {
      localPts.push(v.x - bounds.minX, v.y - bounds.minY);
    }
    const key = `p:${localPts.map((n) => n.toFixed(1)).join(',')}`;
    camera.forEachProjectedBounds(bounds.minX, bounds.minY, bounds, (sx, sy) => {
      this.#drawGraphic(key, sx, sy, style, (g) => {
        g.poly(localPts, true);
      });
    });
  }

  #drawGraphic(
    key: string,
    screenX: number,
    screenY: number,
    style: OverlayStyle,
    drawPath: (graphics: PIXI.Graphics) => void,
  ): void {
    const index = this.#shapeCount++;
    const current = this.#shapes[index];
    const graphics = current?.graphics ?? this.container.addChild(new PIXI.Graphics());
    if (current?.key !== key || current.style !== style) {
      graphics.clear();
      drawPath(graphics);
      graphics.fill(style.fill).stroke({ color: style.stroke, width: style.width, alpha: 0.9 });
      this.#shapes[index] = { graphics, key, style };
    }
    graphics.position.set(screenX, screenY);
  }
}
