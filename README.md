# vlint-cli

将 ESLint、Prettier、Stylelint、样式处理工具、可选的 lint-staged/Husky，以及 Vite 项目中的 Element Plus、Tailwind 安全引入现有项目的一次性脚手架。vlint 检测项目、询问选项、预览变更、备份并写入配置，最后安装依赖并激活选择的 Git 钩子。日常检查由生成的 npm scripts 或提交钩子完成。

## 使用

要求 CLI 的 Node.js 环境为 `>=20`；本仓库开发和发布工具使用 Node.js 22/24。安装发布包后执行：

```sh
vlint --cwd ./my-project
vlint --cwd ./my-project --yes --dry-run
vlint --cwd ./my-project --yes --no-install
vlint --cwd ./my-project --yes --lint-staged
vlint --cwd ./my-project --yes --husky
vlint --cwd ./my-vite-project --yes --element-plus --tailwind
vlint --cwd ./my-project --yes --stylelint
vlint --cwd ./my-vite-project --yes --stylelint --postcss --sass --less
```

本仓库可直接运行构建产物：

```sh
pnpm install
pnpm build
node dist/cli.js --cwd ../my-project --yes --dry-run
```

| 参数                          | 行为                                                           |
| ----------------------------- | -------------------------------------------------------------- |
| `--cwd <path>`                | 指定包含 package.json 的目标目录，默认当前目录，不向上选择项目 |
| `--dry-run`                   | 预览文件差异、依赖和安装命令，不写入、不备份、不安装           |
| `-y, --yes`                   | 使用安全默认值；保留冲突内容并跳过关联工具                     |
| `--no-install`                | 写入配置和依赖声明，输出后续安装命令                           |
| `--lint-staged`               | 配置暂存文件检查；不安装 Git 提交钩子                          |
| `--husky`                     | 配置并激活 Husky pre-commit，同时启用 lint-staged              |
| `--element-plus`              | 为 Vue 3 + Vite 项目接入 Element Plus 按需自动导入             |
| `--tailwind`                  | 为 Vue 3 / React + Vite 项目接入 Tailwind 4，关闭 Preflight    |
| `--stylelint`                 | 接入样式质量检查，支持 CSS、SCSS、Sass、Less、Vue              |
| `--postcss`                   | 为 Vite 接入 PostCSS + Autoprefixer，不修改 Browserslist       |
| `--sass`                      | 为 Vite 安装兼容的 Sass 编译器，优先保留 sass-embedded         |
| `--less`                      | 为 Vite 安装兼容的 Less 编译器                                 |
| `--package-manager npm\|pnpm` | 显式解决 npm/pnpm 检测歧义                                     |

无交互终端必须传入 `--yes`。`--dry-run --yes` 适用于 CI 预览；仅传 `--dry-run` 时仍会询问选项，但不询问是否写入。实际写入前会展示变更并确认。

交互时先多选接入类别，默认选中“代码工具”：

- **代码工具**：选择 ESLint、Prettier、Stylelint、PostCSS、Sass、Less、lint-staged、Husky，再继续现有的配置问询；新增样式工具默认不选。
- **UI 框架**：选择 Element Plus、Tailwind CSS，默认不选，也可以留空；可单独选择此类别接入 UI。

同时选择两类时依次询问代码工具、UI 框架，统一预览及执行接入。`--yes` 跳过问询，默认仍接入 ESLint、Prettier，只有显式传入 `--element-plus`、`--tailwind` 才增加相应 UI 工具。

## 样式检查与处理

Stylelint 可以在非 Vite 的独立项目中使用；PostCSS、Sass、Less 构建接入要求声明 Vite `^5.2 || ^6 || ^7 || ^8`。Vite 原生处理 CSS 注入和预处理器，不安装任何 Webpack loader。初始化不执行 lint、格式化或构建，不修改业务样式。

Stylelint 根据实际样式、Vue style lang 和本次选择的 Sass/Less 生成 `stylelint.config.mjs`，并添加 `lint:style`、`lint:style:fix` scripts。脚本名称保持稳定，配置的 ignoreFiles 限定已启用语法并忽略测试、依赖、构建产物和检测到的符号链接。未来新增语法可再次运行 vlint 预览更新；自定义配置默认保留，唯一本地配置可交互确认后备份替换，已有不同内容的同名 script 不覆盖。多配置、祖先配置、不兼容依赖及无法解析的语法直接保留并跳过。CSS-in-JS 和 Stylus 不在支持范围内。

Stylelint 不存在时按当前 Node 选择最高兼容版本；已有明确兼容的主版本保留，不自动升级或降级：

| Stylelint | Node 环境                          | CSS / SCSS / Less 标准预设 |
| --------- | ---------------------------------- | -------------------------- |
| 18.2.0    | `^22.22.2 \|\| ^24.15.0 \|\| >=26` | 41.1.0 / 18.0.0 / 5.0.1    |
| 17.16.0   | `>=20.19` 的其他兼容环境           | 40.0.0 / 17.0.0 / 4.1.0    |
| 16.26.1   | 其余 CLI 支持的 Node 20+ 环境      | 39.0.1 / 16.0.0 / 3.0.1    |

对应最低兼容 Stylelint 范围为 16.23.1+、17+、18+；配套预设按表固定版本作为兼容基线。Vue 使用 postcss-html 按 lang 分发语法，专用 SCSS/Less 规则只用于独立预处理文件；SFC 使用 CSS 语义规则和 Vue/预处理器兼容覆盖。

PostCSS 新接入时生成 `postcss.config.mjs`，使用 `postcss@8.5.34`、`autoprefixer@10.7.1`，保留项目 Browserslist。既有单一静态 ESM/CommonJS 配置通过 AST 局部补充插件，保留顺序和其他选项；动态、继承、多配置、Vite 内联 PostCSS、自定义配置入口或 Lightning CSS 路径跳过，不强行替换。Stylelint 依赖 PostCSS 解析样式，不代表启用构建处理；未选择 PostCSS 就不会生成它的处理配置。

Sass/Less 只安装开发依赖，不生成空配置或改写 Vite 设置。Sass 在 Node >=20.19 使用 1.108.2，较早 Node 20 使用 1.99.0；已有兼容 sass-embedded 优先复用，避免双编译器。Less 使用 4.9.1。现有不兼容声明保留并跳过；安装后重新验证版本、Node engines 和必需 peers。

语法解析器固定为 postcss-scss 4.0.9、postcss-sass 0.5.0；postcss-html 在兼容 Node 时使用 2.0.1，否则使用 1.8.1；postcss-less 在 Node >=22 使用 8.1.0，否则使用 6.0.0。运行时不查询 latest。

已识别的 Autoprefixer 配置允许与 Tailwind Vite 插件共存；未知处理路径保持保守跳过，避免双重 Tailwind 管线。Stylelint 为已识别的 Tailwind v4 指令及官方字符串 import 提供兼容覆盖；Tailwind 仍留在独立 CSS 文件，不进入 Sass/Less 管线。

提交检查中，代码执行 ESLint → Prettier，Vue 执行 ESLint → Stylelint → Prettier，样式执行 Stylelint → Prettier，只加入可用工具；文件分组互斥，不并发改写同一文件。Stylelint 可以独立于 ESLint/Prettier 与 lint-staged/Husky 一起使用。

## UI 框架接入

首版要求独立的 Vue 3 / React + Vite 项目，以及唯一的 `vite.config.js/mjs/ts/mts`。支持直接导出静态对象，或使用 `defineConfig` 包裹对象；plugins 必须是直接调用已导入插件的静态数组。函数配置、动态展开、CommonJS、多配置、SSR、自定义 root/构建入口保持原样并跳过受影响工具。

Element Plus 仅支持 Vue `>=3.3.7 <4`，固定引入 `element-plus@2.14.9` 到 dependencies，以及 `unplugin-auto-import@21.1.0`、`unplugin-vue-components@32.1.0` 到 devDependencies。已有兼容声明保留其版本范围和分区。插件配置组件/API 的按需自动导入及 CSS 样式，不改写业务组件。TypeScript 项目的声明由开发或构建过程生成到 `src/vlint-element-plus-auto-imports.d.ts`、`src/vlint-element-plus-components.d.ts`，自定义同名文件不覆盖。同时生成的 ESLint 配置包含 Element Plus API 的只读 globals；已有自定义 ESLint 需要时会提示补充。

Tailwind 固定引入 `tailwindcss@4.3.5` 和 `@tailwindcss/vite@4.3.5` 到 devDependencies，补充 Vite 插件、生成 `src/vlint-tailwind.css`，并向根 index.html 引用的唯一 `src/` 模块入口补充 CSS 导入。默认只引入 theme/utilities，不启用 Preflight，不改写原有 CSS/Sass。可识别的既有完整 v4 接入直接复用，保留其 CSS/Preflight 策略；v3、已有 PostCSS 路径或无法确认的自定义接入不自动迁移。

兼容表以以上版本为最低基线，同主版本的兼容声明及已安装版本可复用；已有不兼容依赖不升级或降级。Vite 支持 `^5.2.0 || ^6 || ^7 || ^8`，保留已有版本。CLI 本身继续要求 Node.js >=20；Element Plus 自动导入工具链及 Vite 7/8 要求 `^20.19.0 || >=22.12.0`，较旧 Node 只跳过无法运行的工具。`--dry-run` 不写入，`--no-install` 仅保存配置和依赖声明，重复执行不重复添加插件或导入。

配置采用 AST 局部编辑，不执行用户模块；共享 Vite 文件只生成一份变更。写入前检查所有相关快照，复用既有备份和回滚机制。无法安全合并的源码不会整份替换；独立生成的 Tailwind CSS 文件冲突可在交互确认后备份替换。一个 UI 工具跳过时，其他兼容工具仍可继续接入。

## 命令行语言

默认使用英文，可在任意目录设置当前用户的显示语言：

```sh
vlint language set zh
vlint language set en
```

设置对后续命令及不同项目生效，覆盖交互问询、命令帮助、执行摘要、警告和 vlint 自有错误提示；第三方工具输出、系统原始报错和生成的项目配置保持原样。语言命令不要求项目或 Git 仓库，不执行项目接入。

Windows 设置文件为 `%APPDATA%/vlint/config.json`，APPDATA 缺失时使用用户目录下的 `AppData/Roaming/vlint/config.json`；其他系统使用 `${XDG_CONFIG_HOME:-~/.config}/vlint/config.json`。普通命令只读取设置。设置损坏时警告并回退英文；显式保存遇到损坏文件或符号链接时拒绝覆盖，需先手动检查该文件。

本地构建后可用 `node dist/cli.js language set zh` 或 `node dist/cli.js language set en` 验证。无效语言值返回退出码 `2`，保存失败返回 `1`。

## 首版支持范围

- 独立的 JS/TS、Vue 3、React 项目，支持 ESM 和 CommonJS。
- npm、pnpm。依据 packageManager、devEngines.packageManager 与锁文件识别；信号矛盾时要求明确选择，无信号时默认 npm。
- ESLint Flat Config 和 Prettier 3。新通用/Vue 项目使用 ESLint 10，React 使用 ESLint 9.39.1；已有兼容的 ESLint 9 声明会保留。
- TypeScript 使用不依赖类型信息的推荐规则，不创建 tsconfig。当前内置 typescript-eslint 兼容范围为 TypeScript `>=4.8.4 <6.1.0`。
- 内置版本表固定生成版本，运行时不查询 latest；已有兼容依赖保留原范围及所属分区。

React 插件当前不接受 ESLint 10，因此已有 ESLint 10 的 React 项目会跳过 ESLint 注入，不自动降级。ESLint 版本按当前执行 vlint 的 Node.js 判断：优先使用 ESLint 10；无已有 ESLint 声明且当前环境仅兼容 ESLint 9 时，选择 ESLint 9。已有 ESLint 主版本不自动升级或降级。

项目的 `engines.node: ">=20"` 等宽泛声明不再阻止生成配置，只提示 ESLint 所需的开发/CI 环境，并保留原字段。明确只支持 Node.js 20 以下的项目不在支持范围内。CLI 可在 Node.js 20.0 启动，但 ESLint 9 要求 Node.js 20.9+，ESLint 10 要求 `^20.19.0 || ^22.13.0 || >=24`；当前 Node.js 无法运行所选 ESLint 时跳过该工具并说明原因。

生成的 ESLint 和 Prettier 配置默认忽略 `test/`、`tests/`、`__tests__/`、`e2e/` 目录，以及 `*.test.*`、`*.spec.*`、`*.e2e-spec.*` 文件；不修改这些测试文件。

首版拒绝 workspace 根及其子项目、Yarn/Bun、Next/Nuxt 专用项目；不迁移 eslintrc，初始化期间不运行 lint 或格式化业务代码。

## 暂存检查与提交钩子

默认仍只配置 ESLint 和 Prettier。交互时可勾选 lint-staged、Husky；非交互时使用 `--lint-staged` 或 `--husky`，其中 `--husky` 自动包含 lint-staged。

lint-staged 会生成 `lint-staged.config.mjs`、`scripts/vlint-staged.mjs` 和 `lint:staged` script，只为本次成功配置或已有可识别的兼容工具添加任务。运行器过滤测试文件后，通过 Node 及已安装包的 bin 元数据启动 ESLint/Prettier，支持 Windows 和含空格路径，不依赖包管理器 shim。Node.js 20.17+ 默认使用 lint-staged 16，较早的 Node 20 使用 lint-staged 15；已有受支持的主版本会保留。

Husky 还会生成 `.husky/pre-commit`、`.husky/install.mjs` 与 bootstrap 忽略规则。已有 `prepare` 脚本会保留，并在成功后执行 `node .husky/install.mjs`，重复执行不会重复追加。目标必须位于 Git 仓库根目录；vlint 不自动执行 git init，不覆盖自定义 core.hooksPath，也不会替换原生 Git hooks 目录中的已有文件。

`--dry-run` 仅做只读检测和预览，不修改 Git 配置；`--no-install` 写入配置后保留钩子为待激活状态。安装完成后可执行 `node .husky/install.mjs` 激活。`HUSKY=0`、CI 或 production 环境会跳过自动激活并明确提示，恢复正常环境后可再次运行 vlint。已有配置冲突默认保留，交互确认后才会备份替换；lint-staged 无法安全配置时，Husky 也会一起跳过。

生成的 scripts：

```json
{
  "lint": "eslint .",
  "lint:fix": "eslint . --fix",
  "format": "prettier . --write",
  "format:check": "prettier . --check"
}
```

## 冲突与恢复

配置和 scripts 相同则复用；不同时，交互中可保留，或选择备份后替换。冲突以 ESLint/Prettier 为单位处理，跳过工具时同时跳过其配置、依赖和 scripts。旧配置、多配置源、祖先配置或不兼容依赖只保留，不自动合并或升级。

package.json 仅修改明确批准的字段，保留未知字段、已有依赖分区、缩进和换行。写入前重新校验检测时的文件摘要，发现并发修改或符号链接异常即停止。

原文件保存在 `.vlint/backups/<run-id>/`，包括替换前的 package.json。写入阶段失败时恢复已提交的文件；若恢复过程中发现外部修改，保留其内容并报告手动恢复位置。事务使用 `.vlint/transaction.lock` 防止并发写入；进程被强制终止后，应先检查配置与备份，再处理遗留锁文件。

依赖安装在配置提交后进行，并校验所需依赖实际安装的版本。安装失败时保留配置、返回失败码并输出重试命令；不会尝试恢复 node_modules。再次执行会识别缺失依赖并重试安装。配置与依赖均已满足时，重复执行不新增备份、不改写文件、不重复安装。生成的 ESLint 文件通过纯数据注释记录框架、语言和运行环境选择，供再次执行时预填；该注释不授予覆盖权限，用户编辑仍会触发冲突处理。

| 退出码 | 含义                                           |
| ------ | ---------------------------------------------- |
| `0`    | 完成、无需变更，或成功生成待安装配置           |
| `1`    | 写入或安装失败                                 |
| `2`    | 不支持的项目条件、参数条件或部分工具因冲突跳过 |
| `130`  | 用户取消交互                                   |

## 开发

采用 TypeScript + ESM 和私有 workspace 分层，最终只发布根包。`core` 负责 Commander 入口和流程；`detect → prompts → generators → writers → install` 按职责分离；`shared` 定义契约，`utils` 提供底层能力，`i18n` 集中管理字典、纯翻译函数和独立的用户语言设置读写。生成器是确定性的纯函数，不访问文件系统、终端、网络或进程。

构建由 Turborepo 调度和缓存，esbuild 将各层源码打包为 `dist/cli.js`。`pnpm build` 执行 Turbo 的根任务 `build:cli`；缓存包含所有内部层源码、构建脚本、版本清单和锁文件，命中时可恢复 `dist/`。内部层作为源码包参与构建，不独立发布。

`pnpm check` 通过 Turbo 并行运行 lint、格式检查、类型检查、测试和构建；测试始终执行，不复用缓存。`.turbo/` 是本地缓存和日志，不提交、不发布；CI 按操作系统、Node 版本和锁文件隔离并复用该缓存。需要强制重新构建时运行 `pnpm build --force`，直接调试 esbuild 时可运行 `pnpm build:cli`。npm 打包的 prepack 和发布冒烟检查也使用相同 Turbo 构建任务。

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
pnpm test:smoke
```

`test:smoke` 会联网安装打包产物，在临时独立项目中验证真实配置加载、源码检查、格式检查、dry-run 零写入和重复执行，并覆盖 npm/pnpm；失败时保留 fixture 目录供检查。CI 配置覆盖 Windows/Linux 与 Node 22/24。

提交时 Husky 会通过 lint-staged 对暂存的 JS/TS 文件运行 ESLint 修复与 Prettier，并格式化暂存的 JSON/Markdown/YAML。`pnpm install` 通过 prepare 安装本仓库钩子；CI 可设置 `HUSKY=0` 跳过钩子安装。`pnpm check` 包含 lint、格式、类型、测试和构建检查。

修改兼容表时同步运行配置冒烟矩阵。打包检查会验证文件白名单，确保 `.husky`、`.changeset`、测试和内部 workspace 源码不进入发布包。

## 发布到 npm

只发布根包 `vlint-cli`，命令名为 `vlint`；所有 `@vlint/*` 内部包保持 private。workspace 中显式包含根目录，供 Changesets 正确发现、更新和发布根包。

发布使用根 package.json 中尚未发布的版本号。先将本次代码提交并推送到 GitHub，确认 CI 通过；登录有发布权限的 npm 账户后执行：

```sh
pnpm login --registry=https://registry.npmjs.org/
pnpm whoami --registry=https://registry.npmjs.org/
pnpm release
git push --tags
```

`pnpm release` 先执行全部本地检查和真实打包冒烟测试，再调用 Changesets 发布并创建版本标签。npm 发布需要账户启用 2FA，或使用具备 bypass 2FA 权限的 granular token；按终端提示完成认证。详见 [npm 官方发布说明](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages/)。本项目不保存 npm 凭据，也不在普通 push/PR 时自动发布。

后续每次用户可感知的改动执行 `pnpm changeset`，选择 `vlint-cli` 并填写版本类型与说明。发布准备时执行：

```sh
pnpm version-packages
```

它会更新根 package.json、CHANGELOG.md 和锁文件。检查并提交这些变更，等待 CI 通过，再执行 `pnpm release` 和 `git push --tags`。修改内部包的实现也记录到根包的 changeset；内部包不独立升级或发布。

仅做发布前验证时运行 `pnpm release:check`，不会上传 npm。执行 `pnpm pack` 可生成本地发布归档。若包名已被其他账户占用，需先改名或取得发布权限；重新发布必须使用未发布的新版本号。
