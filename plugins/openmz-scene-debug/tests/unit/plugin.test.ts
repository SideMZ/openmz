import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { buildPlugin } from '@openmz/cli/build';
import { expect, it } from 'vitest';
import config from '../../openmz.config.ts';

const original = () => true;

it('installs the standalone map hooks only in playtest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openmz-scene-debug-'));
  try {
    const file = await buildPlugin({
      ...config.build,
      entry: fileURLToPath(new URL('../../src/index.ts', import.meta.url)),
      outFile: join(dir, 'OpenMzSceneDebug.js'),
    });
    const script = await readFile(file, 'utf8');
    for (const playtest of [false, true]) {
      const prototype = { isMapTouchOk: original };
      runInNewContext(script, {
        PluginManager: { parameters: () => ({}) },
        Utils: { isOptionValid: (flag: string) => playtest && flag === 'test' },
        Scene_Map: { prototype },
        Sprite: Object,
        Window_HorzCommand: Object,
        Window_Selectable: Object,
        Window_Base: Object,
      });
      expect(prototype.isMapTouchOk === original).toBe(!playtest);
      expect(prototype.isMapTouchOk()).toBe(true);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
