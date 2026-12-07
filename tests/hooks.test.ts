import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { expect, it } from 'vitest';
import { project } from './helpers.js';

it('blocks lint errors and formats staged files through the actual pre-commit hook', async () => {
  const repository = fileURLToPath(new URL('../', import.meta.url));
  const files: Record<string, string> = {
    '.gitignore': 'node_modules/\n.husky/_/\n',
  };
  for (const path of [
    'eslint.config.mjs',
    'lint-staged.config.mjs',
    '.prettierrc.json',
    '.husky/pre-commit',
  ]) {
    files[path] = await readFile(join(repository, path), 'utf8');
  }
  const root = await project({}, files);
  await symlink(
    join(repository, 'node_modules'),
    join(root, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const git = (args: string[]) =>
    execa('git', args, {
      cwd: root,
      env: {
        HUSKY: '1',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      },
      reject: false,
    });
  expect((await git(['init'])).exitCode).toBe(0);
  expect((await git(['config', 'user.name', 'Hook fixture'])).exitCode).toBe(0);
  expect(
    (await git(['config', 'user.email', 'hook-fixture@example.invalid']))
      .exitCode,
  ).toBe(0);
  expect((await git(['config', 'core.autocrlf', 'false'])).exitCode).toBe(0);
  const husky = join(
    dirname(createRequire(import.meta.url).resolve('husky')),
    'bin.js',
  );
  await execa(process.execPath, [husky], { cwd: root, env: { HUSKY: '1' } });

  // Seed a commit without running hooks; subsequent commits use the real hook.
  await execa('git', ['add', 'package.json'], { cwd: root });
  await execa('git', ['commit', '-m', 'fixture baseline'], {
    cwd: root,
    env: {
      HUSKY: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    },
  });
  await mkdir(join(root, 'src files'));
  const source = 'src files/example.js';
  await writeFile(join(root, source), 'const unused = 1;\n');
  await writeFile(join(root, 'sample data.json'), '{"message":"hello"}\n');
  expect((await git(['add', source, 'sample data.json'])).exitCode).toBe(0);
  const blocked = await git(['commit', '-m', 'must fail lint']);
  expect(blocked.exitCode).not.toBe(0);
  expect(blocked.all ?? blocked.stdout + blocked.stderr).toContain(
    'no-unused-vars',
  );
  expect(blocked.stderr).not.toContain('MODULE_NOT_FOUND');
  expect((await git(['show', `:${source}`])).stdout).toContain(
    'const unused = 1;',
  );

  await writeFile(join(root, source), 'module.exports={message:"hello"}\n');
  expect((await git(['add', source])).exitCode).toBe(0);
  const committed = await git([
    'commit',
    '-m',
    'format and commit staged files',
  ]);
  expect(committed.exitCode, committed.stdout + committed.stderr).toBe(0);
  expect((await git(['show', `HEAD:${source}`])).stdout).toBe(
    "module.exports = { message: 'hello' };",
  );
  expect((await git(['show', 'HEAD:sample data.json'])).stdout).toBe(
    '{ "message": "hello" }',
  );
}, 60_000);
