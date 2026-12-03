import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlugin } from '@openmz/cli/build';
import { expect, test } from 'vitest';

test('builds an MZ plugin with default and Chinese editor metadata', async ({ onTestFinished }) => {
  const dir = await mkdtemp(join(tmpdir(), 'openmz-scene-core-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const file = await buildPlugin({
    entry: fileURLToPath(new URL('../../src/index.ts', import.meta.url)),
    outFile: join(dir, 'OpenMzSceneCore.js'),
  });
  const plugin = await readFile(file, 'utf8');
  expect(plugin).toContain('/*:\n * @target MZ');
  expect(plugin).toContain('/*:zh\n * @target MZ');
});
