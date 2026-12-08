# 开发、测试与发布指南

[← 返回首页](../README.md) · **简体中文** | [English](./development_en.md)

## 常用命令

| 命令                                | 说明                                                   |
| ----------------------------------- | ------------------------------------------------------ |
| `pnpm build`                        | 递归构建 OpenMZ 核心运行时与全部插件                   |
| `pnpm lint` / `pnpm lint:fix`       | 使用 Oxlint 检查源码（警告视为错误）或执行安全自动修复 |
| `pnpm format` / `pnpm format:check` | 使用 Oxfmt 格式化源码或检查格式                        |
| `pnpm typecheck`                    | 使用严格模式检查引擎、内部包、插件与测试的 TypeScript  |
| `pnpm test`                         | 运行全部 Vitest 测试项目                               |
| `pnpm test:unit`                    | 递归运行各子包的 Node.js 单元测试                      |

单包操作直接通过 `pnpm --filter` 执行：

- `pnpm --filter @openmz/core build` / `pnpm --filter @openmz/core run pack` / `pnpm --filter @openmz/core serve:manifest`
- `pnpm --filter @openmz/core test:plugin-compat`
- `pnpm --filter './plugins/*' build` / `pnpm --filter ./plugins/openmz-updater build`

## 插件开发

仓库内首次开发先运行 `pnpm build:sdk`（或完整的 `pnpm build`），以生成包入口。外部工程安装 `pnpm add -D @openmz/core @openmz/plugin @openmz/cli`。将 `@openmz/core` 追加到 tsconfig 的 `compilerOptions.types`；无需从引擎导入 JS。与 DOM 同名的引擎构造器可在插件模块中局部声明，例如 `declare const StorageManager: typeof import('@openmz/core').StorageManager`。

```ts
// openmz.config.ts
import { defineConfig } from '@openmz/cli';

export default defineConfig({
  build: { entry: './src/index.ts', outFile: './dist/MyPlugin.js' },
});
```

1. 在插件源码中从 `@openmz/plugin/macro` 导入宏，从 `@openmz/plugin` 导入运行时助手。
2. 执行 `pnpm exec openmz build`。Citty 解析参数，c12 加载工程配置。显式 `--entry`、`--out-file` 优先；相对路径以主配置文件目录为准，无配置时使用工作目录。可用 `--cwd` 或 `--config` 指定工程或配置。
3. Node 脚本可从 `@openmz/cli/build` 导入 `buildPlugin(options)` 或 `bundleScript(input, options)`；它们不自动读取配置。引擎的构建、打包和清单服务仍为 `packages/core/scripts/` 内部脚本。

仓库内的 `openmz-updater` 和 `openmz-pixi-3d` 均使用 `rolldown.config.ts`，通过 `pnpm build` 执行 `rolldown -c`；测试复用同一配置。

直接使用 Rolldown 时，安装 `pnpm add -D @openmz/core @openmz/plugin rolldown`，执行 `pnpm exec rolldown -c`：

```ts
// rolldown.config.ts
import { openmzPlugin } from '@openmz/plugin/rolldown';

export default {
  input: 'src/index.ts',
  plugins: [openmzPlugin()],
  output: { file: 'dist/MyPlugin.js' },
};
```

`openmzPlugin()` 负责宏编译、插件头、原型转换与格式化。`output.file` 指定游戏插件文件名；默认使用 `format: 'iife'`、`strict: false`、`codeSplitting: false`。使用 `openmzPlugin({ transformPrototype: false })` 可以保留 class。同一入口还导出 `prototypePlugin()` 和 `formatPlugin()`，供自定义构建链路组合；`prototypePlugin({ includeAssets: /^js\/rmmz_.*\.js$/ })` 还会转换匹配的全局脚本资源。这个入口仅用于 Node.js，运行时入口不导入它。

`pnpm test:packages` 会把三个 npm 压缩包装入临时外部工程，严格检查公共入口类型，并比较 CLI、Node API 和直接使用 Rolldown 生成的插件。它会触发 `prepack`，请在类型检查和单测结束后单独运行。

## 测试体系

根 `vitest.config.ts` 聚合各子包的测试项目：

| 项目             | 运行环境            | 覆盖范围                                                      |
| ---------------- | ------------------- | ------------------------------------------------------------- |
| `plugin`         | Node.js             | 运行时助手、宏、Rolldown 构建与类转原型                       |
| `core`           | Node.js             | 引擎类型擦除、Pixi 初始化恢复、原型结构与完整运行时构建       |
| `openmz-updater` | Node.js             | 清单解析、压缩包校验、传输重试、安装回滚与标题 UI 集成        |
| `plugin-compat`  | Playwright Chromium | 使用最小工程夹具对照原版 MZ 与构建产物测试插件、UI 与渲染表现 |

首次运行浏览器兼容性测试前，需先安装 Chromium：

```sh
pnpm --filter @openmz/core exec playwright install chromium
```

## 代码规范

由 `oxlint.config.ts` 与 `.oxfmtrc.json` 统一约束：

- 引擎源码（`packages/core/src/*.ts`）保留四空格缩进与双引号。
- 内部包、工具链、插件与测试代码采用双空格缩进与单引号。
- `vendor/`、兼容性夹具与各包 `dist/` 不参与源码检查与 CLI 格式化。

## npm 开发包

`@openmz/core`、`@openmz/plugin` 和 `@openmz/cli` 使用相同版本，均可用 `pnpm pack` 生成 npm 压缩包。发布由拥有 `@openmz` 权限的维护者显式执行；例如测试版使用 `pnpm --filter @openmz/core --filter @openmz/plugin --filter @openmz/cli publish --tag beta`。这与产生游戏更新清单的 `pnpm --filter @openmz/core run pack` 是两个不同操作。

## CI 与发布流程

在干净的工作区运行 `pnpm release`，选择并确认版本。命令会在同一个提交中更新三个公共包及 `plugins/` 下所有插件的版本，并向 `origin` 推送一个 `v<版本>` 标签。

- **持续集成（CI）**：推送或发起 PR 至 `main` 时触发 [CI 工作流](../.github/workflows/ci.yml)，并行执行 `lint`、`format:check`、`typecheck`、`test:unit`、`build` 以及 Playwright Chromium 插件兼容性测试。
- **发布（CD）**：推送 `v*` 标签或为已有标签手动触发发布，仅将核心压缩包和 `manifest.json` 上传到 GitHub Release。游戏插件由独立工作流推送到 `plugins` 分支。 [Release OpenMZ 工作流](../.github/workflows/release.yml)
