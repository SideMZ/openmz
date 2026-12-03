import { fileURLToPath } from 'node:url';
import { buildPlugin } from '@openmz/cli/build';
import config from '../openmz.config.ts';

export function buildUpdater({ outFile }: { outFile: string }) {
  return buildPlugin({ ...config.build, entry: fileURLToPath(new URL('../src/index.ts', import.meta.url)), outFile });
}
