export const en = {
  'cli.stylelint': 'configure Stylelint for project styles',
  'cli.postcss': 'configure PostCSS and Autoprefixer for Vite',
  'cli.sass': 'install a compatible Sass compiler for Vite',
  'cli.less': 'install a compatible Less compiler for Vite',
  'prompt.stylelint': 'Stylelint (style quality checks)',
  'prompt.postcss': 'PostCSS + Autoprefixer (Vite)',
  'prompt.sass': 'Sass (Vite preprocessor)',
  'prompt.less': 'Less (Vite preprocessor)',
  'style.scan':
    'Style inspection exceeds the supported file count or file size; existing files were preserved.',
  'style.read': 'Unable to inspect style path {path}: {error}',
  'style.vueParse':
    'Unable to safely parse Vue style blocks in {path}. Existing style configuration was preserved.',
  'style.syntax':
    'Unsupported Vue style language: {syntax}. Existing style configuration was preserved.',
  'style.profile':
    'Stylelint requires an unambiguous compatible major version (16, 17 or 18) and Node runtime. Existing declarations were preserved.',
  'style.dependency':
    'Incompatible or ambiguous style dependency {name}; supported {supported}. Existing declarations were preserved.',
  'style.node':
    '{tool} requires Node.js {supported}; current version is {node}.',
  'style.peer':
    '{name} requires a compatible {peer} peer dependency ({supported}).',
  'style.requiresVite':
    'PostCSS, Sass and Less build integration requires a declared Vite dependency compatible with ^5.2, ^6, ^7 or ^8.',
  'style.inherited':
    'Multiple or inherited Stylelint configuration sources are preserved; automatic replacement is not supported.',
  'style.postcssShape':
    'PostCSS requires a single local static object configuration with a static plugins object or plugin-call array. Dynamic, inline, inherited or ambiguous configurations were preserved.',
  'style.viteCss':
    'External PostCSS integration cannot be confirmed safely: Vite uses an inline PostCSS configuration, Lightning CSS, or a dynamic CSS configuration. Existing settings were preserved.',
  'cli.elementPlus': 'configure Element Plus on-demand imports (Vue 3 + Vite)',
  'cli.tailwind': 'configure Tailwind CSS 4 with Vite (Preflight disabled)',
  'prompt.uiTools': 'Which UI frameworks should vlint configure? (optional)',
  'ui.requiresVite':
    'UI integration requires an independent Vue 3 or React project with a declared Vite dependency.',
  'ui.requiresVue':
    'Element Plus requires Vue >=3.3.7 <4 without React framework ambiguity.',
  'ui.viteVersion':
    'Vite declaration or installed version is incompatible; supported {supported}. Existing dependencies are preserved.',
  'ui.nodeVersion':
    '{tool} requires Node.js {supported}; current version is {node}.',
  'ui.parse':
    'Cannot safely parse the project source. No UI source changes were made.',
  'ui.configShape':
    'Vite configuration must directly export a static object, optionally wrapped in defineConfig; dynamic, CommonJS or multiple configurations are preserved.',
  'ui.pluginsShape':
    'Vite plugins must be a static array of directly imported plugin calls; dynamic composition is preserved.',
  'ui.pluginOptions':
    'Existing UI plugin options cannot be merged safely; custom configuration is preserved.',
  'ui.ssr':
    'SSR, custom Vite roots and custom build entry points are not supported for UI integration.',
  'ui.entry':
    'Tailwind requires one local module entry under src/ in the root index.html.',
  'ui.styles':
    'Unable to inspect all local entry styles safely; existing style configuration is preserved.',
  'ui.path':
    'Unsafe or unreadable UI project path is preserved: {path}. {error}',
  'ui.existingTailwind':
    'Existing Tailwind, PostCSS or custom CSS integration cannot be safely migrated; it was preserved.',
  'ui.typesConflict':
    'Existing custom Element Plus declaration output is preserved: {path}',
  'ui.preflightDisabled':
    'Tailwind Preflight is disabled; existing base styles are preserved.',
  'ui.tailwindReused':
    'Existing compatible Tailwind integration was reused; its CSS and Preflight policy were preserved.',
  'ui.lintGlobals':
    'Custom ESLint configuration was preserved. If needed, declare these auto-imported Element Plus APIs as readonly globals: ElMessage, ElMessageBox, ElNotification, ElLoading.',
  'ui.incompatible':
    'UI dependency {name} is missing a compatible, unambiguous declaration or installed version (supported {supported}); existing declarations are preserved.',
  'core.noSelections':
    'No tools or UI frameworks selected. No files written or dependencies installed.',
  'cli.description':
    'Safely introduce lint tools, Git hooks and Vite UI integrations into a project',
  'cli.cwd': 'target directory containing package.json',
  'cli.dryRun': 'preview changes without writing or installing',
  'cli.yes': 'use safe defaults; preserve conflicting tools',
  'cli.noInstall': 'write configuration without installing dependencies',
  'cli.lintStaged': 'configure staged-file linting',
  'cli.husky': 'configure Husky pre-commit hooks and lint-staged',
  'cli.manager': 'resolve ambiguous npm/pnpm detection',
  'cli.help': 'display help for command',
  'cli.helpCommand': 'display help for command',
  'cli.version': 'output the version number',
  'cli.language': 'configure the CLI display language',
  'cli.languageSet': 'save the display language for the current user',
  'cli.locale': 'display language: zh (Chinese) or en (English)',
  'cli.languageSaved': 'CLI language set to English. Settings: {path}',
  'cli.invalidLocale': 'Unsupported language: {value}. Use zh or en.',
  'cli.invalidManager':
    'Unsupported package manager: {value}. Use npm or pnpm.',
  'cli.usageTitle': 'Usage:',
  'cli.argumentsTitle': 'Arguments:',
  'cli.optionsTitle': 'Options:',
  'cli.commandsTitle': 'Commands:',
  'cli.globalOptionsTitle': 'Global Options:',
  'cli.default': 'default:',
  'cli.choices': 'choices:',
  'cli.error': 'error:',
  'cli.unknownOption': "unknown option '{value}'",
  'cli.unknownCommand': "unknown command '{value}'",
  'cli.missingArgument': "missing required argument '{value}'",
  'cli.missingOptionArgument': "option '{value}' argument missing",
  'cli.invalidArgument':
    "command-argument value '{value}' is invalid for argument '{name}'.",
  'cli.invalidOption': "option '{name}' argument '{value}' is invalid.",
  'cli.excessArguments':
    'too many arguments{command}. Expected {expected} argument(s) but got {received}.',
  'settings.warning':
    'Warning: could not load language settings at {path}; using English. {error}',
  'settings.invalid':
    'Invalid language settings: {path}. Expected a JSON object with locale zh or en. The file was preserved.',
  'settings.unsafe':
    'Refusing to overwrite a symbolic link or non-regular settings file: {path}',
  'settings.saveFailed': 'Could not save language settings at {path}: {error}',
  'settings.changed':
    'Language settings changed while saving: {path}. Run the command again.',
  'prompt.manager': 'Choose the package manager for this project',
  'prompt.categories': 'Choose setup categories (select one or more)',
  'prompt.codeTools': 'Code tools',
  'prompt.uiFrameworks': 'UI frameworks',
  'prompt.tools': 'Which code tools should vlint configure?',
  'prompt.lintStaged': 'lint-staged (check staged files)',
  'prompt.husky': 'Husky (pre-commit hook; includes lint-staged)',
  'prompt.elementPlus': 'Element Plus (Vue 3 + Vite, on-demand imports)',
  'prompt.tailwind': 'Tailwind CSS 4 (Vite, Preflight disabled)',
  'prompt.framework': 'Framework',
  'prompt.plain': 'Plain JavaScript / TypeScript',
  'prompt.language': 'Language',
  'prompt.runtime': 'Code runtime',
  'prompt.browser': 'Browser',
  'prompt.both': 'Node.js and browser',
  'prompt.conflict': '{tool}: {reasons}',
  'prompt.keep': 'Keep existing content and skip this tool',
  'prompt.replace': 'Back up and replace this tool’s conflicting content',
  'prompt.apply': 'Apply these changes?',
  'prompt.yes': 'Yes',
  'prompt.no': 'No',
  'prompt.cancelled': 'Operation cancelled. No configuration was written.',
  'prompt.unsupportedManager':
    'Unsupported package manager: {manager}. v1 supports npm and pnpm.',
  'prompt.managerConflict':
    'Conflicting package-manager signals: {signals}. Specify --package-manager npm or pnpm.',
  'core.nonInteractive':
    'Non-interactive terminal: pass --yes to accept safe defaults.',
  'core.project': 'Project: {root}',
  'core.tools': 'Tools: {tools}',
  'core.none': 'none',
  'core.dependency': 'Dependency: {name} (supported {supported})',
  'core.skipped': 'Skipped {tool}: {reasons}',
  'core.warning': 'Warning: {message}',
  'core.installCommand': 'Install command: {command} install (in {root})',
  'core.satisfied': 'Dependencies already satisfied; no installation needed.',
  'core.noChanges': 'No file changes.',
  'core.hookCommand': 'Hook setup command: node .husky/install.mjs (in {root})',
  'core.dryRun': 'Dry run: no files written and no dependencies installed.',
  'core.backups': 'Backups: {path}',
  'core.installFailed':
    'Configuration saved; dependencies are pending installation. {error}\nRetry in {root}: {command} install',
  'core.installPending':
    'Configuration saved; dependencies are pending installation. Run in {root}: {command} install',
  'core.completed':
    'Completed: {tools}; {count} file(s) changed; installation {status}.',
  'core.noToolsChanged': 'no tools changed',
  'core.hookPending':
    'Husky hooks are pending activation. After installing dependencies, run in {root}: node .husky/install.mjs',
  'core.hookActivated': 'Husky pre-commit hook activated.',
  'status.installed': 'installed',
  'status.skipped': 'skipped',
  'status.failed': 'failed',
  'detect.unsafe': 'Expected a regular file, refusing unsafe path: {path}',
  'detect.invalidJson': 'Invalid package.json JSON: {path}',
  'detect.expectedObject': 'Expected a package.json object: {path}',
  'detect.invalidField': 'Invalid package.json field: {field}',
  'detect.invalidManager': 'Invalid packageManager field.',
  'detect.invalidEngine': 'Invalid engines.node field.',
  'detect.noManifest':
    'No package.json in {root}. Specify an independent project with --cwd.',
  'detect.workspace': 'Workspace projects are not supported in v1: {path}',
  'detect.ambiguousFramework':
    'Both Vue and React were detected. Choose the primary framework.',
  'detect.unsupportedFramework':
    'Next/Nuxt-specific configuration is not supported in v1.',
  'detect.invalidLockfile': 'Invalid lockfile: {path}',
  'git.noRepository':
    'Husky requires a Git repository. Run git init before enabling Husky.',
  'git.notRoot':
    'Husky setup requires the project directory to be the Git repository root.',
  'git.inspectPath': 'Unable to inspect core.hooksPath safely.',
  'git.customPath': 'Custom core.hooksPath is preserved: {path}',
  'git.inspectHooks': 'Unable to inspect existing native Git hooks.',
  'git.bootstrapLink':
    'A symbolic link in the Husky bootstrap path is preserved.',
  'git.bootstrapLinks':
    'Symbolic links in the Husky bootstrap directory are preserved.',
  'git.inspectFailed': 'Unable to inspect Git for Husky: {error}',
  'generator.inherited': 'Inherited {tool} configuration: {paths}',
  'generator.legacyEslint':
    'Legacy ESLint configuration is preserved; migration is not supported: {paths}',
  'generator.multipleConfigs': 'Multiple {tool} configuration sources: {paths}',
  'generator.configDiffers': 'Existing configuration differs: {path}',
  'generator.scriptDiffers': 'Existing script differs: {name}',
  'generator.vueVersion': 'The Vue preset supports Vue 3 only.',
  'generator.nodeVersion':
    'Current Node.js {node} cannot run ESLint {major}; supported {supported}. Use a compatible Node.js version and rerun vlint.',
  'generator.excludedNode':
    'Project engines.node ({range}) excludes Node.js >=20, which vlint requires.',
  'generator.broadNode':
    "Project engines.node ({range}) is broader than ESLint {major}'s tooling requirement ({supported}). Configuration uses current Node.js {node}; run ESLint on a compatible development/CI runtime. The project engines field is preserved.",
  'generator.incompatible':
    'Incompatible dependency {name}: {declarations}; supported {supported}',
  'generator.ambiguous':
    'Ambiguous or optional-only dependency declaration: {name}',
  'integration.incompatible':
    'Incompatible or ambiguous dependency {name}; supported {supported}. Existing declarations are preserved.',
  'integration.inherited':
    'Inherited lint-staged configuration is preserved: {paths}',
  'integration.multipleConfigs':
    'Multiple lint-staged configuration sources are preserved.',
  'integration.requiresTool':
    'lint-staged requires a successfully configured or existing compatible ESLint, Prettier or Stylelint tool.',
  'integration.stylelintUnavailable':
    'Stylelint staged tasks were skipped because the existing configuration, syntax coverage or dependencies could not be confirmed compatible. Existing files were preserved.',
  'integration.nodeVersion':
    'lint-staged 16 requires Node.js >=20.17.0. Existing dependencies are preserved.',
  'integration.legacyHusky':
    'Legacy Husky configuration is preserved; automatic migration is not supported.',
  'integration.skippedHusky':
    'Husky setup was skipped because lint-staged could not be configured safely.',
  'integration.requiresGit':
    'Husky requires a Git repository at the project root.',
  'integration.nativeHooks': 'Existing native Git hooks are preserved: {hooks}',
  'install.invalidDependencies':
    'Installation finished but required dependencies are missing or incompatible: {names}. Check production/omit-dev settings.',
  'install.hookNotActivated':
    'Husky configuration was saved but the Git hook was not activated. Run node .husky/install.mjs after installing dependencies.',
  'writer.symbolicLink': 'Refusing symbolic link: {path}',
  'writer.expectedDirectory': 'Expected directory: {path}',
  'writer.expectedFile': 'Expected regular file: {path}',
  'writer.unsafeFile': 'Unsafe or non-regular file: {path}',
  'writer.projectChanged':
    'Project changed since detection: {path}. Run vlint again.',
  'writer.rootChanged': 'The target directory changed since detection.',
  'writer.duplicate': 'Duplicate planned file: {path}',
  'writer.precondition': 'Invalid file precondition: {path}',
  'writer.fileChanged': 'File changed since detection: {path}',
  'writer.invalidId': 'Invalid transaction ID.',
  'writer.locked':
    'Another vlint transaction is active. Inspect .vlint/transaction.lock before retrying.',
  'writer.concurrent': 'Concurrent modification: {path}',
  'writer.restoreManually':
    'File was changed by another process; restore its backup manually.',
  'writer.incomplete': 'Recovery incomplete: {failures}. Backups: {path}',
  'writer.rolledBack': 'All configuration changes were rolled back.',
  'writer.failed': 'Write failed: {error} {recovery}',
  'writer.cleanup': 'Could not clean transaction lock {path}: {error}',
  'utils.unsafePath': 'Unsafe relative path: {path}',
  'plan.invalid':
    'Unsafe or inconsistent change plan: {detail}. No project files were written.',
  'transaction.description':
    'Recover an interrupted transaction without installing dependencies',
  'transaction.changed':
    'Transaction ownership changed. Preserving the lock and recovery evidence.',
  'transaction.invalid':
    'Invalid transaction record: {path}. Inspect it and the backups manually; nothing was overwritten.',
  'transaction.live':
    'Transaction process {pid} is still running. Recovery was refused.',
  'transaction.none': 'No interrupted transaction was found.',
  'transaction.would-rollback':
    'Dry run: interrupted configuration writes would be rolled back. No files or locks were changed.',
  'transaction.would-preserve':
    'Dry run: committed configuration would be preserved and the stale lock cleared. No files or locks were changed.',
  'transaction.rolled-back':
    'Interrupted configuration writes were rolled back. Backups were preserved.',
  'transaction.preserved':
    'Committed configuration was preserved and the stale lock was cleared. Run vlint again to retry installation if needed.',
  'utils.escapedPath': 'Path escapes the target project: {path}',
} as const;
