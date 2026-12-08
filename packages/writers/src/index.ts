import * as fs from 'node:fs/promises';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import { dirname, join, resolve } from 'node:path';
import { containedPath, hash } from '@vlint/utils';
import { VlintError } from '@vlint/shared';
import type { ChangePlan, FileChange, WriteResult } from '@vlint/shared';
import {
  currentHash,
  missing,
  validatePath,
  validateSnapshot,
} from './paths.js';
import { beginTransaction } from './transaction.js';
import type { TransactionLease } from './transaction.js';
export { beginTransaction, recoverTransaction } from './transaction.js';
export type { TransactionLease } from './transaction.js';

interface WriterOptions {
  locale?: Locale;
  io?: typeof fs;
  runId?: string;
  transaction?: TransactionLease;
}

/** File transaction only. Package-manager side effects happen after this returns. */
export async function applyPlan(
  plan: ChangePlan,
  options: WriterOptions = {},
): Promise<WriteResult> {
  const locale = options.locale ?? 'en';
  const t = createTranslator(locale);
  const io = options.io ?? fs;
  const root = await io.realpath(plan.root);
  if (resolve(root) !== resolve(plan.root))
    throw new VlintError(t('writer.rootChanged'), 2);
  const paths = new Set<string>();
  for (const change of plan.files) {
    await validatePath(root, change.path, io, locale);
    if (paths.has(change.path))
      throw new VlintError(t('writer.duplicate', { path: change.path }), 2);
    paths.add(change.path);
    if (
      change.before === change.after ||
      (change.before === null ? null : hash(change.before)) !==
        change.expectedHash
    )
      throw new VlintError(t('writer.precondition', { path: change.path }), 2);
  }
  for (const guard of plan.guards)
    await validateSnapshot(guard, root, io, locale);
  for (const change of plan.files) {
    if (
      (await currentHash(
        containedPath(root, change.path, locale),
        io,
        locale,
      )) !== change.expectedHash
    )
      throw new VlintError(t('writer.fileChanged', { path: change.path }), 2);
  }
  if (options.transaction) {
    if (options.transaction.root !== root)
      throw new VlintError(t('writer.rootChanged'), 2);
    await options.transaction.assertOwnership();
  }
  if (!plan.files.length) return { changed: [], backupDirectory: null };

  await validatePath(root, '.vlint/backups/.probe', io, locale);
  const transaction =
    options.transaction ?? (await beginTransaction(root, options));
  const runId = transaction.id;

  const originals = new Map<string, { bytes: Buffer; mode: number }>();
  const temporary = new Set<string>();
  const stage = async (path: string, bytes: string | Buffer, mode: number) => {
    const handle = await io.open(path, 'wx', mode);
    temporary.add(path);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
  };
  const committed: FileChange[] = [];
  const backupDirectory = plan.files.some((change) => change.before !== null)
    ? containedPath(root, `.vlint/backups/${runId}`, locale)
    : null;
  try {
    await transaction.assertOwnership();
    // Recheck after acquiring the lock and before creating any backup or temp file.
    for (const guard of plan.guards)
      await validateSnapshot(guard, root, io, locale);
    for (const change of plan.files) {
      const target = await validatePath(root, change.path, io, locale);
      if ((await currentHash(target, io, locale)) !== change.expectedHash)
        throw new VlintError(t('writer.fileChanged', { path: change.path }), 2);
      if (change.before !== null) {
        const bytes = await io.readFile(target);
        const stat = await io.lstat(target);
        originals.set(change.path, { bytes, mode: stat.mode });
      }
    }
    if (backupDirectory) {
      await validatePath(root, `.vlint/backups/${runId}/.probe`, io, locale);
      await io.mkdir(dirname(backupDirectory), { recursive: true });
      await io.mkdir(backupDirectory, { recursive: false });
      for (const [path, original] of originals) {
        const backup = join(backupDirectory, path);
        await io.mkdir(dirname(backup), { recursive: true });
        await io.writeFile(backup, original.bytes, {
          flag: 'wx',
          mode: original.mode | 0o200,
        });
        const backupHandle = await io.open(backup, 'r+');
        try {
          await backupHandle.sync();
        } finally {
          await backupHandle.close();
        }
        await io.chmod(backup, original.mode);
      }
    }
    await transaction.update(
      'prepared',
      plan.files.map((change) => ({
        path: change.path,
        before: change.expectedHash,
        after: change.after === null ? null : hash(change.after),
        mode: originals.get(change.path)?.mode ?? 0o644,
      })),
    );
    const stages = new Map<string, string>();
    for (const change of plan.files) {
      if (change.after === null) continue;
      const target = containedPath(root, change.path, locale);
      await io.mkdir(dirname(target), { recursive: true });
      const staged = `${target}.vlint-${runId}.tmp`;
      await stage(
        staged,
        change.after,
        originals.get(change.path)?.mode ?? 0o644,
      );
      stages.set(change.path, staged);
    }
    // Prepare everything first, then replace. Cross-file atomicity is provided by recovery.
    await transaction.update('writing', undefined, [...stages.keys()]);
    for (const change of plan.files) {
      await transaction.assertOwnership();
      const target = await validatePath(root, change.path, io, locale);
      if ((await currentHash(target, io, locale)) !== change.expectedHash)
        throw new VlintError(t('writer.concurrent', { path: change.path }), 2);
      if (change.after === null) await io.unlink(target);
      else await io.rename(stages.get(change.path)!, target);
      committed.push(change);
    }
    await transaction.update(options.transaction ? 'written' : 'complete');
    return {
      changed: plan.files.map((change) => change.path),
      backupDirectory,
    };
  } catch (error) {
    const failures: string[] = [];
    for (const change of [...committed].reverse()) {
      try {
        const target = await validatePath(root, change.path, io, locale);
        // Do not discard edits made by another process after our write.
        const expected = change.after === null ? null : hash(change.after);
        if ((await currentHash(target, io, locale)) !== expected)
          throw new Error(t('writer.restoreManually'), { cause: error });
        const original = originals.get(change.path);
        if (!original) await io.unlink(target);
        else {
          const recovery = `${target}.vlint-${runId}.restore`;
          await stage(recovery, original.bytes, original.mode);
          await io.rename(recovery, target);
        }
      } catch (restoreError) {
        failures.push(`${change.path}: ${String(restoreError)}`);
      }
    }
    const recovery = failures.length
      ? t('writer.incomplete', {
          failures: failures.join('; '),
          path: backupDirectory ?? t('core.none'),
        })
      : t('writer.rolledBack');
    await transaction.update(
      failures.length ? 'recovery-required' : 'rolled-back',
    );
    throw new VlintError(
      t('writer.failed', {
        error: error instanceof Error ? error.message : String(error),
        recovery,
      }),
      error instanceof VlintError ? error.exitCode : 1,
      { cause: error },
    );
  } finally {
    for (const path of temporary) {
      try {
        await io.unlink(path);
      } catch (error) {
        if (!missing(error)) {
          /* Backups remain available if temp cleanup fails. */
        }
      }
    }
    if (!options.transaction) await transaction.release();
  }
}
