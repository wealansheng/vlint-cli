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
import { configureCommandHelp } from './command-help.js';
import { VlintError } from '@vlint/shared';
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
  .option('--lint-staged', t('cli.lintStaged'), false)
  .option('--husky', t('cli.husky'), false)
  .option('--element-plus', t('cli.elementPlus'), false)
  .option('--tailwind', t('cli.tailwind'), false)
  .option('--stylelint', t('cli.stylelint'), false)
  .option('--postcss', t('cli.postcss'), false)
  .option('--sass', t('cli.sass'), false)
  .option('--less', t('cli.less'), false)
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
