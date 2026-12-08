import * as fs from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { execa } from 'execa';
import type { ProjectSnapshot } from '@vlint/shared';

/** Read-only Git queries. Never initialize a repository or alter its configuration. */
export async function inspectGit(
  root: string,
): Promise<NonNullable<ProjectSnapshot['git']>> {
  const base = {
    isRoot: false,
    hooksPath: null,
    nativeHooks: [],
    bootstrapExists: false,
  };
  try {
    const git = (args: string[]) =>
      execa('git', args, {
        cwd: root,
        reject: false,
        env: { GIT_OPTIONAL_LOCKS: '0' },
        timeout: 5000,
      });
    const top = await git(['rev-parse', '--show-toplevel']);
    if (top.exitCode !== 0)
      return {
        ...base,
        issue:
          'Husky requires a Git repository. Run git init before enabling Husky.',
      };
    const gitRoot = await fs.realpath(top.stdout.trim());
    if (gitRoot !== root)
      return {
        ...base,
        issue:
          'Husky setup requires the project directory to be the Git repository root.',
      };
    const config = await git(['config', '--get', 'core.hooksPath']);
    if (config.exitCode !== 0 && config.exitCode !== 1)
      return { ...base, issue: 'Unable to inspect core.hooksPath safely.' };
    const hooksPath = config.exitCode === 0 ? config.stdout.trim() : null;
    if (
      hooksPath !== null &&
      resolve(root, hooksPath) !== join(root, '.husky', '_')
    ) {
      return {
        ...base,
        isRoot: true,
        hooksPath,
        issue: `Custom core.hooksPath is preserved: ${hooksPath}`,
      };
    }
    const hooks = await git(['rev-parse', '--git-path', 'hooks']);
    if (hooks.exitCode !== 0)
      return {
        ...base,
        isRoot: true,
        hooksPath,
        issue: 'Unable to inspect existing native Git hooks.',
      };
    const hooksDirectory = isAbsolute(hooks.stdout.trim())
      ? hooks.stdout.trim()
      : resolve(root, hooks.stdout.trim());
    const nativeHooks: string[] = [];
    if (hooksPath === null) {
      try {
        const entries = await fs.readdir(hooksDirectory, {
          withFileTypes: true,
        });
        nativeHooks.push(
          ...entries
            .filter(
              (entry) =>
                !entry.name.endsWith('.sample') &&
                (entry.isFile() || entry.isSymbolicLink()),
            )
            .map((entry) => entry.name),
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    let bootstrapExists = false;
    try {
      const directory = await fs.lstat(join(root, '.husky/_'));
      if (directory.isSymbolicLink())
        return {
          ...base,
          isRoot: true,
          hooksPath,
          issue: 'A symbolic link in the Husky bootstrap path is preserved.',
        };
      const entries = await fs.readdir(join(root, '.husky/_'), {
        withFileTypes: true,
      });
      if (entries.some((entry) => entry.isSymbolicLink()))
        return {
          ...base,
          isRoot: true,
          hooksPath,
          issue:
            'Symbolic links in the Husky bootstrap directory are preserved.',
        };
      bootstrapExists = (
        await fs.lstat(join(root, '.husky/_/pre-commit'))
      ).isFile();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return { isRoot: true, hooksPath, nativeHooks, bootstrapExists };
  } catch (error) {
    return {
      ...base,
      issue: `Unable to inspect Git for Husky: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
