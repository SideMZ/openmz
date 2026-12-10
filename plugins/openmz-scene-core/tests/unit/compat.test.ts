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
    const bundleCode = await readFile(output, 'utf8');
    // Guard against Chrome 89+ syntax regressions (#field in, class static blocks) and #private WeakMap lowering.
    expect(bundleCode).not.toMatch(/#[A-Za-z0-9_]+\s+in\b/);
    expect(bundleCode).not.toMatch(/\bstatic\s*\{/);
    expect(bundleCode).not.toContain('_classPrivateFieldGet2');
    expect(bundleCode).not.toContain('_assertClassBrand');
    expect(bundleCode).not.toContain('web.structured-clone');
    expect(bundleCode).not.toContain('web.url.constructor');

    const context = createContext({
      URL: LegacyUrl,
      TextEncoder,
      TextDecoder,
      structuredClone: undefined,
      AbortController: class {
        signal = { aborted: false };
      },
      PIXI: {
        Texture: class {
          constructor(options: { source: { once(): void } }) {
            Object.assign(this, options);
          }
        },
      },
      ImageManager: { loadBitmapFromUrl: () => ({ isReady: () => true, textureSource: { once() {} } }) },
      PluginManager: { parameters: () => ({}) },
      Bitmap: { prototype: { _onError() {}, destroy() {} } },
    });
    runInContext('delete Object.hasOwn', context);
    runInContext(bundleCode, context);
    const x: unknown = runInContext(
      `
      const node = $gameScene.instantiate({ type: 'Node2D', id: 'root', props: { x: -0 }, children: [] });
      const sprite = new OpenMz.SceneCore.Sprite2D('sp');
      sprite.frame = 3;
      const err = new OpenMz.SceneCore.ResourceNotFoundError('res://a.json', 'a.json');
      if (sprite.frame !== 3 || !OpenMz.SceneCore.ResourceNotFoundError.is(err) || OpenMz.SceneCore.ResourceNotFoundError.is({})) {
        throw new Error('Unexpected NW.js 0.51.0 runtime behavior.');
      }
      $gameScene.serialize(node).props.x;
    `,
      context,
    );
    expect(x).toBe(-0);
    await expect(runInContext("ResourceManager.loadTexture('res://img/tree.png')", context)).resolves.toHaveProperty(
      'source',
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
