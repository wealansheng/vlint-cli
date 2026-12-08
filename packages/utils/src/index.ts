import { createHash } from 'node:crypto';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import * as fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { applyEdits, modify } from 'jsonc-parser';
import { VlintError } from '@vlint/shared';
import type { ManifestPatch } from '@vlint/shared';

export {
  UiSourceError,
  UI_PATHS,
  ELEMENT_APIS,
  TAILWIND_CSS,
  parseSource,
  sourceImports,
  inspectViteSource,
  configureTailwind,
  hasTailwindPlugin,
  configureElementPlus,
  addStyleImport,
  importedStyles,
} from './ui-source.js';

export function hash(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

export function containedPath(
  root: string,
  path: string,
  locale: Locale = 'en',
): string {
  const t = createTranslator(locale);
  if (isAbsolute(path) || path.split(/[\\/]/).includes('..')) {
    throw new VlintError(t('utils.unsafePath', { path }));
  }
  const absolute = resolve(root, path);
  const rel = relative(root, absolute);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new VlintError(t('utils.escapedPath', { path }));
  }
  return absolute;
}

export function patchManifest(
  source: string,
  patches: ManifestPatch[],
): string {
  const match = source.match(/\n([\t ]+)"/);
  const indentation = match?.[1] ?? '  ';
  let content = source;
  for (const patch of patches) {
    content = applyEdits(
      content,
      modify(content, patch.path, patch.value, {
        formattingOptions: {
          insertSpaces: !indentation.includes('\t'),
          tabSize: indentation.includes('\t') ? 1 : indentation.length,
          eol: source.includes('\r\n') ? '\r\n' : '\n',
        },
      }),
    );
  }
  return content;
}

/** Inspect metadata through Node resolution without importing project modules. */
export async function inspectInstalledVersions(
  root: string,
  names: string[],
  io: Pick<typeof fs, 'readFile'> = fs,
): Promise<Record<string, string>> {
  const versions: Record<string, string> = {};
  const require = createRequire(join(root, 'package.json'));
  for (const name of names) {
    try {
      let entry: string;
      try {
        entry = require.resolve(`${name}/package.json`);
      } catch {
        entry = require.resolve(name);
      }
      let directory = dirname(entry);
      while (true) {
        try {
          const value = JSON.parse(
            await io.readFile(join(directory, 'package.json'), 'utf8'),
          );
          if (value.name === name && typeof value.version === 'string') {
            versions[name] = value.version;
            break;
          }
        } catch (error) {
          if (
            (error as NodeJS.ErrnoException).code !== 'ENOENT' &&
            !(error instanceof SyntaxError)
          )
            throw error;
        }
        const parent = dirname(directory);
        if (parent === directory) break;
        directory = parent;
      }
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== 'MODULE_NOT_FOUND' &&
        (error as NodeJS.ErrnoException).code !==
          'ERR_PACKAGE_PATH_NOT_EXPORTED'
      )
        throw error;
    }
  }
  return versions;
}
