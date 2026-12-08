import { intersects, minVersion, satisfies, validRange } from 'semver';
import { createTranslator } from '@vlint/i18n';
import {
  configurePostcss,
  POSTCSS_TEMPLATE,
  StyleSourceError,
} from '@vlint/utils';
import type {
  ChangePlan,
  DependencyRequirement,
  ProjectSnapshot,
  ResolvedChoices,
  StyleDialect,
  StyleTool,
} from '@vlint/shared';
import { accepted, declarations } from './compatibility.js';
import { STYLE_CATALOG, STYLELINT_PROFILES } from './catalog.js';
import { TEST_IGNORES } from './templates.js';

type Translator = ReturnType<typeof createTranslator>;
type Profile = (typeof STYLELINT_PROFILES)[keyof typeof STYLELINT_PROFILES];
const TAILWIND_RULES = [
  'theme',
  'utility',
  'variant',
  'custom-variant',
  'apply',
  'reference',
  'source',
  'config',
  'plugin',
];
const SASS_RULES = [
  'use',
  'forward',
  'mixin',
  'include',
  'function',
  'return',
  'if',
  'else',
  'for',
  'each',
  'while',
  'extend',
  'at-root',
  'debug',
  'warn',
  'error',
  'content',
];

function named(
  name: string,
  key: keyof typeof STYLE_CATALOG,
  tool: StyleTool,
): DependencyRequirement {
  return { name, ...STYLE_CATALOG[key], tool };
}
function preset(name: string, version: string): DependencyRequirement {
  return {
    name,
    version,
    supported: `>=${version} <${Number(version.split('.')[0]) + 1}`,
    tool: 'stylelint',
  };
}
export function stylelintProfile(snapshot: ProjectSnapshot): Profile | null {
  const existing = declarations(snapshot, 'stylelint');
  if (existing.length) {
    const range = existing[0]!.value;
    if (existing.length !== 1 || !validRange(range)) return null;
    const major = minVersion(range)?.major;
    if (major !== 16 && major !== 17 && major !== 18) return null;
    const profile = STYLELINT_PROFILES[major];
    return accepted(range, profile.supported) &&
      satisfies(snapshot.nodeVersion, profile.node)
      ? profile
      : null;
  }
  return (
    [
      STYLELINT_PROFILES[18],
      STYLELINT_PROFILES[17],
      STYLELINT_PROFILES[16],
    ].find((profile) => satisfies(snapshot.nodeVersion, profile.node)) ?? null
  );
}

function compatibility(
  snapshot: ProjectSnapshot,
  requirements: DependencyRequirement[],
  t: Translator,
): string[] {
  const reasons: string[] = [];
  for (const requirement of requirements) {
    const existing = declarations(snapshot, requirement.name);
    const installed = snapshot.installed[requirement.name];
    const metadata = snapshot.installedMetadata?.[requirement.name];
    if (
      existing.length > 1 ||
      existing.some(
        (item) =>
          item.section === 'optionalDependencies' ||
          !accepted(item.value, requirement.supported),
      ) ||
      (existing.length &&
        installed &&
        (!satisfies(installed, requirement.supported) ||
          existing.some((item) => !satisfies(installed, item.value))))
    )
      reasons.push(
        t('style.dependency', {
          name: requirement.name,
          supported: requirement.supported,
        }),
      );
    const node = metadata?.node ?? requirement.node;
    if (node && !satisfies(snapshot.nodeVersion, node))
      reasons.push(
        t('style.node', {
          tool: requirement.name,
          supported: node,
          node: snapshot.nodeVersion,
        }),
      );
    for (const [name, range] of Object.entries(metadata?.peers ?? {})) {
      if (metadata?.optionalPeers?.includes(name)) continue;
      const planned = requirements.find((item) => item.name === name);
      const declaration = declarations(snapshot, name);
      const version =
        snapshot.installed[name] ??
        (!declaration.length ? planned?.version : undefined);
      if (
        version
          ? !satisfies(version, range)
          : declaration.length
            ? declaration.some((item) => !accepted(item.value, range))
            : !planned
      )
        reasons.push(
          t('style.peer', {
            name: requirement.name,
            peer: name,
            supported: range,
          }),
        );
    }
  }
  return [...new Set(reasons)];
}

function commitGroup(
  plan: ChangePlan,
  snapshot: ProjectSnapshot,
  tool: StyleTool,
  files: Record<string, string | null>,
  requirements: DependencyRequirement[],
  scripts: Record<string, string> = {},
): void {
  plan.activeTools.push(tool);
  for (const [path, after] of Object.entries(files)) {
    const before = snapshot.files[path]?.content ?? null;
    if (before !== after)
      plan.files.push({
        path,
        before,
        after,
        expectedHash: snapshot.files[path]?.hash ?? null,
        tools: [tool],
      });
  }
  for (const requirement of requirements) {
    if (!plan.dependencies.some((item) => item.name === requirement.name))
      plan.dependencies.push(requirement);
    const existing = declarations(snapshot, requirement.name);
    if (!existing.length) {
      if (
        !plan.manifestPatches.some(
          (item) =>
            item.path.at(-1) === requirement.name &&
            ['dependencies', 'devDependencies'].includes(item.path[0]!),
        )
      )
        plan.manifestPatches.push({
          path: ['devDependencies', requirement.name],
          value: requirement.version,
          tool,
        });
      plan.install.required = true;
    }
    const installed = snapshot.installed[requirement.name];
    if (
      !installed ||
      !satisfies(installed, requirement.supported) ||
      existing.some((item) => !satisfies(installed, item.value))
    )
      plan.install.required = true;
  }
  for (const [name, value] of Object.entries(scripts))
    if (snapshot.manifest.scripts?.[name] !== value)
      plan.manifestPatches.push({ path: ['scripts', name], value, tool });
}

function skip(
  plan: ChangePlan,
  tool: StyleTool,
  reasons: string[],
  replaceable = false,
): void {
  const unique = [...new Set(reasons)];
  plan.conflicts.push({ tool, reasons: unique, replaceable });
  plan.skipped.push({ tool, reasons: unique });
}

function viteReasons(
  snapshot: ProjectSnapshot,
  tool: StyleTool,
  t: Translator,
): string[] {
  const result: string[] = [];
  const existing = declarations(snapshot, 'vite');
  if (
    existing.length !== 1 ||
    !accepted(existing[0]!.value, '^5.2 || ^6 || ^7 || ^8')
  )
    return [t('style.requiresVite')];
  const metadata = snapshot.installedMetadata?.vite;
  const range =
    metadata?.node ??
    (intersects(existing[0]!.value, '>=7')
      ? '^20.19 || >=22.12'
      : intersects(existing[0]!.value, '>=6')
        ? '^20 || >=22'
        : '>=20');
  if (!satisfies(snapshot.nodeVersion, range))
    result.push(
      t('style.node', { tool, supported: range, node: snapshot.nodeVersion }),
    );
  return result;
}

export function addStyleBuildIntegrations(
  plan: ChangePlan,
  snapshot: ProjectSnapshot,
  choices: ResolvedChoices,
): void {
  const t = createTranslator(choices.locale);
  for (const tool of ['postcss', 'sass', 'less'] as const) {
    if (!choices.tools.includes(tool)) continue;
    const reasons = viteReasons(snapshot, tool, t);
    const requirements: DependencyRequirement[] = [];
    const files: Record<string, string> = {};
    if (tool === 'postcss') {
      requirements.push(
        named('postcss', 'postcss', tool),
        named('autoprefixer', 'autoprefixer', tool),
      );
      reasons.push(...(snapshot.styles?.postcssIssues ?? []));
      if (snapshot.styles?.viteIssue) reasons.push(snapshot.styles.viteIssue);
      const configs = snapshot.configs.postcss;
      if (snapshot.inheritedConfigs.postcss.length || configs.length > 1)
        reasons.push(t('style.postcssShape'));
      if (!configs.length) files['postcss.config.mjs'] = POSTCSS_TEMPLATE;
      else if (configs.length === 1) {
        const path = configs[0]!;
        const source = snapshot.files[path]?.content;
        if (!source || !/\.(?:js|mjs|cjs|ts|mts|cts)$/.test(path))
          reasons.push(t('style.postcssShape'));
        else
          try {
            files[path] = configurePostcss(source, path);
          } catch (error) {
            reasons.push(
              error instanceof StyleSourceError
                ? t(error.key)
                : t('style.postcssShape'),
            );
          }
      }
    } else if (tool === 'sass') {
      const embedded = declarations(snapshot, 'sass-embedded');
      const legacy = !satisfies(snapshot.nodeVersion, STYLE_CATALOG.sass.node);
      if (embedded.length) {
        const requirement = named(
          'sass-embedded',
          legacy ? 'sassLegacy' : 'sass',
          tool,
        );
        requirements.push(requirement);
      } else
        requirements.push(named('sass', legacy ? 'sassLegacy' : 'sass', tool));
    } else requirements.push(named('less', 'less', tool));
    const vite = declarations(snapshot, 'vite');
    if (vite.length === 1 && validRange(vite[0]!.value))
      requirements.push({
        name: 'vite',
        version: minVersion(vite[0]!.value)!.version,
        supported: '^5.2 || ^6 || ^7 || ^8',
        tool,
      });
    reasons.push(...compatibility(snapshot, requirements, t));
    if (reasons.length) {
      skip(plan, tool, reasons);
      continue;
    }
    commitGroup(plan, snapshot, tool, files, requirements);
  }
}

function styleConfiguration(
  dialects: StyleDialect[],
  profile: Profile,
  snapshot: ProjectSnapshot,
  tailwind: boolean,
): string {
  const overrides: Array<Record<string, unknown>> = [];
  if (tailwind)
    overrides.push({
      files: ['**/vlint-tailwind.css'],
      rules: { 'at-rule-empty-line-before': null },
    });
  if (dialects.includes('scss'))
    overrides.push({
      files: ['**/*.scss'],
      extends: ['stylelint-config-standard-scss'],
      customSyntax: 'postcss-scss',
    });
  if (dialects.includes('sass'))
    overrides.push({
      files: ['**/*.sass'],
      extends: ['stylelint-config-standard-scss'],
      customSyntax: 'postcss-sass',
    });
  if (dialects.includes('less'))
    overrides.push({
      files: ['**/*.less'],
      extends: ['stylelint-config-standard-less'],
      customSyntax: 'postcss-less',
    });
  if (dialects.includes('vue'))
    overrides.push({
      files: ['**/*.vue'],
      customSyntax: 'postcss-html',
      rules: {
        'at-rule-no-unknown': [
          true,
          {
            ignoreAtRules: [
              ...SASS_RULES,
              'plugin',
              ...(tailwind ? TAILWIND_RULES : []),
            ],
          },
        ],
        'function-no-unknown': null,
        'no-invalid-double-slash-comments': null,
        'selector-pseudo-class-no-unknown': [
          true,
          { ignorePseudoClasses: ['deep', 'global', 'slotted'] },
        ],
        'selector-pseudo-element-no-unknown': [
          true,
          { ignorePseudoElements: ['v-deep', 'v-global', 'v-slotted'] },
        ],
      },
    });
  const config = {
    extends: ['stylelint-config-standard'],
    ignoreFiles: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/.vlint/**',
      '**/.git/**',
      ...TEST_IGNORES,
      ...(['scss', 'sass', 'less', 'vue'] as const)
        .filter((dialect) => !dialects.includes(dialect))
        .map((dialect) => `**/*.${dialect}`),
      ...(snapshot.styles?.ignoredPaths ?? []),
    ],
    ...(tailwind
      ? {
          rules: {
            'import-notation': 'string',
            'at-rule-no-unknown': [true, { ignoreAtRules: TAILWIND_RULES }],
            'function-no-unknown': [
              true,
              { ignoreFunctions: ['--alpha', '--spacing', 'theme'] },
            ],
          },
        }
      : {}),
    ...(overrides.length ? { overrides } : {}),
  };
  return `// Generated by vlint. Syntax support does not enable PostCSS processing.\n// vlint-styles: ${JSON.stringify({ schema: 1, dialects, major: Number(profile.version.split('.')[0]), tailwind })}\nexport default ${JSON.stringify(config, null, 2)};\n`;
}

export function addStylelint(
  plan: ChangePlan,
  snapshot: ProjectSnapshot,
  choices: ResolvedChoices,
): void {
  if (!choices.tools.includes('stylelint')) return;
  const t = createTranslator(choices.locale);
  const profile = stylelintProfile(snapshot);
  if (!profile) {
    skip(plan, 'stylelint', [t('style.profile')]);
    return;
  }
  const dialects = new Set<StyleDialect>(snapshot.styles?.dialects ?? ['css']);
  if (
    choices.tools.includes('sass') ||
    declarations(snapshot, 'sass').length ||
    declarations(snapshot, 'sass-embedded').length
  ) {
    dialects.add('scss');
    dialects.add('sass');
  }
  if (choices.tools.includes('less') || declarations(snapshot, 'less').length)
    dialects.add('less');
  const sorted = [...dialects].sort();
  const tailwind =
    plan.activeTools.includes('tailwind') ||
    declarations(snapshot, 'tailwindcss').some((item) =>
      accepted(item.value, '>=4 <5'),
    );
  const output = styleConfiguration(sorted, profile, snapshot, tailwind);
  const requirements: DependencyRequirement[] = [
    {
      name: 'stylelint',
      version: profile.version,
      supported: profile.supported,
      node: profile.node,
      tool: 'stylelint',
    },
    preset('stylelint-config-standard', profile.standard),
    named('postcss', 'postcss', 'stylelint'),
  ];
  if (dialects.has('scss') || dialects.has('sass'))
    requirements.push(
      preset('stylelint-config-standard-scss', profile.scss),
      named('postcss-scss', 'scssSyntax', 'stylelint'),
    );
  if (dialects.has('sass'))
    requirements.push(named('postcss-sass', 'sassSyntax', 'stylelint'));
  if (dialects.has('less'))
    requirements.push(
      preset('stylelint-config-standard-less', profile.less),
      named(
        'postcss-less',
        satisfies(snapshot.nodeVersion, STYLE_CATALOG.lessSyntax.node)
          ? 'lessSyntax'
          : 'lessSyntaxLegacy',
        'stylelint',
      ),
    );
  if (dialects.has('vue'))
    requirements.push(
      named(
        'postcss-html',
        satisfies(snapshot.nodeVersion, STYLE_CATALOG.htmlSyntax.node)
          ? 'htmlSyntax'
          : 'htmlSyntaxLegacy',
        'stylelint',
      ),
    );
  const reasons = [
    ...(snapshot.styles?.issues ?? []),
    ...compatibility(snapshot, requirements, t),
  ];
  let replaceable = !reasons.length;
  if (
    snapshot.inheritedConfigs.stylelint.length ||
    snapshot.configs.stylelint.length > 1
  ) {
    reasons.push(t('style.inherited'));
    replaceable = false;
  }
  const files: Record<string, string | null> = {
    'stylelint.config.mjs': output,
  };
  // Keep scripts stable when syntax support grows; ignoreFiles limits unconfigured dialects.
  const patterns = '**/*.{css,scss,sass,less,vue}';
  const command = `stylelint "${patterns}" --allow-empty-input --max-warnings=0`;
  const scripts = {
    'lint:style': command,
    'lint:style:fix': `${command} --fix`,
  };
  for (const [name, value] of Object.entries(scripts))
    if (
      snapshot.manifest.scripts?.[name] !== undefined &&
      snapshot.manifest.scripts[name] !== value
    ) {
      reasons.push(t('generator.scriptDiffers', { name }));
      replaceable = false;
    }
  for (const path of snapshot.configs.stylelint) {
    if (
      path !== 'stylelint.config.mjs' ||
      snapshot.files[path]?.content !== output
    )
      reasons.push(t('generator.configDiffers', { path }));
    if (!path.includes('#') && path !== 'stylelint.config.mjs')
      files[path] = null;
  }
  if (reasons.length) {
    const unique = [...new Set(reasons)];
    plan.conflicts.push({ tool: 'stylelint', reasons: unique, replaceable });
    if (!replaceable || choices.conflicts.stylelint !== 'replace') {
      plan.skipped.push({ tool: 'stylelint', reasons: unique });
      return;
    }
  }
  if (snapshot.configs.stylelint.includes('package.json#stylelint'))
    plan.manifestPatches.push({
      path: ['stylelint'],
      value: undefined,
      tool: 'stylelint',
    });
  commitGroup(plan, snapshot, 'stylelint', files, requirements, scripts);
}

export function existingStylelint(snapshot: ProjectSnapshot): boolean {
  return (
    snapshot.configs.stylelint?.length === 1 &&
    !snapshot.inheritedConfigs.stylelint?.length &&
    !!declarations(snapshot, 'stylelint').length &&
    !!stylelintProfile(snapshot)
  );
}
