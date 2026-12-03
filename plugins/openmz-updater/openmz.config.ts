import { defineConfig } from '@openmz/cli';

export default defineConfig({
  plugin: { entry: './src/index.ts', outFile: './dist/OpenMzUpdater.js' },
});
