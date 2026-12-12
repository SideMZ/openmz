# Plugin development and releases

[简体中文](./development.md)

## Plugin development

Run `pnpm build:sdk` when starting development in a fresh checkout. In an external project, install the development dependencies.

```sh
pnpm add -D @openmz/core @openmz/plugin rolldown
```

Add `@openmz/core` to `compilerOptions.types` in tsconfig. To use an engine constructor that shares a name with the DOM, declare it locally, for example `declare const StorageManager: typeof import('@openmz/core').StorageManager`.

Import macros from `@openmz/plugin/macro`. Create this `rolldown.config.ts`, run `pnpm exec rolldown -c` and copy the generated JavaScript into your game's `js/plugins/` directory.

```ts
import { openmz } from '@openmz/plugin/rolldown';

export default {
  input: 'src/index.ts',
  plugins: [openmz()],
  output: { file: 'dist/MyPlugin.js' },
};
```

## Test suite

Install Chromium before your first browser comparison of vanilla MZ and OpenMZ, then run the compatibility suite.

```sh
pnpm --filter @openmz/core exec playwright install chromium
pnpm --filter @openmz/core test:plugin-compat
```

The [CI workflow](../.github/workflows/ci.yml) gives the commands and their order from a clean checkout through testing the published packages in an external project.

## Releases

`pnpm release` updates the versions and pushes a tag. A maintainer with access to the `@openmz` npm scope publishes the development packages separately, for example with `pnpm --filter @openmz/core --filter @openmz/plugin publish --tag beta`. The [release workflow](../.github/workflows/release.yml) publishes the archive and manifest used by the game updater.
