import type { OpenMzPluginOptions } from '@openmz/plugin/rolldown';
import type { BundleScriptOptions } from './bundle.ts';
import { resolve } from 'node:path';
import { openmzPlugin } from '@openmz/plugin/rolldown';
import { rolldown } from 'rolldown';

export { bundleScript } from './bundle.ts';
export type { BundleScriptOptions } from './bundle.ts';

export interface BuildPluginOptions extends OpenMzPluginOptions {
  entry: string;
  outFile: string;
  bundleOptions?: BundleScriptOptions;
}

export async function buildPlugin({ entry, outFile, transformPrototype, bundleOptions = {} }: BuildPluginOptions) {
  const file = resolve(outFile);
  const { external, plugins, ...output } = bundleOptions;
  const bundle = await rolldown({
    input: resolve(entry),
    platform: 'browser',
    external,
    plugins: [openmzPlugin({ transformPrototype }), plugins],
  });
  try {
    await bundle.write({ ...output, file });
    return file;
  } finally {
    await bundle.close();
  }
}
