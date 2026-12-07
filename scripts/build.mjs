import { build } from 'esbuild';
import { chmod } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

await build({
  entryPoints: ['packages/core/src/cli.ts'],
  outfile: 'dist/cli.js',
  bundle: true,
  packages: 'external',
  // Bundle private layers; leave runtime dependencies to npm.
  plugins: [
    {
      name: 'private-layers',
      setup(builder) {
        builder.onResolve({ filter: /^@vlint\// }, (args) => ({
          path: fileURLToPath(
            new URL(
              `../packages/${args.path.slice(7)}/src/index.ts`,
              import.meta.url,
            ),
          ),
        }));
      },
    },
  ],
  platform: 'node',
  format: 'esm',
  target: 'node22.13',
  banner: { js: '#!/usr/bin/env node' },
  sourcemap: true,
});
await chmod('dist/cli.js', 0o755);
