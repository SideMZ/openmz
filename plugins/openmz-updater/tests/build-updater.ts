import { rolldown } from 'rolldown';
import config from '../rolldown.config.ts';

export async function buildUpdater({ outFile }: { outFile: string }) {
  const { output, ...input } = config;
  const bundle = await rolldown(input);
  try {
    await bundle.write({ ...output, file: outFile });
    return outFile;
  } finally {
    await bundle.close();
  }
}
