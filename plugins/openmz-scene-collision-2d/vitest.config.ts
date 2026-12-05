import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { name: 'openmz-scene-collision-2d', environment: 'node', include: ['tests/unit/**/*.test.ts'] },
});
