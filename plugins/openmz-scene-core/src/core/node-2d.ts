import { Guard } from 'typebox/guard';
import { Node } from './node';

function pixel(value: number): number {
  if (!Guard.IsInteger(value)) {
    throw new TypeError('Node2D coordinates must be integer pixels.');
  }
  return value;
}

export class Node2D extends Node {
  static override readonly type: string = 'Node2D';
  static override readonly exports: ReadonlyArray<string> = ['x', 'y'];
  #x = 0;
  #y = 0;

  get x(): number {
    return this.#x;
  }

  set x(value: number) {
    this.#x = pixel(value);
  }

  get y(): number {
    return this.#y;
  }

  set y(value: number) {
    this.#y = pixel(value);
  }

  get worldX(): number {
    return this.#worldCoordinate('x');
  }

  get worldY(): number {
    return this.#worldCoordinate('y');
  }

  #worldCoordinate(axis: 'x' | 'y'): number {
    let position = this[axis];
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) {
      if (#x in ancestor) {
        position += ancestor[axis];
      }
    }
    return position;
  }
}
