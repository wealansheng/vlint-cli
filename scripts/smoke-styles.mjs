import assert from 'node:assert/strict';
import {
  mkdir,
  readFile,
  readdir,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { satisfies } from 'semver';

export const STYLE_FIXTURES = {
  'plain.css': '.sample {\n  color: #123;\n}\n',
  'sample.scss': '$color: #123;\n\n.sample {\n  color: $color;\n}\n',
  'sample.sass': '$color: #123\n\n.sample\n  color: $color\n',
  'sample.less': '@color: #123;\n\n.sample {\n  color: @color;\n}\n',
  'Mixed.vue':
    '<template><div class="sample" /></template>\n<style>\n.sample {\n  color: #123;\n}\n</style>\n<style data-example=">"\n lang=scss>\n$color: #123;\n\n.scss-sample {\n  color: $color;\n}\n</style>\n<style lang="less">\n@color: #123;\n\n.less-sample {\n  color: @color;\n}\n</style>\n<style lang=sass>\n$color: #123\n\n.sass-sample\n  color: $color\n</style>\n',
};

async function populate(root, files) {
  for (const [path, source] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), source);
  }
}

export async function smokeStyleRuntimes({
  cli,
  temporary,
  execute,
  contents,
  runtimes = [process.execPath],
}) {
  for (const executable of runtimes) {
    const node = (await execute(executable, ['--version'], temporary)).stdout
      .trim()
      .slice(1);
    const major = satisfies(node, '^22.22.2 || ^24.15.0 || >=26')
      ? 18
      : satisfies(node, '>=20.19')
        ? 17
        : 16;
    const root = join(temporary, `standalone styles Node ${node}`);
    await populate(root, {
      'package.json': JSON.stringify({
        name: `stylelint-node-${node.replaceAll('.', '-')}`,
        version: '1.0.0',
        private: true,
        type: 'module',
      }),
      ...STYLE_FIXTURES,
    });
    const before = await contents(root);
    await execute(
      executable,
      [cli, '--cwd', root, '--yes', '--stylelint', '--dry-run'],
      temporary,
      { reject: false },
    );
    assert.deepEqual(await contents(root), before);
    const saved = await execute(
      executable,
      [cli, '--cwd', root, '--yes', '--stylelint', '--no-install'],
      temporary,
      { reject: false },
    );
    assert.ok(
      saved.exitCode === 0 || (node === '20.0.0' && saved.exitCode === 2),
      saved.stdout + saved.stderr,
    );
    const manifest = JSON.parse(
      await readFile(join(root, 'package.json'), 'utf8'),
    );
    assert.equal(
      Number(manifest.devDependencies.stylelint.split('.')[0]),
      major,
    );
    assert.equal(manifest.devDependencies['sass-loader'], undefined);
    assert.equal(manifest.devDependencies['less-loader'], undefined);
    assert.equal(manifest.devDependencies['style-loader'], undefined);
    await assert.rejects(readFile(join(root, 'postcss.config.mjs')), {
      code: 'ENOENT',
    });
    await execute('npm', ['install', '--ignore-scripts'], root);
    const stylelint = join(root, 'node_modules/stylelint/bin/stylelint.mjs');
    await execute(
      executable,
      [
        stylelint,
        '**/*.{css,scss,sass,less,vue}',
        '--allow-empty-input',
        '--max-warnings=0',
      ],
      root,
    );
    await writeFile(
      join(root, 'invalid.css'),
      '.invalid {\n  color: #12zz;\n}\n',
    );
    const invalid = await execute(
      executable,
      [stylelint, 'invalid.css'],
      root,
      { reject: false },
    );
    assert.notEqual(invalid.exitCode, 0);
    assert.match(
      invalid.stdout + invalid.stderr,
      /color-no-invalid-hex|declaration-property-value-no-unknown/,
    );
    await unlink(join(root, 'invalid.css'));
    const after = await contents(root);
    const repeated = await execute(
      executable,
      [cli, '--cwd', root, '--yes', '--stylelint'],
      temporary,
      { reject: false },
    );
    assert.ok(
      repeated.exitCode === 0 || (node === '20.0.0' && repeated.exitCode === 2),
      repeated.stdout + repeated.stderr,
    );
    assert.match(repeated.stdout, /0 file\(s\) changed; installation skipped/);
    assert.deepEqual(await contents(root), after);
    console.log(
      `PASS packed CLI: Stylelint ${major}, Node ${node}, all style syntaxes, mixed Vue blocks, invalid CSS and repeat`,
    );
    const isolated = join(temporary, `Vue-only unquoted styles Node ${node}`);
    const component =
      '<!-- <style lang=stylus>fake block</style> -->\n<script setup>const example = "<style lang=stylus>fake block</style>";</script>\n<template><div class="sample" /></template>\n<style data-example=">"\n lang=less>\n@color: #123;\n\n.sample {\n  color: @color;\n}\n</style>\n';
    await populate(isolated, {
      'package.json':
        '{"name":"vue-only-unquoted","version":"1.0.0","private":true,"type":"module"}\n',
      'Only.vue': component,
    });
    await symlink(
      join(root, 'node_modules'),
      join(isolated, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const isolatedPlan = await execute(
      executable,
      [cli, '--cwd', isolated, '--yes', '--stylelint', '--no-install'],
      temporary,
      { reject: false },
    );
    assert.ok(
      isolatedPlan.exitCode === 0 ||
        (node === '20.0.0' && isolatedPlan.exitCode === 2),
      isolatedPlan.stdout + isolatedPlan.stderr,
    );
    const isolatedManifest = JSON.parse(
      await readFile(join(isolated, 'package.json'), 'utf8'),
    );
    assert.ok(isolatedManifest.devDependencies['postcss-less']);
    assert.ok(isolatedManifest.devDependencies['postcss-html']);
    await execute(
      executable,
      [stylelint, 'Only.vue', '--max-warnings=0'],
      isolated,
    );
    assert.equal(await readFile(join(isolated, 'Only.vue'), 'utf8'), component);
    console.log(
      `PASS packed CLI: Node ${node}, Vue-only unquoted Less, fake-tag isolation and real Stylelint`,
    );
  }
}

export async function smokeStyles(options) {
  await smokeStyleRuntimes(options);
  const { cli, temporary, execute, contents } = options;
  for (const [framework, manager] of [
    ['vue', 'npm'],
    ['react', 'pnpm'],
  ]) {
    const root = join(temporary, `Vite style pipeline ${framework} ${manager}`);
    const vue = framework === 'vue';
    const extension = vue ? 'js' : 'jsx';
    const manifest = {
      name: `vite-styles-${framework}-${manager}`,
      version: '1.0.0',
      private: true,
      type: 'module',
      packageManager: manager === 'pnpm' ? 'pnpm@12.26.0' : 'npm@11.21.1',
      browserslist: ['ie 11'],
      scripts: { build: 'vite build' },
      dependencies: vue
        ? { vue: '3.5.24' }
        : { react: '19.2.0', 'react-dom': '19.2.0' },
      devDependencies: {
        vite: '7.2.2',
        ...(vue
          ? { '@vitejs/plugin-vue': '6.0.2' }
          : { '@vitejs/plugin-react': '5.1.0' }),
      },
    };
    await populate(root, {
      'package.json': JSON.stringify(manifest, null, 2) + '\n',
      'index.html': `<div id="app"></div><script type="module" src="/src/main.${extension}"></script>\n`,
      'vite.config.mjs': `import { defineConfig } from 'vite';\nimport framework from '${vue ? '@vitejs/plugin-vue' : '@vitejs/plugin-react'}';\nexport default defineConfig({ plugins: [framework()], build: { cssMinify: false } });\n`,
      [`src/main.${extension}`]:
        (vue
          ? "import { createApp } from 'vue';\nimport App from './App.vue';\n"
          : "import { createRoot } from 'react-dom/client';\n") +
        "import './sample.scss';\nimport './sample.sass';\nimport './sample.less';\nimport './plain.css';\n" +
        (vue
          ? "createApp(App).mount('#app');\n"
          : 'createRoot(document.getElementById(\'app\')).render(<div className="p-4 text-red-500">Style smoke</div>);\n'),
      'src/plain.css': '.prefixed {\n  user-select: none;\n}\n',
      'src/sample.scss':
        '$color: #123;\n\n.scss-compiled {\n  color: $color;\n}\n',
      'src/sample.sass': '$color: #234\n\n.sass-compiled\n  color: $color\n',
      'src/sample.less':
        '@color: #345;\n\n.less-compiled {\n  color: @color;\n}\n',
      ...(vue
        ? {
            'src/App.vue':
              '<template><div class="p-4 text-red-500">Style smoke</div></template>\n<style scoped lang="scss">\n$color: #123;\n\n.vue-compiled {\n  color: $color;\n}\n</style>\n',
          }
        : {}),
    });
    const original = await contents(root);
    const flags = [
      '--yes',
      '--stylelint',
      '--postcss',
      '--sass',
      '--less',
      '--tailwind',
    ];
    await execute(
      process.execPath,
      [cli, '--cwd', root, ...flags, '--no-install'],
      temporary,
    );
    if (manager === 'pnpm') {
      const policy = join(root, 'pnpm-workspace.yaml');
      await writeFile(policy, 'allowBuilds:\n  esbuild: false\n', {
        flag: 'wx',
      });
      try {
        await execute('pnpm', ['install', '--ignore-scripts'], root);
      } finally {
        await unlink(policy);
      }
    }
    await execute(process.execPath, [cli, '--cwd', root, ...flags], temporary);
    await execute(
      process.execPath,
      [join(root, 'node_modules/vite/bin/vite.js'), 'build'],
      root,
    );
    const assets = await readdir(join(root, 'dist/assets'));
    const css = (
      await Promise.all(
        assets
          .filter((path) => path.endsWith('.css'))
          .map((path) => readFile(join(root, 'dist/assets', path), 'utf8')),
      )
    ).join('\n');
    assert.match(css, /scss-compiled/);
    assert.match(css, /sass-compiled/);
    assert.match(css, /less-compiled/);
    assert.match(css, /-ms-user-select/);
    assert.match(css, /\.p-4/);
    await execute(
      process.execPath,
      [
        join(root, 'node_modules/stylelint/bin/stylelint.mjs'),
        '**/*.{css,scss,sass,less,vue}',
        '--allow-empty-input',
        '--max-warnings=0',
      ],
      root,
    );
    assert.deepEqual(
      JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
        .browserslist,
      ['ie 11'],
    );
    for (const path of [
      'src/plain.css',
      'src/sample.scss',
      'src/sample.sass',
      'src/sample.less',
    ])
      assert.equal((await contents(root))[path], original[path]);
    const after = await contents(root);
    const repeated = await execute(
      process.execPath,
      [cli, '--cwd', root, ...flags],
      temporary,
    );
    assert.match(repeated.stdout, /0 file\(s\) changed; installation skipped/);
    assert.deepEqual(await contents(root), after);
    console.log(
      `PASS packed CLI: ${framework}/${manager}, Sass + Less + PostCSS + Tailwind build, prefixes, Stylelint and repeat`,
    );
  }
  const root = join(temporary, 'Stylelint staged files with spaces');
  await populate(root, {
    'package.json':
      '{"name":"style-staged-smoke","version":"1.0.0","private":true,"type":"module"}\n',
    '.gitignore': 'node_modules/\n.vlint/\n.husky/_/\n',
    'styles with spaces/input.css': STYLE_FIXTURES['plain.css'],
  });
  const hookEnv = {
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    CI: 'false',
    NODE_ENV: '',
    HUSKY: '1',
  };
  const git = (args, extra = {}) =>
    execute('git', args, root, { ...extra, env: { ...hookEnv, ...extra.env } });
  await git(['init']);
  await git(['config', 'user.name', 'Style scaffold smoke']);
  await git(['config', 'user.email', 'style-smoke@example.invalid']);
  await git(['config', 'core.autocrlf', 'false']);
  await execute(
    process.execPath,
    [cli, '--cwd', root, '--yes', '--stylelint', '--husky'],
    temporary,
    { env: hookEnv },
  );
  await writeFile(
    join(root, 'stylelint.config.mjs'),
    "// Custom project style checks, preserved by vlint.\nexport default {extends:['stylelint-config-standard'],rules:{'block-no-empty':true}};\n",
  );
  const beforeReuse = await contents(root);
  const reused = await execute(
    process.execPath,
    [cli, '--cwd', root, '--yes', '--husky'],
    temporary,
    { env: hookEnv },
  );
  assert.match(reused.stdout, /0 file\(s\) changed; installation skipped/);
  assert.deepEqual(await contents(root), beforeReuse);
  const staged = await readFile(join(root, 'lint-staged.config.mjs'), 'utf8');
  const rules = JSON.parse(
    staged.slice(staged.indexOf('{'), staged.lastIndexOf('}') + 1),
  );
  assert.deepEqual(rules['*.css'], [
    'node scripts/vlint-staged.mjs stylelint',
    'node scripts/vlint-staged.mjs prettier',
  ]);
  await git(['add', '.']);
  await git(['commit', '-m', 'style baseline'], { env: { HUSKY: '0' } });
  await writeFile(
    join(root, 'styles with spaces/input.css'),
    '.sample {\n  color: #12zz;\n}\n',
  );
  await git(['add', 'styles with spaces/input.css']);
  const rejected = await git(['commit', '-m', 'reject invalid styles'], {
    reject: false,
  });
  assert.notEqual(rejected.exitCode, 0);
  assert.match(
    rejected.stdout + rejected.stderr,
    /color-no-invalid-hex|declaration-property-value-no-unknown/,
  );
  await mkdir(join(root, 'test'));
  await writeFile(join(root, 'test/ignored.css'), 'invalid syntax !!!');
  await writeFile(
    join(root, 'styles with spaces/input.css'),
    '.sample{color:#AABBCC}',
  );
  await git(['add', 'styles with spaces/input.css', 'test/ignored.css']);
  await git(['commit', '-m', 'commit fixed and formatted styles']);
  const fixed = (await git(['show', 'HEAD:styles with spaces/input.css']))
    .stdout;
  assert.match(fixed, /#abc/i);
  assert.match(fixed, /\.sample \{\n {2}color:/);
  assert.equal(
    (await git(['show', 'HEAD:test/ignored.css'])).stdout,
    'invalid syntax !!!',
  );
  console.log(
    'PASS packed CLI: compatible custom Stylelint reuse, pre-commit blocking, sequential fixes/Prettier, spaced paths and test-style ignores',
  );
}
