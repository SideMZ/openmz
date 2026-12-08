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
  const rolldownPackage: unknown = JSON.parse(
    await readFile(join(repo, 'packages/plugin/node_modules/rolldown/package.json'), 'utf8'),
  );
  assert(
    rolldownPackage &&
      typeof rolldownPackage === 'object' &&
      'version' in rolldownPackage &&
      typeof rolldownPackage.version === 'string',
  );
  assert.equal(archives.length, 3);
  const overrides = Object.fromEntries(
    ['core', 'plugin', 'cli'].map((name) => {
      const archive = archives.find((file) => file.startsWith(`openmz-${name}-`));
      assert(archive, `Missing @openmz/${name} tarball`);
      return [`@openmz/${name}`, `file:${join(tarballs, archive)}`];
    }),
  );
  // Resolve public package dependencies to these tarballs before their versions are published.
  await writeFile(join(cwd, 'pnpm-workspace.yaml'), JSON.stringify({ overrides }));
  execFileSync(
    'pnpm',
    [
      'add',
      '--prefer-offline',
      '--ignore-scripts',
      `rolldown@${rolldownPackage.version}`,
      ...archives.map((file) => join(tarballs, file)),
    ],
    { cwd, stdio: 'inherit' },
  );
  const core = join(cwd, 'node_modules/@openmz/core');
  assert.deepEqual(await readdir(join(core, 'dist')), ['types']);
  assert(!existsSync(join(core, 'src')) && !existsSync(join(core, 'scripts')));

  await mkdir(join(cwd, 'config'));
  await writeFile(
    join(cwd, 'config/openmz.config.ts'),
    `import { defineConfig } from '@openmz/cli';
export default defineConfig({ build: { entry: '../plugin.ts', outFile: '../unused.js' } });\n`,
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
import { openmzPlugin, prototypePlugin, formatPlugin } from '@openmz/plugin/rolldown';
import type { Plugin } from 'rolldown';
const plugins: Plugin[] = [...openmzPlugin(), prototypePlugin(), formatPlugin()];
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
    ['exec', 'openmz', 'build', '--config', 'config/openmz.config.ts', '--out-file', '../cli/Sample.js'],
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
import { openmzPlugin } from '@openmz/plugin/rolldown';
import { rolldown } from 'rolldown';
await assert.rejects(import('@openmz/core'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
assert.equal(typeof bundleScript, 'function');
await buildPlugin({ entry: 'plugin.ts', outFile: 'api/Sample.js' });
const bundle = await rolldown({ input: 'plugin.ts', plugins: [openmzPlugin()] });
try {
  await bundle.write({ file: 'rolldown/Sample.js' });
} finally {
  await bundle.close();
}`,
    ],
    { cwd, stdio: 'inherit' },
  );
  const output = await readFile(join(cwd, 'cli/Sample.js'), 'utf8');
  assert.equal(output, await readFile(join(cwd, 'api/Sample.js'), 'utf8'));
  assert.equal(output, await readFile(join(cwd, 'rolldown/Sample.js'), 'utf8'));
  assert.match(output, /@command pause/);
  assert.doesNotMatch(output, /@openmz-internal|@openmz\/plugin\/macro|typebox/);
} finally {
  await rm(cwd, { recursive: true, force: true });
}
