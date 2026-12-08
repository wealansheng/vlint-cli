# Changesets

本仓库只发布根包 `vlint-cli`；`@vlint/*` 均为私有实现包。

用户可感知的功能或修复完成后，执行 `pnpm changeset`，选择 `vlint-cli` 及对应的 major/minor/patch，填写说明并将生成的 changeset 随代码一起提交。内部包的修改如果影响 CLI，也记录到 `vlint-cli`。

发布准备时执行 `pnpm version-packages`，检查根 package.json 的版本、CHANGELOG.md 和 pnpm-lock.yaml，一起提交。发布使用根 package.json 中尚未发布的版本号，不重复上传已经发布的版本。

发布步骤与 npm 登录说明见根目录 README.md 的“发布到 npm”。
