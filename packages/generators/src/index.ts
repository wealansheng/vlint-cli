import { intersects, minVersion, satisfies, validRange } from 'semver';
import { createTranslator } from '@vlint/i18n';
import { patchManifest } from '@vlint/utils';
import { INTEGRATION_ORDER } from '@vlint/shared';
import type {
  ChangePlan,
  Conflict,
  DependencyRequirement,
  FileChange,
  ProjectSnapshot,
  ResolvedChoices,
  Tool,
  LintTool,
  IntegrationId,
} from '@vlint/shared';
import { ESLINT_NODE_RANGES, requirement } from './catalog.js';
import { eslintConfig, PRETTIER_CONFIG, PRETTIER_IGNORE } from './templates.js';
import { accepted, declarations } from './compatibility.js';
import { addIntegrations } from './integrations.js';
import { addUiIntegrations } from './ui.js';
import { addStyleBuildIntegrations, addStylelint } from './styles.js';
import { finalizePlan } from './plan.js';
import { installArguments } from './installation.js';
export { finalizePlan } from './plan.js';

export { CATALOG } from './catalog.js';

const SCRIPTS = {
  eslint: { lint: 'eslint .', 'lint:fix': 'eslint . --fix' },
  prettier: {
    format: 'prettier . --write',
    'format:check': 'prettier . --check',
  },
} as const;

function dependenciesFor(
  snapshot: ProjectSnapshot,
  choices: ResolvedChoices,
  prettier: boolean,
): DependencyRequirement[] {
  const eslintDeclarations = declarations(snapshot, 'eslint');
  const declared = eslintDeclarations[0]?.value;
  const existingMajor =
    declared && validRange(declared) ? minVersion(declared)?.major : undefined;
  const eslint9 =
    existingMajor === 9 ||
    choices.framework === 'react' ||
    (!declared &&
      !satisfies(snapshot.nodeVersion, ESLINT_NODE_RANGES[10]) &&
      satisfies(snapshot.nodeVersion, ESLINT_NODE_RANGES[9]));
  return [
    requirement('eslint', eslint9 ? 'eslint9' : 'eslint10', 'eslint'),
    requirement('@eslint/js', eslint9 ? 'js9' : 'js10', 'eslint'),
    requirement('globals', 'globals', 'eslint'),
    ...(choices.language === 'ts'
      ? [
          requirement('typescript', 'typescript', 'eslint'),
          requirement('typescript-eslint', 'typescriptEslint', 'eslint'),
        ]
      : []),
    ...(choices.framework === 'vue'
      ? [
          requirement('eslint-plugin-vue', 'vue', 'eslint'),
          requirement('vue-eslint-parser', 'vueParser', 'eslint'),
        ]
      : []),
    ...(choices.framework === 'react'
      ? [
          requirement('eslint-plugin-react', 'react', 'eslint'),
          requirement('eslint-plugin-react-hooks', 'hooks', 'eslint'),
        ]
      : []),
    ...(prettier
      ? [requirement('eslint-config-prettier', 'prettierCompat', 'eslint')]
      : []),
  ];
}

interface ToolProposal {
  files: Record<string, string>;
  dependencies: DependencyRequirement[];
  conflict: Conflict | null;
  warnings: string[];
}

function propose(
  snapshot: ProjectSnapshot,
  choices: ResolvedChoices,
  tool: LintTool,
  prettier: boolean,
  elementPlus = false,
): ToolProposal {
  const t = createTranslator(choices.locale);
  const files: Record<string, string> =
    tool === 'eslint'
      ? {
          'eslint.config.mjs': eslintConfig(
            choices,
            prettier,
            snapshot.manifest.type === 'module',
            elementPlus,
          ),
        }
      : {
          '.prettierrc.json': PRETTIER_CONFIG,
          '.prettierignore': PRETTIER_IGNORE,
        };
  const dependencies =
    tool === 'eslint'
      ? dependenciesFor(snapshot, choices, prettier)
      : [requirement('prettier', 'prettier', 'prettier')];
  const reasons: string[] = [];
  const warnings: string[] = [];
  let replaceable = true;
  if (snapshot.inheritedConfigs[tool].length) {
    reasons.push(
      t('generator.inherited', {
        tool,
        paths: snapshot.inheritedConfigs[tool].join(', '),
      }),
    );
    replaceable = false;
  }
  if (tool === 'eslint' && snapshot.legacyEslint.length) {
    reasons.push(
      t('generator.legacyEslint', { paths: snapshot.legacyEslint.join(', ') }),
    );
    replaceable = false;
  }
  if (snapshot.configs[tool].length > 1) {
    reasons.push(
      t('generator.multipleConfigs', {
        tool,
        paths: snapshot.configs[tool].join(', '),
      }),
    );
    replaceable = false;
  }
  for (const path of snapshot.configs[tool]) {
    const previousGenerated =
      tool === 'eslint' &&
      elementPlus &&
      path === 'eslint.config.mjs' &&
      snapshot.files[path]?.content ===
        eslintConfig(
          choices,
          prettier,
          snapshot.manifest.type === 'module',
          false,
        );
    if (
      !(path in files) ||
      (!previousGenerated &&
        snapshot.files[path]?.content !== files[path as keyof typeof files])
    )
      reasons.push(t('generator.configDiffers', { path }));
  }
  for (const [path, content] of Object.entries(files)) {
    const existing = snapshot.files[path]?.content;
    if (
      existing !== null &&
      existing !== undefined &&
      existing !== content &&
      !(
        tool === 'eslint' &&
        elementPlus &&
        path === 'eslint.config.mjs' &&
        existing ===
          eslintConfig(
            choices,
            prettier,
            snapshot.manifest.type === 'module',
            false,
          )
      ) &&
      !reasons.includes(t('generator.configDiffers', { path }))
    )
      reasons.push(t('generator.configDiffers', { path }));
  }
  for (const [name, value] of Object.entries(SCRIPTS[tool])) {
    const existing = snapshot.manifest.scripts?.[name];
    if (existing !== undefined && existing !== value)
      reasons.push(t('generator.scriptDiffers', { name }));
  }
  if (tool === 'eslint' && choices.framework === 'vue') {
    const vueDeclarations = declarations(snapshot, 'vue');
    if (vueDeclarations.some((item) => !accepted(item.value, '>=3.0.0 <4'))) {
      reasons.push(t('generator.vueVersion'));
      replaceable = false;
    }
  }
  if (tool === 'eslint') {
    const major = dependencies
      .find((item) => item.name === 'eslint')!
      .version.startsWith('9.')
      ? 9
      : 10;
    const supportedNode = ESLINT_NODE_RANGES[major];
    if (!satisfies(snapshot.nodeVersion, supportedNode)) {
      reasons.push(
        t('generator.nodeVersion', {
          node: snapshot.nodeVersion,
          major,
          supported: supportedNode,
        }),
      );
      replaceable = false;
    }
    const projectNode = snapshot.manifest.engines?.node;
    if (projectNode) {
      if (validRange(projectNode) && !intersects(projectNode, '>=20')) {
        reasons.push(t('generator.excludedNode', { range: projectNode }));
        replaceable = false;
      } else if (!accepted(projectNode, supportedNode)) {
        warnings.push(
          t('generator.broadNode', {
            range: projectNode,
            major,
            supported: supportedNode,
            node: snapshot.nodeVersion,
          }),
        );
      }
    }
  }
  for (const dependency of dependencies) {
    const existing = declarations(snapshot, dependency.name);
    if (existing.some((item) => !accepted(item.value, dependency.supported))) {
      reasons.push(
        t('generator.incompatible', {
          name: dependency.name,
          declarations: existing
            .map((item) => `${item.section}=${item.value}`)
            .join(', '),
          supported: dependency.supported,
        }),
      );
      replaceable = false;
    }
    if (
      existing.some((item) => item.section === 'optionalDependencies') ||
      existing.length > 1
    ) {
      reasons.push(t('generator.ambiguous', { name: dependency.name }));
      replaceable = false;
    }
  }
  return {
    files,
    dependencies,
    conflict: reasons.length ? { tool, reasons, replaceable } : null,
    warnings,
  };
}

function addCodeIntegrations(
  plan: ChangePlan,
  snapshot: ProjectSnapshot,
  choices: ResolvedChoices,
): void {
  // UI groups are resolved first; only active or recognized Element Plus supplies globals.
  const elementPlus =
    plan.activeTools.includes('element-plus') ||
    !!snapshot.ui?.elementPlusReady;
  const selected = new Set(choices.tools);
  const prettierProposal = selected.has('prettier')
    ? propose(snapshot, choices, 'prettier', false)
    : null;
  const active = (proposal: ToolProposal | null, tool: Tool) =>
    !!proposal &&
    (!proposal.conflict ||
      (proposal.conflict.replaceable && choices.conflicts[tool] === 'replace'));
  const prettierActive = active(prettierProposal, 'prettier');
  const eslintProposal = selected.has('eslint')
    ? propose(snapshot, choices, 'eslint', prettierActive, elementPlus)
    : null;
  const proposals = { eslint: eslintProposal, prettier: prettierProposal };
  for (const tool of ['prettier', 'eslint'] as const) {
    const proposal = proposals[tool];
    if (!proposal) continue;
    plan.warnings.push(...proposal.warnings);
    if (proposal.conflict) plan.conflicts.push(proposal.conflict);
    if (!active(proposal, tool)) {
      plan.skipped.push({ tool, reasons: proposal.conflict!.reasons });
      continue;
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
      if (path === 'package.json#prettier')
        plan.manifestPatches.push({
          path: ['prettier'],
          value: undefined,
          tool,
        });
      else if (!(path in proposal.files)) append(path, null);
    }
    for (const [path, content] of Object.entries(proposal.files))
      append(path, content);
    for (const [name, value] of Object.entries(SCRIPTS[tool])) {
      if (snapshot.manifest.scripts?.[name] !== value)
        plan.manifestPatches.push({ path: ['scripts', name], value, tool });
    }
    for (const dependency of proposal.dependencies) {
      plan.dependencies.push(dependency);
      const existing = declarations(snapshot, dependency.name);
      if (!existing.length) {
        plan.manifestPatches.push({
          path: ['devDependencies', dependency.name],
          value: dependency.version,
          tool,
        });
        // Even a resolvable ancestor dependency needs a local declaration and lock update.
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
  }
}

type Generator = (
  plan: ChangePlan,
  snapshot: ProjectSnapshot,
  choices: ResolvedChoices,
) => void;
const GENERATORS: Record<IntegrationId, Generator> = {
  postcss: addStyleBuildIntegrations,
  sass: addStyleBuildIntegrations,
  less: addStyleBuildIntegrations,
  'element-plus': addUiIntegrations,
  tailwind: addUiIntegrations,
  stylelint: addStylelint,
  prettier: addCodeIntegrations,
  eslint: addCodeIntegrations,
  'lint-staged': addIntegrations,
  husky: addIntegrations,
};

/** Pure: registry order and shared-file groups are resolved before validating the plan. */
export function generatePlan(
  snapshot: ProjectSnapshot,
  choices: ResolvedChoices,
): ChangePlan {
  const plan: ChangePlan = {
    root: snapshot.root,
    guards: snapshot.guards,
    files: [],
    manifestPatches: [],
    dependencies: [],
    conflicts: [],
    skipped: [],
    activeTools: [],
    warnings: [...snapshot.warnings],
    install: {
      cwd: snapshot.root,
      manager: choices.packageManager,
      command: choices.packageManager,
      args: installArguments(snapshot, choices.packageManager),
      required: false,
      requirements: [],
    },
  };
  const visited = new Set<Generator>();
  for (const integration of INTEGRATION_ORDER) {
    const generate = GENERATORS[integration];
    if (!visited.has(generate)) {
      generate(plan, snapshot, choices);
      visited.add(generate);
    }
  }
  if (
    plan.activeTools.includes('element-plus') &&
    snapshot.configs.eslint.length &&
    !plan.activeTools.includes('eslint')
  )
    plan.warnings.push(createTranslator(choices.locale)('ui.lintGlobals'));
  const packageFile = snapshot.files['package.json']!;
  const after = patchManifest(packageFile.content!, plan.manifestPatches);
  if (after !== packageFile.content) {
    const manifestChange: FileChange = {
      path: 'package.json',
      before: packageFile.content,
      after,
      expectedHash: packageFile.hash,
      tools: [...new Set(plan.manifestPatches.map((patch) => patch.tool))],
    };
    plan.files.push(manifestChange);
  }
  return finalizePlan(plan, snapshot, choices.locale);
}
