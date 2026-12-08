// Launch legacy Node binaries from a supported development runtime (Node 22/24).
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
  realpath,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { smokeStyleRuntimes } from './smoke-styles.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'vlint-runtime-smoke-'));
const runtimes = process.argv.slice(2).map((path) => resolve(path));
const execute = (command, args, cwd, extra = {}) => {
  const { env: customEnv, ...rest } = extra;
  return execa(command, args, {
    cwd,
    timeout: 180000,
    ...rest,
    env: {
      npm_config_cache: resolve(repository, '.cache/npm-smoke'),
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      APPDATA: join(temporary, 'settings'),
      XDG_CONFIG_HOME: join(temporary, 'settings'),
      ...customEnv,
    },
  });
};
async function contents(root, prefix = '') {
  const result = {};
  for (const entry of await readdir(join(root, prefix), {
    withFileTypes: true,
  })) {
    if (entry.name === 'node_modules') continue;
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(result, await contents(root, name));
    else result[name] = (await readFile(join(root, name))).toString('base64');
  }
  return result;
}
try {
  const admin = join(temporary, 'package-host');
  await mkdir(admin);
  await writeFile(
    join(admin, 'package.json'),
    '{"name":"runtime-smoke","version":"1.0.0","private":true}',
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
    admin,
  );
  await execute(
    'npm',
    [
      'install',
      join(temporary, JSON.parse(packed.stdout)[0].filename),
      '--ignore-scripts',
    ],
    admin,
  );
  const cli = join(admin, 'node_modules/vlint-cli/dist/cli.js');
  for (const executable of runtimes.length ? runtimes : [process.execPath]) {
    await execute(executable, [cli, 'language', 'set', 'zh'], temporary);
    assert.match(
      (await execute(executable, [cli, '--help'], temporary)).stdout,
      /--stylelint/,
    );
    assert.match(
      (await execute(executable, [cli, 'recover', '--help'], temporary)).stdout,
      /恢复/,
    );
    await execute(executable, [cli, 'language', 'set', 'en'], temporary);
    assert.match(
      (await execute(executable, [cli, 'recover', '--cwd', admin], temporary))
        .stdout,
      /No interrupted transaction/,
    );
  }
  await smokeStyleRuntimes({
    cli,
    temporary,
    execute,
    contents,
    runtimes: runtimes.length ? runtimes : [process.execPath],
  });
  console.log('All packed runtime compatibility checks passed.');
} finally {
  const target = await realpath(temporary);
  assert.equal(resolve(dirname(target)), resolve(await realpath(tmpdir())));
  assert.ok(basename(target).startsWith('vlint-runtime-smoke-'));
  await rm(target, { recursive: true, force: true });
}
