import { getCharacterCollisionShape } from './character-hitbox.ts';
import type { CharacterHitboxConfig, Vec2 } from './character-hitbox.ts';
import type { MapCollisionWorld, MoveOptions } from '../collision/world.ts';

const SUBDIVISIONS = 4;
const MAX_SEARCH_NODES = 512;
const MOVE_EPSILON = 1e-5;

const NEIGHBORS: ReadonlyArray<Vec2> = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
];

type ClickPathMap = Pick<Game_Map, 'tileWidth' | 'tileHeight' | 'roundX' | 'roundY' | 'deltaX' | 'deltaY'>;

interface ClickPathContext {
  readonly map: ClickPathMap;
  readonly world: MapCollisionWorld;
  readonly hitbox: CharacterHitboxConfig;
  readonly moveOptions: MoveOptions;
}

interface ClickPath {
  readonly points: ReadonlyArray<Vec2>;
  readonly continueSearch: boolean;
}

interface PathNode {
  readonly col: number;
  readonly row: number;
  readonly point: Vec2;
  readonly distance: number;
  readonly cost: number;
  readonly parent?: PathNode;
  readonly direction?: Vec2;
}

function routeTo(node: PathNode, map: ClickPathMap): Array<Vec2> {
  const points: Array<Vec2> = [];
  let endpoint = node.point;
  let direction: Vec2 | undefined;
  let current = node;
  while (current.parent && current.direction) {
    const dx = map.deltaX(endpoint.x, current.parent.point.x);
    const dy = map.deltaY(endpoint.y, current.parent.point.y);
    if (direction !== current.direction || Math.sign(dx) !== direction.x || Math.sign(dy) !== direction.y) {
      endpoint = current.point;
      points.push(endpoint);
      direction = current.direction;
    }
    current = current.parent;
  }
  return points.reverse();
}

export function findClickPath(start: Vec2, goal: Vec2, context: ClickPathContext): ClickPath {
  const { map, world, hitbox, moveOptions } = context;
  const tw = map.tileWidth();
  const th = map.tileHeight();
  const probeOptions = { ...moveOptions, mask: hitbox.mask, cornerNudge: 0 };

  function canCross(from: Vec2, to: Vec2): boolean {
    const dx = map.deltaX(to.x, from.x) * tw;
    const dy = map.deltaY(to.y, from.y) * th;
    const shape = getCharacterCollisionShape(from.x, from.y, tw, th, hitbox);
    const result = world.moveAndSlide(shape, dx, dy, probeOptions);
    return !result.collided && Math.hypot(result.x - dx, result.y - dy) <= MOVE_EPSILON;
  }

  if (canCross(start, goal)) {
    return { points: [goal], continueSearch: false };
  }

  const distanceToGoal = (point: Vec2) => Math.hypot(map.deltaX(goal.x, point.x), map.deltaY(goal.y, point.y));
  const root: PathNode = { col: 0, row: 0, point: start, distance: distanceToGoal(start), cost: 0 };
  const open = [root];
  const costs = new Map([['0,0', 0]]);
  let closest = root;

  for (let expanded = 0; open.length > 0 && expanded < MAX_SEARCH_NODES; expanded++) {
    let index = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].cost + open[i].distance < open[index].cost + open[index].distance) {
        index = i;
      }
    }
    const [current] = open.splice(index, 1);
    if (current.cost > (costs.get(`${current.col},${current.row}`) ?? Infinity)) {
      continue;
    }
    if (current.distance < closest.distance) {
      closest = current;
    }
    if (current.distance <= Math.SQRT2 / SUBDIVISIONS && canCross(current.point, goal)) {
      return { points: [...routeTo(current, map), goal], continueSearch: false };
    }

    for (const direction of NEIGHBORS) {
      // Anchor the lattice at the player's real position so the first segment starts without snapping.
      const col = map.roundX((current.col + direction.x) / SUBDIVISIONS) * SUBDIVISIONS;
      const row = map.roundY((current.row + direction.y) / SUBDIVISIONS) * SUBDIVISIONS;
      const key = `${col},${row}`;
      const cost = current.cost + Math.hypot(direction.x, direction.y) / SUBDIVISIONS;
      if (cost >= (costs.get(key) ?? Infinity)) {
        continue;
      }
      const point = { x: map.roundX(start.x + col / SUBDIVISIONS), y: map.roundY(start.y + row / SUBDIVISIONS) };
      if (!canCross(current.point, point)) {
        continue;
      }
      costs.set(key, cost);
      open.push({ col, row, point, distance: distanceToGoal(point), cost, parent: current, direction });
    }
  }

  return { points: routeTo(closest, map), continueSearch: open.length > 0 && closest !== root };
}
