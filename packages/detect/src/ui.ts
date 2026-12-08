import * as fs from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import {
  configureElementPlus,
  hash,
  importedStyles,
  inspectViteSource,
  UiSourceError,
  UI_PATHS,
} from '@vlint/utils';
import type { FileSnapshot, PackageJson, UiSnapshot } from '@vlint/shared';

type UiIO = Pick<typeof fs, 'lstat' | 'readFile'>;
export const UI_PACKAGES = [
  'vite',
  'vue',
  'react',
  'element-plus',
  'unplugin-auto-import',
  'unplugin-vue-components',
  'tailwindcss',
  '@tailwindcss/vite',
];
const VITE_CONFIGS = ['js', 'mjs', 'ts', 'mts', 'cjs', 'cts'].map(
  (extension) => `vite.config.${extension}`,
);
const POSTCSS_CONFIGS = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'json']
  .map((extension) => `postcss.config.${extension}`)
  .concat([
    '.postcssrc',
    '.postcssrc.json',
    '.postcssrc.yaml',
    '.postcssrc.yml',
    '.postcssrc.js',
    '.postcssrc.cjs',
  ]);
const TAILWIND_CONFIGS = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map(
  (extension) => `tailwind.config.${extension}`,
);

/** Inspect only files reachable from a conventional Vite entry; never import user modules. */
export async function detectUi(
  root: string,
  manifest: PackageJson,
  files: Record<string, FileSnapshot>,
  guards: FileSnapshot[],
  io: UiIO,
  locale: Locale,
): Promise<UiSnapshot> {
  const t = createTranslator(locale);
  const ui: UiSnapshot = {
    viteConfigs: [],
    entry: null,
    styles: [],
    postcssConfigs: [],
    tailwindConfigs: [],
    issues: [],
    elementIssues: [],
    elementPlusReady: false,
  };
  const dependencies = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies,
  };
  if (!dependencies.vite) return ui;
  const read = async (name: string): Promise<FileSnapshot> => {
    if (files[name]) return files[name];
    if (
      name.split(/[\\/]/).includes('..') ||
      resolve(root, name) === root ||
      !resolve(root, name).startsWith(root + sep)
    )
      throw new Error(t('utils.unsafePath', { path: name }));
    let current = root;
    const parts = name.split('/');
    for (let index = 0; index < parts.length; index++) {
      current = join(current, parts[index]!);
      try {
        const stat = await io.lstat(current);
        if (
          stat.isSymbolicLink() ||
          (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())
        )
          throw new Error(t('detect.unsafe', { path: current }));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    let file: FileSnapshot;
    try {
      const bytes = await io.readFile(join(root, name));
      file = {
        path: join(root, name),
        content: new TextDecoder('utf-8', {
          fatal: true,
          ignoreBOM: true,
        }).decode(bytes),
        hash: hash(bytes),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      file = { path: join(root, name), content: null, hash: null };
    }
    files[name] = file;
    guards.push(file);
    return file;
  };
  const safely = async (name: string, issues: string[]) => {
    try {
      return await read(name);
    } catch (error) {
      issues.push(
        t('ui.path', {
          path: name,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return null;
    }
  };
  for (const name of VITE_CONFIGS) {
    const file = await safely(name, ui.issues);
    if (file?.content !== null && file?.content !== undefined)
      ui.viteConfigs.push(name);
  }
  if (
    ui.viteConfigs.length !== 1 ||
    /\.(cjs|cts)$/.test(ui.viteConfigs[0] ?? '')
  )
    ui.issues.push(t('ui.configShape'));
  if (
    Object.entries(manifest.scripts ?? {}).some(
      ([name, value]) => /ssr/i.test(name) || /--ssr\b/.test(value),
    )
  )
    ui.issues.push(t('ui.ssr'));
  if (!ui.issues.length) {
    const config = ui.viteConfigs[0]!;
    try {
      inspectViteSource(files[config]!.content!, config);
    } catch (error) {
      ui.issues.push(
        error instanceof UiSourceError ? t(error.key) : t('ui.parse'),
      );
    }
  }
  const entryIssues: string[] = [];
  const html = await safely('index.html', entryIssues);
  const scripts = [
    ...(html?.content ?? '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi),
  ].filter((match) => /(?:^|\s)type\s*=\s*(['"])module\1/i.test(match[1]!));
  if (scripts.length === 1) {
    const value = scripts[0]![1]!.match(
      /(?:^|\s)src\s*=\s*(['"])([^'"]+)\1/i,
    )?.[2];
    const name = value?.replace(/^\.?\//, '');
    if (
      name &&
      /^src\/[\w./ -]+\.(?:js|ts|jsx|tsx)$/.test(name) &&
      !name.split('/').includes('..') &&
      !scripts[0]![2]!.trim()
    ) {
      const file = await safely(name, entryIssues);
      if (file?.content !== null && file?.content !== undefined)
        ui.entry = name;
    }
  }
  if (!ui.entry) entryIssues.push(t('ui.entry'));
  const styleQueue: string[] = [];
  for (const link of (html?.content ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .matchAll(/<link\b([^>]*)>/gi)) {
    if (!/(?:^|\s)rel\s*=\s*(['"])stylesheet\1/i.test(link[1]!)) continue;
    const href = link[1]!.match(/(?:^|\s)href\s*=\s*(['"])([^'"]+)\1/i)?.[2];
    if (href && !/^(?:https?:)?\/\//.test(href)) {
      if (
        /^(?:\.?\/)?src\/[\w./ -]+\.css$/.test(href) &&
        !href.split('/').includes('..')
      )
        styleQueue.push(href.replace(/^\.?\//, ''));
      else entryIssues.push(t('ui.styles'));
    }
  }
  if (ui.entry) {
    try {
      for (const specifier of importedStyles(
        files[ui.entry]!.content!,
        ui.entry,
      )) {
        if (specifier.startsWith('.'))
          styleQueue.push(
            relative(
              root,
              resolve(root, dirname(ui.entry), specifier),
            ).replaceAll('\\', '/'),
          );
        else if (specifier.startsWith('/src/'))
          styleQueue.push(specifier.slice(1));
        else if (
          specifier.startsWith('@/') ||
          specifier.startsWith('~/') ||
          specifier.includes('tailwind')
        )
          entryIssues.push(t('ui.styles'));
      }
    } catch (error) {
      entryIssues.push(
        error instanceof UiSourceError ? t(error.key) : t('ui.styles'),
      );
    }
  }
  while (styleQueue.length) {
    const name = styleQueue.shift()!;
    if (ui.styles.includes(name)) continue;
    if (ui.styles.length >= 32) {
      entryIssues.push(t('ui.styles'));
      break;
    }
    const file = await safely(name, entryIssues);
    if (!file || file.content === null) {
      entryIssues.push(t('ui.styles'));
      continue;
    }
    ui.styles.push(name);
    if (extname(name) === '.css')
      for (const match of file.content
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g)) {
        if (match[1]!.startsWith('.'))
          styleQueue.push(
            relative(root, resolve(root, dirname(name), match[1]!)).replaceAll(
              '\\',
              '/',
            ),
          );
        else if (
          !match[1]!.startsWith('tailwindcss') &&
          !/^https?:\/\//.test(match[1]!)
        )
          entryIssues.push(t('ui.styles'));
      }
  }
  for (const name of POSTCSS_CONFIGS) {
    const file = await safely(name, entryIssues);
    if (file?.content !== null && file?.content !== undefined)
      ui.postcssConfigs.push(name);
  }
  for (const name of TAILWIND_CONFIGS) {
    const file = await safely(name, entryIssues);
    if (file?.content !== null && file?.content !== undefined)
      ui.tailwindConfigs.push(name);
  }
  if (manifest.postcss !== undefined)
    ui.postcssConfigs.push('package.json#postcss');
  await safely(UI_PATHS.css, entryIssues);
  for (const name of [
    UI_PATHS.autoTypes,
    UI_PATHS.componentTypes,
    'auto-imports.d.ts',
    'components.d.ts',
  ])
    await safely(name, ui.elementIssues!);
  if (entryIssues.length) ui.entryIssue = [...new Set(entryIssues)].join('; ');
  if (!ui.issues.length && !ui.elementIssues!.length) {
    const name = ui.viteConfigs[0]!;
    const typescript = ui.entry
      ? /\.tsx?$/.test(ui.entry)
      : !!dependencies.typescript;
    try {
      ui.elementPlusReady =
        configureElementPlus(files[name]!.content!, typescript, name) ===
        files[name]!.content;
    } catch {
      /* Nonstandard plugin options remain a tool-specific conflict. */
    }
  }
  return ui;
}
