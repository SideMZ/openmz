import type { InputOptions, OutputOptions } from 'rolldown';
import { resolve } from 'node:path';
import { format } from 'oxfmt';
import { rolldown } from 'rolldown';
import formatOptions from '../../../.oxfmtrc.json' with { type: 'json' };

export const outputFormatOptions = { ...formatOptions, printWidth: 120 };

export type BundleScriptOptions = Omit<OutputOptions, 'plugins'> &
  Pick<InputOptions, 'external' | 'plugins' | 'transform'>;

export async function bundleScript(
  input: string,
  { external, plugins, transform, ...output }: BundleScriptOptions = {},
) {
  const bundle = await rolldown({
    input: resolve(input),
    platform: 'browser',
    external,
    plugins,
    transform,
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

export async function formatOutput(filename: string, source: string) {
  const { code, errors } = await format(filename, source, outputFormatOptions);
  if (errors.length) {
    throw new Error(`Failed to format ${filename}: ${errors.map((error) => error.message).join('; ')}`);
  }
  return code;
}
