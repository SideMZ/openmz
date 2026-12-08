import type { RolldownOptions } from 'rolldown';
import { fileURLToPath } from 'node:url';
import { openmz } from '@openmz/plugin/rolldown';

export default {
  input: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
  platform: 'browser',
  plugins: [openmz({ transformPrototype: false })],
  transform: { target: 'es2020' },
  output: {
    file: fileURLToPath(new URL('./dist/OpenMzSceneDebug.js', import.meta.url)),
    name: 'OpenMz.SceneDebug',
  },
} satisfies RolldownOptions;
