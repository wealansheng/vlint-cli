import {
  Argument,
  Command,
  CommanderError,
  InvalidArgumentError,
  Option,
} from 'commander';
import { createTranslator, isLocale } from '@vlint/i18n';
import {
  languageSettingsPath,
  loadLanguage,
  saveLanguage,
} from '@vlint/i18n/settings';
import { run } from './index.js';
import { recoverTransaction } from '@vlint/writers';
import { configureCommandHelp } from './command-help.js';
import { INTEGRATIONS, VlintError } from '@vlint/shared';
import type { CliOptions } from '@vlint/shared';
import packageJson from '../../../package.json' with { type: 'json' };

const settings = await loadLanguage();
const locale = settings.locale;
const t = createTranslator(locale);
if (settings.warning) console.error(settings.warning);

const program = configureCommandHelp(new Command(), locale)
  .name('vlint')
  .description(t('cli.description'))
  .version(packageJson.version, '-V, --version', t('cli.version'))
  .option('--cwd <path>', t('cli.cwd'), process.cwd())
  .option('--dry-run', t('cli.dryRun'), false)
  .option('-y, --yes', t('cli.yes'), false)
  .option('--no-install', t('cli.noInstall'))
  .addOption(
    new Option('--package-manager <manager>', t('cli.manager'))
      .choices(['npm', 'pnpm'])
      .argParser((value: string) => {
        if (value !== 'npm' && value !== 'pnpm')
          throw new InvalidArgumentError(t('cli.invalidManager', { value }));
        return value;
      }),
  )
  .exitOverride()
  .action(async (options: CliOptions) => {
    process.exitCode = (await run({ ...options, locale })).exitCode;
  });

for (const integration of INTEGRATIONS)
  if ('flag' in integration)
    program.option(integration.flag, t(integration.message), false);

configureCommandHelp(program.command('recover'), locale)
  .description(t('transaction.description'))
  .option('--cwd <path>', t('cli.cwd'))
  .option('--dry-run', t('cli.dryRun'), false)
  .action(async (options: { cwd?: string; dryRun?: boolean }) => {
    const result = await recoverTransaction(
      options.cwd ?? program.opts<CliOptions>().cwd,
      locale,
      options.dryRun || program.opts<CliOptions>().dryRun,
    );
    console.log(t(`transaction.${result}`));
  });

const language = configureCommandHelp(
  program.command('language'),
  locale,
).description(t('cli.language'));
language.action(() => language.help());

configureCommandHelp(language.command('set'), locale)
  .description(t('cli.languageSet'))
  .addArgument(
    new Argument('<locale>', t('cli.locale'))
      .choices(['zh', 'en'])
      .argParser((value: string) => {
        if (!isLocale(value))
          throw new InvalidArgumentError(t('cli.invalidLocale', { value }));
        return value;
      }),
  )
  .action(async (value: string) => {
    if (!isLocale(value))
      throw new VlintError(t('cli.invalidLocale', { value }), 2);
    const path = languageSettingsPath();
    try {
      await saveLanguage(value, path, locale);
    } catch (error) {
      throw new VlintError(
        t('settings.saveFailed', {
          path,
          error: error instanceof Error ? error.message : String(error),
        }),
        1,
      );
    }
    console.log(createTranslator(value)('cli.languageSaved', { path }));
  });

try {
  await program.parseAsync();
} catch (error) {
  if (error instanceof CommanderError) {
    process.exitCode = error.exitCode === 0 ? 0 : 2;
  } else {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = error instanceof VlintError ? error.exitCode : 1;
  }
}
