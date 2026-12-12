import type { RolldownOptions } from 'rolldown';
import { fileURLToPath } from 'node:url';
import { openmz } from '@openmz/plugin/rolldown';

export default {
  input: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
  platform: 'browser',
  plugins: [openmz({ transformPrototype: false })],
  transform: {
    // NW.js 0.51.0 (Chromium 88) natively supports #privateField / #privateMethod;
    // compat.test.ts verifies no Chrome 89+ syntax (#field in, static blocks) enters the bundle.
    target: 'es2022',
    inject: {
      // The polyfill itself probes Object.hasOwn, so match only the qualified form.
      'globalThis.Object.hasOwn': 'core-js-pure/stable/object/has-own',
      'URL.canParse': fileURLToPath(new URL('./src/shims/url-can-parse.ts', import.meta.url)),
    },
  },
  output: {
    file: fileURLToPath(new URL('./dist/OpenMzSceneCore.js', import.meta.url)),
    name: 'OpenMz.SceneCore',
  },
} satisfies RolldownOptions;
