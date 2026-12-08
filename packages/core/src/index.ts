import { createPatch } from 'diff';
import { detectProject } from '@vlint/detect';
import { generatePlan } from '@vlint/generators';
import { resolveChoices, confirmPlan } from '@vlint/prompts';
import { applyPlan } from '@vlint/writers';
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

export function renderPlan(plan: ChangePlan): string {
  const lines = [
    `Project: ${plan.root}`,
    `Tools: ${plan.activeTools.join(', ') || 'none'}`,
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
      `Dependency: ${dependency.name} (supported ${dependency.supported})`,
    );
  for (const item of plan.skipped)
    lines.push(`Skipped ${item.tool}: ${item.reasons.join('; ')}`);
  for (const warning of plan.warnings) lines.push(`Warning: ${warning}`);
  lines.push(
    plan.install.required
      ? `Install command: ${plan.install.command} install (in ${plan.install.cwd})`
      : 'Dependencies already satisfied; no installation needed.',
  );
  if (!plan.files.length) lines.push('No file changes.');
  if (plan.install.setupHusky)
    lines.push(`Hook setup command: node .husky/install.mjs (in ${plan.root})`);
  return lines.join('\n');
}

export async function run(
  options: CliOptions,
  overrides: Partial<CoreAdapters> = {},
): Promise<RunResult> {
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
    throw new VlintError(
      'Non-interactive terminal: pass --yes to accept safe defaults.',
      2,
    );
  const snapshot = await adapters.detect(options.cwd);
  const choices = await adapters.choose(snapshot, options);
  const plan = adapters.generate(snapshot, choices);
  adapters.log(renderPlan(plan));
  if (options.dryRun) {
    adapters.log('Dry run: no files written and no dependencies installed.');
    return {
      exitCode: plan.skipped.length ? 2 : 0,
      plan,
      write: null,
      installation: null,
    };
  }
  if (
    !options.yes &&
    (plan.files.length ||
      (options.install && (plan.install.required || plan.install.setupHusky)))
  )
    await adapters.confirm();
  const write = await adapters.write(plan);
  if (write.backupDirectory) adapters.log(`Backups: ${write.backupDirectory}`);
  const installation = options.install
    ? await adapters.install(plan.install)
    : { status: 'skipped' as const };
  if (installation.status === 'failed') {
    adapters.log(
      `Configuration saved; dependencies are pending installation. ${installation.error ?? ''}\nRetry in ${plan.root}: ${plan.install.command} install`,
    );
  } else if (!options.install && plan.install.required) {
    adapters.log(
      `Configuration saved; dependencies are pending installation. Run in ${plan.root}: ${plan.install.command} install`,
    );
  } else {
    adapters.log(
      `Completed: ${plan.activeTools.join(', ') || 'no tools changed'}; ${write.changed.length} file(s) changed; installation ${installation.status}.`,
    );
  }
  if (
    plan.install.setupHusky &&
    (!options.install || installation.setup === 'pending')
  ) {
    adapters.log(
      `Husky hooks are pending activation. After installing dependencies, run in ${plan.root}: node .husky/install.mjs`,
    );
  } else if (installation.setup === 'activated') {
    adapters.log('Husky pre-commit hook activated.');
  }
  return {
    exitCode:
      installation.status === 'failed' ? 1 : plan.skipped.length ? 2 : 0,
    plan,
    write,
    installation,
  };
}
