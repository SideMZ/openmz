import type { TestContext } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { rolldown } from 'rolldown';
import { openmzPlugin } from '../../src/rolldown.ts';

async function buildPlugin({ entry, outFile }: { entry: string; outFile: string }) {
  const bundle = await rolldown({ input: entry, plugins: [openmzPlugin()] });
  try {
    await bundle.write({ file: outFile });
  } finally {
    await bundle.close();
  }
}

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const pluginPackageDir = join(repoRoot, 'packages/plugin');

async function createTempPluginDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'openmz-macro-'));
  await mkdir(join(dir, 'node_modules/@openmz'), { recursive: true });
  await symlink(pluginPackageDir, join(dir, 'node_modules/@openmz/plugin'), 'dir');
  t.onTestFinished(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

describe('openmzPlugin macro compilation', () => {
  it('compiles definePlugin, defineParameters, and defineCommand with imported variables and eliminates typebox', async (t) => {
    const dir = await createTempPluginDir(t);
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'sample-plugin', version: '1.2.3', author: 'OpenMZ Team' }),
    );
    await writeFile(
      join(dir, 'structs.ts'),
      `import { MZAnnotationType } from '@openmz/plugin/macro';

export const PointStruct = MZAnnotationType.Struct(
  'Point',
  {
    x: MZAnnotationType.Number({ text: { default: 'X', zh: 'X 坐标' }, default: 0 }),
    y: MZAnnotationType.Number({ text: { default: 'Y', zh: 'Y 坐标' }, default: 0 }),
  },
  { default: { x: 1, y: 2 } },
);
`,
    );
    await writeFile(
      join(dir, 'handlers.ts'),
      `export function recordCall(log: Array<unknown>, entry: unknown): void {
  log.push(entry);
}
`,
    );
    await writeFile(
      join(dir, 'commands.ts'),
      `import { defineCommand, MZAnnotationType } from '@openmz/plugin/macro';
import { PointStruct } from './structs.ts';
import { recordCall } from './handlers.ts';

declare const globalLog: Array<unknown>;

export function registerExtraCommands(): void {
  defineCommand({
    name: 'teleport',
    text: { default: 'Teleport', zh: '传送' },
    desc: { default: 'Move player to a point.', zh: '将玩家移动到指定坐标。' },
    args: {
      target: PointStruct,
      silent: MZAnnotationType.Boolean({
        default: false,
        text: { default: 'Silent', zh: '静默' },
        on: { default: 'Yes', zh: '是' },
        off: { default: 'No', zh: '否' },
      }),
    },
    handler(args) {
      recordCall(globalLog, { self: this, args });
    },
  });

  defineCommand({
    name: 'reset',
    text: { default: 'Reset', zh: '重置' },
    handler() {
      recordCall(globalLog, { self: this, reset: true });
    },
  });
}
`,
    );
    await writeFile(
      join(dir, 'index.ts'),
      `import pkg from './package.json' with { type: 'json' };
import { defineParameters, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
import { PointStruct } from './structs.ts';
import { registerExtraCommands } from './commands.ts';

declare const globalOutput: Record<string, unknown>;

const helpText = {
  default: 'SamplePlugin.js\\n\\nUsage guide.',
  zh: 'SamplePlugin.js\\n\\n使用说明。',
};

definePlugin({
  plugindesc: {
    default: \`Sample plugin v\${pkg.version}\`,
    zh: \`示例插件 v\${pkg.version}\`,
  },
  author: pkg.author,
  url: 'https://openmz.example',
  base: ['BasePlugin'],
  orderAfter: ['CorePlugin'],
  orderBefore: ['LatePlugin'],
  requiredAssets: ['img/pictures/Hero'],
  noteParams: [{ param: 'sampleImage', dir: 'img/pictures/', data: 'items' }],
  help: helpText,
});

const params = defineParameters({
  general: MZAnnotationType.Group({ text: { default: 'General', zh: '常规' } }),
  title: MZAnnotationType.String({
    parent: 'general',
    default: 'OpenMZ',
    pattern: '^[A-Za-z0-9_ -]+$',
    text: { default: 'Title', zh: '标题' },
  }),
  note: MZAnnotationType.Note({ default: 'Line 1\\nLine 2' }),
  image: MZAnnotationType.File({ dir: 'img/pictures', default: 'Hero' }),
  retries: MZAnnotationType.Number({ min: 0, max: 10, decimals: 0, default: 3 }),
  mode: MZAnnotationType.Select(
    ['auto', { option: { default: 'Manual', zh: '手动' }, value: 'manual' }],
    { default: 'auto' },
  ),
  combo: MZAnnotationType.Combo(['fast', { default: 'Slow', zh: '慢速' }], { default: 'fast' }),
  actorId: MZAnnotationType.Actor({ default: 1 }),
  iconId: MZAnnotationType.Icon({ default: 16 }),
  spawn: MZAnnotationType.Location({ default: { mapId: 1, x: 2, y: 3 } }),
  waypoints: MZAnnotationType.Array(PointStruct, { default: [{ x: 10, y: 20 }] }),
});

globalOutput.params = params;
registerExtraCommands();
`,
    );

    const outFile = join(dir, 'dist/SamplePlugin.js');
    await buildPlugin({ entry: join(dir, 'index.ts'), outFile });
    const built = await readFile(outFile, 'utf8');

    // Verify default and zh plugin header blocks + struct blocks.
    expect(built).toContain('/*:\n * @target MZ\n * @plugindesc Sample plugin v1.2.3\n * @author OpenMZ Team');
    expect(built).toContain(' * @base BasePlugin\n * @orderAfter CorePlugin\n * @orderBefore LatePlugin');
    expect(built).toContain(' * @requiredAssets img/pictures/Hero');
    expect(built).toContain(
      ' * @noteParam sampleImage\n * @noteDir img/pictures/\n * @noteType file\n * @noteData items',
    );
    expect(built).toContain(' * @param general\n * @text General\n *\n * @param title\n * @parent general');
    expect(built).toContain(' * @type note\n * @default "Line 1\\nLine 2"');
    expect(built).toContain(' * @type file\n * @dir img/pictures\n * @default Hero');
    expect(built).toContain(' * @type number\n * @min 0\n * @max 10\n * @decimals 0\n * @default 3');
    expect(built).toContain(' * @type select\n * @option auto\n * @option Manual\n * @value manual');
    expect(built).toContain(' * @type icon\n * @default 16');
    expect(built).toContain(' * @type struct<Point>[]\n * @default ["{\\"x\\":\\"10\\",\\"y\\":\\"20\\"}"]');
    expect(built).toContain(' * @command teleport\n * @text Teleport\n * @desc Move player to a point.');
    expect(built).toContain(' * @command reset\n * @text Reset');
    expect(built).toContain('/*:zh\n * @target MZ\n * @plugindesc 示例插件 v1.2.3');
    expect(built).toContain(' * @option 手动\n * @value manual');
    expect(built).toContain(' * @command teleport\n * @text 传送\n * @desc 将玩家移动到指定坐标。');
    expect(built).toContain('/*~struct~Point:\n * @param x\n * @text X');
    expect(built).toContain('/*~struct~Point:zh\n * @param x\n * @text X 坐标');

    // Verify complete elimination of typebox, macro APIs, and editor-only labels from JS body.
    const bodyStart = built.indexOf('(function');
    const body = built.slice(bodyStart);
    expect(body).not.toContain('typebox');
    expect(body).not.toContain('MZAnnotationType');
    expect(body).not.toContain('definePlugin');
    expect(body).not.toContain('defineParameters');
    expect(body).not.toContain('defineCommand');
    expect(body).not.toContain('使用说明');
    expect(body).not.toContain('OpenMZ Team');
    expect(body).not.toContain('Move player to a point.');

    // Execute built plugin inside a simulated RPG Maker MZ runtime.
    const registeredCommands = new Map<string, (this: unknown, args: Record<string, string>) => void>();
    interface SampleOutput {
      params?: unknown;
    }
    const globalLog: Array<unknown> = [];
    const globalOutput: SampleOutput = {};
    const context = vm.createContext({
      document: { currentScript: { src: 'file:///game/js/plugins/RenamedPlugin.js' } },
      PluginManager: {
        parameters(name: string) {
          expect(name).toBe('RenamedPlugin');
          return {
            title: 'CustomTitle',
            note: JSON.stringify('A\nB'),
            image: 'Actor1',
            retries: '8',
            mode: 'manual',
            combo: 'Slow',
            actorId: '4',
            iconId: '32',
            spawn: JSON.stringify({ mapId: '2', x: '7', y: '9' }),
            waypoints: JSON.stringify([JSON.stringify({ x: '5', y: '6' })]),
          };
        },
        registerCommand(
          pluginName: string,
          commandName: string,
          fn: (this: unknown, args: Record<string, string>) => void,
        ) {
          registeredCommands.set(`${pluginName}:${commandName}`, fn);
        },
      },
      globalLog,
      globalOutput,
    });

    vm.runInContext(built, context);

    expect(globalOutput.params).toEqual({
      title: 'CustomTitle',
      note: 'A\nB',
      image: 'Actor1',
      retries: 8,
      mode: 'manual',
      combo: 'Slow',
      actorId: 4,
      iconId: 32,
      spawn: { mapId: 2, x: 7, y: 9 },
      waypoints: [{ x: 5, y: 6 }],
    });

    const interpreter = { id: 'interp-1' };
    const teleport = registeredCommands.get('RenamedPlugin:teleport');
    const reset = registeredCommands.get('RenamedPlugin:reset');
    expect(teleport).toBeTypeOf('function');
    expect(reset).toBeTypeOf('function');

    teleport?.call(interpreter, {
      target: JSON.stringify({ x: '11', y: '22' }),
      silent: 'true',
    });
    reset?.call(interpreter, {});

    expect(globalLog).toEqual([
      { self: interpreter, args: { target: { x: 11, y: 22 }, silent: true } },
      { self: interpreter, reset: true },
    ]);

    // Verify Schema.Build AOT runtime validation rejects out-of-range numbers, invalid enums, and pattern mismatches.
    const invalidRangeContext = vm.createContext({
      document: { currentScript: { src: 'file:///game/js/plugins/SamplePlugin.js' } },
      PluginManager: {
        parameters: () => ({ retries: '99' }),
        registerCommand: () => {},
      },
      globalLog: [],
      globalOutput: {},
    });
    expect(() => {
      vm.runInContext(built, invalidRangeContext);
    }).toThrow(/Invalid plugin parameters for "SamplePlugin"/);

    const invalidSelectContext = vm.createContext({
      document: { currentScript: { src: 'file:///game/js/plugins/SamplePlugin.js' } },
      PluginManager: {
        parameters: () => ({ mode: 'invalid' }),
        registerCommand: () => {},
      },
      globalLog: [],
      globalOutput: {},
    });
    expect(() => {
      vm.runInContext(built, invalidSelectContext);
    }).toThrow(/Invalid plugin parameters for "SamplePlugin"/);

    const invalidPatternContext = vm.createContext({
      document: { currentScript: { src: 'file:///game/js/plugins/SamplePlugin.js' } },
      PluginManager: {
        parameters: () => ({ title: '!!!' }),
        registerCommand: () => {},
      },
      globalLog: [],
      globalOutput: {},
    });
    expect(() => {
      vm.runInContext(built, invalidPatternContext);
    }).toThrow(/Invalid plugin parameters for "SamplePlugin"/);
  });

  it('emits item editor tags for arrays while preserving array field metadata', async (t) => {
    const dir = await createTempPluginDir(t);
    const entry = join(dir, 'arrays.ts');
    const outFile = join(dir, 'dist/Arrays.js');
    await writeFile(
      entry,
      `import { defineParameters, MZAnnotationType as T } from '@openmz/plugin/macro';

defineParameters({
  assets: T.Group(),
  images: T.Array(T.File({ dir: 'img/pictures/', text: 'Image', default: 'Icon' }), {
    parent: 'assets', text: 'Gallery', desc: 'Title images', default: ['Hero'],
  }),
  weights: T.Array(T.Number({ min: 0, max: 10, decimals: 2 })),
  flags: T.Array(T.Boolean({ on: { default: 'Yes', zh: '是' }, off: { default: 'No', zh: '否' } })),
  modes: T.Array(T.Select(['auto', { option: { default: 'Manual', zh: '手动' }, value: 'manual' }])),
  speeds: T.Array(T.Combo(['fast', { default: 'Slow', zh: '慢速' }])),
});
`,
    );

    await buildPlugin({ entry, outFile });
    const built = await readFile(outFile, 'utf8');
    expect(built).toContain(
      ' * @param images\n * @parent assets\n * @text Gallery\n * @desc Title images\n * @type file[]\n * @dir img/pictures/\n * @default ["Hero"]',
    );
    expect(built).toContain(' * @type number[]\n * @min 0\n * @max 10\n * @decimals 2');
    expect(built).toContain(' * @type boolean[]\n * @on 是\n * @off 否');
    expect(built).toContain(' * @type select[]\n * @option auto\n * @option 手动\n * @value manual');
    expect(built).toContain(' * @type combo[]\n * @option fast\n * @option 慢速');
  });

  it('supports single-locale definePlugin and Record<locale, SingleLocalePluginOptions> with zero runtime overhead', async (t) => {
    const dir = await createTempPluginDir(t);
    await writeFile(
      join(dir, 'single.ts'),
      `import { definePlugin } from '@openmz/plugin/macro';

definePlugin({
  plugindesc: 'Simple single-locale plugin */ safe',
  author: 'OpenMZ',
});

globalThis.__simpleLoaded = true;
`,
    );

    const singleOut = join(dir, 'dist/SinglePlugin.js');
    await buildPlugin({ entry: join(dir, 'single.ts'), outFile: singleOut });
    const singleBuilt = await readFile(singleOut, 'utf8');
    expect(singleBuilt).toContain(
      `/*:\n * @target MZ\n * @plugindesc Simple single-locale plugin ${String.raw`*\/`} safe\n * @author OpenMZ\n */`,
    );
    expect(singleBuilt).not.toContain('/*:zh');
    expect(singleBuilt).not.toContain('typebox');
    expect(singleBuilt).not.toContain('resolvePluginName');
  });

  it('treats explicit locale keys (including en) as optional blocks and requires default', async (t) => {
    const dir = await createTempPluginDir(t);
    await writeFile(
      join(dir, 'explicit-en.ts'),
      `import { definePlugin } from '@openmz/plugin/macro';

definePlugin({
  plugindesc: {
    default: '默认中文描述',
    en: 'English description',
  },
});
`,
    );

    const explicitOut = join(dir, 'dist/ExplicitEn.js');
    await buildPlugin({ entry: join(dir, 'explicit-en.ts'), outFile: explicitOut });
    const explicitBuilt = await readFile(explicitOut, 'utf8');
    expect(explicitBuilt).toContain('/*:\n * @target MZ\n * @plugindesc 默认中文描述\n */');
    expect(explicitBuilt).toContain('/*:en\n * @target MZ\n * @plugindesc English description\n */');

    await writeFile(
      join(dir, 'missing-default.ts'),
      `import { definePlugin } from '@openmz/plugin/macro';

definePlugin({
  plugindesc: {
    en: 'Missing default key',
  } as unknown as { default: string },
});
`,
    );

    await expect(
      buildPlugin({ entry: join(dir, 'missing-default.ts'), outFile: join(dir, 'dist/MissingDefault.js') }),
    ).rejects.toThrow(/must define a "default" entry/);
  });

  it('throws a compile error on conflicting struct definitions with the same name', async (t) => {
    const dir = await createTempPluginDir(t);
    await writeFile(
      join(dir, 'conflict-struct.ts'),
      `import { defineParameters, MZAnnotationType } from '@openmz/plugin/macro';

defineParameters({
  a: MZAnnotationType.Struct('Dup', { x: MZAnnotationType.Number() }),
  b: MZAnnotationType.Struct('Dup', { label: MZAnnotationType.String() }),
});
`,
    );

    await expect(
      buildPlugin({ entry: join(dir, 'conflict-struct.ts'), outFile: join(dir, 'dist/Conflict.js') }),
    ).rejects.toThrow(/Conflicting struct definition for "Dup"/);
  });

  it('reuses plugin instances across builds and derives fallback names from output.file', async (t) => {
    const dir = await createTempPluginDir(t);
    const entry = join(dir, 'index.ts');
    await writeFile(
      entry,
      `import { definePlugin, defineCommand } from '@openmz/plugin/macro';
definePlugin({ plugindesc: 'Reusable build' });
defineCommand({ name: 'run', handler() {} });
class Counter {
  constructor() { this.value = 1; }
  increment() { this.value += 1; }
}
globalThis.Counter = Counter;
`,
    );
    const plugins = openmzPlugin();
    for (const name of ['First', 'Second']) {
      const bundle = await rolldown({ input: entry, plugins });
      try {
        const result = await bundle.generate({ file: join(dir, `${name}.js`) });
        const code = result.output[0].code;
        expect(code).toMatch(/^\/\*:/);
        expect(code.match(/@command run/g)).toHaveLength(1);
        expect(code).not.toMatch(/\bclass\s|use strict/);
        const registrations: Array<string> = [];
        const context = {
          PluginManager: {
            registerCommand(pluginName: string) {
              registrations.push(pluginName);
            },
          },
        };
        vm.runInNewContext(code, context);
        expect(registrations).toEqual([name]);
        expect(vm.runInNewContext('const counter = new Counter(); counter.increment(); counter.value;', context)).toBe(
          2,
        );
      } finally {
        await bundle.close();
      }
    }

    const bundle = await rolldown({ input: entry, plugins: [openmzPlugin({ transformPrototype: false })] });
    try {
      const result = await bundle.generate({ file: join(dir, 'Native.js') });
      expect(result.output[0].code).toMatch(/\bclass\s/);
    } finally {
      await bundle.close();
    }
  });

  it('preserves hand-written /*: headers', async (t) => {
    const dir = await createTempPluginDir(t);
    await writeFile(
      join(dir, 'legacy.ts'),
      `/*:
 * @target MZ
 * @plugindesc Legacy manual header.
 */
globalThis.__legacyLoaded = true;
`,
    );

    const outFile = join(dir, 'dist/Legacy.js');
    await buildPlugin({ entry: join(dir, 'legacy.ts'), outFile });
    const built = await readFile(outFile, 'utf8');
    expect(built).toContain('/*:\n * @target MZ\n * @plugindesc Legacy manual header.\n */');
  });
});
