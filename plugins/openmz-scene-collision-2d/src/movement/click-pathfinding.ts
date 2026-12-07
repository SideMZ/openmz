import { getCharacterCollisionShape } from './character-hitbox.ts';
import type { CharacterHitboxConfig, Vec2 } from './character-hitbox.ts';
import type { MapCollisionWorld, MoveOptions, SweepOptions } from '../collision/world.ts';

const SUBDIVISIONS = 4;
const MAX_SEARCH_NODES = 512;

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
  readonly score: number;
  readonly parent?: PathNode;
  readonly direction?: Vec2;
}

function pushHeap(heap: Array<PathNode>, node: PathNode): void {
  let index = heap.length;
  heap.push(node);
  while (index > 0) {
    const parentIndex = (index - 1) >> 1;
    const parent = heap[parentIndex];
    if (parent.score <= node.score) {
      break;
    }
    heap[index] = parent;
    index = parentIndex;
  }
  heap[index] = node;
}

function popHeap(heap: Array<PathNode>): PathNode {
  const top = heap[0];
  const last = heap.pop();
  if (last && heap.length > 0) {
    let index = 0;
    const length = heap.length;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;
      if (left < length && heap[left].score < heap[smallest].score) {
        smallest = left;
      }
      if (right < length && heap[right].score < heap[smallest].score) {
        smallest = right;
      }
      if (smallest === index) {
        break;
      }
      heap[index] = heap[smallest];
      index = smallest;
    }
    heap[index] = last;
  }
  return top;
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

const GRID_KEY_OFFSET = 524_288;
const GRID_KEY_STRIDE = 1_048_576;

function gridKey(col: number, row: number): number {
  return (row + GRID_KEY_OFFSET) * GRID_KEY_STRIDE + (col + GRID_KEY_OFFSET);
}

export function findClickPath(start: Vec2, goal: Vec2, context: ClickPathContext): ClickPath {
  const { map, world, hitbox, moveOptions } = context;
  const tw = map.tileWidth();
  const th = map.tileHeight();

  // Sync the spatial index once up front instead of on every A* neighbor probe.
  world.sync();
  const probeOptions: SweepOptions = {
    mask: hitbox.mask,
    layer: hitbox.layer,
    includeTiles: moveOptions.includeTiles,
    exclude: moveOptions.exclude,
    extraObstacles: moveOptions.extraObstacles,
    maxStep: moveOptions.maxStep,
    skipSync: true,
  };

  function canCross(from: Vec2, to: Vec2): boolean {
    const dx = map.deltaX(to.x, from.x) * tw;
    const dy = map.deltaY(to.y, from.y) * th;
    const shape = getCharacterCollisionShape(from.x, from.y, tw, th, hitbox);
    return world.canSweep(shape, dx, dy, probeOptions);
  }

  if (canCross(start, goal)) {
    return { points: [goal], continueSearch: false };
  }

  const distanceToGoal = (point: Vec2) => Math.hypot(map.deltaX(goal.x, point.x), map.deltaY(goal.y, point.y));
  const startDist = distanceToGoal(start);
  const root: PathNode = { col: 0, row: 0, point: start, distance: startDist, cost: 0, score: startDist };
  const open: Array<PathNode> = [root];
  const costs = new Map<number, number>([[gridKey(0, 0), 0]]);
  let closest = root;

  for (let expanded = 0; open.length > 0 && expanded < MAX_SEARCH_NODES; expanded++) {
    const current = popHeap(open);
    if (current.cost > (costs.get(gridKey(current.col, current.row)) ?? Infinity)) {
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
      const key = gridKey(col, row);
      const cost = current.cost + Math.hypot(direction.x, direction.y) / SUBDIVISIONS;
      if (cost >= (costs.get(key) ?? Infinity)) {
        continue;
      }
      const point = { x: map.roundX(start.x + col / SUBDIVISIONS), y: map.roundY(start.y + row / SUBDIVISIONS) };
      if (!canCross(current.point, point)) {
        continue;
      }
      const distance = distanceToGoal(point);
      costs.set(key, cost);
      pushHeap(open, { col, row, point, distance, cost, score: cost + distance, parent: current, direction });
    }
  }

  return { points: routeTo(closest, map), continueSearch: open.length > 0 && closest !== root };
}
