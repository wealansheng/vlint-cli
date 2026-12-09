import { createPatch } from 'diff';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import { detectProject } from '@vlint/detect';
import { generatePlan } from '@vlint/generators';
import { resolveChoices, confirmPlan } from '@vlint/prompts';
import { applyPlan, beginTransaction } from '@vlint/writers';
import { installDependencies } from '@vlint/install';
import { VlintError } from '@vlint/shared';
import type {
  ChangePlan,
  CliOptions,
  InstallResult,
  WriteResult,
} from '@vlint/shared';

export interface CoreAdapters {
  detect: typeof detectProject;
  choose: typeof resolveChoices;
  generate: typeof generatePlan;
  confirm: typeof confirmPlan;
  write: typeof applyPlan;
  install: typeof installDependencies;
  log: (message: string) => void;
  isInteractive: () => boolean;
}

export interface RunResult {
  exitCode: number;
  plan: ChangePlan;
  write: WriteResult | null;
  installation: InstallResult | null;
}

export function renderPlan(plan: ChangePlan, locale: Locale = 'en'): string {
  const t = createTranslator(locale);
  const lines = [
    t('core.project', { root: plan.root }),
    t('core.tools', { tools: plan.activeTools.join(', ') || t('core.none') }),
  ];
  for (const change of plan.files) {
    lines.push(
      createPatch(
        change.path,
        change.before ?? '',
        change.after ?? '',
        change.before === null ? 'new' : 'before',
        change.after === null ? 'removed' : 'after',
      ),
    );
  }
  for (const dependency of plan.dependencies)
    lines.push(
      t('core.dependency', {
        name: dependency.name,
        supported: dependency.supported,
      }),
    );
  for (const item of plan.skipped)
    lines.push(
      t('core.skipped', { tool: item.tool, reasons: item.reasons.join('; ') }),
    );
  for (const warning of plan.warnings)
    lines.push(t('core.warning', { message: warning }));
  lines.push(
    plan.install.required
      ? t('core.installCommand', {
          command: [plan.install.command, ...plan.install.args].join(' '),
          root: plan.install.cwd,
        })
      : t('core.satisfied'),
  );
  if (!plan.files.length) lines.push(t('core.noChanges'));
  if (plan.install.setupHusky)
    lines.push(t('core.hookCommand', { root: plan.root }));
  return lines.join('\n');
}

export async function run(
  options: CliOptions,
  overrides: Partial<CoreAdapters> = {},
): Promise<RunResult> {
  const locale = options.locale ?? 'en';
  const t = createTranslator(locale);
  const adapters: CoreAdapters = {
    detect: detectProject,
    choose: resolveChoices,
    generate: generatePlan,
    confirm: confirmPlan,
    write: applyPlan,
    install: installDependencies,
    log: (message) => console.log(message),
    isInteractive: () => !!process.stdin.isTTY && !!process.stdout.isTTY,
    ...overrides,
  };
  if (!options.yes && !adapters.isInteractive())
    throw new VlintError(t('core.nonInteractive'), 2);
  const snapshot = await adapters.detect(options.cwd, undefined, locale);
  const choices = await adapters.choose(snapshot, options);
  const plan = adapters.generate(snapshot, { ...choices, locale });
  adapters.log(renderPlan(plan, locale));
  if (options.dryRun) {
    adapters.log(t('core.dryRun'));
    return {
      exitCode: plan.skipped.length ? 2 : 0,
      plan,
      write: null,
      installation: null,
    };
  }
  if (!choices.tools.length && !choices.uiFrameworks?.length) {
    adapters.log(t('core.noSelections'));
    return { exitCode: 0, plan, write: null, installation: null };
  }
  if (
    !options.yes &&
    (plan.files.length ||
      (options.install && (plan.install.required || plan.install.setupHusky)))
  )
    await adapters.confirm(undefined, locale);
  const transaction =
    plan.files.length ||
    (options.install && (plan.install.required || plan.install.setupHusky))
      ? await beginTransaction(plan.root, { locale })
      : undefined;
  try {
    const write = await adapters.write(plan, { locale, transaction });
    if (write.backupDirectory)
      adapters.log(t('core.backups', { path: write.backupDirectory }));
    if (
      transaction &&
      options.install &&
      (plan.install.required || plan.install.setupHusky)
    )
      await transaction.update('installing');
    const installation = options.install
      ? await adapters.install(
          plan.install,
          undefined,
          undefined,
          locale,
          transaction?.trackProcess,
        )
      : { status: 'skipped' as const };
    if (transaction)
      await transaction.update(
        installation.status === 'failed' ? 'install-failed' : 'complete',
      );
    if (installation.status === 'failed') {
      adapters.log(
        t('core.installFailed', {
          error: installation.error ?? '',
          root: plan.root,
          command: [plan.install.command, ...plan.install.args].join(' '),
        }),
      );
    } else if (!options.install && plan.install.required) {
      adapters.log(
        t('core.installPending', {
          root: plan.root,
          command: [plan.install.command, ...plan.install.args].join(' '),
        }),
      );
    } else {
      adapters.log(
        t('core.completed', {
          tools: plan.activeTools.join(', ') || t('core.noToolsChanged'),
          count: write.changed.length,
          status: t(`status.${installation.status}`),
        }),
      );
    }
    if (
      plan.install.setupHusky &&
      (!options.install || installation.setup === 'pending')
    ) {
      adapters.log(t('core.hookPending', { root: plan.root }));
    } else if (installation.setup === 'activated') {
      adapters.log(t('core.hookActivated'));
    }
    return {
      exitCode:
        installation.status === 'failed' ? 1 : plan.skipped.length ? 2 : 0,
      plan,
      write,
      installation,
    };
  } finally {
    await transaction?.release();
  }
}
