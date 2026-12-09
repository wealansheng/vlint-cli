# vlint-cli

## 1.4.1

### Patch Changes

- Fix generated Node helpers under custom browser-only ESLint configurations by explicitly importing console. Share protected directory exclusions across generated configs and all staged runners, preventing backups, agent artifacts and test files from being checked or formatted. Safely merge .vlint into Git ignore rules and create a default internal ignore file for transaction data, with regression coverage for real pre-commit failures and successful commits.

## 1.4.0

### Minor Changes

- Unify integration registration and change-plan validation, protect configuration and installation with a shared transaction lease, add explicit interrupted-transaction recovery, fix Vite/PostCSS safety boundaries, and maintain offline boundary and packed Node compatibility checks in CI.

### Patch Changes

- Prevent incompatible or unrecognized existing Stylelint configurations from leaking into staged tasks. Reuse the shared compatibility checks, preserve confirmed syntax coverage, and validate reused dependencies during installation. Parse Vue style blocks with a pinned SFC parser to recognize unquoted and multiline language attributes without matching tags in scripts or comments.

## 1.3.0

### Minor Changes

- Add Stylelint with Node-compatible presets, PostCSS/Autoprefixer and Sass/Less support for Vite, including safe configuration merges, Tailwind compatibility and sequential staged-file style checks.

## 1.2.0

### Minor Changes

- b6a459c: Add persistent Chinese and English CLI language settings with localized prompts, help, diagnostics and execution summaries.
- b6a459c: Add category selection for code tools and UI framework previews without installing or configuring UI frameworks.
- 3b54f7a: Safely integrate Element Plus on-demand imports and Tailwind CSS 4 into Vue/React Vite projects, with AST edits, compatibility checks, backups, and repeatable execution.

## 1.1.0

### Minor Changes

- 支持向目标项目按需接入 lint-staged 和 Husky，新增 --lint-staged、--husky 参数及交互选项。保留已有 prepare 脚本，安全处理已有配置、自定义 Git hooks 路径与原生钩子，支持 dry-run、跳过安装、延迟激活及幂等重复执行。

### Patch Changes

- add support lint-staged and husky

## 1.0.1

### Patch Changes

- 支持 Node.js >=20，按实际工具运行环境选择 ESLint 版本；项目 engines.node 范围较宽时提示兼容要求，不再直接跳过 ESLint。生成的 ESLint 和 Prettier 配置默认忽略测试目录及测试文件。
- 0dddd26: chore:更改配置

## 1.0.0

- 首次发布：安全引入 ESLint 和 Prettier，支持 JS/TS、Vue 3、React 及 npm/pnpm。
- 支持 dry-run、非交互安全默认值、冲突保留、备份恢复和幂等重复执行。
