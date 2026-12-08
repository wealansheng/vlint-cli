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
        builder.onResolve({ filter: /^@vlint\// }, (args) => {
          const [name, entry = 'index'] = args.path.slice(7).split('/');
          return {
            path: fileURLToPath(
              new URL(`../packages/${name}/src/${entry}.ts`, import.meta.url),
            ),
          };
        });
      },
    },
  ],
  platform: 'node',
  format: 'esm',
  target: 'node20',
  banner: { js: '#!/usr/bin/env node' },
  sourcemap: true,
});
await chmod('dist/cli.js', 0o755);
