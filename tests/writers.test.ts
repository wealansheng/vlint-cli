import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { detectProject } from '@vlint/detect';
import { generatePlan } from '@vlint/generators';
import { applyPlan } from '@vlint/writers';
import { choices, project, snapshot, tree } from './helpers.js';

describe('safe file transaction', () => {
  it('backs up original bytes before committing and produces no changes on repeat', async () => {
    const data = await snapshot();
    const original = await fs.readFile(join(data.root, 'package.json'));
    const first = await applyPlan(generatePlan(data, choices(data)), {
      runId: 'first',
    });
    expect(
      await fs.readFile(join(first.backupDirectory!, 'package.json')),
    ).toEqual(original);
    const again = await detectProject(data.root);
    const secondPlan = generatePlan(again, choices(again));
    expect(secondPlan.files).toEqual([]);
    const beforeRepeat = await tree(data.root);
    expect(await applyPlan(secondPlan)).toEqual({
      changed: [],
      backupDirectory: null,
    });
    expect(await tree(data.root)).toEqual(beforeRepeat);
  });

  it('backs up alternative configurations and replaced scripts', async () => {
    const data = await snapshot(
      { scripts: { lint: 'other' } },
      { 'eslint.config.js': 'export default [];' },
    );
    const result = await applyPlan(
      generatePlan(data, choices(data, { conflicts: { eslint: 'replace' } })),
      { runId: 'replace' },
    );
    expect(
      await fs.readFile(
        join(result.backupDirectory!, 'eslint.config.js'),
        'utf8',
      ),
    ).toBe('export default [];');
    await expect(
      fs.stat(join(data.root, 'eslint.config.js')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    expect(
      JSON.parse(
        await fs.readFile(
          join(result.backupDirectory!, 'package.json'),
          'utf8',
        ),
      ).scripts.lint,
    ).toBe('other');
  });

  it('refuses changed files and newly created configuration candidates', async () => {
    const data = await snapshot();
    const plan = generatePlan(data, choices(data));
    await fs.writeFile(
      join(data.root, 'eslint.config.cjs'),
      'module.exports = [];',
    );
    await expect(applyPlan(plan)).rejects.toThrow('changed since detection');
    expect(await fs.readdir(data.root)).not.toContain('.vlint');
  });

  it('stops before overwriting a concurrently edited package.json', async () => {
    const data = await snapshot();
    const plan = generatePlan(data, choices(data));
    await fs.writeFile(join(data.root, 'package.json'), '{"edited":true}');
    await expect(applyPlan(plan)).rejects.toThrow('changed since detection');
    expect(await fs.readFile(join(data.root, 'package.json'), 'utf8')).toBe(
      '{"edited":true}',
    );
  });

  it('makes no configuration changes when a backup fails', async () => {
    const data = await snapshot();
    const before = await fs.readFile(join(data.root, 'package.json'), 'utf8');
    const io = {
      ...fs,
      writeFile: vi.fn(async (...args: Parameters<typeof fs.writeFile>) => {
        if (String(args[0]).includes(`${join('.vlint', 'backups')}`))
          throw new Error('backup permission denied');
        return fs.writeFile(...args);
      }),
    };
    await expect(
      applyPlan(generatePlan(data, choices(data)), {
        io,
        runId: 'failed-backup',
      }),
    ).rejects.toThrow('backup permission denied');
    expect(await fs.readFile(join(data.root, 'package.json'), 'utf8')).toBe(
      before,
    );
    expect(await fs.readdir(data.root)).not.toContain('eslint.config.mjs');
    await expect(
      fs.stat(join(data.root, '.vlint/transaction.lock')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('restores earlier creates, replacements and deletions after a commit failure', async () => {
    const data = await snapshot(
      {},
      {
        '.prettierrc.json': '{"semi":false}\n',
        'eslint.config.cjs': 'module.exports = [];\n',
      },
    );
    const before = await tree(data.root);
    const plan = generatePlan(
      data,
      choices(data, { conflicts: { eslint: 'replace', prettier: 'replace' } }),
    );
    const io = {
      ...fs,
      rename: vi.fn(async (...args: Parameters<typeof fs.rename>) => {
        if (String(args[1]) === join(data.root, 'package.json'))
          throw new Error('simulated disk error');
        return fs.rename(...args);
      }),
    };
    await expect(applyPlan(plan, { io, runId: 'rollback' })).rejects.toThrow(
      'rolled back',
    );
    const after = await tree(data.root);
    expect(
      Object.fromEntries(
        Object.entries(after).filter(([path]) => !path.startsWith('.vlint/')),
      ),
    ).toEqual(before);
    expect(
      Object.keys(after).some(
        (path) =>
          path.endsWith('.tmp') ||
          path.endsWith('.restore') ||
          path.endsWith('transaction.lock'),
      ),
    ).toBe(false);
  });

  it('rejects traversal and detects a preexisting transaction lock', async () => {
    const data = await snapshot();
    const plan = generatePlan(data, choices(data));
    plan.files[0]!.path = '../escape.json';
    await expect(applyPlan(plan)).rejects.toThrow('Unsafe relative path');
    const valid = generatePlan(data, choices(data));
    await fs.mkdir(join(data.root, '.vlint'));
    await fs.writeFile(join(data.root, '.vlint/transaction.lock'), 'other-run');
    await expect(applyPlan(valid)).rejects.toThrow('Another vlint transaction');
  });

  it('rejects symbolic links in the backup path', async () => {
    const data = await snapshot();
    const outside = await project();
    await fs.symlink(
      outside,
      join(data.root, '.vlint'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await expect(applyPlan(generatePlan(data, choices(data)))).rejects.toThrow(
      'symbolic link',
    );
    expect(await fs.readdir(outside)).toEqual(['package.json']);
  });

  it('does not remove a preexisting temporary file after an exclusive-create collision', async () => {
    const data = await snapshot();
    const plan = generatePlan(data, choices(data));
    const path = join(data.root, `${plan.files[0]!.path}.vlint-collision.tmp`);
    await fs.writeFile(path, 'unrelated file');
    await expect(applyPlan(plan, { runId: 'collision' })).rejects.toThrow(
      'Write failed',
    );
    expect(await fs.readFile(path, 'utf8')).toBe('unrelated file');
  });

  it('does not overwrite a concurrent external edit during recovery', async () => {
    const data = await snapshot({}, { '.prettierrc.json': '{"semi":false}\n' });
    const plan = generatePlan(
      data,
      choices(data, { conflicts: { prettier: 'replace' } }),
    );
    const io = {
      ...fs,
      rename: vi.fn(async (...args: Parameters<typeof fs.rename>) => {
        if (String(args[1]) === join(data.root, 'package.json')) {
          await fs.writeFile(
            join(data.root, '.prettierrc.json'),
            'external edit',
          );
          throw new Error('disk error');
        }
        return fs.rename(...args);
      }),
    };
    await expect(applyPlan(plan, { io, runId: 'external' })).rejects.toThrow(
      'Recovery incomplete',
    );
    expect(await fs.readFile(join(data.root, '.prettierrc.json'), 'utf8')).toBe(
      'external edit',
    );
  });

  it('validates the snapshot even when no file writes remain', async () => {
    const data = await snapshot();
    await applyPlan(generatePlan(data, choices(data)));
    const installed = await detectProject(data.root);
    const plan = generatePlan(installed, choices(installed));
    expect(plan.files).toEqual([]);
    await fs.writeFile(join(data.root, 'package.json'), '{}');
    await expect(applyPlan(plan)).rejects.toThrow('changed since detection');
  });
});
