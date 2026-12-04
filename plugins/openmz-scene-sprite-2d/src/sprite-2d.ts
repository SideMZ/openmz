import { createSignal, Node2D } from '@openmz/plugin-scene-core';

export interface Sprite2DRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Appearance {
  picture: string;
  atlas: string;
  visible: boolean;
  opacity: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  columns: number;
  rows: number;
  frame: number | string;
  region: Sprite2DRegion | null;
}

function finite(value: number, name: string): number {
  if (!Number.isFinite(value)) {
    throw new TypeError(`Sprite2D.${name} must be finite.`);
  }
  return value;
}

function integer(value: number, name: string, minimum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`Sprite2D.${name} must be an integer of at least ${minimum}.`);
  }
  return value;
}

export class Sprite2D extends Node2D {
  static override readonly type = 'Sprite2D';
  static override readonly exports = [
    ...super.exports,
    'picture',
    'atlas',
    'visible',
    'opacity',
    'scaleX',
    'scaleY',
    'rotation',
    'columns',
    'rows',
    'frame',
    'region',
  ];

  readonly #appearance: Appearance = {
    picture: '',
    atlas: '',
    visible: true,
    opacity: 255,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    columns: 1,
    rows: 1,
    frame: 0,
    region: null,
  };
  readonly #changed = createSignal<[property: keyof Appearance]>();
  readonly appearanceChanged = Object.freeze({ connect: this.#changed.connect });

  #set<K extends keyof Appearance>(key: K, value: Appearance[K]): void {
    if (this.#appearance[key] !== value) {
      this.#appearance[key] = value;
      this.#changed.emit(key);
    }
  }

  get picture(): string {
    return this.#appearance.picture;
  }

  set picture(value: string) {
    if (typeof value !== 'string') {
      throw new TypeError('Sprite2D.picture must be a string.');
    }
    this.#set('picture', value);
  }

  get atlas(): string {
    return this.#appearance.atlas;
  }

  set atlas(value: string) {
    if (typeof value !== 'string') {
      throw new TypeError('Sprite2D.atlas must be a string.');
    }
    this.#set('atlas', value);
  }

  get visible(): boolean {
    return this.#appearance.visible;
  }

  set visible(value: boolean) {
    if (typeof value !== 'boolean') {
      throw new TypeError('Sprite2D.visible must be a boolean.');
    }
    this.#set('visible', value);
  }

  get opacity(): number {
    return this.#appearance.opacity;
  }

  set opacity(value: number) {
    if (!Number.isFinite(value) || value < 0 || value > 255) {
      throw new RangeError('Sprite2D.opacity must be between 0 and 255.');
    }
    this.#set('opacity', value);
  }

  get scaleX(): number {
    return this.#appearance.scaleX;
  }

  set scaleX(value: number) {
    this.#set('scaleX', finite(value, 'scaleX'));
  }

  get scaleY(): number {
    return this.#appearance.scaleY;
  }

  set scaleY(value: number) {
    this.#set('scaleY', finite(value, 'scaleY'));
  }

  get rotation(): number {
    return this.#appearance.rotation;
  }

  set rotation(value: number) {
    this.#set('rotation', finite(value, 'rotation'));
  }

  get columns(): number {
    return this.#appearance.columns;
  }

  set columns(value: number) {
    this.#set('columns', integer(value, 'columns', 1));
  }

  get rows(): number {
    return this.#appearance.rows;
  }

  set rows(value: number) {
    this.#set('rows', integer(value, 'rows', 1));
  }

  get frame(): number | string {
    return this.#appearance.frame;
  }

  set frame(value: number | string) {
    this.#set('frame', typeof value === 'string' ? value : integer(value, 'frame', 0));
  }

  get frameCount(): number {
    return this.columns * this.rows;
  }

  get region(): Sprite2DRegion | null {
    return this.#appearance.region;
  }

  set region(value: Sprite2DRegion | null) {
    if (value === null) {
      this.#set('region', null);
      return;
    }
    if (typeof value !== 'object') {
      throw new TypeError('Sprite2D.region must be a pixel rectangle or null.');
    }
    const { x, y, width, height } = value;
    if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width <= 0 || height <= 0) {
      throw new RangeError('Sprite2D.region requires non-negative integer x/y and positive integer width/height.');
    }
    this.#set('region', Object.freeze({ x, y, width, height }));
  }
}
