import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectProject } from '@vlint/detect';
import { project, snapshot } from './helpers.js';

describe('project detection', () => {
  it('detects TypeScript and Vue without loading project code', async () => {
    const data = await snapshot(
      {
        dependencies: { vue: '^3.5.0' },
        devDependencies: { typescript: '^5.9.0' },
        packageManager: 'pnpm@10.0.0',
      },
      {
        'eslint.config.mjs': 'throw new Error("must not execute");',
      },
    );
    expect(data).toMatchObject({
      framework: 'vue',
      language: 'ts',
      runtime: 'browser',
      packageManager: 'pnpm',
    });
    expect(data.configs.eslint).toEqual(['eslint.config.mjs']);
  });

  it('uses npm when there are no package-manager signals', async () => {
    expect((await snapshot()).packageManager).toBe('npm');
  });

  it('detects conflicting lockfiles and unsupported package managers', async () => {
    const data = await snapshot(
      {},
      { 'package-lock.json': '{}', 'pnpm-lock.yaml': 'lockfileVersion: 9.0' },
    );
    expect(data.managerConflict).toBe(true);
    expect(data.packageManager).toBeNull();
    expect(
      (await snapshot({}, { 'bun.lockb': 'binary' })).unsupportedManager,
    ).toBe('bun');
    expect(
      (await snapshot({ packageManager: 'yarn@4.0.0' })).unsupportedManager,
    ).toBe('yarn');
  });

  it('detects a workspace from both its root and a nested package', async () => {
    const root = await project(
      { workspaces: ['packages/*'] },
      { 'packages/app/package.json': '{}' },
    );
    expect((await detectProject(root)).blockers.join()).toContain('Workspace');
    expect(
      (await detectProject(join(root, 'packages/app'))).blockers.join(),
    ).toContain('Workspace');
    const pnpm = await snapshot(
      {},
      { 'pnpm-workspace.yaml': 'packages:\n  - packages/*\n' },
    );
    expect(pnpm.blockers.join()).toContain('Workspace');
  });

  it('records inherited configuration rather than shadowing it', async () => {
    const root = await project(
      {},
      { '.prettierrc.json': '{}', 'child/package.json': '{}' },
    );
    expect(
      (await detectProject(join(root, 'child'))).inheritedConfigs.prettier,
    ).toEqual([join(root, '.prettierrc.json')]);
  });

  it('recognizes legacy and embedded configurations', async () => {
    const data = await snapshot(
      { eslintConfig: {}, prettier: { semi: false } },
      { '.eslintignore': 'build/', '.eslintrc.cjs': 'module.exports = {};' },
    );
    expect(data.legacyEslint).toContain('package.json#eslintConfig');
    expect(data.legacyEslint).toContain('.eslintignore');
    expect(data.configs.prettier).toEqual(['package.json#prettier']);
  });

  it('reports framework ambiguity and refuses unsupported framework presets', async () => {
    expect(
      (await snapshot({ dependencies: { react: '^19.0.0', vue: '^3.5.0' } }))
        .ambiguities,
    ).toHaveLength(1);
    expect(
      (await snapshot({ dependencies: { next: '^16.0.0' } })).blockers.join(),
    ).toContain('Next/Nuxt');
  });

  it('diagnoses invalid JSON and malformed field types', async () => {
    await expect(snapshot({}, { 'package.json': '{broken' })).rejects.toThrow(
      'Invalid package.json',
    );
    await expect(
      snapshot({}, { 'package.json': '{"scripts":[]}' }),
    ).rejects.toThrow('scripts');
    await expect(
      snapshot({}, { 'package.json': '{"devDependencies":{"eslint":42}}' }),
    ).rejects.toThrow('devDependencies');
    expect(
      (await snapshot({}, { 'pnpm-lock.yaml': ': [broken' })).blockers.join(),
    ).toContain('Invalid lockfile');
  });

  it('does not select a parent package when the target has no package.json', async () => {
    const root = await project();
    await fs.mkdir(join(root, 'empty'));
    await expect(detectProject(join(root, 'empty'))).rejects.toThrow(
      'No package.json',
    );
  });

  it('reads installed package metadata without executing package entry points', async () => {
    const data = await snapshot(
      {},
      {
        'node_modules/eslint/package.json':
          '{"name":"eslint","version":"10.16.0","main":"index.js"}',
        'node_modules/eslint/index.js': 'throw new Error("must not execute");',
      },
    );
    expect(data.installed.eslint).toBe('10.16.0');
  });

  it('supports pnpm 12 multi-document lockfiles', async () => {
    const data = await snapshot(
      { packageManager: 'pnpm@12.26.0' },
      {
        'pnpm-lock.yaml':
          "---\nlockfileVersion: '9.0'\nimporters: {}\n---\nlockfileVersion: '9.0'\nimporters: {}\n",
      },
    );
    expect(data.blockers).toEqual([]);
    expect(data.packageManager).toBe('pnpm');
  });

  it('ignores malformed or unsupported preset comments', async () => {
    const malformed = await snapshot(
      {},
      { 'eslint.config.mjs': '// vlint-preset: {broken' },
    );
    expect(malformed.previousChoices).toBeUndefined();
    const unknown = await snapshot(
      {},
      {
        'eslint.config.mjs':
          '// vlint-preset: {"schema":2,"framework":"next","language":"ts","runtime":"browser"}',
      },
    );
    expect(unknown.previousChoices).toBeUndefined();
  });
});
