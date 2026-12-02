import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...(cloudflare.ignorePatterns ?? []),
    '**/dist/**',
    'vendor/**',
    'packages/openmz/tests/plugin-compat/fixtures/**',
    '.agents/**',
    '.codemod/**',
    '.planning/**',
  ],
  overrides: [
    {
      files: ['scripts/release.ts', 'packages/openmz/scripts/**/*.ts', 'plugins/*/scripts/build.ts'],
      rules: { 'no-console': ['error', { allow: ['log'] }] },
    },
    {
      files: ['packages/build-utils/tests/unit/transform-classes.test.ts', 'packages/openmz/tests/unit/build.test.ts'],
      // VM-evaluated JavaScript has no TypeScript declarations.
      rules: {
        '@nkzw/no-instanceof': 'off',
        'quality/no-unsafe-dictionary-type': 'off',
        'typescript/no-unsafe-call': 'off',
        'typescript/no-unsafe-return': 'off',
        'unicorn/consistent-function-scoping': 'off',
      },
    },
    {
      files: ['packages/openmz/tests/plugin-compat/plugin-compat.test.ts'],
      // The iframe fixtures exercise the original engine and legacy function constructors.
      rules: {
        'quality/no-chained-type-assertions': 'off',
        'quality/no-known-value-widening': 'off',
        'typescript/no-unsafe-type-assertion': 'off',
      },
    },
    {
      files: ['packages/openmz/src/*.ts'],
      rules: {
        'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z]', argsIgnorePattern: '^_' }],
        'prefer-rest-params': 'off',
        'prefer-spread': 'off',
        'typescript/no-floating-promises': 'off',
        'typescript/only-throw-error': 'off',
      },
    },
    {
      files: ['packages/openmz/src/rmmz_objects.ts'],
      rules: { 'no-eval': 'off' },
    },
    {
      files: ['packages/openmz/src/rmmz_windows.ts'],
      rules: { 'no-control-regex': 'off' },
    },
    {
      files: ['packages/openmz/src/*.ts'],
      rules: {
        // Classic scripts share the engine globals and expose the original plugin API.
        '@nkzw/no-instanceof': 'off',
        'import/consistent-type-specifier-style': 'off',
        'import/no-namespace': 'off',
        'quality/no-chained-type-assertions': 'off',
        'quality/no-known-value-widening': 'off',
        'quality/no-reduce-accumulator-copy': 'off',
        'quality/no-unsafe-dictionary-type': 'off',
        'typescript/array-type': 'off',
        'typescript/consistent-type-imports': 'off',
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
      files: ['packages/openmz/src/rmmz_sprites.ts'],
      rules: {
        'typescript/no-this-alias': ['error', { allowedNames: ['sprite', 'object'] }],
      },
    },
    {
      files: ['packages/openmz/src/rmmz_managers.ts'],
      rules: { 'no-console': ['error', { allow: ['error', 'warn'] }] },
    },
    {
      files: ['packages/openmz/src/data.d.ts'],
      // Ambient var declarations also describe properties on the browser global object.
      rules: { 'no-var': 'off' },
    },
    {
      files: ['packages/openmz/src/environment.d.ts'],
      rules: { 'quality/no-object-parameters': 'off' },
    },
  ],
});
