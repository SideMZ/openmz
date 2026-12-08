import type { RolldownOptions } from 'rolldown';
import { fileURLToPath } from 'node:url';
import { openmz } from '@openmz/plugin/rolldown';

export default {
  input: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
  platform: 'browser',
  plugins: [openmz({ transformPrototype: false })],
  transform: { target: 'es2020' },
  external: ['@openmz/plugin-scene-core'],
  output: {
    file: fileURLToPath(new URL('./dist/OpenMzSceneMap2D.js', import.meta.url)),
    name: 'OpenMz.SceneMap2D',
    globals: { '@openmz/plugin-scene-core': 'OpenMz.SceneCore' },
  },
} satisfies RolldownOptions;
