import { createHash } from 'node:crypto';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import * as fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { applyEdits, modify } from 'jsonc-parser';
import { VlintError } from '@vlint/shared';
import type { InstalledMetadata, ManifestPatch } from '@vlint/shared';

export {
  STYLELINT_CONFIGS,
  POSTCSS_CONFIGS,
  STYLE_PACKAGES,
  POSTCSS_TEMPLATE,
  StyleSourceError,
  configurePostcss,
  isAutoprefixerOnly,
  inspectViteCss,
  inspectStylelintConfig,
} from './style-source.js';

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
  const metadata = await inspectInstalledMetadata(root, names, io);
  return Object.fromEntries(
    Object.entries(metadata).map(([name, item]) => [name, item.version]),
  );
}

export async function inspectInstalledMetadata(
  root: string,
  names: string[],
  io: Pick<typeof fs, 'readFile'> = fs,
): Promise<Record<string, InstalledMetadata>> {
  const versions: Record<string, InstalledMetadata> = {};
  const require = createRequire(join(root, 'package.json'));
  for (const name of names) {
    try {
      // Package metadata may be hidden behind import-only exports. Read it without loading code.
      let search = root;
      let metadataFound = false;
      while (true) {
        try {
          const value = JSON.parse(
            await io.readFile(
              join(search, 'node_modules', name, 'package.json'),
              'utf8',
            ),
          );
          if (value.name === name && typeof value.version === 'string') {
            versions[name] = {
              version: value.version,
              ...(typeof value.engines?.node === 'string'
                ? { node: value.engines.node }
                : {}),
              ...(value.peerDependencies &&
              typeof value.peerDependencies === 'object'
                ? {
                    peers: Object.fromEntries(
                      Object.entries(value.peerDependencies).filter(
                        (entry): entry is [string, string] =>
                          typeof entry[1] === 'string',
                      ),
                    ),
                  }
                : {}),
              optionalPeers: Object.keys(
                value.peerDependenciesMeta ?? {},
              ).filter((peer) => value.peerDependenciesMeta[peer]?.optional),
            };
            metadataFound = true;
            break;
          }
        } catch (error) {
          if (
            (error as NodeJS.ErrnoException).code !== 'ENOENT' &&
            (error as NodeJS.ErrnoException).code !== 'ENOTDIR'
          )
            throw error;
        }
        const parent = dirname(search);
        if (parent === search) break;
        search = parent;
      }
      if (metadataFound) continue;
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
            versions[name] = {
              version: value.version,
              ...(typeof value.engines?.node === 'string'
                ? { node: value.engines.node }
                : {}),
              ...(value.peerDependencies &&
              typeof value.peerDependencies === 'object'
                ? {
                    peers: Object.fromEntries(
                      Object.entries(value.peerDependencies).filter(
                        (entry): entry is [string, string] =>
                          typeof entry[1] === 'string',
                      ),
                    ),
                  }
                : {}),
              optionalPeers: Object.keys(
                value.peerDependenciesMeta ?? {},
              ).filter((name) => value.peerDependenciesMeta[name]?.optional),
            };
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
