import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig } from '@openmz/cli';

const pixi3dPackage = import.meta.resolve('@pixi/3d/package.json');
const meshoptDecoder = createRequire(pixi3dPackage).resolve('meshoptimizer/decoder');
const [pixi3dLicense, meshoptLicense] = await Promise.all([
  readFile(new URL('LICENSE', pixi3dPackage), 'utf8'),
  readFile(join(dirname(meshoptDecoder), 'LICENSE.md'), 'utf8'),
]);

export default defineConfig({
  plugin: {
    entry: './src/index.ts',
    outFile: './dist/OpenMzPixi3D.js',
    transformPrototype: false,
    bundleOptions: {
      name: 'PIXI3D',
      external: ['pixi.js'],
      globals: { 'pixi.js': 'PIXI' },
      banner: ['/*!', '@pixi/3d', pixi3dLicense.trim(), '', 'meshoptimizer', meshoptLicense.trim(), '*/'].join('\n'),
    },
  },
});
