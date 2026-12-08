import { parse } from '@babel/parser';
import type {
  File,
  ObjectExpression,
  ObjectProperty,
  ArrayExpression,
  ImportDeclaration,
  Node,
} from '@babel/types';

type SourceIssue =
  | 'ui.parse'
  | 'ui.configShape'
  | 'ui.pluginsShape'
  | 'ui.pluginOptions'
  | 'ui.ssr'
  | 'ui.styles';
export class UiSourceError extends Error {
  constructor(public readonly key: SourceIssue) {
    super(key);
  }
}

export const UI_PATHS = {
  css: 'src/vlint-tailwind.css',
  autoTypes: 'src/vlint-element-plus-auto-imports.d.ts',
  componentTypes: 'src/vlint-element-plus-components.d.ts',
} as const;

export const ELEMENT_APIS = [
  'ElMessage',
  'ElMessageBox',
  'ElNotification',
  'ElLoading',
] as const;
export const TAILWIND_CSS =
  '@layer theme, base, components, utilities;\n@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);\n';

export function parseSource(source: string, filename = 'vite.config.ts'): File {
  try {
    return parse(source, {
      sourceType: 'module',
      plugins: [
        'typescript',
        ...(/\.[jt]sx$/.test(filename) ? ['jsx' as const] : []),
      ],
    });
  } catch {
    throw new UiSourceError('ui.parse');
  }
}

function unwrap(node: Node): Node {
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'ParenthesizedExpression'
  )
    return unwrap(node.expression);
  return node;
}

function property(
  object: ObjectExpression,
  name: string,
): ObjectProperty | undefined {
  let result: ObjectProperty | undefined;
  for (const item of object.properties) {
    if (
      item.type !== 'ObjectProperty' ||
      item.computed ||
      (item.key.type !== 'Identifier' && item.key.type !== 'StringLiteral')
    )
      throw new UiSourceError('ui.configShape');
    const key = item.key.type === 'Identifier' ? item.key.name : item.key.value;
    if (key === name) {
      if (result) throw new UiSourceError('ui.configShape');
      result = item;
    }
  }
  return result;
}

export function sourceImports(ast: File): ImportDeclaration[] {
  return ast.program.body.filter(
    (item): item is ImportDeclaration => item.type === 'ImportDeclaration',
  );
}

function binding(
  ast: File,
  source: string,
  imported: string,
): string | undefined {
  for (const item of sourceImports(ast)) {
    if (item.source.value !== source || item.importKind === 'type') continue;
    for (const specifier of item.specifiers) {
      if (imported === 'default' && specifier.type === 'ImportDefaultSpecifier')
        return specifier.local.name;
      if (
        specifier.type === 'ImportSpecifier' &&
        specifier.importKind !== 'type'
      ) {
        const name =
          specifier.imported.type === 'Identifier'
            ? specifier.imported.name
            : specifier.imported.value;
        if (name === imported) return specifier.local.name;
      }
    }
  }
  return undefined;
}

function model(source: string, filename?: string) {
  const ast = parseSource(source, filename);
  const exports = ast.program.body.filter(
    (item) => item.type === 'ExportDefaultDeclaration',
  );
  if (exports.length !== 1 || exports[0]!.type !== 'ExportDefaultDeclaration')
    throw new UiSourceError('ui.configShape');
  let config = unwrap(exports[0]!.declaration);
  if (
    config.type === 'CallExpression' &&
    config.callee.type === 'Identifier' &&
    config.callee.name === binding(ast, 'vite', 'defineConfig') &&
    config.arguments.length === 1
  )
    config = unwrap(config.arguments[0]!);
  if (config.type !== 'ObjectExpression')
    throw new UiSourceError('ui.configShape');
  if (property(config, 'root') || property(config, 'ssr'))
    throw new UiSourceError('ui.ssr');
  const build = property(config, 'build');
  if (build) {
    const value = unwrap(build.value);
    if (
      value.type !== 'ObjectExpression' ||
      property(value, 'ssr') ||
      property(value, 'rollupOptions')
    )
      throw new UiSourceError('ui.ssr');
  }
  const pluginsProperty = property(config, 'plugins');
  const plugins = pluginsProperty ? unwrap(pluginsProperty.value) : null;
  if (plugins && plugins.type !== 'ArrayExpression')
    throw new UiSourceError('ui.pluginsShape');
  if (plugins?.type === 'ArrayExpression')
    for (const item of plugins.elements) {
      if (
        !item ||
        item.type !== 'CallExpression' ||
        item.callee.type !== 'Identifier'
      )
        throw new UiSourceError('ui.pluginsShape');
      const name = item.callee.name;
      if (
        !sourceImports(ast).some(
          (declaration) =>
            declaration.importKind !== 'type' &&
            declaration.specifiers.some(
              (specifier) => specifier.local.name === name,
            ),
        )
      )
        throw new UiSourceError('ui.pluginsShape');
    }
  return { ast, config, plugins: plugins as ArrayExpression | null };
}

interface Edit {
  start: number;
  end: number;
  text: string;
}
function applyEdits(source: string, edits: Edit[]): string {
  const ordered = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let previous = source.length + 1;
  for (const edit of ordered) {
    if (edit.end > previous || edit.start > edit.end)
      throw new UiSourceError('ui.configShape');
    source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
    previous = edit.start;
  }
  return source;
}

function appendItems(
  _source: string,
  node: ArrayExpression | ObjectExpression,
  text: string,
): Edit {
  const items =
    node.type === 'ArrayExpression' ? node.elements : node.properties;
  const last = items.at(-1);
  const position = last?.end ?? node.start! + 1;
  // Insert before trailing commas/comments so existing source bytes are preserved.
  return {
    start: position!,
    end: position!,
    text: `${last ? ',' : ''} ${text}`,
  };
}

function newImport(
  source: string,
  ast: File,
  module: string,
  imported: string,
  preferred: string,
) {
  const existing = binding(ast, module, imported);
  if (existing) return { name: existing, source };
  const names = new Set(source.match(/[A-Za-z_$][\w$]*/g) ?? []);
  let name = preferred;
  for (let suffix = 2; names.has(name); suffix++)
    name = `${preferred}${suffix}`;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const statement =
    imported === 'default'
      ? `import ${name} from '${module}';`
      : `import { ${imported} as ${name} } from '${module}';`;
  const imports = sourceImports(ast);
  const offset =
    imports.at(-1)?.end ??
    ast.program.directives.at(-1)?.end ??
    ast.program.interpreter?.end ??
    0;
  return {
    name,
    source:
      source.slice(0, offset) +
      `${offset ? eol : ''}${statement}${eol}` +
      source.slice(offset),
  };
}

export function inspectViteSource(source: string, filename?: string): void {
  model(source, filename);
}

export function configureTailwind(source: string, filename?: string): string {
  let state = model(source, filename);
  const existing = binding(state.ast, '@tailwindcss/vite', 'default');
  const calls =
    state.plugins?.elements.filter(
      (item) =>
        item?.type === 'CallExpression' &&
        item.callee.type === 'Identifier' &&
        item.callee.name === existing,
    ) ?? [];
  if (calls.length > 1) throw new UiSourceError('ui.pluginOptions');
  if (calls.length === 1) {
    if (calls[0]!.type !== 'CallExpression' || calls[0]!.arguments.length)
      throw new UiSourceError('ui.pluginOptions');
    return source;
  }
  const added = newImport(
    source,
    state.ast,
    '@tailwindcss/vite',
    'default',
    'vlintTailwind',
  );
  source = added.source;
  state = model(source, filename);
  const edit = state.plugins
    ? appendItems(source, state.plugins, `${added.name}()`)
    : appendItems(source, state.config, `plugins: [${added.name}()]`);
  return applyEdits(source, [edit]);
}

export function hasTailwindPlugin(source: string, filename?: string): boolean {
  const state = model(source, filename);
  const name = binding(state.ast, '@tailwindcss/vite', 'default');
  return !!state.plugins?.elements.some(
    (item) =>
      item?.type === 'CallExpression' &&
      item.callee.type === 'Identifier' &&
      item.callee.name === name &&
      item.arguments.length === 0,
  );
}

export function configureElementPlus(
  source: string,
  typescript: boolean,
  filename?: string,
): string {
  // Reparse between insertions: every edit uses positions from the current source.
  let state = model(source, filename);
  const resolver = newImport(
    source,
    state.ast,
    'unplugin-vue-components/resolvers',
    'ElementPlusResolver',
    'VlintElementPlusResolver',
  );
  source = resolver.source;
  for (const [module, preferred, path] of [
    ['unplugin-auto-import/vite', 'VlintAutoImport', UI_PATHS.autoTypes],
    [
      'unplugin-vue-components/vite',
      'VlintComponents',
      UI_PATHS.componentTypes,
    ],
  ] as const) {
    state = model(source, filename);
    const added = newImport(source, state.ast, module, 'default', preferred);
    source = added.source;
    state = model(source, filename);
    const calls =
      state.plugins?.elements.filter(
        (item) =>
          item?.type === 'CallExpression' &&
          item.callee.type === 'Identifier' &&
          item.callee.name === added.name,
      ) ?? [];
    if (calls.length > 1) throw new UiSourceError('ui.pluginOptions');
    const dts = typescript ? JSON.stringify(path) : 'false';
    if (!calls.length) {
      const call = `${added.name}({ resolvers: [${resolver.name}({ importStyle: 'css' })], dts: ${dts} })`;
      source = applyEdits(source, [
        state.plugins
          ? appendItems(source, state.plugins, call)
          : appendItems(source, state.config, `plugins: [${call}]`),
      ]);
      continue;
    }
    const call = calls[0]!;
    if (call.type !== 'CallExpression' || call.arguments.length > 1)
      throw new UiSourceError('ui.pluginOptions');
    if (!call.arguments.length) {
      source = applyEdits(source, [
        {
          start: call.end! - 1,
          end: call.end! - 1,
          text: `{ resolvers: [${resolver.name}({ importStyle: 'css' })], dts: ${dts} }`,
        },
      ]);
      continue;
    }
    const options = unwrap(call.arguments[0]!);
    if (options.type !== 'ObjectExpression')
      throw new UiSourceError('ui.pluginOptions');
    const edits: Edit[] = [];
    const dtsProperty = property(options, 'dts');
    if (dtsProperty) {
      const value = unwrap(dtsProperty.value);
      if (
        typescript
          ? value.type !== 'StringLiteral' || value.value !== path
          : value.type !== 'BooleanLiteral' || value.value !== false
      )
        throw new UiSourceError('ui.pluginOptions');
    }
    const resolversProperty = property(options, 'resolvers');
    let needsResolver = true;
    if (resolversProperty) {
      const values = unwrap(resolversProperty.value);
      if (values.type !== 'ArrayExpression')
        throw new UiSourceError('ui.pluginOptions');
      for (const item of values.elements) {
        if (
          !item ||
          item.type !== 'CallExpression' ||
          item.callee.type !== 'Identifier'
        )
          throw new UiSourceError('ui.pluginOptions');
        if (item.callee.name !== resolver.name) continue;
        if (!needsResolver || item.arguments.length > 1)
          throw new UiSourceError('ui.pluginOptions');
        needsResolver = false;
        if (item.arguments.length) {
          const config = unwrap(item.arguments[0]!);
          if (
            config.type !== 'ObjectExpression' ||
            config.properties.some(
              (item) =>
                item.type !== 'ObjectProperty' ||
                item.computed ||
                item.key.type !== 'Identifier' ||
                item.key.name !== 'importStyle' ||
                item.value.type !== 'StringLiteral' ||
                item.value.value !== 'css',
            )
          )
            throw new UiSourceError('ui.pluginOptions');
        }
      }
      if (needsResolver)
        edits.push(
          appendItems(
            source,
            values,
            `${resolver.name}({ importStyle: 'css' })`,
          ),
        );
    }
    const fields = [
      ...(!resolversProperty
        ? [`resolvers: [${resolver.name}({ importStyle: 'css' })]`]
        : []),
      ...(!dtsProperty ? [`dts: ${dts}`] : []),
    ];
    if (fields.length)
      edits.push(appendItems(source, options, fields.join(', ')));
    source = applyEdits(source, edits);
  }
  return source;
}

export function addStyleImport(
  source: string,
  filename: string,
  specifier: string,
): string {
  const ast = parseSource(source, filename);
  const existing = sourceImports(ast).filter(
    (item) => item.source.value === specifier,
  );
  if (existing.length > 1 || existing.some((item) => item.specifiers.length))
    throw new UiSourceError('ui.pluginOptions');
  if (existing.length) return source;
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const position =
    sourceImports(ast).at(-1)?.end ?? ast.program.directives.at(-1)?.end ?? 0;
  return (
    source.slice(0, position) +
    `${position ? eol : ''}import ${JSON.stringify(specifier)};${eol}` +
    source.slice(position)
  );
}

export function importedStyles(source: string, filename: string): string[] {
  const imports = sourceImports(parseSource(source, filename)).map(
    (item) => item.source.value,
  );
  if (
    imports.some(
      (value) =>
        /\.(css|scss|sass|less|styl)[?#]/.test(value) ||
        value === 'tailwindcss',
    )
  )
    throw new UiSourceError('ui.styles');
  return imports.filter((value) => /\.(css|scss|sass|less|styl)$/.test(value));
}
