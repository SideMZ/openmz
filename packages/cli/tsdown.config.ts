import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/build.ts', 'src/cli.ts'],
  platform: 'node',
  target: 'node24',
  fixedExtension: false,
  dts: { tsc: { eager: true } },
  deps: { alwaysBundle: ['@openmz-internal/build-utils'] },
});
