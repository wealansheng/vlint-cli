import type { Locale } from '@vlint/i18n';
export type { Locale } from '@vlint/i18n';
export { IGNORED_DIRECTORIES, TEST_DIRECTORIES } from './scope.js';
export {
  INTEGRATIONS,
  INTEGRATION_ORDER,
  initialIntegrations,
  POSTCSS_CONFIGS,
} from './registry.js';

export type LintTool = 'eslint' | 'prettier';
export type StyleTool = 'stylelint' | 'postcss' | 'sass' | 'less';
export type StyleDialect = 'css' | 'scss' | 'sass' | 'less' | 'vue';
export type Tool = Exclude<IntegrationId, UiFramework>;
export type UiFramework = 'element-plus' | 'tailwind';
export type IntegrationId = import('./registry.js').RegistryId;
export type PackageManager = 'npm' | 'pnpm';
export type Framework = 'none' | 'vue' | 'react';
export type Language = 'js' | 'ts';
export type Runtime = 'node' | 'browser' | 'both';
export type ConflictDecision = 'keep' | 'replace';

export interface FileSnapshot {
  path: string;
  content: string | null;
  hash: string | null;
  mode?: number;
}

export interface PackageJson {
  [key: string]: unknown;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  packageManager?: string;
  engines?: { node?: string; [key: string]: unknown };
}

export interface UiSnapshot {
  viteConfigs: string[];
  viteIssues?: string[];
  entry: string | null;
  styles: string[];
  postcssConfigs: string[];
  tailwindConfigs: string[];
  issues: string[];
  elementIssues?: string[];
  entryIssue?: string;
  elementPlusReady: boolean;
}

export interface InstalledMetadata {
  version: string;
  node?: string;
  peers?: Record<string, string>;
  optionalPeers?: string[];
}

export interface StyleSnapshot {
  dialects: StyleDialect[];
  issues: string[];
  postcssIssues: string[];
  viteIssue?: string;
  autoprefixerOnly: boolean;
  ignoredPaths?: string[];
}

export interface ProjectSnapshot {
  ui?: UiSnapshot;
  styles?: StyleSnapshot;
  installedMetadata?: Record<string, InstalledMetadata>;
  root: string;
  nodeVersion: string;
  manifest: PackageJson;
  files: Record<string, FileSnapshot>;
  /** Guard files include configuration candidates that are currently absent. */
  guards: FileSnapshot[];
  framework: Framework;
  language: Language;
  runtime: Runtime;
  previousChoices?: Pick<ResolvedChoices, 'framework' | 'language' | 'runtime'>;
  ambiguities: string[];
  packageManager: PackageManager | null;
  managerSignals: string[];
  managerConflict: boolean;
  unsupportedManager: string | null;
  blockers: string[];
  warnings: string[];
  configs: Record<Tool, string[]>;
  inheritedConfigs: Record<Tool, string[]>;
  legacyEslint: string[];
  installed: Record<string, string>;
  git?: {
    isRoot: boolean;
    hooksPath: string | null;
    nativeHooks: string[];
    bootstrapExists: boolean;
    issue?: string;
  };
}

export interface CliOptions {
  locale?: Locale;
  cwd: string;
  dryRun: boolean;
  yes: boolean;
  install: boolean;
  packageManager?: PackageManager;
  lintStaged?: boolean;
  husky?: boolean;
  elementPlus?: boolean;
  tailwind?: boolean;
  stylelint?: boolean;
  postcss?: boolean;
  sass?: boolean;
  less?: boolean;
}

export interface ResolvedChoices {
  locale?: Locale;
  tools: Tool[];
  uiFrameworks?: UiFramework[];
  framework: Framework;
  language: Language;
  runtime: Runtime;
  packageManager: PackageManager;
  conflicts: Partial<Record<IntegrationId, ConflictDecision>>;
}

export interface Conflict {
  tool: IntegrationId;
  reasons: string[];
  replaceable: boolean;
}

export interface FileChange {
  path: string;
  before: string | null;
  after: string | null;
  expectedHash: string | null;
  tools: IntegrationId[];
}

export interface ManifestPatch {
  path: string[];
  value: unknown;
  tool: IntegrationId;
}

export interface DependencyRequirement {
  name: string;
  version: string;
  supported: string;
  tool: IntegrationId;
  section?: 'dependencies' | 'devDependencies';
  declared?: string;
  node?: string;
  tools?: IntegrationId[];
}

export interface InstallRequest {
  cwd: string;
  manager: PackageManager;
  command: PackageManager;
  args: ['install'] | ['install', '--no-frozen-lockfile'];
  required: boolean;
  requirements: DependencyRequirement[];
  setupHusky?: boolean;
}

export interface ChangePlan {
  root: string;
  guards: FileSnapshot[];
  files: FileChange[];
  manifestPatches: ManifestPatch[];
  dependencies: DependencyRequirement[];
  conflicts: Conflict[];
  skipped: Array<{ tool: IntegrationId; reasons: string[] }>;
  activeTools: IntegrationId[];
  install: InstallRequest;
  warnings: string[];
}

export interface WriteResult {
  changed: string[];
  backupDirectory: string | null;
}

export interface InstallResult {
  status: 'installed' | 'skipped' | 'failed';
  error?: string;
  setup?: 'activated' | 'pending';
}

export class VlintError extends Error {
  constructor(
    message: string,
    public readonly exitCode = 1,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'VlintError';
  }
}

export class CancelledError extends VlintError {
  constructor(message = 'Operation cancelled. No configuration was written.') {
    super(message, 130);
  }
}
