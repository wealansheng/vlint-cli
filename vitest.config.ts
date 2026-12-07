import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const layers = [
  'core',
  'detect',
  'prompts',
  'generators',
  'writers',
  'install',
  'shared',
  'utils',
];

export default defineConfig({
  resolve: {
    alias: Object.fromEntries(
      layers.map((layer) => [
        `@vlint/${layer}`,
        fileURLToPath(
          new URL(`./packages/${layer}/src/index.ts`, import.meta.url),
        ),
      ]),
    ),
  },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 15000 },
});
