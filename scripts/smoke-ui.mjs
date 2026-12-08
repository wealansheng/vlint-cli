import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Exercise the packed CLI against real Vue/React applications and installed build tools. */
export async function smokeUi({ cli, temporary, execute, contents }) {
  const cases = [
    {
      framework: 'vue',
      ts: false,
      element: true,
      tailwind: false,
      manager: 'npm',
    },
    {
      framework: 'vue',
      ts: true,
      element: true,
      tailwind: true,
      manager: 'npm',
    },
    {
      framework: 'vue',
      ts: false,
      element: false,
      tailwind: true,
      manager: 'pnpm',
    },
    {
      framework: 'react',
      ts: false,
      element: false,
      tailwind: true,
      manager: 'npm',
    },
    {
      framework: 'react',
      ts: true,
      element: false,
      tailwind: true,
      manager: 'pnpm',
    },
    {
      framework: 'vue',
      ts: true,
      element: true,
      tailwind: true,
      manager: 'pnpm',
    },
  ];
  for (const fixture of cases) {
    const name = `ui-${fixture.framework}-${fixture.ts ? 'ts' : 'js'}-${fixture.element ? 'element' : ''}-${fixture.tailwind ? 'tailwind' : ''}-${fixture.manager}`;
    const root = join(temporary, `project ${name}`);
    const vue = fixture.framework === 'vue';
    const extension = vue
      ? fixture.ts
        ? 'ts'
        : 'js'
      : fixture.ts
        ? 'tsx'
        : 'jsx';
    const configPath = fixture.ts ? 'vite.config.ts' : 'vite.config.mjs';
    const files = {
      'package.json':
        JSON.stringify(
          {
            name,
            version: '1.0.0',
            private: true,
            type: 'module',
            packageManager:
              fixture.manager === 'pnpm' ? 'pnpm@12.26.0' : 'npm@11.21.1',
            scripts: { build: 'vite build' },
            dependencies: vue
              ? { vue: '3.5.24' }
              : { react: '19.2.0', 'react-dom': '19.2.0' },
            devDependencies: {
              vite: '7.2.2',
              ...(vue
                ? { '@vitejs/plugin-vue': '6.0.2' }
                : { '@vitejs/plugin-react': '5.1.0' }),
              ...(fixture.ts ? { typescript: '5.9.3' } : {}),
            },
          },
          null,
          2,
        ) + '\n',
      'index.html': `<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="app"></div><script type="module" src="/src/main.${extension}"></script></body></html>\n`,
      [configPath]: `// Preserve this Vite comment and the existing configuration.\nimport { defineConfig as config } from 'vite';\nimport framework from '${vue ? '@vitejs/plugin-vue' : '@vitejs/plugin-react'}';\nexport default config({ plugins: [framework(),], server: { port: 5317 } });\n`,
      [`src/main.${extension}`]: vue
        ? "import { createApp } from 'vue';\nimport App from './App.vue';\nimport './style.css';\ncreateApp(App).mount('#app');\n"
        : "import { createRoot } from 'react-dom/client';\nimport './style.css';\ncreateRoot(document.getElementById('app')).render(<div className=\"p-4 text-red-500\">Tailwind smoke</div>);\n",
      'src/style.css':
        '/* Existing styles must stay byte-identical. */\nbody { color: purple; }\n',
      ...(vue
        ? {
            'src/App.vue': fixture.element
              ? `<script setup${fixture.ts ? ' lang="ts"' : ''}>\nfunction notify() { ElMessage('UI smoke'); }\n</script>\n<template><el-button class="p-4 text-red-500" @click="notify">UI smoke</el-button></template>\n`
              : '<template><div class="p-4 text-red-500">Tailwind smoke</div></template>\n',
          }
        : {}),
      ...(fixture.ts
        ? {
            'tsconfig.json':
              '{"compilerOptions":{"target":"ES2022","module":"ESNext","moduleResolution":"Bundler","strict":true,"skipLibCheck":true,"jsx":"react-jsx","types":["vite/client"]},"include":["src/**/*"]}\n',
          }
        : {}),
    };
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }
    const flags = [
      '--yes',
      ...(fixture.element ? ['--element-plus'] : []),
      ...(fixture.tailwind ? ['--tailwind'] : []),
    ];
    const before = await contents(root);
    const preview = await execute(
      process.execPath,
      [cli, '--cwd', root, ...flags, '--dry-run'],
      temporary,
    );
    assert.match(preview.stdout, /Dry run:/);
    assert.deepEqual(await contents(root), before);
    await execute(
      process.execPath,
      [cli, '--cwd', root, ...flags, '--no-install'],
      temporary,
    );
    assert.equal(
      await readFile(join(root, 'src/style.css'), 'utf8'),
      files['src/style.css'],
    );
    if (vue)
      assert.equal(
        await readFile(join(root, 'src/App.vue'), 'utf8'),
        files['src/App.vue'],
      );
    const editedConfig = await readFile(join(root, configPath), 'utf8');
    assert.ok(editedConfig.includes('// Preserve this Vite comment'));
    assert.ok(editedConfig.includes('server: { port: 5317 }'));
    const manifest = JSON.parse(
      await readFile(join(root, 'package.json'), 'utf8'),
    );
    if (fixture.element) {
      assert.equal(manifest.dependencies['element-plus'], '2.14.9');
      assert.equal(manifest.devDependencies['unplugin-auto-import'], '21.1.0');
      assert.equal(
        manifest.devDependencies['unplugin-vue-components'],
        '32.1.0',
      );
    }
    if (fixture.tailwind) {
      assert.equal(manifest.devDependencies.tailwindcss, '4.3.5');
      const css = await readFile(join(root, 'src/vlint-tailwind.css'), 'utf8');
      assert.match(css, /tailwindcss\/utilities\.css/);
      assert.doesNotMatch(css, /preflight/);
    }
    if (fixture.manager === 'pnpm') {
      // pnpm 12 requires an explicit build-script decision even with --ignore-scripts.
      // This fixture-only policy denies esbuild scripts and is removed before CLI detection.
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
    if (fixture.tailwind) {
      assert.match(css, /\.p-4/);
      assert.match(css, /\.text-red-500/);
      if (!fixture.element)
        assert.doesNotMatch(css, /box-sizing\s*:\s*border-box/);
    }
    if (fixture.element) {
      assert.match(css, /\.el-button/);
      assert.match(css, /\.el-message/);
      await execute(
        process.execPath,
        [
          join(root, 'node_modules/eslint/bin/eslint.js'),
          'src',
          '--max-warnings=0',
        ],
        root,
      );
      if (fixture.ts) {
        assert.match(
          await readFile(
            join(root, 'src/vlint-element-plus-auto-imports.d.ts'),
            'utf8',
          ),
          /ElMessage/,
        );
        assert.match(
          await readFile(
            join(root, 'src/vlint-element-plus-components.d.ts'),
            'utf8',
          ),
          /ElButton/,
        );
      }
    }
    const after = await contents(root);
    const repeated = await execute(
      process.execPath,
      [cli, '--cwd', root, ...flags],
      temporary,
    );
    assert.match(repeated.stdout, /0 file\(s\) changed; installation skipped/);
    assert.deepEqual(await contents(root), after);
    console.log(
      `PASS packed CLI: ${name}, Vite build, CSS, repeat and original-source preservation`,
    );
  }
}
