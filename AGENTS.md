# OpenMZ

RPG Maker MZ 核心引擎：使用 TypeScript class 与 PixiJS 8 维护，构建为原型式 JavaScript，兼容既有插件和工程数据。仓库采用 pnpm workspace 结构，将核心引擎、内部公共工具与插件拆分为独立子包。

## 目录

- `packages/core/`：`@openmz/core`，维护引擎源码，npm 仅包含生成的全局类型。
  - `src/`：唯一的引擎维护源码，包含 `main.ts`、六个 `rmmz_*.ts`、数据库协议 `data.d.ts` 和外部环境声明 `environment.d.ts`。
  - `src/libs/`：运行库覆盖目录，同名文件优先于 `vendor/js/libs/`；`build-runtime.ts` 的 Rolldown 插件输出全局脚本与运行库资源，其中 `pixi.js` 从 npm 打包。
  - `scripts/build-types.ts`：从唯一引擎源码生成 npm 声明到 `dist/types/`。
  - `scripts/build-runtime.ts`：Rolldown 引擎运行时构建（输出至 `packages/core/dist/runtime/`）；直接复用插件包源码入口，避免核心类型生成与插件编译之间的依赖环。`scripts/restore-pixi.ts` 维护引擎专用 Pixi 初始化恢复。
  - `scripts/pack.ts`：独立生成核心发布产物（仅输出压缩包与 `manifest.json` 至 `packages/core/dist/release/`）。
  - `scripts/serve-manifest.ts`：提供本地更新源。
  - `tests/unit/`：引擎构建的 Vitest Node.js 测试。
  - `tests/plugin-compat/`：Vitest Browser + Playwright Chromium，对照原版和正式产物；`fixtures/` 包含可直接检出的最小游戏数据、自制 PNG、HTML 和 JavaScript 插件样本。
- `packages/plugin/`（`@openmz/plugin`）：插件运行时助手、`@openmz/plugin/macro` 创作 API，以及 `@openmz/plugin/rolldown` 构建插件。`src/rolldown/` 维护宏编译、通用原型转换与 Oxfmt 格式化；运行时入口不导入构建入口。
- `packages/cli/`（`@openmz/cli`）：Citty 的 `openmz build` 构建插件，c12 读取 `openmz.config.ts` 的 `build` 配置；包根导出 `defineConfig`，`./build` 提供无需配置文件的 Node API，调用 `@openmz/plugin/rolldown`，不注册引擎命令。
- `packages/release-spec/`（`@openmz-internal/release-spec`）：内部公共包（直接导出 `.ts`），提供发布清单、版本比较、运行时格式与 tar 归档公共协议。
- `plugins/`：独立插件子包集合，目录统一采用 kebab-case（构建产物输出为 RPG Maker 插件大驼峰命名），每个插件维护自己的 `package.json`、版本、`rolldown.config.ts`、`src/` 与 `tests/unit/`；直接使用 `@openmz/plugin/rolldown`，测试复用正式构建配置。
  - `plugins/openmz-updater/`（`@openmz/plugin-updater`）：更新器插件；`src/index.ts` 为 ESM 入口，`src/core.ts` 为安装逻辑，`src/ui.ts` 为标题界面，由 `rolldown.config.ts` 配置 `@openmz/plugin/rolldown`，通过 `rolldown -c` 输出 `dist/OpenMzUpdater.js`。游戏只安装构建后的 `OpenMzUpdater.js`。
- `vendor/js/`：原版 MZ 参考，勿修改。`vendor/js/libs/` 提供未在 `packages/core/src/libs/` 覆盖的运行库。

## 命令

使用 Node.js 24+ 与 pnpm。Node.js 直接执行工具的 `.ts` 入口。

- `pnpm build:sdk`：生成三个公共包的入口；干净检出先运行它或 `pnpm build`。
- `pnpm build`：递归构建全部子包（OpenMZ 核心运行时与全部插件）。
- `pnpm lint` / `pnpm lint:fix`：使用 Oxlint 检查或安全修复维护源码。
- `pnpm format` / `pnpm format:check`：使用 Oxfmt 格式化或检查格式。
- `pnpm typecheck`：基于根 `tsconfig.base.json` 分别对根配置与各子包独立 `tsconfig.json` 执行严格类型检查（类型检查保持 `noEmit`；插件通过 `compilerOptions.types` 使用 `@openmz/core`）。
- `pnpm test`：通过根 `vitest.config.ts` 执行全部 Vitest 测试项目。
- `pnpm test:unit`：递归执行各子包的 Node.js 单元测试。
- 子包命令通过 `pnpm --filter` 调用，例如 `pnpm --filter @openmz/core build`、`pnpm --filter @openmz/core run pack`、`pnpm --filter @openmz/core serve:manifest`、`pnpm --filter @openmz/core test:plugin-compat`、`pnpm --filter ./plugins/openmz-updater build`。

## 开发约定

1. 引擎 `.ts` 维持经典全局脚本，不引入 ES import/export；`packages/core/src/libs/pixi.js`、内部包、构建脚本和插件使用 ESM。
2. 类型直接维护在 `.ts` 签名中；JSDoc 保留用途说明。仅构建发布产物时派生声明，不另行维护或提交生成的引擎声明。
3. 经 `initialize` 初始化的实例字段使用 `declare`，避免派生类字段在父构造之后重置状态。只使用可擦除的 TypeScript 语法，不使用 enum、参数属性或需要生成运行时代码的 namespace。
4. 数据类型在 `RMMZ` 命名空间。外部环境声明只连接宿主与第三方库。引擎从 `environment.d.ts` 提供的 `PIXI` 类型命名空间引用 PixiJS 类型。
5. 源码中的 `RmmzWindow`、`RmmzStorageManager` 在构建时恢复为 `Window`、`StorageManager`，类型别名仍可使用 `RMMZ.Window`、`RMMZ.StorageManager`。`GraphicsFPSCounter`、`TilemapLayer`、`TilemapCombinedLayer` 恢复为原有嵌套类。`Sprite_Name.actorName()` 和 `Window_NameEdit.inputName()` 恢复为 `name()`；其他类的 `actorName()` 保持原样。
6. 插件兼容性以 `packages/core/dist/runtime/` 为准。构建时让 `Sprite`、`TilingSprite`、`Window`、`Stage` 的 initialize 在现有 this 上执行 Pixi 父构造；普通 new 也必须只初始化一次。
7. `main.ts` 擦除类型后保留 `class Main`，与其他文本产物一起统一格式化。其余引擎、PixiJS 和需要兼容原版的插件类转换为平铺的函数与原型定义，不为单个类创建 IIFE 或注入严格模式。Rolldown 命名空间外壳保留，strict 设为 false。保留原生 async/await、箭头函数、可选链、解构与迭代，不做 ES5 降级。
8. 更新清单从 schemaVersion 1 开始，格式为 prototype。版本记录在 js/openmz.json；更新器不得安装 TypeScript 源码或改写工程插件配置。
9. CI 与 CD 分离。推送或 PR 到 `main` 触发 `.github/workflows/ci.yml`，并行执行静态检查、单测、构建与 Chromium 插件兼容性测试；涉及插件或引擎相关源码推送到 `main` 时由 `.github/workflows/publish-plugins.yml` 持续构建插件产物并推送至 `plugins` 分支。`pnpm release` 同步三个公共包和 `plugins/` 下各包的版本，只推送一个 `v<版本>` 标签。`.github/workflows/release.yml` 仅将核心压缩包与清单上传到对应的 GitHub Release。
10. 不手改 dist，不维护第二份原型式源码。新增引擎语法时扩展转换与相关单元测试，并检查真实插件场景。
11. 使用 Oxlint 与 Oxfmt，不再临时运行 Prettier。引擎源码（`packages/core/src/*.ts`）保留四空格、双引号；工具、内部包与插件代码保留双空格、单引号。vendor、兼容性夹具与生成目录不参与 CLI 格式化；构建通过 Oxfmt API 使用 singleQuote true、printWidth 120 格式化文本产物，WASM 按字节复制。
12. Oxlint 对引擎大写全局声明保留跨文件引用例外，局部未用变量继续由 TypeScript 检查。事件脚本的 eval、文本控制码正则和祖先遍历中的 this 游标是明确允许的引擎机制。
13. `main.ts` 加载完全部核心脚本后才调用 `PluginManager.setup($plugins)` 加载插件。插件源码和宏生成代码直接使用 `PluginManager`、`Utils`、`SceneManager` 等引擎全局对象及其固定方法，不添加存在性判断或缺失时的回退。宿主平台、引擎身份和版本、场景和游戏数据就绪状态按插件实际需要判断。
