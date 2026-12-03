# Development, Testing & Release Guide

[← Back to Home](../README_en.md) · [简体中文](./development.md) | **English**

## Common Commands

| Command                             | Description                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| `pnpm build`                        | Recursively build the OpenMZ core runtime and all plugins                    |
| `pnpm lint` / `pnpm lint:fix`       | Lint maintained sources with Oxlint (warnings fail) or apply safe auto-fixes |
| `pnpm format` / `pnpm format:check` | Format maintained files with Oxfmt or verify formatting                      |
| `pnpm typecheck`                    | Strictly type-check engine, internal packages, plugins, and tests            |
| `pnpm test`                         | Run all Vitest projects                                                      |
| `pnpm test:unit`                    | Recursively run Node.js unit tests across all packages                       |

Target individual packages with `pnpm --filter`:

- `pnpm --filter @openmz/core build` / `pnpm --filter @openmz/core run pack` / `pnpm --filter @openmz/core serve:manifest`
- `pnpm --filter @openmz/core test:plugin-compat`
- `pnpm --filter './plugins/*' build` / `pnpm --filter ./plugins/openmz-updater build`

## Plugin Development

In this repository, run `pnpm build:sdk` (or `pnpm build`) before using the package entry points. In a separate project, install `pnpm add -D @openmz/core @openmz/plugin @openmz/cli`. Add `@openmz/core` to `compilerOptions.types`; there is no engine JS import. For names shared with the DOM, plugins can locally declare the engine constructor, e.g. `declare const StorageManager: typeof import('@openmz/core').StorageManager`.

```ts
// openmz.config.ts
import { defineConfig } from '@openmz/cli';

export default defineConfig({
  plugin: { entry: './src/index.ts', outFile: './dist/MyPlugin.js' },
});
```

1. Import macros from `@openmz/plugin/macro` and runtime helpers from `@openmz/plugin`.
2. Run `pnpm exec openmz plugin build`. Citty handles command arguments and c12 loads project configuration. Explicit `--entry` and `--out-file` take precedence. Paths resolve relative to the main config file, or to the working directory without one. Use `--cwd` or `--config` to select another project or config.
3. Node scripts can import `buildPlugin(options)` and `bundleScript(input, options)` from `@openmz/cli/build` without loading any configuration. Engine builds, archives and manifest serving remain internal scripts in `packages/core/scripts/`.

`pnpm test:packages` installs all three npm tarballs in a temporary external project, type-checks it strictly, and compares plugin output from the CLI and Node API. Run it after type-checking and unit tests, since packing runs the `prepack` scripts.

## Test Suite

The root `vitest.config.ts` aggregates projects across workspace packages:

| Project          | Environment         | Coverage                                                                        |
| ---------------- | ------------------- | ------------------------------------------------------------------------------- |
| `build-utils`    | Node.js             | AST class-to-prototype transforms and Pixi initializer restoration              |
| `core`           | Node.js             | Engine type stripping, prototype structure, and full runtime builds             |
| `openmz-updater` | Node.js             | Manifest parsing, archive validation, downloads, install/rollback, and title UI |
| `plugin-compat`  | Playwright Chromium | Compares vanilla MZ and built runtime across plugins, UI, scenes, and rendering |

Install Chromium before running browser compatibility tests for the first time:

```sh
pnpm --filter @openmz/core exec playwright install chromium
```

## Code Style

Configured in `oxlint.config.ts` and `.oxfmtrc.json`:

- Engine sources (`packages/core/src/*.ts`) use 4-space indentation and double quotes.
- Internal packages, tooling, plugins, and tests use 2-space indentation and single quotes.
- `vendor/`, compatibility fixtures, and `dist/` directories are excluded from source linting and CLI formatting.

## npm Packages

`@openmz/core`, `@openmz/plugin` and `@openmz/cli` share one version and use `pnpm pack` to produce npm tarballs. Maintainers with access to the scope publish explicitly, e.g. `pnpm --filter @openmz/core --filter @openmz/plugin --filter @openmz/cli publish --tag beta` for beta releases. This is separate from `pnpm --filter @openmz/core run pack`, which builds the game archive and update manifest.

## CI & Release Workflow

Run `pnpm release` from a clean working tree, then select and confirm the version. The command bumps core, plugin, CLI and every package under `plugins/` to the same version in one commit and pushes a single `v<version>` tag to `origin`.

- **Continuous Integration (CI)**: Pushes and pull requests targeting `main` trigger the [CI workflow](../.github/workflows/ci.yml), running `lint`, `format:check`, `typecheck`, `test:unit`, and `build` in parallel with the Playwright Chromium plugin compatibility suite.
- **Releases (CD)**. Pushing a `v*` tag or manually starting a release for an existing tag uploads only the core archive and `manifest.json` to GitHub Releases. The plugins workflow publishes game scripts to the `plugins` branch. [Release OpenMZ workflow](../.github/workflows/release.yml)
