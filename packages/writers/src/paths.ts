import * as fs from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import { containedPath, hash } from '@vlint/utils';
import { VlintError } from '@vlint/shared';
import type { FileSnapshot } from '@vlint/shared';

export function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

export async function validatePath(
  root: string,
  path: string,
  io: typeof fs,
  locale: Locale,
): Promise<string> {
  const t = createTranslator(locale);
  const absolute = containedPath(root, path, locale);
  const components = relative(root, absolute).split(sep);
  let current = root;
  for (const [index, component] of components.entries()) {
    current = join(current, component);
    try {
      const info = await io.lstat(current);
      if (info.isSymbolicLink())
        throw new VlintError(t('writer.symbolicLink', { path: current }), 2);
      if (index < components.length - 1 && !info.isDirectory())
        throw new VlintError(
          t('writer.expectedDirectory', { path: current }),
          2,
        );
      if (index === components.length - 1 && !info.isFile())
        throw new VlintError(t('writer.expectedFile', { path: current }), 2);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  return absolute;
}

export async function currentHash(
  path: string,
  io: typeof fs,
  locale: Locale,
): Promise<string | null> {
  try {
    const info = await io.lstat(path);
    if (info.isSymbolicLink() || !info.isFile())
      throw new VlintError(
        createTranslator(locale)('writer.unsafeFile', { path }),
        2,
      );
    return hash(await io.readFile(path));
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export async function validateSnapshot(
  guard: FileSnapshot,
  root: string,
  io: typeof fs,
  locale: Locale,
): Promise<void> {
  const path = isAbsolute(guard.path)
    ? guard.path
    : containedPath(root, guard.path, locale);
  // Ancestors are guard-only; never used as write targets.
  if ((await currentHash(path, io, locale)) !== guard.hash)
    throw new VlintError(
      createTranslator(locale)('writer.projectChanged', { path }),
      2,
    );
}

/** Flush bytes before publishing metadata or recovery content by rename. */
export async function durableFile(
  path: string,
  content: string | Buffer,
  mode: number,
  io: typeof fs,
): Promise<void> {
  await io.mkdir(dirname(path), { recursive: true });
  const handle = await io.open(path, 'wx', mode);
  try {
    await handle.writeFile(content);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await io.unlink(path).catch((cleanupError) => {
      if (!missing(cleanupError)) throw cleanupError;
    });
    throw error;
  } finally {
    await handle.close();
  }
}
