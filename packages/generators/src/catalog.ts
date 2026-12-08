import type { DependencyRequirement, Tool } from '@vlint/shared';

export const ESLINT_NODE_RANGES = {
  9: '^18.18.0 || ^20.9.0 || >=21.1.0',
  10: '^20.19.0 || ^22.13.0 || >=24',
} as const;

export const UI_CATALOG = {
  'element-plus': [
    {
      name: 'element-plus',
      version: '2.14.9',
      supported: '>=2.14.9 <3',
      section: 'dependencies',
    },
    {
      name: 'unplugin-auto-import',
      version: '21.1.0',
      supported: '>=21.1.0 <22',
      section: 'devDependencies',
    },
    {
      name: 'unplugin-vue-components',
      version: '32.1.0',
      supported: '>=32.1.0 <33',
      section: 'devDependencies',
    },
  ],
  tailwind: [
    {
      name: 'tailwindcss',
      version: '4.3.5',
      supported: '>=4.3.5 <5',
      section: 'devDependencies',
    },
    {
      name: '@tailwindcss/vite',
      version: '4.3.5',
      supported: '>=4.3.5 <5',
      section: 'devDependencies',
    },
  ],
} as const;

// Explicit releases: changing a preset requires the configuration smoke matrix to pass.
export const CATALOG = {
  eslint9: ['9.39.1', '>=9.7.0 <10'],
  eslint10: ['10.16.0', '>=10.0.0 <11'],
  js9: ['9.39.1', '>=9.7.0 <10'],
  js10: ['10.0.1', '>=10.0.0 <11'],
  globals: ['17.15.0', '>=17.15.0 <18'],
  typescript: ['5.9.3', '>=4.8.4 <6.1.0'],
  typescriptEslint: ['8.74.0', '>=8.74.0 <9'],
  vue: ['10.13.0', '>=10.13.0 <11'],
  vueParser: ['10.5.1', '>=10.5.1 <11'],
  react: ['7.37.5', '>=7.37.5 <8'],
  hooks: ['7.1.1', '>=7.1.1 <8'],
  prettier: ['3.10.2', '>=3.0.0 <4'],
  prettierCompat: ['10.1.9', '>=10.1.9 <11'],
  lintStaged15: ['15.5.2', '>=15.5.2 <16'],
  lintStaged16: ['16.4.0', '>=16.4.0 <17'],
  husky: ['9.1.7', '>=9.1.7 <10'],
} as const;

export const STYLELINT_PROFILES = {
  16: {
    version: '16.26.1',
    supported: '>=16.23.1 <17',
    node: '>=20',
    standard: '39.0.1',
    scss: '16.0.0',
    less: '3.0.1',
  },
  17: {
    version: '17.16.0',
    supported: '>=17 <18',
    node: '>=20.19.0',
    standard: '40.0.0',
    scss: '17.0.0',
    less: '4.1.0',
  },
  18: {
    version: '18.2.0',
    supported: '>=18 <19',
    node: '^22.22.2 || ^24.15.0 || >=26',
    standard: '41.1.0',
    scss: '18.0.0',
    less: '5.0.1',
  },
} as const;

export const STYLE_CATALOG = {
  postcss: { version: '8.5.34', supported: '>=8.5.34 <9', node: '>=20' },
  autoprefixer: { version: '10.7.1', supported: '>=10.4 <11', node: '>=20' },
  sass: { version: '1.108.2', supported: '>=1.99.0 <2', node: '>=20.19' },
  sassLegacy: {
    version: '1.99.0',
    supported: '>=1.99.0 <1.100.0',
    node: '>=20',
  },
  less: { version: '4.9.1', supported: '>=4.9.1 <5', node: '>=20' },
  scssSyntax: { version: '4.0.9', supported: '>=4.0.9 <5', node: '>=20' },
  sassSyntax: { version: '0.5.0', supported: '>=0.5 <0.6', node: '>=20' },
  lessSyntax: { version: '8.1.0', supported: '>=8.1 <9', node: '>=22' },
  lessSyntaxLegacy: { version: '6.0.0', supported: '>=6 <7', node: '>=20' },
  htmlSyntax: {
    version: '2.0.1',
    supported: '>=2.0.1 <3',
    node: '^22.12 || >=24',
  },
  htmlSyntaxLegacy: { version: '1.8.1', supported: '>=1.8.1 <2', node: '>=20' },
} as const;

export function requirement(
  name: string,
  key: keyof typeof CATALOG,
  tool: Tool,
): DependencyRequirement {
  const [version, supported] = CATALOG[key];
  return { name, version, supported, tool };
}
