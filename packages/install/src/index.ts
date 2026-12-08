import { execa } from 'execa';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import { satisfies } from 'semver';
import {
  inspectInstalledVersions,
  inspectInstalledMetadata,
} from '@vlint/utils';
import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { InstallRequest, InstallResult } from '@vlint/shared';

export type InstallRunner = (
  command: string,
  args: string[],
  options: { cwd: string; stdio: 'inherit' },
) => Promise<unknown>;

export async function installDependencies(
  request: InstallRequest,
  runner: InstallRunner = execa,
  inspect: typeof inspectInstalledVersions = inspectInstalledVersions,
  locale: Locale = 'en',
  observeProcess?: (pid: number | null) => Promise<void>,
): Promise<InstallResult> {
  const t = createTranslator(locale);
  const execute: InstallRunner = async (command, args, options) => {
    const child = runner(command, args, options) as Promise<unknown> & {
      pid?: number;
      kill?: (signal: string) => unknown;
    };
    if (!observeProcess || !child.pid) return child;
    try {
      await observeProcess(child.pid);
    } catch (error) {
      child.kill?.('SIGTERM');
      await child.catch(() => {});
      throw error;
    }
    try {
      return await child;
    } finally {
      await observeProcess(null);
    }
  };
  if (
    (!request.required || !request.requirements.length) &&
    !request.setupHusky
  )
    return { status: 'skipped' };
  try {
    // execa handles Windows command shims; user-provided shell strings are never evaluated.
    if (request.required) {
      await execute(request.command, request.args, {
        cwd: request.cwd,
        stdio: 'inherit',
      });
    }
    const versions = await inspect(
      request.cwd,
      request.requirements.map((dependency) => dependency.name),
    );
    const invalid = request.requirements.filter((dependency) => {
      const version = versions[dependency.name];
      return (
        !version ||
        (dependency.node &&
          !satisfies(process.versions.node, dependency.node)) ||
        !satisfies(version, dependency.supported) ||
        !satisfies(version, dependency.declared ?? dependency.version)
      );
    });
    if (
      request.requirements.some(
        (item) =>
          ['stylelint', 'postcss', 'sass', 'less'].includes(item.tool) ||
          item.name === 'stylelint',
      )
    ) {
      const metadata = await inspectInstalledMetadata(
        request.cwd,
        request.requirements.map((item) => item.name),
      );
      const peerNames = [
        ...new Set(
          Object.values(metadata).flatMap((item) =>
            Object.keys(item.peers ?? {}),
          ),
        ),
      ];
      const peers = await inspectInstalledVersions(request.cwd, peerNames);
      for (const dependency of request.requirements) {
        const item = metadata[dependency.name];
        if (!item) continue;
        if (
          (item.node && !satisfies(process.versions.node, item.node)) ||
          Object.entries(item.peers ?? {}).some(
            ([name, range]) =>
              !item.optionalPeers?.includes(name) &&
              (!peers[name] || !satisfies(peers[name]!, range)),
          )
        ) {
          if (!invalid.includes(dependency)) invalid.push(dependency);
        }
      }
    }
    if (invalid.length)
      return {
        status: 'failed',
        error: t('install.invalidDependencies', {
          names: invalid.map((item) => item.name).join(', '),
        }),
        ...(request.setupHusky ? { setup: 'pending' as const } : {}),
      };
    const status = request.required ? 'installed' : 'skipped';
    if (request.setupHusky) {
      if (
        process.env.HUSKY === '0' ||
        process.env.NODE_ENV === 'production' ||
        ['true', '1'].includes(process.env.CI ?? '')
      )
        return { status, setup: 'pending' };
      await execute(process.execPath, ['.husky/install.mjs'], {
        cwd: request.cwd,
        stdio: 'inherit',
      });
      const hooks = await execa('git', ['config', '--get', 'core.hooksPath'], {
        cwd: request.cwd,
      });
      if (
        resolve(request.cwd, hooks.stdout.trim()) !==
          resolve(request.cwd, '.husky/_') ||
        !(await lstat(join(request.cwd, '.husky/_/pre-commit'))).isFile()
      ) {
        return {
          status: 'failed',
          setup: 'pending',
          error: t('install.hookNotActivated'),
        };
      }
      return { status, setup: 'activated' };
    }
    return { status };
  } catch (error) {
    return {
      status: 'failed',
      ...(request.setupHusky ? { setup: 'pending' as const } : {}),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
