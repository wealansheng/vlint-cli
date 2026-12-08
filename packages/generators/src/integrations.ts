import { minVersion, satisfies, validRange } from 'semver';
import { resolve } from 'node:path';
import type {
  ChangePlan,
  DependencyRequirement,
  ProjectSnapshot,
  ResolvedChoices,
} from '@vlint/shared';
import { accepted, declarations } from './compatibility.js';
import { ESLINT_NODE_RANGES, requirement } from './catalog.js';
import {
  HUSKY_COMMAND,
  HUSKY_INSTALL,
  STAGED_COMMAND,
  STAGED_RUNNER,
  stagedConfig,
} from './hook-templates.js';

interface Integration {
  tool: 'lint-staged' | 'husky';
  files: Record<string, string>;
  scripts: Record<string, string>;
  dependencies: DependencyRequirement[];
  reasons: string[];
  replaceable: boolean;
  mergedFiles?: string[];
}

function applyIntegration(
  plan: ChangePlan,
  snapshot: ProjectSnapshot,
  choices: ResolvedChoices,
  group: Integration,
): boolean {
  const { tool, reasons } = group;
  for (const dependency of group.dependencies) {
    const existing = declarations(snapshot, dependency.name);
    if (
      existing.some((item) => !accepted(item.value, dependency.supported)) ||
      existing.length > 1 ||
      existing.some((item) => item.section === 'optionalDependencies')
    ) {
      reasons.push(
        `Incompatible or ambiguous dependency ${dependency.name}; supported ${dependency.supported}. Existing declarations are preserved.`,
      );
      group.replaceable = false;
    }
  }
  if (tool === 'lint-staged' && snapshot.inheritedConfigs[tool].length) {
    reasons.push(
      `Inherited lint-staged configuration is preserved: ${snapshot.inheritedConfigs[tool].join(', ')}`,
    );
    group.replaceable = false;
  }
  if (tool === 'lint-staged' && snapshot.configs[tool].length > 1) {
    reasons.push('Multiple lint-staged configuration sources are preserved.');
    group.replaceable = false;
  }
  for (const path of snapshot.configs[tool]) {
    if (!(path in group.files))
      reasons.push(`Existing configuration differs: ${path}`);
  }
  for (const [path, content] of Object.entries(group.files)) {
    const before = snapshot.files[path]?.content;
    if (
      before !== null &&
      before !== undefined &&
      before !== content &&
      !group.mergedFiles?.includes(path)
    )
      reasons.push(`Existing configuration differs: ${path}`);
  }
  for (const [name, value] of Object.entries(group.scripts)) {
    const before = snapshot.manifest.scripts?.[name];
    if (name !== 'prepare' && before !== undefined && before !== value)
      reasons.push(`Existing script differs: ${name}`);
  }
  if (reasons.length) {
    plan.conflicts.push({ tool, reasons, replaceable: group.replaceable });
    if (!group.replaceable || choices.conflicts[tool] !== 'replace') {
      plan.skipped.push({ tool, reasons });
      return false;
    }
  }
  plan.activeTools.push(tool);
  const append = (path: string, after: string | null) => {
    const before = snapshot.files[path]?.content ?? null;
    if (before !== after)
      plan.files.push({
        path,
        before,
        after,
        expectedHash: snapshot.files[path]?.hash ?? null,
        tools: [tool],
      });
  };
  for (const path of snapshot.configs[tool]) {
    if (path === 'package.json#lint-staged')
      plan.manifestPatches.push({
        path: ['lint-staged'],
        value: undefined,
        tool,
      });
    else if (!(path in group.files)) append(path, null);
  }
  for (const [path, content] of Object.entries(group.files))
    append(path, content);
  for (const [name, value] of Object.entries(group.scripts)) {
    if (snapshot.manifest.scripts?.[name] !== value)
      plan.manifestPatches.push({ path: ['scripts', name], value, tool });
  }
  for (const dependency of group.dependencies) {
    plan.dependencies.push(dependency);
    const existing = declarations(snapshot, dependency.name);
    if (!existing.length) {
      plan.manifestPatches.push({
        path: ['devDependencies', dependency.name],
        value: dependency.version,
        tool,
      });
      plan.install.required = true;
    }
    const installed = snapshot.installed[dependency.name];
    if (
      !installed ||
      !satisfies(installed, dependency.supported) ||
      existing.some((item) => !satisfies(installed, item.value))
    )
      plan.install.required = true;
  }
  return true;
}

/** Add integration groups to a newly created plan, without side effects outside that plan. */
export function addIntegrations(
  plan: ChangePlan,
  snapshot: ProjectSnapshot,
  choices: ResolvedChoices,
): void {
  const wantsHusky = choices.tools.includes('husky');
  if (!wantsHusky && !choices.tools.includes('lint-staged')) return;
  const eslintDeclarations = declarations(snapshot, 'eslint');
  const eslintRange = eslintDeclarations[0]?.value;
  const existingMajor =
    eslintRange && validRange(eslintRange)
      ? minVersion(eslintRange)?.major
      : undefined;
  const existingEslint =
    (existingMajor === 9 || existingMajor === 10) &&
    accepted(eslintDeclarations[0]!.value, '>=9.7.0 <11') &&
    snapshot.configs.eslint.length === 1 &&
    satisfies(snapshot.nodeVersion, ESLINT_NODE_RANGES[existingMajor]);
  const eslint = plan.activeTools.includes('eslint') || existingEslint;
  const prettier =
    plan.activeTools.includes('prettier') ||
    (snapshot.configs.prettier.length > 0 &&
      declarations(snapshot, 'prettier').some((item) =>
        accepted(item.value, '>=3 <4'),
      ));
  const stagedDeclaration = declarations(snapshot, 'lint-staged')[0]?.value;
  const stagedMajor =
    stagedDeclaration && validRange(stagedDeclaration)
      ? minVersion(stagedDeclaration)?.major
      : undefined;
  const use15 =
    stagedMajor === 15 ||
    (!stagedDeclaration && !satisfies(snapshot.nodeVersion, '>=20.17.0'));
  const stagedReasons: string[] = [];
  if (!eslint && !prettier)
    stagedReasons.push(
      'lint-staged requires a successfully configured or existing compatible ESLint/Prettier tool.',
    );
  if (!use15 && !satisfies(snapshot.nodeVersion, '>=20.17.0'))
    stagedReasons.push(
      'lint-staged 16 requires Node.js >=20.17.0. Existing dependencies are preserved.',
    );
  const staged = applyIntegration(plan, snapshot, choices, {
    tool: 'lint-staged',
    files: {
      'lint-staged.config.mjs': stagedConfig(eslint, prettier),
      'scripts/vlint-staged.mjs': STAGED_RUNNER,
    },
    scripts: { 'lint:staged': STAGED_COMMAND },
    dependencies: [
      requirement(
        'lint-staged',
        use15 ? 'lintStaged15' : 'lintStaged16',
        'lint-staged',
      ),
    ],
    reasons: stagedReasons,
    replaceable: !stagedReasons.length,
  });
  if (!wantsHusky) return;
  const reasons: string[] = [];
  if (snapshot.configs.husky.some((path) => !path.startsWith('.husky/')))
    reasons.push(
      'Legacy Husky configuration is preserved; automatic migration is not supported.',
    );
  if (!staged)
    reasons.push(
      'Husky setup was skipped because lint-staged could not be configured safely.',
    );
  if (!snapshot.git?.isRoot || snapshot.git.issue)
    reasons.push(
      snapshot.git?.issue ??
        'Husky requires a Git repository at the project root.',
    );
  if (snapshot.git?.nativeHooks.length)
    reasons.push(
      `Existing native Git hooks are preserved: ${snapshot.git.nativeHooks.join(', ')}`,
    );
  const beforePrepare = snapshot.manifest.scripts?.prepare;
  const prepare = !beforePrepare
    ? HUSKY_COMMAND
    : beforePrepare === HUSKY_COMMAND ||
        beforePrepare.endsWith(` && ${HUSKY_COMMAND}`)
      ? beforePrepare
      : `${beforePrepare} && ${HUSKY_COMMAND}`;
  const beforeIgnore = snapshot.files['.husky/.gitignore']?.content ?? '';
  const ignore = beforeIgnore
    .split(/\r?\n/)
    .some((line) => ['_', '_/', '_/**'].includes(line.trim()))
    ? beforeIgnore
    : `${beforeIgnore}${beforeIgnore && !beforeIgnore.endsWith('\n') ? '\n' : ''}_/\n`;
  const husky = applyIntegration(plan, snapshot, choices, {
    tool: 'husky',
    files: {
      '.husky/pre-commit': `${STAGED_COMMAND}\n`,
      '.husky/install.mjs': HUSKY_INSTALL,
      '.husky/.gitignore': ignore,
    },
    scripts: { prepare },
    dependencies: [requirement('husky', 'husky', 'husky')],
    reasons,
    replaceable: !reasons.length,
    mergedFiles: ['.husky/.gitignore'],
  });
  if (husky) {
    plan.install.setupHusky =
      plan.install.required ||
      !snapshot.git?.bootstrapExists ||
      !snapshot.git.hooksPath ||
      resolve(snapshot.root, snapshot.git.hooksPath) !==
        resolve(snapshot.root, '.husky/_') ||
      plan.files.some((file) => file.tools.includes('husky'));
  }
}
