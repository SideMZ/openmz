import type { Context } from 'node:vm';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { transformClasses } from '../../../plugin/src/rolldown/transform-classes.ts';
import { restorePixiInitializers } from '../../scripts/restore-pixi.ts';

function load<T extends Context>(source: string, globals: T, transform: boolean = true): T {
  const context = { ...globals };
  runInNewContext(transform ? transformClasses(source) : source, context);
  return context;
}

interface PixiSpriteInstance {
  calls?: number;
  owner?: () => PixiSpriteInstance;
}

function PixiSprite(this: PixiSpriteInstance) {
  this.calls = (this.calls ?? 0) + 1;
  this.owner = () => this;
}

interface PixiPointInstance {
  calls?: number;
  x: number;
  y: number;
}

function PixiPoint(this: PixiPointInstance, x: number = 0, y: number = 0) {
  this.calls = (this.calls ?? 0) + 1;
  this.x = x;
  this.y = y;
}

test('initializes Pixi state exactly once through new and legacy initialize calls', () => {
  const source = `
    class Sprite extends PIXI.Sprite {
      constructor(...args) {
        super();
        this.allowChildren = true;
        this.initialize(...args);
      }
      initialize(bitmap) { this.bitmap = bitmap; }
    }
    class Child extends Sprite {
      constructor(...args) { super(...args); }
      initialize(bitmap) { super.initialize(bitmap); this.ready = true; }
    }
    Object.assign(globalThis, { Sprite, Child });
  `;
  type PixiSpriteSubclassInstance = PixiSpriteInstance & {
    allowChildren: boolean;
    bitmap: string;
    ready: boolean;
  };
  type PixiSpriteContext = {
    PIXI: { Sprite: typeof PixiSprite };
    Sprite?: new (bitmap: string) => PixiSpriteSubclassInstance;
    Child?: new (bitmap: string) => PixiSpriteSubclassInstance;
  };
  const { Sprite, Child } = load<PixiSpriteContext>(restorePixiInitializers(source), {
    PIXI: { Sprite: PixiSprite },
  });
  assert(Sprite && Child);
  const normal = new Child('normal');
  type LegacySpriteContext = {
    Child: typeof Child;
    Legacy?: new (bitmap: string) => PixiSpriteSubclassInstance;
  };
  const { Legacy } = load<LegacySpriteContext>(
    `
    function Legacy(bitmap) { Child.prototype.initialize.call(this, bitmap); }
    Legacy.prototype = Object.create(Child.prototype);
    Legacy.prototype.constructor = Legacy;
    globalThis.Legacy = Legacy;
  `,
    { Child },
    false,
  );
  assert(Legacy);
  const legacy = new Legacy('legacy');
  for (const item of [normal, legacy]) {
    expect(item).toBeInstanceOf(Sprite);
    expect(item).toBeInstanceOf(PixiSprite);
    assert.equal(item.calls, 1);
    assert(item.owner);
    assert.equal(item.owner(), item);
    assert.equal(item.allowChildren, true);
    assert.equal(item.ready, true);
  }
  assert.equal(normal.bitmap, 'normal');
  assert.equal(legacy.bitmap, 'legacy');
});

test('moves named Pixi constructor parameters into initialize and forwards extra args', () => {
  const source = `
    class Point extends PIXI.Point {
      constructor(x, y) {
        super(x, y);
        this.initialize(x, y);
      }
      initialize() {}
    }
    class Point3D extends Point {
      constructor(...args) { super(...args); }
      initialize(x, y, z) { super.initialize(x, y); this.z = z; }
    }
    Object.assign(globalThis, { Point, Point3D });
  `;
  type PixiPoint3DInstance = PixiPointInstance & { z: number };
  type PixiPointContext = {
    PIXI: { Point: typeof PixiPoint };
    Point?: new (x?: number, y?: number) => PixiPointInstance;
    Point3D?: new (x?: number, y?: number, z?: number) => PixiPoint3DInstance;
  };
  const { Point, Point3D } = load<PixiPointContext>(restorePixiInitializers(source), {
    PIXI: { Point: PixiPoint },
  });
  assert(Point && Point3D);
  const point = new Point(3, 4);
  assert.equal(point.calls, 1);
  assert.equal(point.x, 3);
  assert.equal(point.y, 4);

  const point3d = new Point3D(5, 6, 7);
  assert.equal(point3d.calls, 1);
  assert.equal(point3d.x, 5);
  assert.equal(point3d.y, 6);
  assert.equal(point3d.z, 7);

  type LegacyPointContext = {
    Point: typeof Point;
    LegacyPoint?: new (x?: number, y?: number) => PixiPointInstance;
  };
  const { LegacyPoint } = load<LegacyPointContext>(
    `
    function LegacyPoint(x, y) { Point.prototype.initialize.call(this, x, y); }
    LegacyPoint.prototype = Object.create(Point.prototype);
    LegacyPoint.prototype.constructor = LegacyPoint;
    globalThis.LegacyPoint = LegacyPoint;
  `,
    { Point },
    false,
  );
  assert(LegacyPoint);
  const legacy = new LegacyPoint(8, 9);
  expect(legacy).toBeInstanceOf(Point);
  expect(legacy).toBeInstanceOf(PixiPoint);
  assert.equal(legacy.calls, 1);
  assert.equal(legacy.x, 8);
  assert.equal(legacy.y, 9);
});
