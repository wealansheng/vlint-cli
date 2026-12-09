import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import {
  HUSKY_INSTALL,
  STAGED_RUNNER,
  withInternalIgnore,
} from '../packages/generators/src/hook-templates.ts';
import { IGNORED_DIRECTORIES } from '../packages/shared/src/index.ts';
import { beginTransaction } from '../packages/writers/src/index.ts';
import { applyPlan } from '../packages/writers/src/index.ts';
import { detectProject } from '../packages/detect/src/index.ts';
import { generatePlan } from '../packages/generators/src/index.ts';

export async function checkStagedBoundaries({ check, fixture }) {
  await check(
    'hook Git ignore merging preserves bytes, respects later negations and detects concurrent edits',
    async () => {
      for (const before of [
        null,
        'node_modules/',
        '# Project policy\r\nnode_modules/\r\n',
        '.vlint/\nnode_modules/\n',
        '.vlint/\n!.vlint/\n',
      ]) {
        const after = withInternalIgnore(before);
        assert.ok(after.startsWith(before ?? ''));
        assert.equal(withInternalIgnore(after), after);
        if (before?.includes('\r\n'))
          assert.ok(!after.replaceAll('\r\n', '').includes('\n'));
      }
      const root = await fixture(
        'hook-ignore-race',
        {},
        { '.gitignore': 'node_modules/\n' },
      );
      const data = await detectProject(root);
      const plan = generatePlan(data, {
        tools: ['prettier', 'lint-staged'],
        uiFrameworks: [],
        framework: data.framework,
        language: data.language,
        runtime: data.runtime,
        packageManager: 'npm',
        conflicts: {},
      });
      assert.equal(
        plan.files.find((file) => file.path === '.gitignore')?.after,
        'node_modules/\n.vlint/\n',
      );
      await fs.writeFile(join(root, '.gitignore'), '# Concurrent edit\n');
      await assert.rejects(applyPlan(plan), /changed since detection/);
      assert.equal(
        await fs.readFile(join(root, '.gitignore'), 'utf8'),
        '# Concurrent edit\n',
      );
    },
  );
  await check(
    'generated helpers lint under browser-only custom ESLint without weakening application rules',
    async () => {
      const root = await fixture(
        'browser-eslint-helpers',
        {},
        {
          'eslint.config.mjs':
            "import js from '@eslint/js';\nimport globals from 'globals';\nexport default [js.configs.recommended,{files:['**/*.js'],languageOptions:{globals:globals.browser}}];\n",
          '.husky/install.mjs': HUSKY_INSTALL,
          'scripts/vlint-staged.mjs': STAGED_RUNNER,
          'src/app.js': 'document.title = "ready";\n',
        },
      );
      await fs.symlink(
        fileURLToPath(new URL('../node_modules', import.meta.url)),
        join(root, 'node_modules'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const eslint = fileURLToPath(
        new URL('../node_modules/eslint/bin/eslint.js', import.meta.url),
      );
      await execa(
        process.execPath,
        [
          eslint,
          '.husky/install.mjs',
          'scripts/vlint-staged.mjs',
          'src/app.js',
          '--max-warnings=0',
        ],
        { cwd: root },
      );
      await fs.writeFile(
        join(root, '.husky/install.mjs'),
        HUSKY_INSTALL.replace("import console from 'node:console';\n", ''),
      );
      const old = await execa(
        process.execPath,
        [eslint, '.husky/install.mjs'],
        { cwd: root, reject: false },
      );
      assert.notEqual(old.exitCode, 0);
      assert.match(old.stdout + old.stderr, /'console' is not defined/);
      await fs.writeFile(join(root, 'src/app.js'), 'process.exit(0);\n');
      const application = await execa(
        process.execPath,
        [eslint, 'src/app.js'],
        { cwd: root, reject: false },
      );
      assert.notEqual(application.exitCode, 0);
      assert.match(
        application.stdout + application.stderr,
        /'process' is not defined/,
      );
    },
  );
  await check(
    'all staged tools exclude backups, agent artifacts, tests and outside paths before spawning',
    async () => {
      const root = await fixture(
        'staged-filter',
        {},
        {
          'scripts/vlint-staged.mjs': STAGED_RUNNER,
          'src files/good.js': 'export const value = 1;\n',
        },
      );
      for (const tool of ['eslint', 'prettier', 'stylelint']) {
        const folder = join(root, 'node_modules', tool);
        await fs.mkdir(folder, { recursive: true });
        await fs.writeFile(
          join(folder, 'package.json'),
          JSON.stringify({
            name: tool,
            version: '1.0.0',
            type: 'module',
            bin: { [tool]: 'bin.mjs' },
          }),
        );
        await fs.writeFile(
          join(folder, 'bin.mjs'),
          `import {writeFileSync} from 'node:fs';\nwriteFileSync(${JSON.stringify(`trace-${tool}.json`)},JSON.stringify(process.argv.slice(2)));\n`,
        );
        const ignored = [
          ...IGNORED_DIRECTORIES.map((directory) =>
            join(root, directory, 'nested', 'ignored.js'),
          ),
          join(root, 'tests', 'invalid.spec.js'),
          join(root, 'src', 'ignored.test.js'),
          join(root, '..', 'outside.js'),
        ];
        if (process.platform === 'win32')
          ignored.push(join(root, '.VLINT', 'backups', 'old.mjs'));
        const good = join(root, 'src files/good.js');
        await execa(
          process.execPath,
          ['scripts/vlint-staged.mjs', tool, ...ignored, good],
          { cwd: root },
        );
        const trace = join(root, `trace-${tool}.json`);
        const args = JSON.parse(await fs.readFile(trace, 'utf8'));
        assert.equal(args.at(-1), good);
        assert.ok(ignored.every((path) => !args.includes(path)));
        await fs.unlink(trace);
        await execa(
          process.execPath,
          ['scripts/vlint-staged.mjs', tool, ...ignored],
          { cwd: root },
        );
        await assert.rejects(fs.stat(trace), { code: 'ENOENT' });
      }
    },
  );
  await check(
    'transaction data is locally git-ignored without touching the root ignore file',
    async () => {
      const root = await fixture(
        'transaction-ignore',
        {},
        { '.gitignore': '# Keep project policy\nnode_modules/\n' },
      );
      const before = await fs.readFile(join(root, '.gitignore'), 'utf8');
      const env = {
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        GIT_OPTIONAL_LOCKS: '0',
      };
      await execa('git', ['init'], { cwd: root, env });
      const lease = await beginTransaction(root);
      try {
        assert.equal(
          await fs.readFile(join(root, '.vlint/.gitignore'), 'utf8'),
          '*\n',
        );
        await execa(
          'git',
          ['check-ignore', '--quiet', '.vlint/transaction.lock'],
          { cwd: root, env },
        );
        const status = await execa(
          'git',
          ['status', '--porcelain', '--untracked-files=all'],
          { cwd: root, env },
        );
        assert.ok(!status.stdout.includes('.vlint/'));
      } finally {
        await lease.release();
      }
      assert.equal(await fs.readFile(join(root, '.gitignore'), 'utf8'), before);
      await fs.writeFile(
        join(root, '.vlint/.gitignore'),
        '# Custom internal policy\nbackups/\n',
      );
      const again = await beginTransaction(root);
      await again.release();
      assert.equal(
        await fs.readFile(join(root, '.vlint/.gitignore'), 'utf8'),
        '# Custom internal policy\nbackups/\n',
      );
    },
  );
  await check(
    'unsafe internal ignore paths are preserved and leave no live transaction lock',
    async () => {
      const root = await fixture('unsafe-internal-ignore');
      const outside = await fixture('outside-internal-ignore');
      await fs.mkdir(join(root, '.vlint'));
      await fs.symlink(
        outside,
        join(root, '.vlint/.gitignore'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const before = await fs.readFile(join(outside, 'package.json'), 'utf8');
      await assert.rejects(beginTransaction(root), /symbolic link/);
      await assert.rejects(fs.stat(join(root, '.vlint/transaction.lock')), {
        code: 'ENOENT',
      });
      assert.equal(
        await fs.readFile(join(outside, 'package.json'), 'utf8'),
        before,
      );
    },
  );
}
