import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openmzPlugin } from '@openmz/plugin/rolldown';
import type { RolldownOptions } from 'rolldown';

const pixi3dPackage = import.meta.resolve('@pixi/3d/package.json');
const meshoptDecoder = createRequire(pixi3dPackage).resolve('meshoptimizer/decoder');
const [pixi3dLicense, meshoptLicense] = await Promise.all([
  readFile(new URL('LICENSE', pixi3dPackage), 'utf8'),
  readFile(join(dirname(meshoptDecoder), 'LICENSE.md'), 'utf8'),
]);

export default {
  input: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
  platform: 'browser',
  plugins: [openmzPlugin({ transformPrototype: false })],
  external: ['pixi.js'],
  output: {
    file: fileURLToPath(new URL('./dist/OpenMzPixi3D.js', import.meta.url)),
    name: 'PIXI3D',
    globals: { 'pixi.js': 'PIXI' },
    banner: ['/*!', '@pixi/3d', pixi3dLicense.trim(), '', 'meshoptimizer', meshoptLicense.trim(), '*/'].join('\n'),
  },
} satisfies RolldownOptions;
