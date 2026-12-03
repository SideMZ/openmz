import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { name: 'openmz-scene-core', environment: 'node', include: ['tests/unit/**/*.test.ts'] },
});
