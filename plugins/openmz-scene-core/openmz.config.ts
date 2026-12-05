import { defineConfig } from '@openmz/cli';

export default defineConfig({
  build: {
    entry: './src/index.ts',
    outFile: './dist/OpenMzSceneCore.js',
    transformPrototype: false,
    bundleOptions: {
      name: 'OpenMz.SceneCore',
    },
  },
});
