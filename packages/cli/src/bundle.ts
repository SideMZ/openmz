import type { InputOptions, OutputOptions } from 'rolldown';
import { resolve } from 'node:path';
import { rolldown } from 'rolldown';

export type BundleScriptOptions = Omit<OutputOptions, 'plugins'> & Pick<InputOptions, 'external' | 'plugins'>;

export async function bundleScript(input: string, { external, plugins, ...output }: BundleScriptOptions = {}) {
  const bundle = await rolldown({
    input: resolve(input),
    platform: 'browser',
    external,
    plugins,
  });
  try {
    const result = await bundle.generate({
      format: 'iife',
      codeSplitting: false,
      strict: false,
      ...output,
    });
    return result.output[0].code;
  } finally {
    await bundle.close();
  }
}
