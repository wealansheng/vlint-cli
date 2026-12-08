import * as clack from '@clack/prompts';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import { generatePlan } from '@vlint/generators';
import { CancelledError, VlintError } from '@vlint/shared';
import type {
  CliOptions,
  ConflictDecision,
  PackageManager,
  ProjectSnapshot,
  ResolvedChoices,
  Tool,
  UiFramework,
} from '@vlint/shared';

type SetupCategory = 'code-tools' | 'ui-frameworks';

export interface PromptAdapter {
  select<T extends string>(
    message: string,
    options: Array<{ value: T; label: string }>,
    initialValue: T,
  ): Promise<T | symbol>;
  multiselect<T extends string>(
    message: string,
    options: Array<{ value: T; label: string }>,
    initialValues: T[],
    settings?: { required?: boolean },
  ): Promise<T[] | symbol>;
  confirm(message: string, initialValue: boolean): Promise<boolean | symbol>;
}

export function createTerminalPrompts(locale: Locale = 'en'): PromptAdapter {
  const t = createTranslator(locale);
  return {
    select: async <T extends string>(
      message: string,
      options: Array<{ value: T; label: string }>,
      initialValue: T,
    ) =>
      (await clack.select<string>({ message, options, initialValue })) as
        T | symbol,
    multiselect: async <T extends string>(
      message: string,
      options: Array<{ value: T; label: string }>,
      initialValues: T[],
      settings?: { required?: boolean },
    ) =>
      (await clack.multiselect<string>({
        message,
        options,
        initialValues,
        required: settings?.required ?? true,
      })) as T[] | symbol,
    confirm: (message, initialValue) =>
      clack.confirm({
        message,
        initialValue,
        active: t('prompt.yes'),
        inactive: t('prompt.no'),
      }),
  };
}

export const terminalPrompts = createTerminalPrompts();

export function unwrap<T>(value: T | symbol, locale: Locale = 'en'): T {
  if (typeof value === 'symbol')
    throw new CancelledError(createTranslator(locale)('prompt.cancelled'));
  return value;
}

export async function resolveChoices(
  snapshot: ProjectSnapshot,
  options: CliOptions,
  ui: PromptAdapter = createTerminalPrompts(options.locale),
): Promise<ResolvedChoices> {
  const t = createTranslator(options.locale);
  const answer = <T>(value: T | symbol): T => unwrap(value, options.locale);
  if (snapshot.blockers.length)
    throw new VlintError(snapshot.blockers.join('\n'), 2);
  if (snapshot.unsupportedManager)
    throw new VlintError(
      t('prompt.unsupportedManager', { manager: snapshot.unsupportedManager }),
      2,
    );
  let manager = options.packageManager ?? snapshot.packageManager;
  if (!manager && options.yes)
    throw new VlintError(
      t('prompt.managerConflict', {
        signals: snapshot.managerSignals.join(', '),
      }),
      2,
    );
  if (!manager)
    manager = answer(
      await ui.select<PackageManager>(
        t('prompt.manager'),
        [
          { value: 'npm', label: 'npm' },
          { value: 'pnpm', label: 'pnpm' },
        ],
        'npm',
      ),
    );
  const choices: ResolvedChoices = {
    locale: options.locale ?? 'en',
    tools: [
      'eslint',
      'prettier',
      ...(options.lintStaged || options.husky ? ['lint-staged' as const] : []),
      ...(options.husky ? ['husky' as const] : []),
      ...(options.stylelint ? ['stylelint' as const] : []),
      ...(options.postcss ? ['postcss' as const] : []),
      ...(options.sass ? ['sass' as const] : []),
      ...(options.less ? ['less' as const] : []),
    ],
    uiFrameworks: [
      ...(options.elementPlus ? ['element-plus' as const] : []),
      ...(options.tailwind ? ['tailwind' as const] : []),
    ],
    framework: snapshot.framework,
    language: snapshot.language,
    runtime: snapshot.runtime,
    ...snapshot.previousChoices,
    packageManager: manager,
    conflicts: {},
  };
  if (options.yes) {
    if (snapshot.ambiguities.length && !snapshot.previousChoices)
      throw new VlintError(snapshot.ambiguities.join('\n'), 2);
    return choices;
  }
  const categories = answer(
    await ui.multiselect<SetupCategory>(
      t('prompt.categories'),
      [
        { value: 'code-tools', label: t('prompt.codeTools') },
        { value: 'ui-frameworks', label: t('prompt.uiFrameworks') },
      ],
      options.elementPlus || options.tailwind
        ? ['code-tools', 'ui-frameworks']
        : ['code-tools'],
    ),
  );
  choices.tools = categories.includes('code-tools')
    ? answer(
        await ui.multiselect<Tool>(
          t('prompt.tools'),
          [
            { value: 'eslint', label: 'ESLint' },
            { value: 'prettier', label: 'Prettier' },
            { value: 'stylelint', label: t('prompt.stylelint') },
            { value: 'postcss', label: t('prompt.postcss') },
            { value: 'sass', label: t('prompt.sass') },
            { value: 'less', label: t('prompt.less') },
            { value: 'lint-staged', label: t('prompt.lintStaged') },
            {
              value: 'husky',
              label: t('prompt.husky'),
            },
          ],
          choices.tools,
        ),
      )
    : [];
  if (categories.includes('ui-frameworks'))
    choices.uiFrameworks = answer(
      await ui.multiselect<UiFramework>(
        t('prompt.uiTools'),
        [
          { value: 'element-plus', label: t('prompt.elementPlus') },
          { value: 'tailwind', label: t('prompt.tailwind') },
        ],
        choices.uiFrameworks ?? [],
        { required: false },
      ),
    );
  else choices.uiFrameworks = [];
  if (choices.tools.includes('husky') && !choices.tools.includes('lint-staged'))
    choices.tools.push('lint-staged');
  if (choices.tools.includes('eslint')) {
    choices.framework = answer(
      await ui.select(
        t('prompt.framework'),
        [
          { value: 'none', label: t('prompt.plain') },
          { value: 'vue', label: 'Vue 3' },
          { value: 'react', label: 'React' },
        ],
        choices.framework,
      ),
    );
    choices.language = answer(
      await ui.select(
        t('prompt.language'),
        [
          { value: 'js', label: 'JavaScript' },
          { value: 'ts', label: 'TypeScript' },
        ],
        choices.language,
      ),
    );
    choices.runtime = answer(
      await ui.select(
        t('prompt.runtime'),
        [
          { value: 'node', label: 'Node.js' },
          { value: 'browser', label: t('prompt.browser') },
          { value: 'both', label: t('prompt.both') },
        ],
        snapshot.previousChoices?.framework === choices.framework
          ? snapshot.previousChoices.runtime
          : choices.framework === 'none'
            ? snapshot.runtime
            : 'browser',
      ),
    );
  }
  // Decisions are made in the same dependency order as the generator.
  for (const tool of [
    'element-plus',
    'tailwind',
    'postcss',
    'sass',
    'less',
    'stylelint',
    'prettier',
    'eslint',
    'lint-staged',
    'husky',
  ] as const) {
    const conflict = generatePlan(snapshot, choices).conflicts.find(
      (item) => item.tool === tool,
    );
    if (!conflict || !conflict.replaceable) continue;
    choices.conflicts[tool] = answer(
      await ui.select<ConflictDecision>(
        t('prompt.conflict', { tool, reasons: conflict.reasons.join('; ') }),
        [
          { value: 'keep', label: t('prompt.keep') },
          {
            value: 'replace',
            label: t('prompt.replace'),
          },
        ],
        'keep',
      ),
    );
  }
  return choices;
}

export async function confirmPlan(
  ui?: PromptAdapter,
  locale: Locale = 'en',
): Promise<void> {
  const t = createTranslator(locale);
  if (
    !unwrap(
      await (ui ?? createTerminalPrompts(locale)).confirm(
        t('prompt.apply'),
        false,
      ),
      locale,
    )
  )
    throw new CancelledError(t('prompt.cancelled'));
}
