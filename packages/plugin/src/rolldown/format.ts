import type { Plugin } from 'rolldown';
import { format } from 'oxfmt';

export async function formatOutput(filename: string, source: string) {
  const { code, errors } = await format(filename, source, { printWidth: 120, singleQuote: true });
  if (errors.length) {
    throw new Error(`Failed to format ${filename}: ${errors.map((error) => error.message).join('; ')}`);
  }
  return code;
}

/** Formats JavaScript chunks and emitted text assets without changing binary assets. */
export function formatPlugin(): Plugin {
  return {
    name: 'openmz-format',
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        await Promise.all(
          Object.values(bundle).map(async (output) => {
            if (output.type === 'chunk') {
              // Rolldown prints chunks again after renderChunk hooks.
              output.code = await formatOutput(output.fileName, output.code);
            } else if (typeof output.source === 'string' && /\.(?:js|json)$/.test(output.fileName)) {
              output.source = await formatOutput(output.fileName, output.source);
            }
          }),
        );
      },
    },
  };
}
