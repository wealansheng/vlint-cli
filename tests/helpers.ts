import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { detectProject } from '@vlint/detect';
import type {
  CliOptions,
  PackageJson,
  ProjectSnapshot,
  ResolvedChoices,
} from '@vlint/shared';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await fs.rm(root, { recursive: true, force: true });
});

export async function project(
  manifest: PackageJson = {},
  files: Record<string, string> = {},
): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), 'vlint project '));
  roots.push(root);
  await fs.writeFile(
    join(root, 'package.json'),
    JSON.stringify(
      { name: 'fixture', version: '1.0.0', ...manifest },
      null,
      2,
    ) + '\n',
  );
  for (const [path, content] of Object.entries(files)) {
    await fs.mkdir(join(root, path, '..'), { recursive: true });
    await fs.writeFile(join(root, path), content);
  }
  return fs.realpath(root);
}

export function choices(
  snapshot: ProjectSnapshot,
  overrides: Partial<ResolvedChoices> = {},
): ResolvedChoices {
  return {
    tools: ['eslint', 'prettier'],
    framework: snapshot.framework,
    language: snapshot.language,
    runtime: snapshot.runtime,
    packageManager: snapshot.packageManager ?? 'npm',
    conflicts: {},
    ...overrides,
  };
}

export function options(
  root: string,
  overrides: Partial<CliOptions> = {},
): CliOptions {
  return { cwd: root, dryRun: false, yes: true, install: false, ...overrides };
}

export async function snapshot(
  manifest: PackageJson = {},
  files: Record<string, string> = {},
): Promise<ProjectSnapshot> {
  return detectProject(await project(manifest, files));
}

export async function tree(
  root: string,
  prefix = '',
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of await fs.readdir(join(root, prefix), {
    withFileTypes: true,
  })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(result, await tree(root, path));
    else
      result[path] = (await fs.readFile(join(root, path))).toString('base64');
  }
  return result;
}
