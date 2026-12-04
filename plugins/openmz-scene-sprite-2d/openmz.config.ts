import { defineConfig } from '@openmz/cli';

export default defineConfig({
  build: {
    entry: './src/index.ts',
    outFile: './dist/OpenMzSceneSprite2D.js',
    transformPrototype: false,
    bundleOptions: {
      name: 'OpenMz.SceneSprite2D',
      external: ['@openmz/plugin-scene-core'],
      globals: { '@openmz/plugin-scene-core': 'OpenMz.SceneCore' },
    },
  },
});
