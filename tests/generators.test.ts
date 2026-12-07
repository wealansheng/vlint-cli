import { describe, expect, it } from 'vitest';
import { generatePlan } from '@vlint/generators';
import type { PackageJson } from '@vlint/shared';
import { choices, snapshot } from './helpers.js';

describe('pure configuration generation', () => {
  it('produces identical plans for identical input', async () => {
    const data = await snapshot();
    const frozen = JSON.stringify(data);
    expect(generatePlan(data, choices(data))).toEqual(
      generatePlan(data, choices(data)),
    );
    expect(JSON.stringify(data)).toBe(frozen);
  });

  it('generates a complete modern toolchain with declared scripts and dependencies', async () => {
    const data = await snapshot();
    const plan = generatePlan(data, choices(data));
    expect(plan.files.map((file) => file.path)).toEqual([
      '.prettierrc.json',
      '.prettierignore',
      'eslint.config.mjs',
      'package.json',
    ]);
    const manifest = JSON.parse(
      plan.files.find((file) => file.path === 'package.json')!.after!,
    );
    expect(manifest.scripts).toEqual({
      format: 'prettier . --write',
      'format:check': 'prettier . --check',
      lint: 'eslint .',
      'lint:fix': 'eslint . --fix',
    });
    expect(manifest.devDependencies.eslint).toBe('10.16.0');
    expect(plan.install.required).toBe(true);
    expect(
      plan.files.find((file) => file.path === 'eslint.config.mjs')!.after,
    ).toContain('  prettier,\n];');
  });

  it('keeps unknown manifest data, existing ranges, indentation and line endings', async () => {
    const original =
      '\uFEFF{\r\n\t"name": "fixture",\r\n\t"custom": { "preserve": true },\r\n\t"scripts": { "build": "vite build" },\r\n\t"dependencies": { "prettier": "^3.0.0" }\r\n}\r\n';
    const data = await snapshot({}, { 'package.json': original });
    const result = generatePlan(
      data,
      choices(data, { tools: ['prettier'] }),
    ).files.find((file) => file.path === 'package.json')!.after!;
    expect(result).toContain('\t"custom": { "preserve": true }');
    expect(result).toContain('"build": "vite build"');
    expect(result).toContain('"prettier": "^3.0.0"');
    expect(result.replace(/\r\n/g, '')).not.toContain('\n');
    expect(result.startsWith('\uFEFF')).toBe(true);
    expect(
      JSON.parse(result.replace(/^\uFEFF/, '')).devDependencies,
    ).toBeUndefined();
  });

  it('skips an entire conflicted tool and its associated dependencies and scripts', async () => {
    const data = await snapshot({ scripts: { lint: 'custom-lint' } });
    const plan = generatePlan(data, choices(data));
    expect(plan.skipped.map((item) => item.tool)).toEqual(['eslint']);
    expect(plan.files.some((file) => file.path === 'eslint.config.mjs')).toBe(
      false,
    );
    expect(plan.dependencies.map((dep) => dep.name)).toEqual(['prettier']);
    expect(
      plan.manifestPatches.some((patch) => patch.path[1] === 'lint:fix'),
    ).toBe(false);
  });

  it('replaces a single alternative flat config only on explicit selection', async () => {
    const data = await snapshot(
      {},
      { 'eslint.config.cjs': 'module.exports = [];' },
    );
    const plan = generatePlan(
      data,
      choices(data, { conflicts: { eslint: 'replace' } }),
    );
    expect(
      plan.files.find((file) => file.path === 'eslint.config.cjs')?.after,
    ).toBeNull();
    expect(
      plan.files.find((file) => file.path === 'eslint.config.mjs')?.after,
    ).toContain('export default');
  });

  it('backs up an embedded Prettier replacement through a manifest patch', async () => {
    const data = await snapshot({ prettier: { semi: false } });
    const plan = generatePlan(
      data,
      choices(data, { conflicts: { prettier: 'replace' } }),
    );
    expect(
      JSON.parse(
        plan.files.find((file) => file.path === 'package.json')!.after!,
      ).prettier,
    ).toBeUndefined();
  });

  it.each<{ files: Record<string, string>; manifest: PackageJson }>([
    { files: { '.eslintrc.json': '{}' }, manifest: {} },
    {
      files: { 'eslint.config.js': '', 'eslint.config.mjs': '' },
      manifest: {},
    },
    { files: {}, manifest: { devDependencies: { eslint: '^8.0.0' } } },
    {
      files: {},
      manifest: {
        dependencies: { eslint: '^10.0.0' },
        devDependencies: { eslint: '^10.0.0' },
      },
    },
  ])(
    'never replaces legacy, ambiguous, or incompatible ESLint setups',
    async ({ files, manifest }) => {
      const data = await snapshot(manifest, files);
      const plan = generatePlan(
        data,
        choices(data, { conflicts: { eslint: 'replace' } }),
      );
      expect(plan.skipped.map((item) => item.tool)).toContain('eslint');
      expect(
        plan.conflicts.find((item) => item.tool === 'eslint')?.replaceable,
      ).toBe(false);
    },
  );

  it('does not introduce the Prettier bridge when Prettier is skipped', async () => {
    const data = await snapshot({}, { '.prettierrc.json': '{"semi":false}' });
    const plan = generatePlan(data, choices(data));
    expect(plan.skipped.map((item) => item.tool)).toEqual(['prettier']);
    expect(
      plan.files.find((file) => file.path === 'eslint.config.mjs')!.after,
    ).not.toContain('eslint-config-prettier');
  });

  it('selects the React-compatible ESLint major and rejects existing ESLint 10', async () => {
    const react = await snapshot({ dependencies: { react: '^19.0.0' } });
    expect(
      generatePlan(react, choices(react)).dependencies.find(
        (dep) => dep.name === 'eslint',
      )!.version,
    ).toBe('9.39.1');
    const incompatible = await snapshot({
      dependencies: { react: '^19.0.0' },
      devDependencies: { eslint: '^10.0.0' },
    });
    expect(
      generatePlan(incompatible, choices(incompatible)).skipped.map(
        (item) => item.tool,
      ),
    ).toContain('eslint');
  });

  it('preserves an existing supported ESLint 9 declaration', async () => {
    const data = await snapshot({ devDependencies: { eslint: '^9.39.1' } });
    const plan = generatePlan(data, choices(data));
    expect(
      plan.dependencies.find((dep) => dep.name === '@eslint/js')!.version,
    ).toBe('9.39.1');
    expect(
      plan.manifestPatches.some((patch) => patch.path[1] === 'eslint'),
    ).toBe(false);
  });

  it('rejects unsupported TypeScript and Vue versions rather than silently upgrading', async () => {
    const data = await snapshot({
      dependencies: { vue: '^2.7.0' },
      devDependencies: { typescript: '^7.0.0' },
    });
    const plan = generatePlan(data, choices(data));
    expect(plan.skipped[0]!.reasons.join()).toContain('Vue 3');
    expect(plan.skipped[0]!.reasons.join()).toContain('typescript');
  });

  it('does not install an ESLint version incompatible with declared Node runtimes', async () => {
    const data = await snapshot({ engines: { node: '^18.18.0' } });
    expect(
      generatePlan(data, choices(data)).skipped[0]!.reasons.join(),
    ).toContain('engines.node');
    const supported = await snapshot({ engines: { node: '^22.13.0 || >=24' } });
    expect(generatePlan(supported, choices(supported)).skipped).toEqual([]);
  });

  it('requires installation when adding a declaration even if an ancestor package resolves', async () => {
    const data = await snapshot();
    const initial = generatePlan(data, choices(data));
    for (const dependency of initial.dependencies)
      data.installed[dependency.name] = dependency.version;
    expect(generatePlan(data, choices(data)).install.required).toBe(true);
  });
});
