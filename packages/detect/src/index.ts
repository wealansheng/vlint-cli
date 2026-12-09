import * as fs from 'node:fs/promises';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import { dirname, join, relative, resolve } from 'node:path';
import { parseAllDocuments } from 'yaml';
import { hash, inspectInstalledMetadata, STYLE_PACKAGES } from '@vlint/utils';
import { VlintError } from '@vlint/shared';
import { inspectGit } from './git.js';
import { detectUi, UI_PACKAGES } from './ui.js';
import { detectStyles } from './styles.js';
import type {
  FileSnapshot,
  PackageJson,
  ProjectSnapshot,
  Tool,
} from '@vlint/shared';

export const ESLINT_CONFIGS = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map(
  (ext) => `eslint.config.${ext}`,
);
export const LEGACY_CONFIGS = [
  '.eslintrc',
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.eslintrc.json',
  '.eslintrc.yaml',
  '.eslintrc.yml',
  '.eslintignore',
];
export const PRETTIER_CONFIGS = [
  '.prettierrc',
  ...[
    'json',
    'json5',
    'yml',
    'yaml',
    'js',
    'cjs',
    'mjs',
    'toml',
    'ts',
    'mts',
    'cts',
  ].map((ext) => `.prettierrc.${ext}`),
  ...['js', 'cjs', 'mjs', 'ts', 'mts', 'cts'].map(
    (ext) => `prettier.config.${ext}`,
  ),
];
export const STAGED_CONFIGS = [
  'lint-staged.config.js',
  'lint-staged.config.mjs',
  'lint-staged.config.cjs',
  'lint-staged.config.ts',
  'lint-staged.config.mts',
  'lint-staged.config.cts',
  '.lintstagedrc',
  '.lintstagedrc.json',
  '.lintstagedrc.yaml',
  '.lintstagedrc.yml',
  '.lintstagedrc.js',
  '.lintstagedrc.cjs',
  '.lintstagedrc.mjs',
  '.lintstagedrc.ts',
  '.lintstagedrc.mts',
  '.lintstagedrc.cts',
];
const LEGACY_HUSKY_CONFIGS = [
  '.huskyrc',
  '.huskyrc.json',
  '.huskyrc.js',
  '.huskyrc.cjs',
  '.huskyrc.yml',
  '.huskyrc.yaml',
  'husky.config.js',
  'husky.config.cjs',
];
const LOCKS = [
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
];
const CANDIDATES = [
  'package.json',
  ...ESLINT_CONFIGS,
  ...LEGACY_CONFIGS,
  ...PRETTIER_CONFIGS,
  ...STAGED_CONFIGS,
  ...LEGACY_HUSKY_CONFIGS,
  'scripts/vlint-staged.mjs',
  '.husky/pre-commit',
  '.husky/install.mjs',
  '.husky/.gitignore',
  '.prettierignore',
  '.gitignore',
  'tsconfig.json',
  'pnpm-workspace.yaml',
  '.yarnrc.yml',
  ...LOCKS,
];
type DetectIO = Pick<typeof fs, 'readFile' | 'lstat' | 'realpath' | 'readdir'>;

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function snapshotFile(
  path: string,
  io: DetectIO,
  locale: Locale,
): Promise<FileSnapshot> {
  const t = createTranslator(locale);
  try {
    const stat = await io.lstat(path);
    if (stat.isSymbolicLink() || !stat.isFile())
      throw new VlintError(t('detect.unsafe', { path }), 2);
    const bytes = await io.readFile(path);
    // bun.lockb is only a package-manager signal, not a text configuration.
    const content = path.endsWith('bun.lockb')
      ? ''
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
          bytes,
        );
    return { path, content, hash: hash(bytes), mode: stat.mode };
  } catch (error) {
    if (missing(error)) return { path, content: null, hash: null };
    throw error;
  }
}

function parseManifest(
  content: string,
  path: string,
  locale: Locale,
): PackageJson {
  const t = createTranslator(locale);
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch {
    throw new VlintError(t('detect.invalidJson', { path }), 2);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new VlintError(t('detect.expectedObject', { path }), 2);
  const manifest = parsed as PackageJson;
  for (const field of [
    'scripts',
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ] as const) {
    const value = manifest[field];
    if (
      value !== undefined &&
      (!value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.values(value).some((item) => typeof item !== 'string'))
    ) {
      throw new VlintError(t('detect.invalidField', { field }), 2);
    }
  }
  if (
    manifest.packageManager !== undefined &&
    typeof manifest.packageManager !== 'string'
  )
    throw new VlintError(t('detect.invalidManager'), 2);
  if (
    manifest.engines !== undefined &&
    (!manifest.engines ||
      typeof manifest.engines !== 'object' ||
      Array.isArray(manifest.engines) ||
      (manifest.engines.node !== undefined &&
        typeof manifest.engines.node !== 'string'))
  )
    throw new VlintError(t('detect.invalidEngine'), 2);
  return manifest;
}

export async function detectProject(
  target: string,
  io: DetectIO = fs,
  locale: Locale = 'en',
): Promise<ProjectSnapshot> {
  const t = createTranslator(locale);
  const root = await io.realpath(resolve(target));
  const local = await Promise.all(
    CANDIDATES.map((name) => snapshotFile(join(root, name), io, locale)),
  );
  const files = Object.fromEntries(
    local.map((file) => [
      relative(root, file.path).replaceAll('\\', '/'),
      file,
    ]),
  );
  const packageFile = files['package.json']!;
  if (packageFile.content === null)
    throw new VlintError(t('detect.noManifest', { root }), 2);
  const manifest = parseManifest(packageFile.content, packageFile.path, locale);
  const guards = [...local];
  const blockers: string[] = [];
  const warnings: string[] = [];
  const inheritedConfigs: Record<Tool, string[]> = {
    stylelint: [],
    postcss: [],
    sass: [],
    less: [],
    eslint: [],
    prettier: [],
    'lint-staged': [],
    husky: [],
  };
  let directory = root;
  while (true) {
    let parentManifest = manifest;
    if (directory !== root) {
      const parentFiles = await Promise.all(
        [
          'package.json',
          'pnpm-workspace.yaml',
          ...ESLINT_CONFIGS,
          ...LEGACY_CONFIGS,
          ...PRETTIER_CONFIGS,
          ...STAGED_CONFIGS,
          '.prettierignore',
        ].map((name) => snapshotFile(join(directory, name), io, locale)),
      );
      guards.push(...parentFiles);
      const parentPackage = parentFiles.find(
        (file) => file.path === join(directory, 'package.json'),
      )!;
      parentManifest =
        parentPackage.content === null
          ? {}
          : parseManifest(parentPackage.content, parentPackage.path, locale);
      for (const file of parentFiles.filter((file) => file.content !== null)) {
        const basename = relative(directory, file.path);
        if (
          ESLINT_CONFIGS.includes(basename) ||
          LEGACY_CONFIGS.includes(basename)
        )
          inheritedConfigs.eslint.push(file.path);
        if (
          PRETTIER_CONFIGS.includes(basename) ||
          basename === '.prettierignore'
        )
          inheritedConfigs.prettier.push(file.path);
        if (STAGED_CONFIGS.includes(basename))
          inheritedConfigs['lint-staged'].push(file.path);
      }
      if (parentManifest.eslintConfig !== undefined)
        inheritedConfigs.eslint.push(`${directory}/package.json#eslintConfig`);
      if (parentManifest.prettier !== undefined)
        inheritedConfigs.prettier.push(`${directory}/package.json#prettier`);
      if (parentManifest['lint-staged'] !== undefined)
        inheritedConfigs['lint-staged'].push(
          `${directory}/package.json#lint-staged`,
        );
    }
    const workspaceFile = guards.find(
      (file) => file.path === join(directory, 'pnpm-workspace.yaml'),
    );
    if (
      parentManifest.workspaces !== undefined ||
      (workspaceFile?.content !== null && workspaceFile?.content !== undefined)
    ) {
      blockers.push(t('detect.workspace', { path: directory }));
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }

  const dependencies = {
    ...manifest.peerDependencies,
    ...manifest.optionalDependencies,
    ...manifest.dependencies,
    ...manifest.devDependencies,
  };
  const has = (name: string) => Object.hasOwn(dependencies, name);
  const ambiguities: string[] = [];
  if (has('vue') && has('react'))
    ambiguities.push(t('detect.ambiguousFramework'));
  const framework = has('vue') ? 'vue' : has('react') ? 'react' : 'none';
  if (has('next') || has('nuxt') || has('@nuxt/kit'))
    blockers.push(t('detect.unsupportedFramework'));
  const signals: string[] = [];
  if (manifest.packageManager)
    signals.push(manifest.packageManager.split('@')[0]!);
  const devManager = (
    manifest.devEngines as { packageManager?: { name?: unknown } } | undefined
  )?.packageManager?.name;
  if (typeof devManager === 'string') signals.push(devManager);
  for (const lock of LOCKS)
    if (files[lock]?.content !== null)
      signals.push(
        lock.startsWith('pnpm')
          ? 'pnpm'
          : lock.startsWith('yarn')
            ? 'yarn'
            : lock.startsWith('bun')
              ? 'bun'
              : 'npm',
      );
  if (files['.yarnrc.yml']?.content !== null) signals.push('yarn');
  const managerSignals = [...new Set(signals)];
  const unsupportedManager =
    managerSignals.find((manager) => manager !== 'npm' && manager !== 'pnpm') ??
    null;
  const managerConflict = managerSignals.length > 1;
  const packageManager =
    managerConflict || unsupportedManager
      ? null
      : ((managerSignals[0] as 'npm' | 'pnpm' | undefined) ?? 'npm');
  const configs: Record<Tool, string[]> = {
    stylelint: [],
    postcss: [],
    sass: [],
    less: [],
    eslint: ESLINT_CONFIGS.filter((name) => files[name]!.content !== null),
    prettier: PRETTIER_CONFIGS.filter((name) => files[name]!.content !== null),
    'lint-staged': STAGED_CONFIGS.filter(
      (name) => files[name]!.content !== null,
    ),
    husky: ['.husky/pre-commit', '.husky/install.mjs']
      .filter((name) => files[name]!.content !== null)
      .concat(
        LEGACY_HUSKY_CONFIGS.filter((name) => files[name]!.content !== null),
      ),
  };
  if (manifest.prettier !== undefined)
    configs.prettier.push('package.json#prettier');
  if (manifest['lint-staged'] !== undefined)
    configs['lint-staged'].push('package.json#lint-staged');
  if (manifest.husky !== undefined) configs.husky.push('package.json#husky');
  const legacyEslint = LEGACY_CONFIGS.filter(
    (name) => files[name]!.content !== null,
  );
  if (manifest.eslintConfig !== undefined)
    legacyEslint.push('package.json#eslintConfig');

  // Broken lockfiles are diagnosed before any write or installation.
  for (const name of [
    'package-lock.json',
    'npm-shrinkwrap.json',
    'pnpm-lock.yaml',
  ]) {
    const content = files[name]?.content;
    if (content !== null && content !== undefined) {
      try {
        const locks = name.endsWith('.yaml')
          ? parseAllDocuments(content).map((document) => {
              if (document.errors.length) throw new Error('Invalid YAML');
              return document.toJS();
            })
          : [JSON.parse(content)];
        if (
          !locks.length ||
          locks.some(
            (lock) => !lock || typeof lock !== 'object' || Array.isArray(lock),
          )
        )
          throw new Error('Expected object');
      } catch {
        blockers.push(t('detect.invalidLockfile', { path: name }));
      }
    }
  }
  const installedMetadata = await inspectInstalledMetadata(
    root,
    [
      'eslint',
      '@eslint/js',
      'typescript',
      'typescript-eslint',
      'eslint-plugin-vue',
      'vue-eslint-parser',
      'eslint-plugin-react',
      'eslint-plugin-react-hooks',
      'globals',
      'prettier',
      'eslint-config-prettier',
      'lint-staged',
      'husky',
      ...UI_PACKAGES,
      ...STYLE_PACKAGES,
    ],
    io,
  );
  const installed = Object.fromEntries(
    Object.entries(installedMetadata).map(([name, metadata]) => [
      name,
      metadata.version,
    ]),
  );
  let previousChoices: ProjectSnapshot['previousChoices'];
  const presetLine = files['eslint.config.mjs']?.content
    ?.split(/\r?\n/)
    .find((line) => line.startsWith('// vlint-preset: '));
  if (presetLine) {
    try {
      const preset = JSON.parse(presetLine.slice('// vlint-preset: '.length));
      if (
        preset.schema === 1 &&
        ['none', 'vue', 'react'].includes(preset.framework) &&
        ['js', 'ts'].includes(preset.language) &&
        ['node', 'browser', 'both'].includes(preset.runtime)
      ) {
        previousChoices = {
          framework: preset.framework,
          language: preset.language,
          runtime: preset.runtime,
        };
      }
    } catch {
      /* A malformed comment cannot override detection defaults. */
    }
  }

  const ui = await detectUi(root, manifest, files, guards, io, locale);
  const styles = await detectStyles(
    root,
    manifest,
    files,
    guards,
    configs,
    inheritedConfigs,
    io,
    locale,
    ui,
  );
  return {
    ui,
    styles,
    installedMetadata,
    root,
    nodeVersion: process.versions.node,
    manifest,
    files,
    guards,
    framework,
    language:
      has('typescript') || files['tsconfig.json']!.content !== null
        ? 'ts'
        : 'js',
    runtime: framework === 'none' ? 'node' : 'browser',
    previousChoices,
    ambiguities,
    packageManager,
    managerSignals,
    managerConflict,
    unsupportedManager,
    blockers,
    warnings,
    configs,
    inheritedConfigs,
    legacyEslint,
    installed,
    git: await inspectGit(root, locale),
  };
}
