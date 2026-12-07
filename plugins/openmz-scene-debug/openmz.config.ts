import { defineConfig } from '@openmz/cli';

export default defineConfig({
  build: {
    entry: './src/index.ts',
    outFile: './dist/OpenMzSceneDebug.js',
    transformPrototype: false,
    bundleOptions: {
      transform: { target: 'es2020' },
      name: 'OpenMz.SceneDebug',
    },
  },
});
