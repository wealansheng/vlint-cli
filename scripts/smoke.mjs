// Networked integration check: exercise the packed CLI in isolated, real projects.
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { smokeUi } from './smoke-ui.mjs';
import { smokeStyles } from './smoke-styles.mjs';
import { smokeStaged } from './smoke-staged.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'vlint smoke '));
const cache = resolve(repository, '.cache/npm-smoke');
const execute = (command, args, cwd, extra = {}) => {
  const { env: extraEnv, ...extraOptions } = extra;
  return execa(command, args, {
    cwd,
    env: {
      npm_config_cache: cache,
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      CI: 'true',
      APPDATA: join(temporary, 'user-settings'),
      XDG_CONFIG_HOME: join(temporary, 'user-settings'),
      ...extraEnv,
    },
    timeout: 180_000,
    ...extraOptions,
  });
};
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

async function contents(directory, prefix = '') {
  const result = {};
  for (const entry of await readdir(join(directory, prefix), {
    withFileTypes: true,
  })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.name === 'node_modules') continue;
    if (entry.isDirectory())
      Object.assign(result, await contents(directory, path));
    else
      result[path] = (await readFile(join(directory, path))).toString('base64');
  }
  return result;
}

try {
  await execute(
    process.execPath,
    ['node_modules/turbo/bin/turbo', 'run', 'build:cli'],
    repository,
  );
  await writeFile(
    join(temporary, 'package.json'),
    json({ name: 'smoke-host', version: '1.0.0', private: true }),
  );
  const packed = await execute(
    'npm',
    [
      'pack',
      repository,
      '--ignore-scripts',
      '--json',
      '--pack-destination',
      temporary,
    ],
    temporary,
  );
  const archive = JSON.parse(packed.stdout)[0];
  const paths = archive.files.map((file) => file.path);
  for (const expected of [
    'dist/cli.js',
    'package.json',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
  ]) {
    assert.ok(paths.includes(expected), `Missing published file: ${expected}`);
  }
  assert.ok(
    paths.every((path) =>
      /^(dist\/|package\.json$|README\.md$|LICENSE$|CHANGELOG\.md$)/.test(path),
    ),
    'Unexpected development files in tarball',
  );
  const tarball = join(temporary, archive.filename);
  await execute('npm', ['install', tarball], temporary);
  const cli = join(temporary, 'node_modules/vlint-cli/dist/cli.js');
  assert.match(
    (await execute(process.execPath, [cli, '--help'], temporary)).stdout,
    /--dry-run/,
  );
  const manifest = JSON.parse(
    await readFile(join(repository, 'package.json'), 'utf8'),
  );
  assert.equal(
    (
      await execute(process.execPath, [cli, '--version'], temporary)
    ).stdout.trim(),
    manifest.version,
  );

  const cases = [
    {
      name: 'node-cjs',
      source: 'module.exports = { message: process.version };\n',
      extension: 'js',
    },
    {
      name: 'node-esm',
      type: 'module',
      source: 'export const message = process.version;\n',
      extension: 'js',
    },
    {
      name: 'node-ts-cjs',
      ts: true,
      source: 'export const message: string = process.version;\n',
      extension: 'ts',
    },
    {
      name: 'node-ts-esm',
      type: 'module',
      ts: true,
      source: 'export const message: string = process.version;\n',
      extension: 'ts',
    },
    {
      name: 'vue-js',
      dependencies: { vue: '3.5.24' },
      source:
        '<script setup>\nconst message = "Hello";\n</script>\n\n<template>\n  <p>{{ message }}</p>\n</template>\n',
      extension: 'vue',
    },
    {
      name: 'vue-ts',
      ts: true,
      dependencies: { vue: '3.5.24' },
      source:
        '<script setup lang="ts">\nconst message: string = "Hello";\n</script>\n\n<template>\n  <p>{{ message }}</p>\n</template>\n',
      extension: 'vue',
    },
    {
      name: 'react-js',
      dependencies: { react: '19.2.0' },
      source: 'export default function App() {\n  return <p>Hello</p>;\n}\n',
      extension: 'jsx',
    },
    {
      name: 'react-ts',
      ts: true,
      dependencies: { react: '19.2.0' },
      source:
        'export default function App() {\n  const message: string = "Hello";\n  return <p>{message}</p>;\n}\n',
      extension: 'tsx',
    },
  ];
  for (const fixture of cases) {
    const root = join(temporary, fixture.name);
    await mkdir(root);
    await writeFile(
      join(root, 'package.json'),
      json({
        name: fixture.name,
        version: '1.0.0',
        private: true,
        ...(fixture.type ? { type: fixture.type } : {}),
        ...(fixture.dependencies ? { dependencies: fixture.dependencies } : {}),
        ...(fixture.ts ? { devDependencies: { typescript: '5.9.3' } } : {}),
      }),
    );
    const source = `App.${fixture.extension}`;
    await writeFile(join(root, source), fixture.source);
    const before = await contents(root);
    await execute(
      process.execPath,
      [cli, '--cwd', root, '--yes', '--dry-run'],
      temporary,
    );
    assert.deepEqual(
      await contents(root),
      before,
      `${fixture.name}: dry-run changed files`,
    );
    await execute(process.execPath, [cli, '--cwd', root, '--yes'], temporary);
    await execute(
      process.execPath,
      [
        join(root, 'node_modules/eslint/bin/eslint.js'),
        source,
        'eslint.config.mjs',
      ],
      root,
    );
    await execute(
      process.execPath,
      [join(root, 'node_modules/prettier/bin/prettier.cjs'), '--check', source],
      root,
    );
    const installed = await contents(root);
    const repeated = await execute(
      process.execPath,
      [cli, '--cwd', root, '--yes'],
      temporary,
    );
    assert.match(repeated.stdout, /0 file\(s\) changed; installation skipped/);
    assert.deepEqual(
      await contents(root),
      installed,
      `${fixture.name}: repeat changed files`,
    );
    if (fixture.ts)
      assert.equal((await readdir(root)).includes('tsconfig.json'), false);
    console.log(`PASS packed CLI: ${fixture.name}`);
  }

  // pnpm is tested separately with the same packed artifact and real metadata detection.
  const pnpmRoot = join(temporary, 'pnpm-project');
  await mkdir(pnpmRoot);
  await writeFile(
    join(pnpmRoot, 'package.json'),
    json({
      name: 'pnpm-fixture',
      version: '1.0.0',
      private: true,
      devDependencies: { prettier: manifest.devDependencies.prettier },
    }),
  );
  await writeFile(
    join(pnpmRoot, '.npmrc'),
    `store-dir=${resolve(repository, '.cache/smoke-pnpm-store').replaceAll('\\', '/')}\n`,
  );
  await writeFile(
    join(pnpmRoot, 'App.js'),
    'module.exports = process.version;\n',
  );
  await execute(
    'pnpm',
    [
      'with',
      'current',
      'install',
      '--store-dir',
      resolve(repository, '.cache/smoke-pnpm-store'),
    ],
    pnpmRoot,
  );
  const initialLock = await readFile(join(pnpmRoot, 'pnpm-lock.yaml'), 'utf8');
  await execute(process.execPath, [cli, '--cwd', pnpmRoot, '--yes'], temporary);
  assert.notEqual(
    await readFile(join(pnpmRoot, 'pnpm-lock.yaml'), 'utf8'),
    initialLock,
    'CI installation must update the existing lockfile after adding dependencies',
  );
  await execute(
    'pnpm',
    ['install', '--frozen-lockfile', '--ignore-scripts'],
    pnpmRoot,
  );
  await execute(
    process.execPath,
    [join(pnpmRoot, 'node_modules/eslint/bin/eslint.js'), 'App.js'],
    pnpmRoot,
  );
  const pnpmBefore = await contents(pnpmRoot);
  const pnpmRepeated = await execute(
    process.execPath,
    [cli, '--cwd', pnpmRoot, '--yes'],
    temporary,
  );
  assert.match(pnpmRepeated.stdout, /installation skipped/);
  assert.deepEqual(await contents(pnpmRoot), pnpmBefore);
  console.log(
    'PASS packed CLI: pnpm in CI, lockfile update, frozen validation and repeat',
  );

  // Exercise scaffolding rather than this repository's own development hook.
  const hookEnv = {
    CI: 'false',
    HUSKY: '1',
    NODE_ENV: '',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    npm_config_cache: cache,
  };
  const hookGit = (args, extra = {}) =>
    execute('git', args, pnpmRoot, { env: hookEnv, ...extra });
  await writeFile(join(pnpmRoot, '.gitignore'), 'node_modules/\n.vlint/\n');
  await hookGit(['init']);
  await hookGit(['config', 'user.name', 'Scaffold smoke']);
  await hookGit(['config', 'user.email', 'scaffold-smoke@example.invalid']);
  await hookGit(['config', 'core.autocrlf', 'false']);
  await execute(
    process.execPath,
    [cli, '--cwd', pnpmRoot, '--yes', '--husky'],
    temporary,
    { env: hookEnv },
  );
  assert.equal(
    (await hookGit(['config', '--get', 'core.hooksPath'])).stdout,
    '.husky/_',
  );
  const hooked = await contents(pnpmRoot);
  const repeatHooks = await execute(
    process.execPath,
    [cli, '--cwd', pnpmRoot, '--yes', '--husky'],
    temporary,
    { env: hookEnv },
  );
  assert.match(repeatHooks.stdout, /0 file\(s\) changed; installation skipped/);
  assert.deepEqual(await contents(pnpmRoot), hooked);
  await hookGit(['add', '.']);
  await hookGit(['commit', '-m', 'scaffold baseline'], {
    env: { ...hookEnv, HUSKY: '0' },
  });
  await mkdir(join(pnpmRoot, 'src files'));
  await mkdir(join(pnpmRoot, 'test'));
  await writeFile(join(pnpmRoot, 'src files/staged.js'), 'const unused = 1;\n');
  await writeFile(
    join(pnpmRoot, 'test/ignored.spec.js'),
    'intentionally invalid syntax !!!\n',
  );
  await hookGit(['add', 'src files/staged.js', 'test/ignored.spec.js']);
  const rejected = await hookGit(['commit', '-m', 'reject lint errors'], {
    reject: false,
  });
  assert.notEqual(rejected.exitCode, 0);
  assert.match(rejected.stdout + rejected.stderr, /no-unused-vars/);
  await writeFile(
    join(pnpmRoot, 'src files/staged.js'),
    'module.exports={message:"hello"}\n',
  );
  await hookGit(['add', 'src files/staged.js']);
  await hookGit(['commit', '-m', 'commit formatted application code']);
  assert.equal(
    (await hookGit(['show', 'HEAD:src files/staged.js'])).stdout,
    'module.exports = { message: "hello" };',
  );
  assert.equal(
    (await hookGit(['show', 'HEAD:test/ignored.spec.js'])).stdout,
    'intentionally invalid syntax !!!',
  );
  console.log(
    'PASS packed CLI: generated lint-staged/Husky installation, repeat, commit and test-file ignores',
  );
  await smokeUi({ cli, temporary, execute, contents });
  await smokeStyles({ cli, temporary, execute, contents });
  await smokeStaged({ cli, temporary, execute });
  console.log('All packed CLI smoke checks passed.');
} catch (error) {
  console.error(error);
  console.error(`Smoke fixture retained for inspection: ${temporary}`);
  process.exitCode = 1;
} finally {
  if (!process.exitCode) await rm(temporary, { recursive: true, force: true });
}
