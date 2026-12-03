import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { name: 'plugin', include: ['tests/unit/**/*.test.ts'] } });
