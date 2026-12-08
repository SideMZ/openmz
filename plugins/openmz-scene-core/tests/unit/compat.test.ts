import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { rolldown } from 'rolldown';
import { expect, it } from 'vitest';
import config from '../../rolldown.config.ts';

function LegacyUrl(input: string, base?: string): URL {
  return new URL(input, base);
}

it('round-trips scene data with the APIs available in NW.js 0.51.0', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'openmz-scene-core-'));
  try {
    const output = join(temporary, 'OpenMzSceneCore.js');
    const { output: outputOptions, ...input } = config;
    const bundle = await rolldown(input);
    try {
      await bundle.write({ ...outputOptions, file: output });
    } finally {
      await bundle.close();
    }
    const context = createContext({
      URL: LegacyUrl,
      TextEncoder,
      TextDecoder,
      structuredClone: undefined,
      PluginManager: { parameters: () => ({}) },
      Bitmap: { prototype: { _onError() {}, destroy() {} } },
    });
    runInContext('delete Object.hasOwn', context);
    runInContext(await readFile(output, 'utf8'), context);
    const x: unknown = runInContext(
      `
      const node = $gameScene.instantiate({ type: 'Node2D', id: 'root', props: { x: -0 }, children: [] });
      $gameScene.serialize(node).props.x;
    `,
      context,
    );
    expect(x).toBe(-0);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
