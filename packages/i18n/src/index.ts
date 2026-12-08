import { en } from './en.js';
import { zh } from './zh.js';

export type Locale = 'zh' | 'en';
export type MessageKey = keyof typeof en;
export type MessageCatalog = { [K in MessageKey]: string };
type Parameters<S extends string> =
  S extends `${string}{${infer P}}${infer Rest}` ? P | Parameters<Rest> : never;
type MessageArguments<K extends MessageKey> = [
  Parameters<(typeof en)[K]>,
] extends [never]
  ? []
  : [parameters: Record<Parameters<(typeof en)[K]>, string | number>];

export function isLocale(value: unknown): value is Locale {
  return value === 'zh' || value === 'en';
}

/** Pure and explicit: importing translations never reads settings or changes state. */
export function createTranslator(locale: Locale = 'en') {
  const catalog: MessageCatalog = locale === 'zh' ? zh : en;
  return <K extends MessageKey>(
    key: K,
    ...args: MessageArguments<K>
  ): string => {
    const parameters = args[0] as Record<string, string | number> | undefined;
    return catalog[key].replace(/\{([^{}]+)\}/g, (_, name: string) =>
      String(parameters?.[name] ?? `{${name}}`),
    );
  };
}
