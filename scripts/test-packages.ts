import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Use real tarballs: workspace symlinks can hide private imports and missing declaration files.
const repo = fileURLToPath(new URL('../', import.meta.url));
const cwd = await mkdtemp(join(tmpdir(), 'openmz-consumer-'));
const tarballs = join(cwd, 'tarballs');
try {
  await mkdir(tarballs);
  execFileSync(
    'pnpm',
    [
      '--filter',
      '@openmz/core',
      '--filter',
      '@openmz/plugin',
      '--filter',
      '@openmz/cli',
      'pack',
      '--pack-destination',
      tarballs,
    ],
    { cwd: repo, stdio: 'inherit' },
  );
  await writeFile(
    join(cwd, 'package.json'),
    JSON.stringify({ name: 'openmz-consumer', private: true, type: 'module' }),
  );
  const archives = await readdir(tarballs);
  assert.equal(archives.length, 3);
  execFileSync(
    'pnpm',
    ['add', '--prefer-offline', '--ignore-scripts', ...archives.map((file) => join(tarballs, file))],
    { cwd, stdio: 'inherit' },
  );
  const core = join(cwd, 'node_modules/@openmz/core');
  assert.deepEqual(await readdir(join(core, 'dist')), ['types']);
  assert(!existsSync(join(core, 'src')) && !existsSync(join(core, 'scripts')));

  await mkdir(join(cwd, 'config'));
  await writeFile(
    join(cwd, 'config/openmz.config.ts'),
    `import { defineConfig } from '@openmz/cli';
export default defineConfig({ plugin: { entry: '../plugin.ts', outFile: '../unused.js' } });\n`,
  );
  await writeFile(
    join(cwd, 'plugin.ts'),
    `import { defineCommand, definePlugin, MZAnnotationType } from '@openmz/plugin/macro';
definePlugin({ plugindesc: 'Scoped package test' });
defineCommand({ name: 'pause', args: { frames: MZAnnotationType.Number() }, handler(args) { this.wait(args.frames); } });\n`,
  );
  await writeFile(
    join(cwd, 'types.ts'),
    `import type { StorageManager as EngineStorage, Window as EngineWindow } from '@openmz/core';
declare const StorageManager: typeof EngineStorage;
StorageManager.exists('slot');
declare const Window: typeof EngineWindow;
const base: RMMZ.Window = Window.prototype;
const spriteName: string = Sprite_Name.prototype.name();
const editName: string = Window_NameEdit.prototype.name();
const counter: Graphics.FPSCounter = new Graphics.FPSCounter();
const layer: Tilemap.Layer = Tilemap.Layer.prototype;
const actor: RMMZ.DataActor | null = $dataActors[1];
// @ts-expect-error This source-only method does not exist in the runtime.
Sprite_Name.prototype.actorName();
// @ts-expect-error The runtime exposes only Tilemap.Layer.
new TilemapLayer();
// @ts-expect-error The runtime does not install a global called RmmzWindow.
new RmmzWindow();\n`,
  );
  await writeFile(
    join(cwd, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        module: 'preserve',
        moduleResolution: 'bundler',
        target: 'ESNext',
        types: ['@openmz/core'],
      },
    }),
  );
  execFileSync(process.execPath, [join(repo, 'node_modules/typescript/bin/tsc'), '-p', '.'], { cwd, stdio: 'inherit' });
  execFileSync(
    'pnpm',
    ['exec', 'openmz', 'plugin', 'build', '--config', 'config/openmz.config.ts', '--out-file', '../cli/Sample.js'],
    { cwd, stdio: 'inherit' },
  );
  assert(!existsSync(join(cwd, 'unused.js')));
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `import assert from 'node:assert/strict';
import { buildPlugin, bundleScript } from '@openmz/cli/build';
await assert.rejects(import('@openmz/core'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
assert.equal(typeof bundleScript, 'function');
await buildPlugin({ entry: 'plugin.ts', outFile: 'api/Sample.js' });`,
    ],
    { cwd, stdio: 'inherit' },
  );
  const output = await readFile(join(cwd, 'cli/Sample.js'), 'utf8');
  assert.equal(output, await readFile(join(cwd, 'api/Sample.js'), 'utf8'));
  assert.match(output, /@command pause/);
  assert.doesNotMatch(output, /@openmz-internal|@openmz\/plugin\/macro|typebox/);
} finally {
  await rm(cwd, { recursive: true, force: true });
}
