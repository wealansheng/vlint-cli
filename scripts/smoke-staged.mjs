import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Reuse the installed Vue fixture to reproduce custom browser globals and force-staged backups. */
export async function smokeStaged({ cli, temporary, execute }) {
  const root = join(temporary, 'vue-js');
  const config =
    "import js from '@eslint/js';\nimport vue from 'eslint-plugin-vue';\nimport globals from 'globals';\nexport default [{ignores:['**/node_modules/**']},js.configs.recommended,...vue.configs['flat/recommended'],{files:['**/*.{js,vue}'],languageOptions:{globals:globals.browser}}];\n";
  await writeFile(join(root, 'eslint.config.mjs'), config);
  await writeFile(join(root, '.gitignore'), 'node_modules/\n');
  const env = {
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0',
    CI: 'false',
    NODE_ENV: '',
    HUSKY: '1',
  };
  const git = (args, extra = {}) =>
    execute('git', args, root, { ...extra, env: { ...env, ...extra.env } });
  await git(['init']);
  await git(['config', 'user.name', 'Browser hook smoke']);
  await git(['config', 'user.email', 'browser-hook@example.invalid']);
  await git(['config', 'core.autocrlf', 'false']);
  const setup = await execute(
    process.execPath,
    [cli, '--cwd', root, '--yes', '--husky'],
    temporary,
    { env, reject: false },
  );
  assert.equal(setup.exitCode, 2, setup.stdout + setup.stderr); // Existing custom ESLint is kept.
  assert.equal(await readFile(join(root, 'eslint.config.mjs'), 'utf8'), config);
  assert.equal(
    await readFile(join(root, '.gitignore'), 'utf8'),
    'node_modules/\n.vlint/\n',
  );
  await git(['check-ignore', '--quiet', '.vlint/transaction.lock']);
  await execute(
    process.execPath,
    [
      join(root, 'node_modules/eslint/bin/eslint.js'),
      '.husky/install.mjs',
      'scripts/vlint-staged.mjs',
      '--max-warnings=0',
    ],
    root,
  );
  await git(['add', '.']);
  assert.equal((await git(['ls-files', '--', '.vlint'])).stdout, '');
  await git(['commit', '-m', 'custom browser project baseline'], {
    env: { HUSKY: '0' },
  });
  const ignored = {
    '.vlint/backups/legacy/.husky/install.mjs':
      'console.error("old backup");\n',
    '.superpowers/brainstorm/prototype.html': '<div   class="demo">hello</div>',
    '.zcode/plans/draft.md': '-   draft\n',
    'tests/ignored.spec.js': 'intentionally invalid syntax !!!\n',
  };
  for (const [path, content] of Object.entries(ignored)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  await mkdir(join(root, 'src files'));
  await writeFile(join(root, 'src files/browser.js'), 'const unused = 1;\n');
  for (const path of ['.husky/install.mjs', 'scripts/vlint-staged.mjs'])
    await writeFile(
      join(root, path),
      (await readFile(join(root, path), 'utf8')) +
        '\n// Staged helper verification.\n',
    );
  await git([
    'add',
    '--force',
    '--',
    ...Object.keys(ignored),
    'src files/browser.js',
    '.husky/install.mjs',
    'scripts/vlint-staged.mjs',
  ]);
  const blocked = await git(
    ['commit', '-m', 'reject real application lint errors'],
    { reject: false },
  );
  assert.notEqual(blocked.exitCode, 0);
  assert.match(blocked.stdout + blocked.stderr, /no-unused-vars/);
  assert.ok(
    !(blocked.stdout + blocked.stderr).includes("'console' is not defined"),
  );
  await writeFile(
    join(root, 'src files/browser.js'),
    'document.title="ready"\n',
  );
  await git(['add', '--', 'src files/browser.js']);
  await git(['commit', '-m', 'commit browser source and Node helpers']);
  assert.equal(
    (await git(['show', 'HEAD:src files/browser.js'])).stdout,
    'document.title = "ready";',
  );
  for (const [path, content] of Object.entries(ignored))
    assert.equal(
      (await git(['show', `HEAD:${path}`])).stdout,
      content.trimEnd(),
    );
  console.log(
    'PASS packed CLI: custom browser ESLint, Node helpers, force-staged backups/agent artifacts, real error blocking and commit',
  );
}
