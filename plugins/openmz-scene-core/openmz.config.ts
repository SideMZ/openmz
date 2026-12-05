import { defineConfig } from '@openmz/cli';

export default defineConfig({
  build: {
    entry: './src/index.ts',
    outFile: './dist/OpenMzSceneCore.js',
    transformPrototype: false,
    bundleOptions: {
      transform: {
        target: 'es2020',
        inject: {
          // The polyfill itself probes Object.hasOwn, so match only the qualified form.
          'globalThis.Object.hasOwn': 'core-js-pure/stable/object/has-own',
          structuredClone: 'core-js-pure/stable/structured-clone',
          'URL.canParse': 'core-js-pure/stable/url/can-parse',
        },
      },
      name: 'OpenMz.SceneCore',
    },
  },
});
