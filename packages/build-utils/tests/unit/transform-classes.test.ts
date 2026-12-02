import type { Context } from 'node:vm';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { Lang, parse as parseAst } from '@ast-grep/napi';
import { restorePixiInitializers, transformClasses } from '../../src/transform-classes.ts';

function load<T extends Context>(source: string, globals: T, transform: boolean = true): T {
  const context = { ...globals };
  runInNewContext(transform ? transformClasses(source) : source, context);
  return context;
}

function Replacement() {}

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

test('preserves super receivers, static fields, lexical this and native async plugin hooks', async () => {
  const source = `
    class Base {
      static LIMIT = 10;
      constructor(value) { this.value = value; }
      get score() { return this.value; }
      set score(value) { this.value = value; }
      describe() { return this.value + 1; }
      static label() { return this.LIMIT; }
    }
    class Child extends Base {
      static BONUS = Base.LIMIT + 2;
      constructor(value) {
        const initial = value + 1;
        super(initial);
        this.arrow = () => this.value;
        this.callback = function() { return this.value; };
      }
      get score() { return super.score * 2; }
      set score(value) { super.score = value / 2; }
      setBase(value) { return super.score = value; }
      describe() { return super.describe() * 2; }
      static async label() { return super.label() + this.BONUS; }
    }
    class Leaf extends Child {
      constructor(value) { super(value); }
    }
    Object.assign(globalThis, { Base, Child, Leaf });
  `;
  type BaseInstance = {
    value: number;
    score: number;
    describe(this: BaseInstance): number;
  };
  type ChildInstance = BaseInstance & {
    arrow(): number;
    callback(this: { value: number }): number;
    setBase(value: number): number;
  };
  type HierarchyContext = {
    Base?: {
      new (value: number): BaseInstance;
      prototype: BaseInstance;
      label(): number;
    };
    Child?: {
      new (value: number): ChildInstance;
      prototype: ChildInstance;
      label(): Promise<number>;
    };
    Leaf?: {
      new (value: number): ChildInstance;
      prototype: ChildInstance;
      label(): Promise<number>;
    };
  };
  for (const transform of [false, true]) {
    const { Base, Child, Leaf } = load<HierarchyContext>(source, {}, transform);
    assert(Base && Child && Leaf);
    const item = new Leaf(4);
    expect(item).toBeInstanceOf(Leaf);
    expect(item).toBeInstanceOf(Child);
    expect(item).toBeInstanceOf(Base);
    assert.equal(item.constructor.name, 'Leaf');
    assert.equal(item.score, 10);
    item.score = 18;
    assert.equal(item.value, 9);
    assert.equal(item.arrow(), 9);
    assert.equal(item.callback.call({ value: 42 }), 42);
    assert.equal(item.setBase(6), 6);
    Base.prototype.describe = function () {
      return this.value + 10;
    };
    assert.equal(item.describe(), 32);
    assert.equal(await Leaf.label(), 22);
    assert.equal(Child.label.constructor.name, 'AsyncFunction');
    assert.match(item.arrow.toString(), /=>/);
    const accessor = Object.getOwnPropertyDescriptor(Child.prototype, 'score')!;
    assert.equal(typeof accessor.get, 'function');
    assert.equal(typeof accessor.set, 'function');
    assert.equal(accessor.enumerable, false);
  }
});

test('emits flat functions with legacy non-strict global assignment behavior', () => {
  const source = `
    engineGlobal = null;
    class Example {
      constructor(...args) { this.args = args; }
      assign() { legacyClassGlobal = true; }
    }
    globalThis.Example = Example;
  `;
  const transformed = transformClasses(source);
  const declarations = parseAst(Lang.JavaScript, transformed).root().children();
  assert(
    declarations.some((node) => node.kind() === 'function_declaration' && node.field('name')!.text() === 'Example'),
  );
  type ExampleContext = {
    engineGlobal?: null;
    legacyClassGlobal?: boolean;
    Example?: new (...args: Array<number>) => {
      args: Array<number>;
      assign(): void;
    };
  };
  const context = load<ExampleContext>(source, {});
  assert(context.Example);
  assert.equal(context.engineGlobal, null);
  assert.equal(new context.Example(1).args[0], 1);
  new context.Example().assign();
  assert.equal(context.legacyClassGlobal, true);
});

test('handles anonymous classes and implicit constructors on an existing receiver', () => {
  type ImplicitInstance = {
    value: number;
    owner(): ImplicitInstance;
  };
  type ImplicitCtor = {
    new (value?: number): ImplicitInstance;
    (this: ImplicitInstance, value?: number): void;
    prototype: ImplicitInstance;
    name: string;
  };
  type ImplicitContext = {
    Base?: ImplicitCtor;
    Child?: ImplicitCtor;
    Leaf?: ImplicitCtor;
  };
  const { Base, Child, Leaf } = load<ImplicitContext>(
    `
    const Base = class {
      constructor(value = 3) { this.value = value; this.owner = () => this; }
    };
    let Child;
    Child = class extends Base {};
    const Leaf = class extends Child {};
    Object.assign(globalThis, { Base, Child, Leaf });
  `,
    {},
  );
  assert(Base && Child && Leaf);
  const item: ImplicitInstance = Object.create(Leaf.prototype);
  Leaf.call(item, 9);
  assert.equal(item.value, 9);
  assert.equal(item.owner(), item);
  expect(item).toBeInstanceOf(Base);
  expect(item).toBeInstanceOf(Child);
  expect(item).toBeInstanceOf(Leaf);
  assert.equal(Base.name, 'Base');
  assert.equal(Child.name, 'Child');
  assert.equal(Leaf.name, 'Leaf');
  assert.equal(new Leaf().value, 3);
});

test('flattens named class expressions with distinct internal bindings', () => {
  const source = `
    const Layer = 'outer';
    const holder = {};
    holder.Layer = class Layer {
      static SIZE = 16;
      constructor() { this.size = Layer.SIZE; }
      reference() { return Layer; }
      record() { return { Layer }; }
    };
    holder.Other = class Layer {
      static SIZE = 32;
      constructor() { this.size = Layer.SIZE; }
    };
    globalThis.holder = holder;
    globalThis.outerLayer = Layer;
  `;
  interface LayerInstance {
    size: number;
    reference(): LayerCtor;
    record(): { Layer: LayerCtor };
  }
  type LayerCtor = new () => LayerInstance;
  type NamedClassContext = {
    Layer?: unknown;
    outerLayer?: string;
    holder?: {
      Layer: LayerCtor;
      Other: new () => { size: number };
    };
  };
  const context = load<NamedClassContext>(source, {});
  assert.equal(context.Layer, undefined);
  assert.equal(context.outerLayer, 'outer');
  const { holder } = context;
  assert(holder);
  const Original = holder.Layer;
  const instance = new Original();
  assert.equal(instance.size, 16);
  assert.equal(new holder.Other().size, 32);
  assert.equal(instance.constructor.name, 'Layer');
  Object.assign(holder, { Layer: Replacement });
  assert.equal(instance.reference(), Original);
  assert.equal(instance.record().Layer, Original);
});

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
