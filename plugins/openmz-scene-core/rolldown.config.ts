import type { RolldownOptions } from 'rolldown';
import { fileURLToPath } from 'node:url';
import { openmz } from '@openmz/plugin/rolldown';

export default {
  input: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
  platform: 'browser',
  plugins: [openmz({ transformPrototype: false })],
  transform: {
    target: 'es2020',
    inject: {
      // The polyfill itself probes Object.hasOwn, so match only the qualified form.
      'globalThis.Object.hasOwn': 'core-js-pure/stable/object/has-own',
      structuredClone: 'core-js-pure/stable/structured-clone',
      'URL.canParse': 'core-js-pure/stable/url/can-parse',
    },
  },
  output: {
    file: fileURLToPath(new URL('./dist/OpenMzSceneCore.js', import.meta.url)),
    name: 'OpenMz.SceneCore',
  },
} satisfies RolldownOptions;
