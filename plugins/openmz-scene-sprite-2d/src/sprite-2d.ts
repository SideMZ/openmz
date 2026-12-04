import { createSignal, Node2D } from '@openmz/plugin-scene-core';

export interface Sprite2DFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Appearance {
  picture: string;
  visible: boolean;
  opacity: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  frame: Sprite2DFrame | null;
}

function finite(value: number, name: string): number {
  if (!Number.isFinite(value)) {
    throw new TypeError(`Sprite2D.${name} must be finite.`);
  }
  return value;
}

export class Sprite2D extends Node2D {
  static override readonly type = 'Sprite2D';
  static override readonly exports = [
    ...super.exports,
    'picture',
    'visible',
    'opacity',
    'scaleX',
    'scaleY',
    'rotation',
    'frame',
  ];

  readonly #appearance: Appearance = {
    picture: '',
    visible: true,
    opacity: 255,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    frame: null,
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

  get frame(): Sprite2DFrame | null {
    return this.#appearance.frame;
  }

  set frame(value: Sprite2DFrame | null) {
    if (value === null) {
      this.#set('frame', null);
      return;
    }
    if (typeof value !== 'object') {
      throw new TypeError('Sprite2D.frame must be a pixel rectangle or null.');
    }
    const { x, y, width, height } = value;
    if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width <= 0 || height <= 0) {
      throw new RangeError('Sprite2D.frame requires non-negative integer x/y and positive integer width/height.');
    }
    this.#set('frame', Object.freeze({ x, y, width, height }));
  }
}
