import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { containedPath, hash } from '@vlint/utils';
import { VlintError } from '@vlint/shared';
import type {
  ChangePlan,
  FileChange,
  FileSnapshot,
  WriteResult,
} from '@vlint/shared';

interface WriterOptions {
  io?: typeof fs;
  runId?: string;
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function validatePath(
  root: string,
  path: string,
  io: typeof fs,
): Promise<string> {
  const absolute = containedPath(root, path);
  const components = relative(root, absolute).split(sep);
  let current = root;
  for (const [index, component] of components.entries()) {
    current = join(current, component);
    try {
      const info = await io.lstat(current);
      if (info.isSymbolicLink())
        throw new VlintError(`Refusing symbolic link: ${current}`, 2);
      if (index < components.length - 1 && !info.isDirectory())
        throw new VlintError(`Expected directory: ${current}`, 2);
      if (index === components.length - 1 && !info.isFile())
        throw new VlintError(`Expected regular file: ${current}`, 2);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  return absolute;
}

async function currentHash(
  path: string,
  io: typeof fs,
): Promise<string | null> {
  try {
    const info = await io.lstat(path);
    if (info.isSymbolicLink() || !info.isFile())
      throw new VlintError(`Unsafe or non-regular file: ${path}`, 2);
    return hash(await io.readFile(path));
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

async function validateSnapshot(
  guard: FileSnapshot,
  root: string,
  io: typeof fs,
): Promise<void> {
  const path = isAbsolute(guard.path)
    ? guard.path
    : containedPath(root, guard.path);
  if ((await currentHash(path, io)) !== guard.hash)
    throw new VlintError(
      `Project changed since detection: ${path}. Run vlint again.`,
      2,
    );
}

/** File transaction only. Package-manager side effects happen after this returns. */
export async function applyPlan(
  plan: ChangePlan,
  options: WriterOptions = {},
): Promise<WriteResult> {
  const io = options.io ?? fs;
  const root = await io.realpath(plan.root);
  if (resolve(root) !== resolve(plan.root))
    throw new VlintError('The target directory changed since detection.', 2);
  const paths = new Set<string>();
  for (const change of plan.files) {
    await validatePath(root, change.path, io);
    if (paths.has(change.path))
      throw new VlintError(`Duplicate planned file: ${change.path}`, 2);
    paths.add(change.path);
    if (
      change.before === change.after ||
      (change.before === null ? null : hash(change.before)) !==
        change.expectedHash
    )
      throw new VlintError(`Invalid file precondition: ${change.path}`, 2);
  }
  for (const guard of plan.guards) await validateSnapshot(guard, root, io);
  for (const change of plan.files) {
    if (
      (await currentHash(containedPath(root, change.path), io)) !==
      change.expectedHash
    )
      throw new VlintError(`File changed since detection: ${change.path}`, 2);
  }
  if (!plan.files.length) return { changed: [], backupDirectory: null };

  const runId =
    options.runId ??
    `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`;
  if (!/^[a-zA-Z0-9_-]+$/.test(runId))
    throw new VlintError('Invalid transaction ID.');
  const lock = containedPath(root, '.vlint/transaction.lock');
  await validatePath(root, '.vlint/transaction.lock', io);
  await validatePath(root, '.vlint/backups/.probe', io);
  await io.mkdir(dirname(lock), { recursive: true });
  try {
    await io.writeFile(lock, runId, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new VlintError(
        'Another vlint transaction is active. Inspect .vlint/transaction.lock before retrying.',
        2,
      );
    throw error;
  }

  const originals = new Map<string, { bytes: Buffer; mode: number }>();
  const temporary = new Set<string>();
  const stage = async (path: string, bytes: string | Buffer, mode: number) => {
    const handle = await io.open(path, 'wx', mode);
    temporary.add(path);
    try {
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }
  };
  const committed: FileChange[] = [];
  const backupDirectory = plan.files.some((change) => change.before !== null)
    ? containedPath(root, `.vlint/backups/${runId}`)
    : null;
  try {
    // Recheck after acquiring the lock and before creating any backup or temp file.
    for (const guard of plan.guards) await validateSnapshot(guard, root, io);
    for (const change of plan.files) {
      const target = await validatePath(root, change.path, io);
      if ((await currentHash(target, io)) !== change.expectedHash)
        throw new VlintError(`File changed since detection: ${change.path}`, 2);
      if (change.before !== null) {
        const bytes = await io.readFile(target);
        const stat = await io.lstat(target);
        originals.set(change.path, { bytes, mode: stat.mode });
      }
    }
    if (backupDirectory) {
      await validatePath(root, `.vlint/backups/${runId}/.probe`, io);
      await io.mkdir(dirname(backupDirectory), { recursive: true });
      await io.mkdir(backupDirectory, { recursive: false });
      for (const [path, original] of originals) {
        const backup = join(backupDirectory, path);
        await io.mkdir(dirname(backup), { recursive: true });
        await io.writeFile(backup, original.bytes, {
          flag: 'wx',
          mode: original.mode,
        });
      }
    }
    const stages = new Map<string, string>();
    for (const change of plan.files) {
      if (change.after === null) continue;
      const target = containedPath(root, change.path);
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
    for (const change of plan.files) {
      const target = await validatePath(root, change.path, io);
      if ((await currentHash(target, io)) !== change.expectedHash)
        throw new VlintError(`Concurrent modification: ${change.path}`, 2);
      if (change.after === null) await io.unlink(target);
      else await io.rename(stages.get(change.path)!, target);
      committed.push(change);
    }
    return {
      changed: plan.files.map((change) => change.path),
      backupDirectory,
    };
  } catch (error) {
    const failures: string[] = [];
    for (const change of [...committed].reverse()) {
      try {
        const target = await validatePath(root, change.path, io);
        // Do not discard edits made by another process after our write.
        const expected = change.after === null ? null : hash(change.after);
        if ((await currentHash(target, io)) !== expected)
          throw new Error(
            'File was changed by another process; restore its backup manually.',
            { cause: error },
          );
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
      ? `Recovery incomplete: ${failures.join('; ')}. Backups: ${backupDirectory ?? 'none'}`
      : 'All configuration changes were rolled back.';
    throw new VlintError(
      `Write failed: ${error instanceof Error ? error.message : String(error)} ${recovery}`,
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
    try {
      if ((await io.readFile(lock, 'utf8')) === runId) await io.unlink(lock);
    } catch (error) {
      if (!missing(error))
        console.error(
          `Could not clean transaction lock ${lock}: ${String(error)}`,
        );
    }
  }
}
