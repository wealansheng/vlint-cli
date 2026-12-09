import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { detectProject } from '../packages/detect/src/index.ts';
import {
  generatePlan,
  finalizePlan,
} from '../packages/generators/src/index.ts';
import { renderPlan } from '../packages/core/src/index.ts';
import { installDependencies } from '../packages/install/src/index.ts';
import { applyPlan } from '../packages/writers/src/index.ts';

export async function checkCiBoundaries({ check, fixture }) {
  await check(
    'CI: pnpm lockfile updates are approved, executed and previewed in both languages',
    async () => {
      for (const [manager, lock] of [
        ['pnpm', true],
        ['pnpm', false],
        ['npm', false],
      ]) {
        const target = await fixture(
          `ci-${manager}-${lock}`,
          {
            packageManager: `${manager}@${manager === 'pnpm' ? '12.26.0' : '11.21.1'}`,
          },
          lock
            ? { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\nimporters: {}\n" }
            : {},
        );
        const snapshot = await detectProject(target);
        const expected = lock
          ? ['install', '--no-frozen-lockfile']
          : ['install'];
        for (const locale of ['en', 'zh']) {
          const plan = generatePlan(snapshot, {
            tools: ['prettier'],
            uiFrameworks: [],
            framework: snapshot.framework,
            language: snapshot.language,
            runtime: snapshot.runtime,
            packageManager: manager,
            conflicts: {},
            locale,
          });
          assert.deepEqual(plan.install.args, expected);
          assert.ok(
            renderPlan(plan, locale).includes([manager, ...expected].join(' ')),
          );
          assert.ok(!plan.files.some((file) => file.path === 'pnpm-lock.yaml'));
          const calls = [];
          const result = await installDependencies(
            plan.install,
            async (...args) => calls.push(args),
            async () =>
              Object.fromEntries(
                plan.dependencies.map((item) => [item.name, item.version]),
              ),
            locale,
          );
          assert.equal(result.status, 'installed');
          assert.deepEqual(calls, [
            [manager, expected, { cwd: target, stdio: 'inherit' }],
          ]);
          plan.install.args = ['install', '--ignore-scripts'];
          assert.throws(
            () => finalizePlan(plan, snapshot),
            /installation request/,
          );
        }
      }
    },
  );
  await check(
    'CI: lockfile changes after detection reject writes before installation',
    async () => {
      const target = await fixture(
        'ci-lock-race',
        { packageManager: 'pnpm@12.26.0' },
        { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\nimporters: {}\n" },
      );
      const snapshot = await detectProject(target);
      const plan = generatePlan(snapshot, {
        tools: ['prettier'],
        uiFrameworks: [],
        framework: snapshot.framework,
        language: snapshot.language,
        runtime: snapshot.runtime,
        packageManager: 'pnpm',
        conflicts: {},
      });
      const before = await fs.readFile(join(target, 'package.json'), 'utf8');
      await fs.appendFile(
        join(target, 'pnpm-lock.yaml'),
        '# concurrent install\n',
      );
      await assert.rejects(applyPlan(plan), /changed since detection/);
      assert.equal(
        await fs.readFile(join(target, 'package.json'), 'utf8'),
        before,
      );
      assert.ok(
        (await fs.readFile(join(target, 'pnpm-lock.yaml'), 'utf8')).endsWith(
          '# concurrent install\n',
        ),
      );
    },
  );
}
