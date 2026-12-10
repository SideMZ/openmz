import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  jsPlugins: ['./scripts/engine-globals-lint.js'],
  ignorePatterns: [
    ...(cloudflare.ignorePatterns ?? []),
    '**/dist/**',
    'vendor/**',
    'packages/core/tests/plugin-compat/fixtures/**',
    '.agents/**',
    '.codemod/**',
    '.planning/**',
  ],
  overrides: [
    {
      files: ['scripts/release.ts', 'packages/core/scripts/**/*.ts'],
      rules: { 'no-console': ['error', { allow: ['log'] }] },
    },
    {
      files: ['packages/core/src/*.ts'],
      rules: {
        'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z]', argsIgnorePattern: '^_' }],
        'prefer-rest-params': 'off',
        'prefer-spread': 'off',
        'typescript/no-floating-promises': 'off',
        'typescript/only-throw-error': 'off',
      },
    },
    {
      files: ['packages/core/src/rmmz_objects.ts'],
      rules: { 'no-eval': 'off' },
    },
    {
      files: ['packages/core/src/rmmz_windows.ts'],
      rules: { 'no-control-regex': 'off' },
    },
    {
      files: ['packages/core/src/*.ts'],
      rules: {
        // Classic scripts share the engine globals and expose the original plugin API.
        '@nkzw/no-instanceof': 'off',
        'quality/no-chained-type-assertions': 'off',
        'quality/no-known-value-widening': 'off',
        'quality/no-reduce-accumulator-copy': 'off',
        'quality/no-unsafe-dictionary-type': 'off',
        'typescript/array-type': 'off',
        'typescript/no-array-delete': 'off',
        'typescript/no-explicit-any': 'off',
        'typescript/no-misused-promises': 'off',
        'typescript/no-non-null-assertion': 'off',
        'typescript/no-require-imports': 'off',
        'typescript/no-unsafe-argument': 'off',
        'typescript/no-unsafe-assignment': 'off',
        'typescript/no-unsafe-call': 'off',
        'typescript/no-unsafe-member-access': 'off',
        'typescript/no-unsafe-return': 'off',
        'typescript/no-unsafe-type-assertion': 'off',
        'typescript/switch-exhaustiveness-check': 'off',
        'typescript/unbound-method': 'off',
        'unicorn/no-hex-escape': 'off',
        'unicorn/prefer-array-some': 'off',
        'unicorn/prefer-native-coercion-functions': 'off',
        'unicorn/prefer-number-properties': 'off',
      },
    },
    {
      files: ['packages/core/src/rmmz_sprites.ts'],
      rules: {
        'typescript/no-this-alias': ['error', { allowedNames: ['sprite', 'object'] }],
      },
    },
    {
      files: ['packages/core/src/rmmz_managers.ts'],
      rules: { 'no-console': ['error', { allow: ['error', 'warn'] }] },
    },
    {
      files: ['packages/core/src/data.d.ts'],
      // Ambient var declarations also describe properties on the browser global object.
      rules: { 'no-var': 'off' },
    },
    {
      files: ['packages/core/src/environment.d.ts'],
      rules: { 'quality/no-object-parameters': 'off' },
    },
    {
      files: ['plugins/*/src/**/*.ts', 'packages/plugin/src/index.ts', 'packages/plugin/src/preflight.ts'],
      rules: { 'openmz/loaded-engine-globals': 'error' },
    },
    {
      files: ['plugins/**/*.ts'],
      // NW.js 0.51.0 (Chromium 88) does not support Chrome 89+ APIs suggested by these rules.
      rules: {
        'prefer-object-has-own': 'off',
        'unicorn/prefer-at': 'off',
        'unicorn/prefer-import-meta-properties': 'off',
        'unicorn/prefer-structured-clone': 'off',
        'unicorn/prefer-top-level-await': 'off',
      },
    },
  ],
});
