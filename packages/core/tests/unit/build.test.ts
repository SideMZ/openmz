import type { Context } from 'node:vm';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext, Script } from 'node:vm';
import { afterAll, beforeAll, test } from 'vitest';
import { Lang, parse as parseAst } from '@ast-grep/napi';
import { transformClasses } from '../../../plugin/src/rolldown/transform-classes.ts';
import { emitEngineSource } from '../../scripts/emit-engine.ts';
import { buildRuntime } from '../../scripts/build-runtime.ts';

const root = await mkdtemp(join(tmpdir(), 'openmz-build-'));
let runtime: Awaited<ReturnType<typeof buildRuntime>>;
beforeAll(async () => {
  runtime = await buildRuntime({
    outDir: join(root, 'runtime'),
    version: '1.2.3',
  });
});
afterAll(() => rm(root, { recursive: true, force: true }));

function load<T extends Context>(source: string, globals: T, transform: boolean = true): T {
  const context = { ...globals };
  runInNewContext(transform ? transformClasses(source) : source, context);
  return context;
}

function parseValidScript(source: string, filename: string) {
  new Script(source, { filename });
  return parseAst(Lang.JavaScript, source).root();
}

function assertPrototypeScript(source: string, filename: string) {
  const root = parseValidScript(source, filename);
  assert.equal(
    root.findAll({
      rule: { any: [{ kind: 'class_declaration' }, { kind: 'class' }] },
    }).length,
    0,
    filename,
  );
  const strictDirectives = root.findAll({ rule: { kind: 'expression_statement' } }).filter((statement) => {
    const text = statement
      .children()
      .find((node) => node.kind() === 'string')
      ?.text();
    return text === '"use strict"' || text === "'use strict'";
  });
  assert.equal(strictDirectives.length, 0, `${filename}: unexpected strict mode`);
}

test('erases TypeScript fields and preserves RPG Maker method names', () => {
  const source = emitEngineSource(`
    interface State { value: number; }
    class Base {
      constructor() { this.initialize(); }
      initialize(): void {}
    }
    class Child extends Base {
      declare value: number;
      initialize(): void { this.value = 42; }
    }
    class Window_Base {
      actorName(id: number): string { return 'Actor ' + id; }
    }
    class Sprite_Name {
      actorName(): string { return 'Actor'; }
      displayName(): string { return this.actorName(); }
    }
    Object.assign(globalThis, { Child, Window_Base, Sprite_Name });
  `);
  const transformed = transformClasses(source);
  assertPrototypeScript(transformed, 'typed-engine.js');
  type EmittedEngineContext = {
    Child?: new () => { value: number };
    Window_Base?: new () => { actorName(id: number): string };
    Sprite_Name?: new () => { name(): string; displayName(): string };
  };
  const context = load<EmittedEngineContext>(source, {});
  assert(context.Child && context.Window_Base && context.Sprite_Name);
  assert.equal(new context.Child().value, 42);
  assert.equal(new context.Window_Base().actorName(3), 'Actor 3');
  const sprite = new context.Sprite_Name();
  assert.equal(sprite.name(), 'Actor');
  assert.equal(sprite.displayName(), 'Actor');
});

test('preserves prototype.initialize on every instantiable vanilla MZ class', async () => {
  const removedInPixi8 = new Set(['Tilemap.Renderer']);
  const coreFiles = [
    'rmmz_core.js',
    'rmmz_managers.js',
    'rmmz_objects.js',
    'rmmz_scenes.js',
    'rmmz_sprites.js',
    'rmmz_windows.js',
  ];
  for (const file of coreFiles) {
    const vanilla = await readFile(new URL(`../../../../vendor/js/${file}`, import.meta.url), 'utf8');
    const built = await readFile(join(runtime.outDir, 'js', file), 'utf8');
    const aliases = new Map<string, string>();
    for (const match of built.matchAll(/^([A-Z][\w.]*) = (_openmz_[\w$]+);$/gm)) {
      aliases.set(match[2], match[1]);
    }
    const builtInits = new Set<string>();
    for (const match of built.matchAll(/^([A-Za-z_][\w.$]*)\.prototype\.initialize =/gm)) {
      builtInits.add(aliases.get(match[1]) ?? match[1]);
    }
    const missing: Array<string> = [];
    for (const match of vanilla.matchAll(/^([A-Z][\w.]*)\.prototype\.initialize =/gm)) {
      const name = match[1];
      if (removedInPixi8.has(name)) {
        continue;
      }
      if (!builtInits.has(name)) {
        missing.push(name);
      }
    }
    assert.deepEqual(missing, [], `${file}: missing prototype.initialize`);
  }
});

test('defines Sprite_Name.prototype.name and Window_NameEdit.prototype.name over PIXI.Container', async () => {
  const runtimeFiles = ['js/libs/pixi.js', 'js/rmmz_core.js', 'js/rmmz_sprites.js', 'js/rmmz_windows.js'];
  type PrototypeHolder = {
    prototype: object;
  };
  type RuntimeContext = {
    navigator: { userAgent: string };
    document: {
      createElement: () => { getContext: () => null; style: object };
      addEventListener: () => void;
      body: { append: () => void; getElementsByTagName: () => Array<never> };
    };
    performance: { now: () => number };
    console: typeof console;
    setTimeout: typeof setTimeout;
    clearTimeout: typeof clearTimeout;
    URL: typeof URL;
    Blob: typeof Blob;
    window?: RuntimeContext;
    self?: RuntimeContext;
    globalThis?: RuntimeContext;
    PIXI?: { Container: PrototypeHolder };
    Sprite_Name?: PrototypeHolder;
    Window_NameEdit?: PrototypeHolder;
  };
  const context: RuntimeContext = {
    navigator: { userAgent: '' },
    document: {
      createElement: () => ({ getContext: () => null, style: {} }),
      addEventListener: () => {},
      body: { append: () => {}, getElementsByTagName: () => [] },
    },
    performance: { now: () => 0 },
    console,
    setTimeout,
    clearTimeout,
    URL,
    Blob,
  };
  context.window = context;
  context.self = context;
  context.globalThis = context;
  for (const file of runtimeFiles) {
    const source = await readFile(join(runtime.outDir, file), 'utf8');
    runInNewContext(source, context, { filename: file });
  }
  assert(context.PIXI);
  assert(context.Sprite_Name);
  assert(context.Window_NameEdit);
  assert.equal(Object.hasOwn(context.PIXI.Container.prototype, 'name'), false);
  assert.equal(typeof Object.getOwnPropertyDescriptor(context.Sprite_Name.prototype, 'name')?.value, 'function');
  assert.equal(typeof Object.getOwnPropertyDescriptor(context.Window_NameEdit.prototype, 'name')?.value, 'function');
  const names: unknown = runInNewContext(
    `
      const actor = Object.create(Sprite_Name.prototype);
      actor.label = 'hud';
      actor._battler = { name: () => 'Hero' };
      const editor = Object.create(Window_NameEdit.prototype);
      editor.label = 'dialog';
      editor._name = 'New name';
      [actor.name(), editor.name()].join('/');
    `,
    context,
  );
  assert.equal(names, 'Hero/New name');
});

test('loads configured plugins once after the last engine script', async () => {
  const scripts: Array<{ src: string; onload: () => void }> = [];
  const plugins = [{ name: 'Fixture', status: true, parameters: {} }];
  const calls: Array<unknown> = [];
  const source = await readFile(join(runtime.outDir, 'js/main.js'), 'utf8');
  runInNewContext(source, {
    document: {
      currentScript: { src: 'js/main.js' },
      createElement: () => ({ append() {} }),
      body: {
        append(element: { src: string; onload?: () => void }) {
          if (element.onload) {
            scripts.push({ src: element.src, onload: element.onload });
          }
        },
      },
    },
    window: { addEventListener() {} },
    XMLHttpRequest: class {
      open() {}
      send() {}
    },
    $plugins: plugins,
    PluginManager: { setup: (list: unknown) => calls.push(list) },
  });
  assert.equal(scripts.at(-1)?.src, 'js/plugins.js');
  for (const script of scripts) {
    assert.equal(calls.length, 0);
    script.onload();
  }
  assert.deepEqual(calls, [plugins]);
});

test('builds a complete prototype runtime', async () => {
  assert(runtime.files.includes('js/libs/pixi.js'));
  assert.deepEqual(
    await readFile(join(runtime.outDir, 'js/libs/effekseer.wasm')),
    await readFile(new URL('../../../../vendor/js/libs/effekseer.wasm', import.meta.url)),
  );
  assert(runtime.files.includes('js/openmz.json'));
  assert(!runtime.files.some((path) => path.startsWith('js/plugins')));
  for (const file of runtime.files.filter((path) => path.endsWith('.js'))) {
    const source = await readFile(join(runtime.outDir, file), 'utf8');
    if (file === 'js/main.js') {
      const tree = parseValidScript(source, file);
      assert(
        tree.findAll({ rule: { kind: 'class_declaration' } }).some((node) => node.field('name')?.text() === 'Main'),
      );
    } else if (file.startsWith('js/libs/') && file !== 'js/libs/pixi.js') {
      parseValidScript(source, file);
    } else {
      assertPrototypeScript(source, file);
    }
  }
  assert.deepEqual(JSON.parse(await readFile(join(runtime.outDir, 'js/openmz.json'), 'utf8')), runtime.metadata);
  assert.equal(runtime.metadata.version, '1.2.3');
  assert.equal(runtime.metadata.format, 'prototype');
});
