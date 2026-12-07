import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { run } from '@vlint/core';
import { installDependencies } from '@vlint/install';
import { detectProject } from '@vlint/detect';
import { generatePlan } from '@vlint/generators';
import { applyPlan } from '@vlint/writers';
import { resolveChoices } from '@vlint/prompts';
import type { PromptAdapter } from '@vlint/prompts';
import { CancelledError } from '@vlint/shared';
import { choices, options, project, snapshot, tree } from './helpers.js';

describe('CLI orchestration', () => {
  it('dry-run leaves every byte unchanged and never invokes writer or installer', async () => {
    const root = await project();
    const before = await tree(root);
    const write = vi.fn();
    const install = vi.fn();
    const result = await run(options(root, { dryRun: true, install: true }), {
      write,
      install,
      log: vi.fn(),
    });
    expect(result.exitCode).toBe(0);
    expect(write).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(await tree(root)).toEqual(before);
  });

  it('--no-install saves configuration and prints a usable pending-install command', async () => {
    const root = await project({ packageManager: 'pnpm@10.0.0' });
    const install = vi.fn();
    const log = vi.fn();
    const result = await run(options(root), { install, log });
    expect(result.exitCode).toBe(0);
    expect(install).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join('\n')).toContain('pnpm install');
    expect(
      JSON.parse(await fs.readFile(join(root, 'package.json'), 'utf8'))
        .devDependencies.eslint,
    ).toBe('10.16.0');
  });

  it('keeps committed files when installation fails and allows a later install retry', async () => {
    const root = await project();
    const log = vi.fn();
    const first = await run(options(root, { install: true }), {
      install: vi
        .fn()
        .mockResolvedValue({ status: 'failed', error: 'offline' }),
      log,
    });
    expect(first.exitCode).toBe(1);
    expect(log.mock.calls.flat().join('\n')).toContain('pending installation');
    const install = vi.fn().mockResolvedValue({ status: 'installed' });
    const second = await run(options(root, { install: true }), {
      install,
      log: vi.fn(),
    });
    expect(second.plan.files).toEqual([]);
    expect(second.plan.install.required).toBe(true);
    expect(install).toHaveBeenCalledOnce();
  });

  it('--yes preserves user configurations and exits with a partial-result code', async () => {
    const root = await project(
      {},
      { 'eslint.config.mjs': 'export default [/* user */];' },
    );
    const result = await run(options(root), { log: vi.fn() });
    expect(result.exitCode).toBe(2);
    expect(result.plan.activeTools).toEqual(['prettier']);
    expect(
      await fs.readFile(join(root, 'eslint.config.mjs'), 'utf8'),
    ).toContain('/* user */');
    const manifest = JSON.parse(
      await fs.readFile(join(root, 'package.json'), 'utf8'),
    );
    expect(manifest.devDependencies.eslint).toBeUndefined();
  });

  it('requires --yes in non-interactive terminals before any project work', async () => {
    const detect = vi.fn();
    await expect(
      run(options('unused', { yes: false }), {
        isInteractive: () => false,
        detect,
      }),
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(detect).not.toHaveBeenCalled();
  });

  it('cancels after preview without invoking the writer', async () => {
    const root = await project();
    const write = vi.fn();
    await expect(
      run(options(root, { yes: false }), {
        isInteractive: () => true,
        choose: async (snapshot) => choices(snapshot),
        confirm: async () => {
          throw new CancelledError();
        },
        write,
        log: vi.fn(),
      }),
    ).rejects.toMatchObject({ exitCode: 130 });
    expect(write).not.toHaveBeenCalled();
  });

  it('reuses previous runtime choices without overwriting a customized configuration', async () => {
    const root = await project();
    const initial = await detectProject(root);
    await applyPlan(
      generatePlan(initial, choices(initial, { runtime: 'browser' })),
    );
    const repeated = await run(options(root), { log: vi.fn() });
    expect(repeated.plan.files).toEqual([]);
    expect(repeated.plan.skipped).toEqual([]);
    await fs.appendFile(join(root, 'eslint.config.mjs'), '\n// user edit\n');
    const edited = await run(options(root), { log: vi.fn() });
    expect(edited.exitCode).toBe(2);
    expect(
      await fs.readFile(join(root, 'eslint.config.mjs'), 'utf8'),
    ).toContain('// user edit');
  });
});

describe('choices and cancellation', () => {
  const unusedUi: PromptAdapter = {
    select: vi.fn(),
    multiselect: vi.fn(),
    confirm: vi.fn(),
  };

  it('does not prompt for safe --yes defaults', async () => {
    const data = await snapshot();
    expect(
      (await resolveChoices(data, options(data.root), unusedUi)).tools,
    ).toEqual(['eslint', 'prettier']);
    expect(unusedUi.select).not.toHaveBeenCalled();
  });

  it('requires explicit manager selection for conflicting npm/pnpm signals', async () => {
    const data = await snapshot(
      {},
      { 'package-lock.json': '{}', 'pnpm-lock.yaml': '{}' },
    );
    await expect(
      resolveChoices(data, options(data.root), unusedUi),
    ).rejects.toThrow('--package-manager');
    expect(
      (
        await resolveChoices(
          data,
          options(data.root, { packageManager: 'pnpm' }),
          unusedUi,
        )
      ).packageManager,
    ).toBe('pnpm');
  });

  it('cannot override unsupported package managers or workspace blockers', async () => {
    const yarn = await snapshot({ packageManager: 'yarn@4.0.0' });
    await expect(
      resolveChoices(yarn, options(yarn.root, { packageManager: 'npm' })),
    ).rejects.toThrow('Unsupported package manager');
    const workspace = await snapshot({ workspaces: [] });
    await expect(
      resolveChoices(workspace, options(workspace.root)),
    ).rejects.toThrow('Workspace');
  });

  it('requires an interactive framework decision when both Vue and React are detected', async () => {
    const data = await snapshot({
      dependencies: { react: '^19', vue: '^3.5' },
    });
    await expect(resolveChoices(data, options(data.root))).rejects.toThrow(
      'Both Vue and React',
    );
  });

  it('handles Clack cancellation symbols before any generation or write', async () => {
    const data = await snapshot();
    const ui: PromptAdapter = {
      ...unusedUi,
      multiselect: async () => Symbol('cancel'),
    };
    await expect(
      resolveChoices(data, options(data.root, { yes: false }), ui),
    ).rejects.toMatchObject({ exitCode: 130 });
  });
});

describe('installation adapter', () => {
  it('uses a command and argument array with the exact project cwd', async () => {
    const data = await snapshot({ packageManager: 'pnpm@10.0.0' });
    const plan = generatePlan(data, choices(data));
    const runner = vi.fn().mockResolvedValue({});
    const inspect = vi
      .fn()
      .mockResolvedValue(
        Object.fromEntries(
          plan.dependencies.map((dependency) => [
            dependency.name,
            dependency.version,
          ]),
        ),
      );
    expect(await installDependencies(plan.install, runner, inspect)).toEqual({
      status: 'installed',
    });
    expect(runner).toHaveBeenCalledWith('pnpm', ['install'], {
      cwd: data.root,
      stdio: 'inherit',
    });
  });

  it('reports failure if the package manager exits successfully but omits dev dependencies', async () => {
    const data = await snapshot();
    const plan = generatePlan(data, choices(data));
    const result = await installDependencies(
      plan.install,
      vi.fn().mockResolvedValue({}),
      vi.fn().mockResolvedValue({}),
    );
    expect(result.status).toBe('failed');
    expect(result.error).toContain('omit-dev');
  });

  it('does not invoke the package manager when installed dependencies already satisfy the plan', async () => {
    const root = await project();
    const data = await detectProject(root);
    const initial = generatePlan(data, choices(data));
    await applyPlan(initial);
    for (const dependency of initial.dependencies) {
      const directory = join(root, 'node_modules', dependency.name);
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(
        join(directory, 'package.json'),
        JSON.stringify({
          name: dependency.name,
          version: dependency.version,
          main: 'index.js',
        }),
      );
      await fs.writeFile(
        join(directory, 'index.js'),
        'throw new Error("do not execute");',
      );
    }
    const installed = await detectProject(root);
    const plan = generatePlan(installed, choices(installed));
    expect(plan.install.required).toBe(false);
    const runner = vi.fn();
    expect(await installDependencies(plan.install, runner)).toEqual({
      status: 'skipped',
    });
    expect(runner).not.toHaveBeenCalled();
  });
});
