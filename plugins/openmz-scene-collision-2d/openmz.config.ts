import { defineConfig } from '@openmz/cli';

export default defineConfig({
  build: {
    entry: './src/index.ts',
    outFile: './dist/OpenMzSceneCollision2D.js',
    transformPrototype: false,
    bundleOptions: {
      transform: { target: 'es2020' },
      name: 'OpenMz.SceneCollision2D',
      external: ['@openmz/plugin-scene-core', '@openmz/plugin-scene-map-2d'],
      globals: {
        '@openmz/plugin-scene-core': 'OpenMz.SceneCore',
        '@openmz/plugin-scene-map-2d': 'OpenMz.SceneMap2D',
      },
    },
  },
});
