/** Tool-owned data and generated artifacts are excluded even by staged-file commands. */
export const IGNORED_DIRECTORIES = [
  'node_modules',
  '.git',
  '.vlint',
  'dist',
  'build',
  'coverage',
  '.cache',
  '.turbo',
  '.superpowers',
  '.zcode',
] as const;

export const TEST_DIRECTORIES = ['test', 'tests', '__tests__', 'e2e'] as const;
