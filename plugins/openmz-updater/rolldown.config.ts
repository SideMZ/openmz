import { fileURLToPath } from 'node:url';
import { openmzPlugin } from '@openmz/plugin/rolldown';
import type { RolldownOptions } from 'rolldown';

export default {
  input: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
  platform: 'browser',
  plugins: [openmzPlugin()],
  output: { file: fileURLToPath(new URL('./dist/OpenMzUpdater.js', import.meta.url)) },
} satisfies RolldownOptions;
