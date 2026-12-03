import { fileURLToPath } from 'node:url';
import { buildPlugin } from '@openmz/cli/build';
import config from '../openmz.config.ts';

export function buildUpdater({ outFile }: { outFile: string }) {
  return buildPlugin({ ...config.plugin, entry: fileURLToPath(new URL('../src/index.ts', import.meta.url)), outFile });
}
