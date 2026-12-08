import * as fs from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import { parse as parseSfc } from '@vue/compiler-sfc';
import {
  hash,
  inspectViteCss,
  isAutoprefixerOnly,
  POSTCSS_CONFIGS,
  STYLELINT_CONFIGS,
  StyleSourceError,
} from '@vlint/utils';
import type {
  FileSnapshot,
  PackageJson,
  ProjectSnapshot,
  StyleDialect,
  StyleSnapshot,
  Tool,
} from '@vlint/shared';

type StyleIO = Pick<typeof fs, 'lstat' | 'readFile' | 'readdir'>;
const IGNORED = new Set([
  'node_modules',
  '.git',
  '.cache',
  '.turbo',
  '.vlint',
  '.husky',
  'dist',
  'build',
  'coverage',
  'test',
  'tests',
  '__tests__',
  'e2e',
  '.next',
  '.nuxt',
]);

/** Read styles and configuration as data, without loading configuration or following links. */
export async function detectStyles(
  root: string,
  manifest: PackageJson,
  files: Record<string, FileSnapshot>,
  guards: FileSnapshot[],
  configs: Record<Tool, string[]>,
  inherited: Record<Tool, string[]>,
  io: StyleIO,
  locale: Locale,
  ui?: ProjectSnapshot['ui'],
): Promise<StyleSnapshot> {
  const t = createTranslator(locale);
  const result: StyleSnapshot = {
    dialects: ['css'],
    issues: [],
    postcssIssues: [],
    autoprefixerOnly: false,
    ignoredPaths: [],
  };
  const read = async (
    path: string,
    issues: string[],
  ): Promise<FileSnapshot | null> => {
    const known = guards.find((file) => file.path === path);
    if (known) return known;
    try {
      let file: FileSnapshot;
      try {
        const stat = await io.lstat(path);
        if (stat.isSymbolicLink() || !stat.isFile())
          throw new Error(t('detect.unsafe', { path }));
        if (stat.size > 1024 * 1024) throw new Error(t('style.scan'));
        const bytes = await io.readFile(path);
        file = {
          path,
          content: new TextDecoder('utf-8', {
            fatal: true,
            ignoreBOM: true,
          }).decode(bytes),
          hash: hash(bytes),
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        file = { path, content: null, hash: null };
      }
      guards.push(file);
      if (dirname(path) === root || path.startsWith(root + sep))
        files[relative(root, path).replaceAll('\\', '/')] = file;
      return file;
    } catch (error) {
      issues.push(
        t('style.read', {
          path,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return null;
    }
  };
  let directory = root;
  while (true) {
    for (const [tool, candidates] of [
      ['stylelint', STYLELINT_CONFIGS],
      ['postcss', POSTCSS_CONFIGS],
    ] as const) {
      const issues =
        tool === 'stylelint' ? result.issues : result.postcssIssues;
      for (const name of candidates) {
        const file = await read(join(directory, name), issues);
        if (file?.content !== null && file?.content !== undefined)
          (directory === root ? configs[tool] : inherited[tool]).push(
            directory === root ? name : file.path,
          );
      }
    }
    const manifestFile = await read(
      join(directory, 'package.json'),
      result.postcssIssues,
    );
    if (manifestFile?.content) {
      try {
        const document =
          directory === root
            ? manifest
            : JSON.parse(manifestFile.content.replace(/^\uFEFF/, ''));
        for (const tool of ['stylelint', 'postcss'] as const)
          if (document[tool] !== undefined)
            (directory === root ? configs[tool] : inherited[tool]).push(
              `${directory === root ? '' : directory + '/'}package.json#${tool}`,
            );
      } catch {
        result.postcssIssues.push(
          t('detect.invalidJson', { path: manifestFile.path }),
        );
      }
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  await read(join(root, '.stylelintignore'), result.issues);
  if (ui) {
    // An unreadable Vite configuration cannot prove an external PostCSS pipeline safe.
    if (ui.viteIssues?.length) result.viteIssue = ui.viteIssues.join('; ');
    if (
      Object.values(manifest.scripts ?? {}).some((command) =>
        /\bvite\b.*--(?:config|root)(?:\s|=)/.test(command),
      )
    )
      result.viteIssue = t('style.viteCss');
    if (ui.viteConfigs.length > 1) result.viteIssue = t('ui.configShape');
    for (const name of ui.viteConfigs) {
      try {
        inspectViteCss(files[name]!.content!, name);
      } catch (error) {
        result.viteIssue =
          error instanceof StyleSourceError ? t(error.key) : t('style.viteCss');
      }
    }
  }
  if (configs.postcss.length === 1 && !inherited.postcss.length) {
    const path = configs.postcss[0]!;
    const source = files[path]?.content;
    if (source) result.autoprefixerOnly = isAutoprefixerOnly(source, path);
  }
  const dialects = new Set<StyleDialect>(['css']);
  if ({ ...manifest.dependencies, ...manifest.devDependencies }.vue)
    dialects.add('vue');
  let visited = 0;
  const scan = async (folder: string) => {
    const entries = await io.readdir(folder, { withFileTypes: true });
    for (const entry of entries) {
      if (++visited > 10000) throw new Error(t('style.scan'));
      if (
        IGNORED.has(entry.name) ||
        /\.(?:test|spec|e2e-spec)\.[^/]+$/.test(entry.name)
      )
        continue;
      const path = join(folder, entry.name);
      const name = relative(root, path).replaceAll('\\', '/');
      if (entry.isSymbolicLink()) {
        result.ignoredPaths!.push(name, `${name}/**`);
        continue;
      }
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.')) await scan(path);
        continue;
      }
      const extension = extname(entry.name).slice(1);
      if (!['css', 'scss', 'sass', 'less', 'vue'].includes(extension)) continue;
      dialects.add(extension as StyleDialect);
      const file = await read(resolve(path), result.issues);
      if (extension === 'vue' && file?.content) {
        const parsed = parseSfc(file.content, {
          filename: name,
          sourceMap: false,
          ignoreEmpty: false,
        });
        if (parsed.errors.length)
          result.issues.push(t('style.vueParse', { path: name }));
        for (const block of parsed.descriptor.styles) {
          const language = block.lang ?? 'css';
          if (['css', 'scss', 'sass', 'less'].includes(language))
            dialects.add(language as StyleDialect);
          else result.issues.push(t('style.syntax', { syntax: language }));
        }
      }
    }
  };
  try {
    await scan(root);
  } catch (error) {
    result.issues.push(
      t('style.read', {
        path: root,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  result.dialects = [...dialects].sort() as StyleDialect[];
  return result;
}
