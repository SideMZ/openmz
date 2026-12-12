import type { Node2D } from './node-2d.ts';

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

interface MutableTransform2D {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

/** Maps (x, y) to (a*x + c*y + tx, b*x + d*y + ty). */
export type Transform2D = Readonly<MutableTransform2D>;

const IDENTITY: Transform2D = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

export function createTransform2D(): MutableTransform2D {
  return { ...IDENTITY };
}

/** Compose parent × translation × rotation × scale. The output may also be the parent. */
export function composeNodeTransform(
  out: MutableTransform2D,
  parent: Transform2D | undefined,
  node: Pick<Node2D, 'x' | 'y' | 'rotation' | 'scaleX' | 'scaleY'>,
): MutableTransform2D {
  const { a, b, c, d, tx, ty } = parent ?? IDENTITY;
  const { x, y, rotation, scaleX, scaleY } = node;
  out.tx = a * x + c * y + tx;
  out.ty = b * x + d * y + ty;
  if (rotation === 0) {
    out.a = a * scaleX;
    out.b = b * scaleX;
    out.c = c * scaleY;
    out.d = d * scaleY;
  } else {
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    out.a = (a * cos + c * sin) * scaleX;
    out.b = (b * cos + d * sin) * scaleX;
    out.c = (c * cos - a * sin) * scaleY;
    out.d = (d * cos - b * sin) * scaleY;
  }
  return out;
}
