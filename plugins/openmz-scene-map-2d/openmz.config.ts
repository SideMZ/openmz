import { defineConfig } from '@openmz/cli';

export default defineConfig({
  build: {
    entry: './src/index.ts',
    outFile: './dist/OpenMzSceneMap2D.js',
    transformPrototype: false,
    bundleOptions: {
      transform: { target: 'es2020' },
      name: 'OpenMz.SceneMap2D',
      external: ['@openmz/plugin-scene-core'],
      globals: { '@openmz/plugin-scene-core': 'OpenMz.SceneCore' },
    },
  },
});
