// Offline architecture checks. Keep fixtures outside the repository/workspace boundary.
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { checkStagedBoundaries } from './check-staged-boundaries.mjs';
import { checkCiBoundaries } from './check-ci-boundaries.mjs';
import { detectProject } from '../packages/detect/src/index.ts';
import {
  generatePlan,
  finalizePlan,
} from '../packages/generators/src/index.ts';
import { run } from '../packages/core/src/index.ts';
import {
  applyPlan,
  beginTransaction,
  recoverTransaction,
} from '../packages/writers/src/index.ts';
import {
  INTEGRATIONS,
  INTEGRATION_ORDER,
  initialIntegrations,
} from '../packages/shared/src/index.ts';

const choose = (
  snapshot,
  tools = ['eslint', 'prettier'],
  uiFrameworks = [],
) => ({
  tools,
  uiFrameworks,
  framework: snapshot.framework,
  language: snapshot.language,
  runtime: snapshot.runtime,
  packageManager: 'npm',
  conflicts: {},
});
const options = (cwd, extra = {}) => ({
  cwd,
  yes: true,
  dryRun: false,
  install: false,
  ...extra,
});
const quiet = { log() {} };
const script = fileURLToPath(import.meta.url);

// A real process exit bypasses JS finally blocks, unlike an injected exception.
if (process.argv[2] === '--crash') {
  const root = process.argv[3];
  if (process.argv[4] === 'orphan') {
    const lease = await beginTransaction(root);
    await lease.update('installing');
    await lease.trackProcess(Number(process.argv[5]));
    process.exit(73);
  } else if (process.argv[4] === 'install') {
    await run(options(root, { install: true }), {
      ...quiet,
      install: async () => process.exit(73),
    });
  } else {
    const snapshot = await detectProject(root);
    const choices = choose(snapshot);
    choices.conflicts = { prettier: 'replace', eslint: 'replace' };
    let writes = 0;
    await applyPlan(generatePlan(snapshot, choices), {
      io: {
        ...fs,
        rename: async (...args) => {
          await fs.rename(...args);
          if (
            !String(args[1]).includes(`${join('.vlint', 'transactions')}`) &&
            ++writes === 1
          )
            process.exit(73);
        },
      },
    });
  }
  process.exit(74);
}

const temporary = await fs.mkdtemp(join(tmpdir(), 'vlint-boundaries-'));
let count = 0;
async function check(label, action) {
  await action();
  count++;
  console.log(`PASS boundary: ${label}`);
}
async function fixture(name, manifest = {}, files = {}) {
  const root = join(temporary, name);
  for (const [path, content] of Object.entries({
    'package.json':
      JSON.stringify({
        name: 'boundary',
        version: '1.0.0',
        type: 'module',
        ...manifest,
      }) + '\n',
    ...files,
  })) {
    await fs.mkdir(dirname(join(root, path)), { recursive: true });
    await fs.writeFile(join(root, path), content);
  }
  return fs.realpath(root);
}
async function tree(root, prefix = '', internal = false) {
  const result = {};
  for (const entry of await fs.readdir(join(root, prefix), {
    withFileTypes: true,
  })) {
    if (!internal && entry.name === '.vlint') continue;
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory())
      Object.assign(result, await tree(root, name, internal));
    else if (!entry.isSymbolicLink())
      result[name] = (await fs.readFile(join(root, name))).toString('base64');
  }
  return result;
}
async function crash(root, phase = 'write', childPid) {
  const result = await execa(
    process.execPath,
    [
      '--import',
      'tsx',
      script,
      '--crash',
      root,
      phase,
      ...(childPid ? [String(childPid)] : []),
    ],
    { reject: false },
  );
  assert.equal(result.exitCode, 73, result.stderr);
  return JSON.parse(
    await fs.readFile(join(root, '.vlint/transaction.lock'), 'utf8'),
  );
}
const vite = { devDependencies: { vite: '7.0.0', vue: '3.5.0' } };
const viteFiles = {
  'vite.config.js':
    "import {defineConfig} from 'vite';\nexport default defineConfig({plugins:[]});\n",
  'index.html': '<script type="module" src="/src/main.js"></script>',
  'src/main.js': "import './style.css';\n",
  'src/style.css': '.sample {color:red;}\n',
};
try {
  const cssPreset = "export default {extends:['stylelint-config-standard']};\n";
  const styleManifest = {
    devDependencies: {
      stylelint: '18.2.0',
      'stylelint-config-standard': '41.1.0',
    },
  };
  const stagedSource = (generated) =>
    generated.files.find((file) => file.path === 'lint-staged.config.mjs')
      ?.after ?? '';
  await check(
    'P2: incompatible Stylelint presets never leak into staged tasks',
    async () => {
      const target = await fixture(
        'p2-bad-preset',
        {
          devDependencies: {
            stylelint: '18.2.0',
            'stylelint-config-standard': '1.0.0',
          },
        },
        { 'stylelint.config.mjs': cssPreset },
      );
      const data = await detectProject(target);
      data.nodeVersion = '22.22.3';
      for (const tools of [
        ['stylelint', 'lint-staged'],
        ['lint-staged'],
        ['prettier', 'stylelint', 'lint-staged'],
        ['prettier', 'lint-staged'],
      ]) {
        const generated = generatePlan(data, choose(data, tools));
        assert.ok(!stagedSource(generated).includes('mjs stylelint'));
        assert.ok(
          !generated.dependencies.some((item) => item.name === 'stylelint'),
        );
        if (tools.includes('prettier'))
          assert.ok(generated.activeTools.includes('lint-staged'));
        else
          assert.ok(
            generated.skipped.some((item) => item.tool === 'lint-staged'),
          );
      }
      assert.equal(
        await fs.readFile(join(target, 'stylelint.config.mjs'), 'utf8'),
        cssPreset,
      );
    },
  );
  await check(
    'P2: reused Stylelint checks installed releases, Node engines and required peers',
    async () => {
      const cases = [
        [
          'installed-major',
          {
            'node_modules/stylelint/package.json': JSON.stringify({
              name: 'stylelint',
              version: '19.0.0',
            }),
          },
        ],
        [
          'installed-node',
          {
            'node_modules/stylelint/package.json': JSON.stringify({
              name: 'stylelint',
              version: '18.2.0',
              engines: { node: '>=26' },
            }),
          },
        ],
        [
          'preset-peer',
          {
            'node_modules/stylelint-config-standard/package.json':
              JSON.stringify({
                name: 'stylelint-config-standard',
                version: '41.1.0',
                peerDependencies: { stylelint: '^17.0.0' },
              }),
          },
        ],
      ];
      for (const [name, files] of cases) {
        const target = await fixture(`p2-${name}`, styleManifest, {
          'stylelint.config.mjs': cssPreset,
          ...files,
        });
        const data = await detectProject(target);
        data.nodeVersion = '22.22.3';
        const generated = generatePlan(
          data,
          choose(data, ['prettier', 'lint-staged']),
        );
        assert.ok(generated.activeTools.includes('lint-staged'));
        assert.ok(!stagedSource(generated).includes('mjs stylelint'));
      }
    },
  );
  await check(
    'P2: static ESM, CJS, JSON, YAML and inline Stylelint configurations remain reusable',
    async () => {
      for (const [name, path, source] of [
        ['esm', 'stylelint.config.mjs', cssPreset],
        [
          'cjs',
          'stylelint.config.cjs',
          "module.exports={extends:['stylelint-config-standard']};\n",
        ],
        [
          'json',
          '.stylelintrc.json',
          '{"extends":"stylelint-config-standard"}',
        ],
        ['yaml', '.stylelintrc.yaml', 'extends: stylelint-config-standard\n'],
        ['inline', null, null],
      ]) {
        const manifest = {
          ...styleManifest,
          ...(!path
            ? { stylelint: { extends: ['stylelint-config-standard'] } }
            : {}),
        };
        const target = await fixture(
          `p2-static-${name}`,
          manifest,
          path ? { [path]: source } : {},
        );
        const data = await detectProject(target);
        data.nodeVersion = '22.22.3';
        const generated = generatePlan(data, choose(data, ['lint-staged']));
        assert.ok(generated.activeTools.includes('lint-staged'));
        assert.ok(stagedSource(generated).includes('mjs stylelint'));
        assert.ok(
          generated.install.requirements.some(
            (item) => item.name === 'stylelint' && item.tool === 'lint-staged',
          ),
        );
        assert.ok(
          generated.files.every((file) => !file.path.includes('stylelint')),
        );
        const kept = generatePlan(
          data,
          choose(data, ['stylelint', 'lint-staged']),
        );
        assert.ok(kept.skipped.some((item) => item.tool === 'stylelint'));
        assert.ok(stagedSource(kept).includes('mjs stylelint'));
      }
    },
  );
  await check(
    'P2: unknown/dynamic configurations stay unevaluated and missing syntax dependencies are not injected',
    async () => {
      for (const [name, source] of [
        [
          'dynamic',
          "export default (()=>{throw Error('must not execute');})();",
        ],
        ['mutation', cssPreset + 'module.exports.rules={};'],
        ['unknown', "export default {extends:['custom-stylelint-preset']};"],
        ['prototype-preset', "export default {extends:['__proto__']};"],
        [
          'prototype-syntax',
          "export default {extends:['stylelint-config-standard'],customSyntax:'__proto__'};",
        ],
        [
          'missing-syntax',
          "export default {extends:['stylelint-config-standard'],overrides:[{files:['**/*.vue'],customSyntax:'postcss-html'}]};",
        ],
      ]) {
        const target = await fixture(`p2-unknown-${name}`, styleManifest, {
          'stylelint.config.mjs': source,
        });
        const data = await detectProject(target);
        data.nodeVersion = '22.22.3';
        const generated = generatePlan(
          data,
          choose(data, ['prettier', 'lint-staged']),
        );
        assert.ok(!stagedSource(generated).includes('mjs stylelint'));
        assert.ok(
          !generated.dependencies.some((item) =>
            item.name.startsWith('postcss-'),
          ),
        );
        assert.equal(
          await fs.readFile(join(target, 'stylelint.config.mjs'), 'utf8'),
          source,
        );
      }
    },
  );
  await check(
    'P2: reused Stylelint covers only configured syntax and never emits empty staged task lists',
    async () => {
      const target = await fixture('p2-css-coverage', styleManifest, {
        'stylelint.config.mjs': cssPreset,
        'Sample.vue':
          '<template><div /></template><style lang=less>.sample { color: red; }</style>',
      });
      const data = await detectProject(target);
      data.nodeVersion = '22.22.3';
      const generated = generatePlan(data, choose(data, ['lint-staged']));
      const source = stagedSource(generated);
      const rules = JSON.parse(
        source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1),
      );
      assert.deepEqual(Object.keys(rules), ['*.css']);
      const vueConfig =
        "export default {overrides:[{files:['**/*.vue'],extends:['stylelint-config-standard'],customSyntax:'postcss-html'}]};";
      const vue = await fixture(
        'p2-vue-coverage',
        {
          devDependencies: {
            ...styleManifest.devDependencies,
            'postcss-html': '2.0.1',
          },
        },
        { 'stylelint.config.mjs': vueConfig },
      );
      const vueData = await detectProject(vue);
      vueData.nodeVersion = '22.22.3';
      const vueSource = stagedSource(
        generatePlan(vueData, choose(vueData, ['lint-staged'])),
      );
      const vueRules = JSON.parse(
        vueSource.slice(vueSource.indexOf('{'), vueSource.lastIndexOf('}') + 1),
      );
      assert.deepEqual(Object.keys(vueRules), ['*.vue']);
      assert.ok(Object.values(vueRules).every((tasks) => tasks.length));
      const overridden = await fixture(
        'p2-css-overridden',
        {
          devDependencies: {
            ...styleManifest.devDependencies,
            'postcss-html': '2.0.1',
          },
        },
        {
          'stylelint.config.mjs':
            "export default {extends:['stylelint-config-standard'],overrides:[{files:['**/*.css'],customSyntax:'postcss-html'}]};",
        },
      );
      const overriddenData = await detectProject(overridden);
      overriddenData.nodeVersion = '22.22.3';
      assert.ok(
        !stagedSource(
          generatePlan(overriddenData, choose(overriddenData, ['lint-staged'])),
        ).includes('mjs stylelint'),
      );
    },
  );
  await check(
    'P2: Vue SFC parsing recognizes unquoted/multiline languages and ignores fake tags',
    async () => {
      const source = `<!-- <style lang=stylus>not a block</style> -->
<script setup>const example = '<style lang=stylus>not a block</style>';</script>
<template><div /></template>
<style data-example=">" lang=less>@color: red; .sample {color: @color;}</style>
<style
  lang='scss'>.sample {color: red;}</style>
<style lang=sass>.sample\n  color: red</style>
<style>.sample {color: red;}</style>`;
      const target = await fixture('p2-sfc', {}, { 'Sample.vue': source });
      const data = await detectProject(target);
      assert.deepEqual(data.styles.dialects, [
        'css',
        'less',
        'sass',
        'scss',
        'vue',
      ]);
      assert.deepEqual(data.styles.issues, []);
      const generated = generatePlan(data, choose(data, ['stylelint']));
      for (const name of [
        'postcss-less',
        'postcss-scss',
        'postcss-sass',
        'postcss-html',
      ])
        assert.ok(generated.dependencies.some((item) => item.name === name));
      assert.equal(
        await fs.readFile(join(target, 'Sample.vue'), 'utf8'),
        source,
      );
      const empty = await fixture(
        'p2-empty-sfc',
        {},
        {
          'Empty.vue': '<template><div /></template><style lang=less></style>',
        },
      );
      assert.ok((await detectProject(empty)).styles.dialects.includes('less'));
      const entity = await fixture(
        'p2-entity-sfc',
        {},
        {
          'Encoded.vue':
            '<template><div /></template><style lang="l&#101;ss">.sample {color:red;}</style>',
        },
      );
      assert.ok((await detectProject(entity)).styles.dialects.includes('less'));
    },
  );
  await check(
    'P2: malformed and unsupported SFC styles preserve configuration while other tools continue',
    async () => {
      for (const [name, source] of [
        [
          'malformed',
          '<template><div></template><style lang=less>.sample {color:red;}</style>',
        ],
        [
          'unsupported',
          '<template><div /></template><style lang=stylus>.sample\n  color red</style>',
        ],
      ]) {
        const target = await fixture(
          `p2-${name}-sfc`,
          {},
          { 'Sample.vue': source },
        );
        const data = await detectProject(target);
        assert.ok(data.styles.issues.length);
        const generated = generatePlan(
          data,
          choose(data, ['stylelint', 'prettier']),
        );
        assert.ok(generated.skipped.some((item) => item.tool === 'stylelint'));
        assert.ok(generated.activeTools.includes('prettier'));
        assert.ok(
          !generated.dependencies.some((item) => item.tool === 'stylelint'),
        );
      }
    },
  );
  await check(
    'registry completeness, prerequisite order and safe defaults',
    async () => {
      assert.equal(new Set(INTEGRATION_ORDER).size, INTEGRATIONS.length);
      for (const [index, item] of INTEGRATIONS.entries())
        for (const dependency of item.requires)
          assert.ok(INTEGRATION_ORDER.indexOf(dependency) < index);
      assert.deepEqual(initialIntegrations(options('.')).tools, [
        'eslint',
        'prettier',
      ]);
      assert.ok(
        initialIntegrations(options('.', { husky: true })).tools.includes(
          'lint-staged',
        ),
      );
      assert.deepEqual(initialIntegrations(options('.')).uiFrameworks, []);
    },
  );
  const root = await fixture('plan');
  const snapshot = await detectProject(root);
  const plan = generatePlan(snapshot, choose(snapshot));
  await check(
    'pure deterministic plans and locale-independent project bytes',
    async () => {
      assert.deepEqual(generatePlan(snapshot, choose(snapshot)), plan);
      const zh = generatePlan(snapshot, { ...choose(snapshot), locale: 'zh' });
      assert.deepEqual(zh.files, plan.files);
      assert.deepEqual(zh.dependencies, plan.dependencies);
    },
  );
  await check(
    'duplicate files and traversal are rejected before writing',
    async () => {
      const duplicate = structuredClone(plan);
      duplicate.files.push({ ...duplicate.files[0] });
      assert.throws(() => finalizePlan(duplicate, snapshot), /file collision/);
      const escaped = structuredClone(plan);
      escaped.files[0].path = '../escape';
      assert.throws(
        () => finalizePlan(escaped, snapshot),
        /Unsafe relative path/,
      );
    },
  );
  await check(
    'manifest collisions and parent/child edits are rejected',
    async () => {
      for (const patch of [
        { path: ['scripts', 'lint'], value: 'different', tool: 'eslint' },
        { path: ['scripts'], value: {}, tool: 'eslint' },
      ]) {
        const changed = structuredClone(plan);
        changed.manifestPatches.push(patch);
        assert.throws(
          () => finalizePlan(changed, snapshot),
          /manifest collision/,
        );
      }
    },
  );
  await check(
    'shared requirements intersect ranges and preserve every owner',
    async () => {
      const changed = structuredClone(plan);
      changed.dependencies.push({
        name: 'globals',
        version: '17.15.0',
        supported: '>=17 <18',
        tool: 'prettier',
      });
      const original = structuredClone(changed);
      const finalized = finalizePlan(changed, snapshot);
      assert.deepEqual(changed, original);
      const merged = finalized.dependencies.find(
        (item) => item.name === 'globals',
      );
      assert.deepEqual(new Set(merged.tools), new Set(['eslint', 'prettier']));
      assert.equal(
        finalized.dependencies.filter((item) => item.name === 'globals').length,
        1,
      );
      const conflict = structuredClone(plan);
      conflict.dependencies.push({
        name: 'globals',
        version: '18.0.0',
        supported: '>=18 <19',
        tool: 'prettier',
      });
      assert.throws(
        () => finalizePlan(conflict, snapshot),
        /no compatible release/,
      );
    },
  );
  await check(
    'dependency partitions, inactive owners and install targets are validated',
    async () => {
      const partition = structuredClone(plan);
      partition.dependencies.push({
        ...partition.dependencies[0],
        section: 'dependencies',
      });
      partition.dependencies[0].section = 'devDependencies';
      assert.throws(
        () => finalizePlan(partition, snapshot),
        /dependency sections/,
      );
      const owner = structuredClone(plan);
      owner.files[0].tools = ['less'];
      assert.throws(
        () => finalizePlan(owner, snapshot),
        /inactive integration/,
      );
      const target = structuredClone(plan);
      target.install.cwd = temporary;
      assert.throws(
        () => finalizePlan(target, snapshot),
        /installation request/,
      );
    },
  );
  await check(
    'unreadable/symlink Vite configuration blocks PostCSS only',
    async () => {
      const target = await fixture(
        'unsafe-vite',
        vite,
        Object.fromEntries(
          Object.entries(viteFiles).filter(
            ([name]) => name !== 'vite.config.js',
          ),
        ),
      );
      const outside = await fixture('outside-vite');
      if (process.platform === 'win32')
        await fs.symlink(outside, join(target, 'vite.config.js'), 'junction');
      else {
        await fs.writeFile(
          join(outside, 'vite.js'),
          'export default {css:{postcss:{}}};',
        );
        await fs.symlink(
          join(outside, 'vite.js'),
          join(target, 'vite.config.js'),
        );
      }
      const before = await tree(outside);
      const data = await detectProject(target);
      const generated = generatePlan(data, choose(data, ['postcss', 'sass']));
      assert.ok(generated.skipped.some((item) => item.tool === 'postcss'));
      assert.ok(generated.activeTools.includes('sass'));
      assert.ok(
        !generated.dependencies.some((item) => item.name === 'autoprefixer'),
      );
      assert.ok(
        !generated.files.some((item) => item.path === 'postcss.config.mjs'),
      );
      await applyPlan(generated);
      assert.deepEqual(await tree(outside), before);
    },
  );
  await check(
    'ancestor PostCSS blocks Tailwind while Element Plus remains independent',
    async () => {
      await fixture(
        'ancestor',
        {},
        {
          'postcss.config.mjs':
            "export default {plugins:{'@tailwindcss/postcss':{}}};\n",
        },
      );
      const target = await fixture('ancestor/child', vite, viteFiles);
      const data = await detectProject(target);
      const generated = generatePlan(
        data,
        choose(data, [], ['element-plus', 'tailwind']),
      );
      assert.ok(generated.skipped.some((item) => item.tool === 'tailwind'));
      assert.ok(generated.activeTools.includes('element-plus'));
      assert.ok(
        !generated.dependencies.some((item) => item.name.includes('tailwind')),
      );
      assert.ok(
        !generated.files.some(
          (item) =>
            item.path === 'src/vlint-tailwind.css' ||
            item.path === 'src/main.js',
        ),
      );
    },
  );
  await check(
    'local Autoprefixer coexists with Tailwind; inline/Lightning CSS is preserved',
    async () => {
      const target = await fixture('autoprefixer', vite, {
        ...viteFiles,
        'postcss.config.mjs': 'export default {plugins:{autoprefixer:{}}};\n',
      });
      const data = await detectProject(target);
      assert.ok(
        generatePlan(data, choose(data, [], ['tailwind'])).activeTools.includes(
          'tailwind',
        ),
      );
      for (const [name, css] of [
        ['inline', 'postcss: {}'],
        ['lightning', "transformer: 'lightningcss'"],
      ]) {
        const root = await fixture(name, vite, {
          ...viteFiles,
          'vite.config.js': `export default {css:{${css}}};\n`,
        });
        const data = await detectProject(root);
        const generated = generatePlan(data, choose(data, ['postcss', 'less']));
        assert.ok(generated.skipped.some((item) => item.tool === 'postcss'));
        assert.ok(generated.activeTools.includes('less'));
      }
    },
  );
  await check(
    'dry-run and cancellation create no transaction state',
    async () => {
      const target = await fixture('dry');
      const before = await tree(target, '', true);
      await run(options(target, { dryRun: true, install: true }), {
        ...quiet,
        write: () => {
          throw Error('dry writer');
        },
        install: () => {
          throw Error('dry install');
        },
      });
      await assert.rejects(
        run(options(target, { yes: false }), {
          ...quiet,
          isInteractive: () => true,
          choose: async (data) => choose(data),
          confirm: async () => {
            throw Error('cancelled');
          },
        }),
        /cancelled/,
      );
      assert.deepEqual(await tree(target, '', true), before);
    },
  );
  await check(
    'project lease covers installation and blocks concurrent processes',
    async () => {
      const target = await fixture('locked-install');
      let calls = 0;
      const result = await run(options(target, { install: true }), {
        ...quiet,
        install: async () => {
          calls++;
          const token = JSON.parse(
            await fs.readFile(join(target, '.vlint/transaction.lock'), 'utf8'),
          );
          const journal = JSON.parse(
            await fs.readFile(
              join(target, `.vlint/transactions/${token.id}.json`),
              'utf8',
            ),
          );
          assert.equal(journal.phase, 'installing');
          await assert.rejects(
            run(options(target, { install: true }), {
              ...quiet,
              install: async () => {
                calls++;
                return { status: 'installed' };
              },
            }),
            /Another vlint transaction/,
          );
          return { status: 'installed' };
        },
      });
      assert.equal(calls, 1);
      assert.equal(result.exitCode, 0);
      await assert.rejects(fs.stat(join(target, '.vlint/transaction.lock')), {
        code: 'ENOENT',
      });
    },
  );
  await check(
    'no-op repeats create no journal, backup or install call',
    async () => {
      const target = await fixture('repeat');
      await run(options(target), quiet);
      const data = await detectProject(target);
      const pending = generatePlan(data, choose(data));
      for (const requirement of pending.dependencies)
        data.installed[requirement.name] = requirement.version;
      const before = await tree(target, '', true);
      const repeated = await run(options(target, { install: true }), {
        ...quiet,
        detect: async () => data,
        install: async (request) => {
          assert.equal(request.required, false);
          return { status: 'skipped' };
        },
      });
      assert.deepEqual(repeated.write.changed, []);
      assert.deepEqual(await tree(target, '', true), before);
    },
  );
  await check(
    'installation failure preserves committed configuration and allows retry',
    async () => {
      const target = await fixture('install-failed');
      const result = await run(options(target, { install: true }), {
        ...quiet,
        install: async () => ({ status: 'failed', error: 'offline' }),
      });
      assert.equal(result.exitCode, 1);
      const before = await tree(target);
      const retry = await run(options(target, { install: true }), {
        ...quiet,
        install: async () => ({ status: 'installed' }),
      });
      assert.equal(retry.exitCode, 0);
      assert.deepEqual(await tree(target), before);
    },
  );
  await check(
    'recovery refuses a live owner and preserves legacy/invalid locks',
    async () => {
      const target = await fixture('live');
      const lease = await beginTransaction(target);
      try {
        await assert.rejects(recoverTransaction(target), /still running/);
      } finally {
        await lease.release();
      }
      await fs.writeFile(
        join(target, '.vlint/transaction.lock'),
        'legacy-owner',
      );
      await assert.rejects(
        recoverTransaction(target),
        /Invalid transaction record/,
      );
      assert.equal(
        await fs.readFile(join(target, '.vlint/transaction.lock'), 'utf8'),
        'legacy-owner',
      );
    },
  );
  await check(
    'hard process exit during writes restores original bytes and new files',
    async () => {
      const target = await fixture(
        'crash-write',
        {},
        {
          '.prettierrc.json': '{"semi":false}\n',
          'eslint.config.cjs': 'module.exports=[];\n',
        },
      );
      const before = await tree(target);
      await crash(target);
      assert.notDeepEqual(await tree(target), before);
      const interrupted = await tree(target, '', true);
      assert.equal(
        await recoverTransaction(target, 'en', true),
        'would-rollback',
      );
      assert.deepEqual(await tree(target, '', true), interrupted);
      assert.equal(await recoverTransaction(target), 'rolled-back');
      assert.deepEqual(await tree(target), before);
      assert.equal(await recoverTransaction(target), 'none');
    },
  );
  await check(
    'recovery preserves external edits and refuses forged paths',
    async () => {
      const target = await fixture('crash-edit');
      const token = await crash(target);
      const path = join(target, '.prettierrc.json');
      await fs.writeFile(path, 'external edit');
      const before = await tree(target);
      await assert.rejects(
        recoverTransaction(target),
        /Concurrent modification/,
      );
      assert.deepEqual(await tree(target), before);
      const journalPath = join(target, `.vlint/transactions/${token.id}.json`);
      const journal = JSON.parse(await fs.readFile(journalPath, 'utf8'));
      journal.files[0].path = '../escape';
      await fs.writeFile(journalPath, JSON.stringify(journal));
      await assert.rejects(recoverTransaction(target), /Unsafe relative path/);
      assert.deepEqual(await tree(target), before);
    },
  );
  await check(
    'hard exit during installation preserves committed files for retry',
    async () => {
      const target = await fixture('crash-install');
      await crash(target, 'install');
      const before = await tree(target);
      const interrupted = await tree(target, '', true);
      assert.equal(
        await recoverTransaction(target, 'en', true),
        'would-preserve',
      );
      assert.deepEqual(await tree(target, '', true), interrupted);
      assert.equal(await recoverTransaction(target), 'preserved');
      assert.deepEqual(await tree(target), before);
      const retry = await run(options(target, { install: true }), {
        ...quiet,
        install: async () => ({ status: 'installed' }),
      });
      assert.equal(retry.exitCode, 0);
    },
  );
  await check(
    'live installer children block recovery after their parent exits',
    async () => {
      const target = await fixture('orphan-installer');
      const child = execa(
        process.execPath,
        ['-e', 'setTimeout(() => {}, 60000)'],
        { stdio: 'ignore' },
      );
      child.catch(() => {});
      try {
        await crash(target, 'orphan', child.pid);
        await assert.rejects(recoverTransaction(target), /still running/);
      } finally {
        child.kill();
        await child.catch(() => {});
      }
      assert.equal(await recoverTransaction(target), 'preserved');
    },
  );
  await check(
    'stale recovery claims can resume and packaged CLI exposes recovery',
    async () => {
      const target = await fixture('stale-recovery');
      const token = await crash(target);
      await fs.writeFile(
        join(target, '.vlint/recovery.lock'),
        JSON.stringify({ id: 'abandoned-recovery', pid: token.pid }),
      );
      const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
      const env = {
        APPDATA: join(temporary, 'settings'),
        XDG_CONFIG_HOME: join(temporary, 'settings'),
      };
      const before = await tree(target, '', true);
      for (const args of [
        [cli, 'recover', '--cwd', target, '--dry-run'],
        [cli, '--dry-run', 'recover', '--cwd', target],
      ]) {
        assert.match(
          (await execa(process.execPath, args, { env })).stdout,
          /Dry run/,
        );
        assert.deepEqual(await tree(target, '', true), before);
      }
      const recovered = await execa(
        process.execPath,
        [cli, 'recover', '--cwd', target],
        { env },
      );
      assert.match(recovered.stdout, /rolled back/);
      assert.equal(await recoverTransaction(target), 'none');
    },
  );
  await checkStagedBoundaries({ check, fixture });
  await checkCiBoundaries({ check, fixture });
  console.log(`All ${count} architecture boundary groups passed.`);
} finally {
  const target = await fs.realpath(temporary);
  assert.equal(resolve(dirname(target)), resolve(await fs.realpath(tmpdir())));
  assert.ok(basename(target).startsWith('vlint-boundaries-'));
  await fs.rm(target, { recursive: true, force: true });
}
