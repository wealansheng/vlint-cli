import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import type {
  DependencyRequirement,
  ProjectSnapshot,
  StyleDialect,
} from '@vlint/shared';
import { inspectStylelintConfig } from '@vlint/utils';
import { declarations } from './compatibility.js';
import {
  styleCompatibility,
  stylelintProfile,
  stylelintRequirements,
} from './styles.js';

interface ReusableStylelint {
  dialects: StyleDialect[];
  requirements: DependencyRequirement[];
}
const SYNTAXES: Record<string, StyleDialect[]> = {
  css: ['css'],
  'postcss-scss': ['css', 'scss'],
  'postcss-sass': ['sass'],
  'postcss-less': ['css', 'less'],
  'postcss-html': ['vue'],
};
const PRESET_SYNTAX: Record<string, string> = {
  'stylelint-config-standard': 'css',
  'stylelint-config-standard-scss': 'postcss-scss',
  'stylelint-config-standard-less': 'postcss-less',
};
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function strings(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (typeof value === 'string') return [value];
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? value
    : null;
}

/** A declaration alone does not prove a runnable Stylelint configuration. Never load project modules. */
export function reusableStylelint(
  snapshot: ProjectSnapshot,
  locale: Locale = 'en',
): ReusableStylelint | null {
  const profile = stylelintProfile(snapshot);
  if (
    !profile ||
    snapshot.configs.stylelint.length !== 1 ||
    snapshot.inheritedConfigs.stylelint.length ||
    snapshot.styles?.issues.length ||
    !declarations(snapshot, 'stylelint').length
  )
    return null;
  const path = snapshot.configs.stylelint[0]!;
  const source =
    path === 'package.json#stylelint'
      ? JSON.stringify(snapshot.manifest.stylelint)
      : snapshot.files[path]?.content;
  if (!source) return null;
  const config = inspectStylelintConfig(
    source,
    path === 'package.json#stylelint' ? 'inline.json' : path,
  );
  if (!config) return null;
  const available = new Map(
    stylelintRequirements(
      snapshot,
      new Set<StyleDialect>(['css', 'scss', 'sass', 'less', 'vue']),
      profile,
    ).map((item) => [item.name, item]),
  );
  const references = new Set(['stylelint']);
  if (declarations(snapshot, 'postcss').length) references.add('postcss');
  const states = new Map<StyleDialect, { syntax: string; rules: boolean }>(
    (['css', 'scss', 'sass', 'less', 'vue'] as const).map((dialect) => [
      dialect,
      { syntax: 'css', rules: false },
    ]),
  );
  const seen = new Set<object>();
  const inspect = (
    scope: Record<string, unknown>,
    targets: StyleDialect[],
    nested = false,
  ): boolean => {
    if (seen.has(scope) || seen.size > 100) return false;
    seen.add(scope);
    const presets = strings(scope.extends);
    if (
      !presets ||
      (scope.plugins !== undefined &&
        (!Array.isArray(scope.plugins) || scope.plugins.length))
    )
      return false;
    for (const preset of presets) {
      if (!Object.hasOwn(PRESET_SYNTAX, preset)) return false;
      references.add(preset);
    }
    const syntaxes = [
      ...new Set(
        presets
          .map((name) => PRESET_SYNTAX[name])
          .filter((name) => name !== 'css'),
      ),
    ];
    if (
      syntaxes.length > 1 ||
      (scope.customSyntax !== undefined &&
        typeof scope.customSyntax !== 'string')
    )
      return false;
    const syntax =
      typeof scope.customSyntax === 'string' ? scope.customSyntax : syntaxes[0];
    if (syntax && !Object.hasOwn(SYNTAXES, syntax)) return false;
    if (typeof scope.customSyntax === 'string')
      references.add(scope.customSyntax);
    if (scope.rules !== undefined && !record(scope.rules)) return false;
    const rules =
      presets.length > 0 ||
      (record(scope.rules) && Object.keys(scope.rules).length > 0);
    for (const dialect of targets) {
      const previous = states.get(dialect)!;
      states.set(dialect, {
        syntax: syntax ?? previous.syntax,
        rules: rules || previous.rules,
      });
    }
    if (scope.overrides !== undefined) {
      if (nested || !Array.isArray(scope.overrides)) return false;
      for (const override of scope.overrides) {
        if (!record(override)) return false;
        const files = strings(override.files);
        if (!files?.length) return false;
        const matched = new Set<StyleDialect>();
        for (const pattern of files) {
          const dialect = [...states.keys()].find(
            (item) => pattern === `**/*.${item}` || pattern === `*.${item}`,
          );
          if (!dialect) return false;
          matched.add(dialect);
        }
        if (!inspect(override, [...matched], true)) return false;
      }
    }
    return true;
  };
  if (!inspect(config, [...states.keys()])) return null;
  const covered = [...states]
    .filter(
      ([dialect, state]) =>
        state.rules && SYNTAXES[state.syntax]!.includes(dialect),
    )
    .map(([dialect]) => dialect);
  if (!covered.length) return null;
  const requirements: DependencyRequirement[] = [];
  for (const name of references) {
    const requirement = available.get(name);
    if (!requirement || !declarations(snapshot, name).length) return null;
    requirements.push(requirement);
  }
  if (
    styleCompatibility(snapshot, requirements, createTranslator(locale)).length
  )
    return null;
  // Hook installation also validates these existing packages; it never adds missing declarations.
  return {
    dialects: covered.sort(),
    requirements: requirements.map((item) => ({
      ...item,
      tool: 'lint-staged',
    })),
  };
}
