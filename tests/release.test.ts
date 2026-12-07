import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { expect, it } from 'vitest';
import { project } from './helpers.js';

it('versions the public root package and leaves all implementation packages private and unchanged', async () => {
  const repository = fileURLToPath(new URL('../', import.meta.url));
  const manifest = JSON.parse(
    await readFile(join(repository, 'package.json'), 'utf8'),
  );
  const files: Record<string, string> = {
    'pnpm-workspace.yaml': await readFile(
      join(repository, 'pnpm-workspace.yaml'),
      'utf8',
    ),
    '.changeset/config.json': await readFile(
      join(repository, '.changeset/config.json'),
      'utf8',
    ),
    '.changeset/release-fixture.md':
      '---\n"vlint-cli": patch\n---\n\nVerify the CLI release.\n',
  };
  const internals = await readdir(join(repository, 'packages'));
  for (const name of internals) {
    const path = `packages/${name}/package.json`;
    files[path] = await readFile(join(repository, path), 'utf8');
  }
  const root = await project(manifest, files);
  const require = createRequire(import.meta.url);
  await execa(
    process.execPath,
    [require.resolve('@changesets/cli/bin.js'), 'version'],
    { cwd: root },
  );
  const updated = JSON.parse(
    await readFile(join(root, 'package.json'), 'utf8'),
  );
  const [major, minor, patch] = manifest.version.split('.').map(Number);
  expect(updated.version).toBe(`${major}.${minor}.${patch + 1}`);
  expect(await readFile(join(root, 'CHANGELOG.md'), 'utf8')).toContain(
    'Verify the CLI release.',
  );
  for (const name of internals) {
    const original = JSON.parse(files[`packages/${name}/package.json`]!);
    const internal = JSON.parse(
      await readFile(join(root, `packages/${name}/package.json`), 'utf8'),
    );
    expect(internal.private).toBe(true);
    expect(internal.version).toBe(original.version);
  }
});
