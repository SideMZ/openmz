# 插件开发与发布

[English](./development_en.md)

## 插件开发

在仓库中首次开发插件，先运行 `pnpm build:sdk` 生成包入口。外部工程用以下命令安装开发依赖。

```sh
pnpm add -D @openmz/core @openmz/plugin rolldown
```

将 `@openmz/core` 加入 tsconfig 的 `compilerOptions.types`。遇到与 DOM 同名的引擎构造器，可在插件模块中声明 `declare const StorageManager: typeof import('@openmz/core').StorageManager`。

从 `@openmz/plugin/macro` 导入宏。创建以下 `rolldown.config.ts`，执行 `pnpm exec rolldown -c`，然后将生成的 JavaScript 放入游戏的 `js/plugins/`。

```ts
import { openmz } from '@openmz/plugin/rolldown';

export default {
  input: 'src/index.ts',
  plugins: [openmz()],
  output: { file: 'dist/MyPlugin.js' },
};
```

## 测试体系

首次运行原版 MZ 与 OpenMZ 的浏览器对照测试时，安装 Chromium。随后运行兼容性测试。

```sh
pnpm --filter @openmz/core exec playwright install chromium
pnpm --filter @openmz/core test:plugin-compat
```

[CI](../.github/workflows/ci.yml) 给出了从干净检出到外部 npm 消费者测试的完整命令与顺序。

## 发布

运行 `pnpm release` 将更新版本并推送标签。npm 开发包由拥有 `@openmz` 权限的维护者单独发布，例如 `pnpm --filter @openmz/core --filter @openmz/plugin publish --tag beta`。游戏更新器使用的核心压缩包与清单由 [Release 工作流](../.github/workflows/release.yml) 发布。
