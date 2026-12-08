import { Help } from 'commander';
import type { Command } from 'commander';
import { createTranslator } from '@vlint/i18n';
import type { Locale, MessageKey } from '@vlint/i18n';

/** Commander formatting only; project paths, values and third-party errors stay intact. */
export function configureCommandHelp(
  command: Command,
  locale: Locale,
): Command {
  const t = createTranslator(locale);
  const titles = {
    'Usage:': 'cli.usageTitle',
    'Arguments:': 'cli.argumentsTitle',
    'Options:': 'cli.optionsTitle',
    'Commands:': 'cli.commandsTitle',
    'Global Options:': 'cli.globalOptionsTitle',
  } as const satisfies Record<string, MessageKey>;
  command.helpOption('-h, --help', t('cli.help'));
  command.addHelpCommand('help [command]', t('cli.helpCommand'));
  command.showSuggestionAfterError(false);
  command.configureHelp({
    styleTitle(title) {
      return title in titles ? t(titles[title as keyof typeof titles]) : title;
    },
    optionDescription(option) {
      return Help.prototype.optionDescription
        .call(this, option)
        .replace(/\(choices: /g, `(${t('cli.choices')} `)
        .replace(/([,(]) default: /g, `$1 ${t('cli.default')} `)
        .replace(/\(default: /g, `(${t('cli.default')} `);
    },
    argumentDescription(argument) {
      return Help.prototype.argumentDescription
        .call(this, argument)
        .replace(/\(choices: /g, `(${t('cli.choices')} `)
        .replace(/\(default: /g, `(${t('cli.default')} `);
    },
  });
  command.configureOutput({
    outputError: (message, write) => write(commandError(message, locale)),
  });
  return command;
}

function commandError(message: string, locale: Locale): string {
  if (locale === 'en') return message;
  const t = createTranslator(locale);
  const body = message.replace(/^error: /, '').trimEnd();
  let result = body;
  let match: RegExpMatchArray | null;
  if ((match = body.match(/^unknown option '(.+)'$/)))
    result = t('cli.unknownOption', { value: match[1]! });
  else if ((match = body.match(/^unknown command '(.+)'$/)))
    result = t('cli.unknownCommand', { value: match[1]! });
  else if ((match = body.match(/^missing required argument '(.+)'$/)))
    result = t('cli.missingArgument', { value: match[1]! });
  else if ((match = body.match(/^option '(.+)' argument missing$/)))
    result = t('cli.missingOptionArgument', { value: match[1]! });
  else if (
    (match = body.match(
      /^command-argument value '(.+)' is invalid for argument '(.+)'.(.*)$/s,
    ))
  )
    result = `${t('cli.invalidArgument', { value: match[1]!, name: match[2]! })}${match[3]}`;
  else if (
    (match = body.match(/^option '(.+)' argument '(.+)' is invalid.(.*)$/s))
  )
    result = `${t('cli.invalidOption', { name: match[1]!, value: match[2]! })}${match[3]}`;
  else if (
    (match = body.match(
      /^too many arguments(?: for '(.+)')?\. Expected (\d+) arguments? but got (\d+)\.$/,
    ))
  )
    result = t('cli.excessArguments', {
      command: match[1] ? `（${match[1]}）` : '',
      expected: match[2]!,
      received: match[3]!,
    });
  return `${t('cli.error')} ${result}\n`;
}
