import type {
  AABB,
  buildActionProbeShape,
  CollisionShape,
  MapCollisionWorld,
  shapeBounds,
} from '@openmz/plugin-scene-collision-2d';
import type { Node } from '@openmz/plugin-scene-core';
import type { ReadonlyMapCamera2D } from '@openmz/plugin-scene-map-2d';
import { getSceneCollision2DRuntime } from '../runtime-globals.ts';

interface OverlayStyle {
  readonly stroke: number;
  readonly fill: string;
  readonly width: number;
}

export interface CollisionOverlayHelpers {
  readonly shapeBounds: typeof shapeBounds;
  readonly buildActionProbeShape: typeof buildActionProbeShape;
}

export interface CollisionOverlayUpdateOptions {
  readonly showSceneColliders?: boolean;
  readonly showTileCollisions?: boolean;
}

const TILE_PASSABILITY_STYLE: OverlayStyle = { stroke: 0x80_b8_c8, fill: 'rgba(128, 184, 200, 0.08)', width: 1 };
const TILE_CUSTOM_STYLE: OverlayStyle = { stroke: 0xff_8a_3d, fill: 'rgba(255, 138, 61, 0.2)', width: 1.75 };
const SOLID_STYLE: OverlayStyle = { stroke: 0xff_5c_5c, fill: 'rgba(255, 92, 92, 0.16)', width: 1.5 };
const TRIGGER_STYLE: OverlayStyle = { stroke: 0xff_c8_45, fill: 'rgba(255, 200, 69, 0.16)', width: 1.5 };
const SELECTED_COLLIDER_STYLE: OverlayStyle = { stroke: 0xff_f0_66, fill: 'rgba(255, 240, 102, 0.28)', width: 2.5 };
const EVENT_STYLE: OverlayStyle = { stroke: 0x6b_e6_75, fill: 'rgba(107, 230, 117, 0.14)', width: 1.5 };
const PLAYER_STYLE: OverlayStyle = { stroke: 0x56_e5_ff, fill: 'rgba(86, 229, 255, 0.2)', width: 2 };
const ACTION_PROBE_STYLE: OverlayStyle = { stroke: 0xa6_ff_78, fill: 'rgba(166, 255, 120, 0.08)', width: 1 };

interface ShapeView {
  readonly graphics: PIXI.Graphics;
  key: string;
  style: OverlayStyle;
}

export class CollisionOverlay {
  readonly container = new PIXI.Container({ eventMode: 'none' });
  readonly #shapes: Array<ShapeView> = [];
  readonly #helpers?: Partial<CollisionOverlayHelpers>;
  #shapeCount = 0;

  constructor(helpers?: Partial<CollisionOverlayHelpers>) {
    this.#helpers = helpers;
  }

  /**
   * Synchronize active collision wireframes for the current frame.
   * Returns `true` when `selectedNode` matched one or more active collider shapes.
   */
  update(camera?: ReadonlyMapCamera2D, selectedNode?: Node, options?: CollisionOverlayUpdateOptions): boolean {
    const world = globalThis.$gameMapCollision;
    const runtime = getSceneCollision2DRuntime();
    const resolveBounds = this.#helpers?.shapeBounds ?? runtime?.shapeBounds;
    const resolveActionProbe = this.#helpers?.buildActionProbeShape ?? runtime?.buildActionProbeShape;
    const showSceneColliders = options?.showSceneColliders ?? true;
    const showTileCollisions = options?.showTileCollisions ?? false;
    const active = Boolean(world && camera && resolveBounds && (showSceneColliders || showTileCollisions));
    this.container.visible = active;
    if (!world || !camera || !resolveBounds || (!showSceneColliders && !showTileCollisions)) {
      return false;
    }

    const dimNonSelected = Boolean(selectedNode);
    this.#shapeCount = 0;
    const selectedShapes: Array<CollisionShape> = [];

    if (showTileCollisions && typeof world.collectTileObstaclesInBounds === 'function') {
      for (const obstacle of world.collectTileObstaclesInBounds(camera.viewBounds)) {
        const style = obstacle.source === 'custom' ? TILE_CUSTOM_STYLE : TILE_PASSABILITY_STYLE;
        this.#drawShape(obstacle.shape, camera, resolveBounds, style, dimNonSelected);
      }
    }

    if (showSceneColliders) {
      world.forEachActiveCollider((owner, shape, shapeNode) => {
        if (selectedNode && (owner === selectedNode || shapeNode === selectedNode)) {
          selectedShapes.push(shape);
          return;
        }
        this.#drawShape(shape, camera, resolveBounds, owner.isTrigger ? TRIGGER_STYLE : SOLID_STYLE, dimNonSelected);
      });

      for (const event of $gameMap.events()) {
        if (event._erased || event._pageIndex < 0 || !event.hasPixelHitbox?.()) {
          continue;
        }
        const shape = event.getCollisionShape?.();
        if (shape) {
          this.#drawShape(shape, camera, resolveBounds, EVENT_STYLE, dimNonSelected);
        }
      }

      const playerShape = $gamePlayer.getCollisionShape?.();
      if (playerShape) {
        this.#drawShape(playerShape, camera, resolveBounds, PLAYER_STYLE, dimNonSelected);
        if (resolveActionProbe) {
          this.#drawShape(
            resolveActionProbe(playerShape, $gamePlayer.direction(), world.actionReach),
            camera,
            resolveBounds,
            ACTION_PROBE_STYLE,
            dimNonSelected,
          );
        }
      }

      for (const shape of selectedShapes) {
        this.#drawShape(shape, camera, resolveBounds, SELECTED_COLLIDER_STYLE, false);
      }
    }

    while (this.#shapes.length > this.#shapeCount) {
      this.#shapes.pop()?.graphics.destroy();
    }
    return selectedShapes.length > 0;
  }

  #drawShape(
    shape: CollisionShape,
    camera: ReadonlyMapCamera2D,
    resolveBounds: (target: CollisionShape) => AABB,
    style: OverlayStyle,
    dimmed: boolean,
  ): void {
    if (shape.kind === 'circle') {
      const key = `c:${shape.radius}`;
      camera.forEachProjectedCircle(shape.cx, shape.cy, shape.radius, (sx, sy) => {
        this.#drawGraphic(key, sx, sy, style, dimmed, (g) => {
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
        this.#drawGraphic(key, sx, sy, style, dimmed, (g) => {
          g.rect(0, 0, width, height);
        });
      });
      return;
    }

    if (shape.kind === 'capsule') {
      const bounds = resolveBounds(shape);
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
        this.#drawGraphic(key, sx, sy, style, dimmed, (g) => {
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
    const bounds = resolveBounds(shape);
    const localPts: Array<number> = [];
    for (const v of shape.vertices) {
      localPts.push(v.x - bounds.minX, v.y - bounds.minY);
    }
    const key = `p:${localPts.map((n) => n.toFixed(1)).join(',')}`;
    camera.forEachProjectedBounds(bounds.minX, bounds.minY, bounds, (sx, sy) => {
      this.#drawGraphic(key, sx, sy, style, dimmed, (g) => {
        g.poly(localPts, true);
      });
    });
  }

  #drawGraphic(
    key: string,
    screenX: number,
    screenY: number,
    style: OverlayStyle,
    dimmed: boolean,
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
    graphics.alpha = dimmed ? 0.25 : 1;
    graphics.position.set(screenX, screenY);
  }
}

export function pointInCollisionShape(
  shape: CollisionShape,
  x: number,
  y: number,
  resolveBounds: (target: CollisionShape) => AABB,
): boolean {
  if (shape.kind === 'rect') {
    return x >= shape.minX && x <= shape.maxX && y >= shape.minY && y <= shape.maxY;
  }
  if (shape.kind === 'circle') {
    return Math.hypot(x - shape.cx, y - shape.cy) <= shape.radius;
  }
  if (shape.kind === 'capsule') {
    const dx = shape.bx - shape.ax;
    const dy = shape.by - shape.ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq <= 1e-8 ? 0 : Math.max(0, Math.min(1, ((x - shape.ax) * dx + (y - shape.ay) * dy) / lenSq));
    const px = shape.ax + dx * t;
    const py = shape.ay + dy * t;
    return Math.hypot(x - px, y - py) <= shape.radius;
  }
  const bounds = resolveBounds(shape);
  if (x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) {
    return false;
  }
  let inside = false;
  const vertices = shape.vertices;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = vertices[i].x;
    const yi = vertices[i].y;
    const xj = vertices[j].x;
    const yj = vertices[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

export function pickCollisionNodeAt(
  world: MapCollisionWorld | undefined,
  worldX: number,
  worldY: number,
  resolveBounds: ((target: CollisionShape) => AABB) | undefined = getSceneCollision2DRuntime()?.shapeBounds,
): Node | undefined {
  if (!world || !resolveBounds) {
    return undefined;
  }
  let hit: Node | undefined;
  world.forEachActiveCollider((owner, shape, shapeNode) => {
    if (pointInCollisionShape(shape, worldX, worldY, resolveBounds)) {
      hit = shapeNode ?? owner;
    }
  });
  return hit;
}
