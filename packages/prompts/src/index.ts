import * as clack from '@clack/prompts';
import { generatePlan } from '@vlint/generators';
import { CancelledError, VlintError } from '@vlint/shared';
import type {
  CliOptions,
  ConflictDecision,
  PackageManager,
  ProjectSnapshot,
  ResolvedChoices,
  Tool,
} from '@vlint/shared';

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
  ): Promise<T[] | symbol>;
  confirm(message: string, initialValue: boolean): Promise<boolean | symbol>;
}

export const terminalPrompts: PromptAdapter = {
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
  ) =>
    (await clack.multiselect<string>({
      message,
      options,
      initialValues,
      required: true,
    })) as T[] | symbol,
  confirm: (message, initialValue) => clack.confirm({ message, initialValue }),
};

export function unwrap<T>(value: T | symbol): T {
  if (typeof value === 'symbol') throw new CancelledError();
  return value;
}

export async function resolveChoices(
  snapshot: ProjectSnapshot,
  options: CliOptions,
  ui: PromptAdapter = terminalPrompts,
): Promise<ResolvedChoices> {
  if (snapshot.blockers.length)
    throw new VlintError(snapshot.blockers.join('\n'), 2);
  if (snapshot.unsupportedManager)
    throw new VlintError(
      `Unsupported package manager: ${snapshot.unsupportedManager}. v1 supports npm and pnpm.`,
      2,
    );
  let manager = options.packageManager ?? snapshot.packageManager;
  if (!manager && options.yes)
    throw new VlintError(
      `Conflicting package-manager signals: ${snapshot.managerSignals.join(', ')}. Specify --package-manager npm or pnpm.`,
      2,
    );
  if (!manager)
    manager = unwrap(
      await ui.select<PackageManager>(
        'Choose the package manager for this project',
        [
          { value: 'npm', label: 'npm' },
          { value: 'pnpm', label: 'pnpm' },
        ],
        'npm',
      ),
    );
  const choices: ResolvedChoices = {
    tools: [
      'eslint',
      'prettier',
      ...(options.lintStaged || options.husky ? ['lint-staged' as const] : []),
      ...(options.husky ? ['husky' as const] : []),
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
  choices.tools = unwrap(
    await ui.multiselect<Tool>(
      'Which tools should vlint configure?',
      [
        { value: 'eslint', label: 'ESLint' },
        { value: 'prettier', label: 'Prettier' },
        { value: 'lint-staged', label: 'lint-staged (check staged files)' },
        {
          value: 'husky',
          label: 'Husky (pre-commit hook; includes lint-staged)',
        },
      ],
      choices.tools,
    ),
  );
  if (choices.tools.includes('husky') && !choices.tools.includes('lint-staged'))
    choices.tools.push('lint-staged');
  if (choices.tools.includes('eslint')) {
    choices.framework = unwrap(
      await ui.select(
        'Framework',
        [
          { value: 'none', label: 'Plain JavaScript / TypeScript' },
          { value: 'vue', label: 'Vue 3' },
          { value: 'react', label: 'React' },
        ],
        choices.framework,
      ),
    );
    choices.language = unwrap(
      await ui.select(
        'Language',
        [
          { value: 'js', label: 'JavaScript' },
          { value: 'ts', label: 'TypeScript' },
        ],
        choices.language,
      ),
    );
    choices.runtime = unwrap(
      await ui.select(
        'Code runtime',
        [
          { value: 'node', label: 'Node.js' },
          { value: 'browser', label: 'Browser' },
          { value: 'both', label: 'Node.js and browser' },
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
  for (const tool of ['prettier', 'eslint', 'lint-staged', 'husky'] as const) {
    const conflict = generatePlan(snapshot, choices).conflicts.find(
      (item) => item.tool === tool,
    );
    if (!conflict || !conflict.replaceable) continue;
    choices.conflicts[tool] = unwrap(
      await ui.select<ConflictDecision>(
        `${tool}: ${conflict.reasons.join('; ')}`,
        [
          { value: 'keep', label: 'Keep existing content and skip this tool' },
          {
            value: 'replace',
            label: 'Back up and replace this tool’s conflicting content',
          },
        ],
        'keep',
      ),
    );
  }
  return choices;
}

export async function confirmPlan(
  ui: PromptAdapter = terminalPrompts,
): Promise<void> {
  if (!unwrap(await ui.confirm('Apply these changes?', false)))
    throw new CancelledError();
}
