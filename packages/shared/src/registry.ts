import type { CliOptions, IntegrationId, Tool, UiFramework } from './index.js';

/** Declarative metadata only. Detection and generation remain in their own layers. */
export const INTEGRATIONS = [
  {
    id: 'postcss',
    category: 'code',
    option: 'postcss',
    flag: '--postcss',
    message: 'cli.postcss',
    prompt: 'prompt.postcss',
    presentation: 3,
    defaults: false,
    requires: [],
  },
  {
    id: 'sass',
    category: 'code',
    option: 'sass',
    flag: '--sass',
    message: 'cli.sass',
    prompt: 'prompt.sass',
    presentation: 4,
    defaults: false,
    requires: [],
  },
  {
    id: 'less',
    category: 'code',
    option: 'less',
    flag: '--less',
    message: 'cli.less',
    prompt: 'prompt.less',
    presentation: 5,
    defaults: false,
    requires: [],
  },
  {
    id: 'element-plus',
    category: 'ui',
    option: 'elementPlus',
    flag: '--element-plus',
    message: 'cli.elementPlus',
    prompt: 'prompt.elementPlus',
    presentation: 0,
    defaults: false,
    requires: [],
  },
  {
    id: 'tailwind',
    category: 'ui',
    option: 'tailwind',
    flag: '--tailwind',
    message: 'cli.tailwind',
    prompt: 'prompt.tailwind',
    presentation: 1,
    defaults: false,
    requires: [],
  },
  {
    id: 'stylelint',
    category: 'code',
    option: 'stylelint',
    flag: '--stylelint',
    message: 'cli.stylelint',
    prompt: 'prompt.stylelint',
    presentation: 2,
    defaults: false,
    requires: [],
  },
  {
    id: 'prettier',
    category: 'code',
    label: 'Prettier',
    presentation: 1,
    defaults: true,
    requires: [],
  },
  {
    id: 'eslint',
    category: 'code',
    label: 'ESLint',
    presentation: 0,
    defaults: true,
    requires: [],
  },
  {
    id: 'lint-staged',
    category: 'code',
    option: 'lintStaged',
    flag: '--lint-staged',
    message: 'cli.lintStaged',
    prompt: 'prompt.lintStaged',
    presentation: 6,
    defaults: false,
    requires: [],
  },
  {
    id: 'husky',
    category: 'code',
    option: 'husky',
    flag: '--husky',
    message: 'cli.husky',
    prompt: 'prompt.husky',
    presentation: 7,
    defaults: false,
    requires: ['lint-staged'],
  },
] as const;

export const INTEGRATION_ORDER: readonly IntegrationId[] = INTEGRATIONS.map(
  (item) => item.id,
);
export type RegistryId = (typeof INTEGRATIONS)[number]['id'];

export function initialIntegrations(options: CliOptions): {
  tools: Tool[];
  uiFrameworks: UiFramework[];
} {
  const selected = new Set<IntegrationId>();
  for (const item of INTEGRATIONS)
    if (item.defaults || ('option' in item && options[item.option]))
      selected.add(item.id);
  for (const item of [...INTEGRATIONS].reverse())
    if (selected.has(item.id))
      for (const dependency of item.requires) selected.add(dependency);
  // Keep the established presentation order of the two default code tools.
  return {
    tools: INTEGRATIONS.filter(
      (item) => item.category === 'code' && selected.has(item.id),
    )
      .sort((a, b) => a.presentation - b.presentation)
      .map((item) => item.id) as Tool[],
    uiFrameworks: INTEGRATIONS.filter(
      (item) => item.category === 'ui' && selected.has(item.id),
    ).map((item) => item.id) as UiFramework[],
  };
}

export const POSTCSS_CONFIGS = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'json']
  .map((extension) => `postcss.config.${extension}`)
  .concat([
    '.postcssrc',
    '.postcssrc.json',
    '.postcssrc.yaml',
    '.postcssrc.yml',
    '.postcssrc.js',
    '.postcssrc.cjs',
  ]);
