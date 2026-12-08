import { Command, Option } from 'commander';
import { run } from './index.js';
import { VlintError } from '@vlint/shared';
import type { CliOptions } from '@vlint/shared';
import packageJson from '../../../package.json' with { type: 'json' };

const program = new Command()
  .name('vlint')
  .description(
    'Safely introduce lint tooling and optional Git hooks into a project',
  )
  .version(packageJson.version)
  .option(
    '--cwd <path>',
    'target directory containing package.json',
    process.cwd(),
  )
  .option('--dry-run', 'preview changes without writing or installing', false)
  .option('-y, --yes', 'use safe defaults; preserve conflicting tools', false)
  .option('--no-install', 'write configuration without installing dependencies')
  .option('--lint-staged', 'configure staged-file linting', false)
  .option('--husky', 'configure Husky pre-commit hooks and lint-staged', false)
  .addOption(
    new Option(
      '--package-manager <manager>',
      'resolve ambiguous npm/pnpm detection',
    ).choices(['npm', 'pnpm']),
  )
  .action(async (options: CliOptions) => {
    try {
      process.exitCode = (await run(options)).exitCode;
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = error instanceof VlintError ? error.exitCode : 1;
    }
  });

await program.parseAsync();
