import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createTranslator, isLocale } from './index.js';
import type { Locale } from './index.js';

export interface SettingsLocation {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
}

export function languageSettingsPath(location: SettingsLocation = {}): string {
  const platform = location.platform ?? process.platform;
  const env = location.env ?? process.env;
  const home = location.home ?? homedir();
  const base =
    platform === 'win32'
      ? env.APPDATA || join(home, 'AppData', 'Roaming')
      : env.XDG_CONFIG_HOME || join(home, '.config');
  return join(base, 'vlint', 'config.json');
}

async function readDocument(
  path: string,
  locale: Locale = 'en',
): Promise<Record<string, unknown> | null> {
  const t = createTranslator(locale);
  let source: string;
  try {
    const info = await fs.lstat(path);
    if (info.isSymbolicLink() || !info.isFile())
      throw new Error(t('settings.unsafe', { path }));
    source = await fs.readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(t('settings.invalid', { path }));
  }
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !isLocale((value as Record<string, unknown>).locale)
  )
    throw new Error(t('settings.invalid', { path }));
  return value as Record<string, unknown>;
}

export async function loadLanguage(
  path = languageSettingsPath(),
): Promise<{ locale: Locale; warning?: string }> {
  try {
    const document = await readDocument(path);
    return { locale: (document?.locale as Locale) ?? 'en' };
  } catch (error) {
    return {
      locale: 'en',
      warning: createTranslator()('settings.warning', {
        path,
        error: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function saveLanguage(
  locale: Locale,
  path = languageSettingsPath(),
  displayLocale: Locale = 'en',
): Promise<void> {
  const t = createTranslator(displayLocale);
  if (!isLocale(locale))
    throw new Error(t('cli.invalidLocale', { value: String(locale) }));
  const document = await readDocument(path, displayLocale);
  if (document?.locale === locale) return;
  await fs.mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(
      temporary,
      `${JSON.stringify({ ...document, locale }, null, 2)}\n`,
      { flag: 'wx', mode: 0o600 },
    );
    // Recheck the destination before replacing it; never overwrite a link or a concurrent edit.
    const current = await readDocument(path, displayLocale);
    if (JSON.stringify(current) !== JSON.stringify(document))
      throw new Error(t('settings.changed', { path }));
    await fs.rename(temporary, path);
  } finally {
    await fs.unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
