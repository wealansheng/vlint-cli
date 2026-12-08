# vlint-cli

## 1.0.1

### Patch Changes

- 支持 Node.js >=20，按实际工具运行环境选择 ESLint 版本；项目 engines.node 范围较宽时提示兼容要求，不再直接跳过 ESLint。生成的 ESLint 和 Prettier 配置默认忽略测试目录及测试文件。
- 0dddd26: chore:更改配置

## 1.0.0

- 首次发布：安全引入 ESLint 和 Prettier，支持 JS/TS、Vue 3、React 及 npm/pnpm。
- 支持 dry-run、非交互安全默认值、冲突保留、备份恢复和幂等重复执行。
