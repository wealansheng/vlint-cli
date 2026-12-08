import type { DependencyRequirement, Tool } from '@vlint/shared';

export const ESLINT_NODE_RANGES = {
  9: '^18.18.0 || ^20.9.0 || >=21.1.0',
  10: '^20.19.0 || ^22.13.0 || >=24',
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

export function requirement(
  name: string,
  key: keyof typeof CATALOG,
  tool: Tool,
): DependencyRequirement {
  const [version, supported] = CATALOG[key];
  return { name, version, supported, tool };
}
