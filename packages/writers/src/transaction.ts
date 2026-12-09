import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import { VlintError } from '@vlint/shared';
import { containedPath, hash } from '@vlint/utils';
import { currentHash, durableFile, missing, validatePath } from './paths.js';

export type TransactionPhase =
  | 'locked'
  | 'prepared'
  | 'writing'
  | 'written'
  | 'installing'
  | 'complete'
  | 'install-failed'
  | 'rolled-back'
  | 'recovery-required';
export interface JournalFile {
  path: string;
  before: string | null;
  after: string | null;
  mode: number;
}
interface Journal {
  schema: 1;
  id: string;
  pid: number;
  root: string;
  phase: TransactionPhase;
  files: JournalFile[];
  staged?: string[];
  childPid?: number;
}
export interface TransactionLease {
  readonly id: string;
  readonly root: string;
  assertOwnership(): Promise<void>;
  trackProcess(pid: number | null): Promise<void>;
  update(
    phase: TransactionPhase,
    files?: JournalFile[],
    staged?: string[],
  ): Promise<void>;
  release(): Promise<void>;
}
interface TransactionOptions {
  locale?: Locale;
  io?: typeof fs;
  runId?: string;
}
const phases: TransactionPhase[] = [
  'locked',
  'prepared',
  'writing',
  'written',
  'installing',
  'complete',
  'install-failed',
  'rolled-back',
  'recovery-required',
];
const recoverable = new Set<TransactionPhase>([
  'prepared',
  'writing',
  'recovery-required',
]);
const validId = (id: string) => /^[a-zA-Z0-9_-]+$/.test(id);
const journalName = (id: string) => `.vlint/transactions/${id}.json`;
async function publish(
  root: string,
  journal: Journal,
  io: typeof fs,
  locale: Locale,
): Promise<void> {
  const target = await validatePath(root, journalName(journal.id), io, locale);
  const temporary = `${target}.${randomUUID()}.tmp`;
  let owned = false;
  try {
    await durableFile(
      temporary,
      JSON.stringify(journal, null, 2) + '\n',
      0o600,
      io,
    );
    owned = true;
    await validatePath(root, journalName(journal.id), io, locale);
    await io.rename(temporary, target);
  } finally {
    if (owned)
      await io.unlink(temporary).catch((error) => {
        if (!missing(error)) throw error;
      });
  }
}

/** One lease spans configuration writes, package installation and Git-hook activation. */
export async function beginTransaction(
  target: string,
  options: TransactionOptions = {},
): Promise<TransactionLease> {
  const io = options.io ?? fs;
  const locale = options.locale ?? 'en';
  const t = createTranslator(locale);
  const root = await io.realpath(target);
  if (resolve(root) !== resolve(target))
    throw new VlintError(t('writer.rootChanged'), 2);
  const id =
    options.runId ??
    `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`;
  if (!validId(id)) throw new VlintError(t('writer.invalidId'));
  const lock = await validatePath(root, '.vlint/transaction.lock', io, locale);
  await validatePath(root, journalName(id), io, locale);
  await io.mkdir(join(root, '.vlint'), { recursive: true });
  const token = JSON.stringify({ schema: 1, id, pid: process.pid });
  try {
    await durableFile(lock, token, 0o600, io);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new VlintError(t('writer.locked'), 2);
    throw error;
  }
  let journal: Journal = {
    schema: 1,
    id,
    pid: process.pid,
    root,
    phase: 'locked',
    files: [],
  };
  const assertOwnership = async () => {
    await validatePath(root, '.vlint/transaction.lock', io, locale);
    if ((await io.readFile(lock, 'utf8')) !== token)
      throw new VlintError(t('transaction.changed'), 2);
  };
  try {
    // Never overwrite a journal with the same caller-supplied ID.
    if (
      (await currentHash(
        containedPath(root, journalName(id), locale),
        io,
        locale,
      )) !== null
    )
      throw new VlintError(
        t('transaction.invalid', { path: journalName(id) }),
        2,
      );
    const ignore = await validatePath(root, '.vlint/.gitignore', io, locale);
    try {
      await durableFile(ignore, '*\n', 0o644, io);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // Preserve an existing custom ignore file, and refuse links at this path.
      await validatePath(root, '.vlint/.gitignore', io, locale);
    }
    await publish(root, journal, io, locale);
  } catch (error) {
    await assertOwnership();
    await io.unlink(lock);
    throw error;
  }
  let released = false;
  return {
    id,
    root,
    assertOwnership,
    async trackProcess(pid) {
      await assertOwnership();
      const next = { ...journal, childPid: pid ?? undefined };
      await publish(root, next, io, locale);
      journal = next;
    },
    async update(phase, files, staged) {
      await assertOwnership();
      const next = {
        ...journal,
        phase,
        ...(files ? { files } : {}),
        ...(staged ? { staged } : {}),
      };
      await publish(root, next, io, locale);
      journal = next;
    },
    async release() {
      if (released) return;
      await assertOwnership();
      // A failed rollback must keep its lock and recovery evidence.
      if (recoverable.has(journal.phase)) return;
      await io.unlink(lock);
      released = true;
    },
  };
}

/** Explicit recovery never evaluates project files or starts installation. */
export async function recoverTransaction(
  target: string,
  locale: Locale = 'en',
  dryRun = false,
): Promise<
  'none' | 'rolled-back' | 'preserved' | 'would-rollback' | 'would-preserve'
> {
  const io = fs;
  const t = createTranslator(locale);
  const root = await io.realpath(resolve(target));
  const lock = await validatePath(root, '.vlint/transaction.lock', io, locale);
  let token: string;
  try {
    token = await io.readFile(lock, 'utf8');
  } catch (error) {
    if (missing(error)) return 'none';
    throw error;
  }
  const invalid = (path: string): never => {
    throw new VlintError(t('transaction.invalid', { path }), 2);
  };
  let owner: { id: string; pid: number };
  try {
    owner = JSON.parse(token);
  } catch {
    return invalid(lock);
  }
  if (
    !owner ||
    typeof owner.id !== 'string' ||
    !validId(owner.id) ||
    !Number.isSafeInteger(owner.pid) ||
    owner.pid <= 0
  )
    return invalid(lock);
  try {
    process.kill(owner.pid, 0);
    throw new VlintError(t('transaction.live', { pid: owner.pid }), 2);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
  const path = await validatePath(root, journalName(owner.id), io, locale);
  let journal: Journal;
  try {
    journal = JSON.parse(await io.readFile(path, 'utf8'));
  } catch {
    return invalid(path);
  }
  if (
    !journal ||
    journal.schema !== 1 ||
    journal.id !== owner.id ||
    journal.pid !== owner.pid ||
    journal.root !== root ||
    !phases.includes(journal.phase) ||
    !Array.isArray(journal.files) ||
    (journal.staged !== undefined && !Array.isArray(journal.staged))
  )
    return invalid(path);
  if (journal.childPid !== undefined) {
    if (!Number.isSafeInteger(journal.childPid) || journal.childPid <= 0)
      return invalid(path);
    try {
      process.kill(journal.childPid, 0);
      throw new VlintError(t('transaction.live', { pid: journal.childPid }), 2);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  const claim = await validatePath(root, '.vlint/recovery.lock', io, locale);
  const claimToken = JSON.stringify({ id: randomUUID(), pid: process.pid });
  if (!dryRun)
    try {
      await io.writeFile(claim, claimToken, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const previous = await io.readFile(claim, 'utf8');
      let claimant: { pid: number };
      try {
        claimant = JSON.parse(previous);
      } catch {
        return invalid(claim);
      }
      if (!claimant || !Number.isSafeInteger(claimant.pid) || claimant.pid <= 0)
        return invalid(claim);
      try {
        process.kill(claimant.pid, 0);
        throw new VlintError(t('transaction.live', { pid: claimant.pid }), 2);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
      await validatePath(root, '.vlint/recovery.lock', io, locale);
      if ((await io.readFile(claim, 'utf8')) !== previous)
        throw new VlintError(t('transaction.changed'), 2);
      await io.unlink(claim);
      await io.writeFile(claim, claimToken, { flag: 'wx', mode: 0o600 });
    }
  const verifyOwner = async () => {
    await validatePath(root, '.vlint/transaction.lock', io, locale);
    if (!dryRun) {
      await validatePath(root, '.vlint/recovery.lock', io, locale);
      if ((await io.readFile(claim, 'utf8')) !== claimToken)
        throw new VlintError(t('transaction.changed'), 2);
    }
    if ((await io.readFile(lock, 'utf8')) !== token)
      throw new VlintError(t('transaction.changed'), 2);
  };
  try {
    await verifyOwner();
    const rollback = recoverable.has(journal.phase);
    const seen = new Set<string>();
    const originals = new Map<string, Buffer>();
    const stagedFiles: Array<{ path: string; hash: string }> = [];
    for (const file of journal.files) {
      if (
        !file ||
        typeof file.path !== 'string' ||
        file.path.split(/[\\/]/)[0] === '.vlint' ||
        ![file.before, file.after].every(
          (value) =>
            value === null ||
            (typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)),
        ) ||
        !Number.isInteger(file.mode) ||
        file.before === file.after
      )
        return invalid(path);
      const absolute = await validatePath(root, file.path, io, locale);
      const canonical =
        process.platform === 'win32' ? absolute.toLowerCase() : absolute;
      if (seen.has(canonical)) return invalid(path);
      seen.add(canonical);
      const current = await currentHash(absolute, io, locale);
      if (rollback && current !== file.before && current !== file.after)
        throw new VlintError(t('writer.concurrent', { path: file.path }), 2);
      if (rollback && file.before !== null) {
        const backup = await validatePath(
          root,
          `.vlint/backups/${journal.id}/${file.path}`,
          io,
          locale,
        );
        const bytes = await io.readFile(backup);
        if (hash(bytes) !== file.before) return invalid(backup);
        originals.set(file.path, bytes);
      }
    }
    for (const name of journal.staged ?? []) {
      const file = journal.files.find((item) => item.path === name);
      if (
        !file ||
        file.after === null ||
        stagedFiles.some(
          (item) => item.path === `${name}.vlint-${journal.id}.tmp`,
        )
      )
        return invalid(path);
      const relative = `${name}.vlint-${journal.id}.tmp`;
      const staged = await validatePath(root, relative, io, locale);
      const actual = await currentHash(staged, io, locale);
      if (actual !== null && actual !== file.after)
        throw new VlintError(t('writer.concurrent', { path: relative }), 2);
      stagedFiles.push({ path: relative, hash: file.after });
    }
    if (dryRun) return rollback ? 'would-rollback' : 'would-preserve';
    if (rollback)
      for (const file of [...journal.files].reverse()) {
        await verifyOwner();
        const absolute = await validatePath(root, file.path, io, locale);
        const current = await currentHash(absolute, io, locale);
        if (current === file.before) continue;
        if (current !== file.after)
          throw new VlintError(t('writer.concurrent', { path: file.path }), 2);
        if (file.before === null) await io.unlink(absolute);
        else {
          const temporary = `${absolute}.vlint-recover-${randomUUID()}.tmp`;
          let owned = false;
          try {
            await durableFile(
              temporary,
              originals.get(file.path)!,
              file.mode,
              io,
            );
            owned = true;
            if ((await currentHash(absolute, io, locale)) !== current)
              throw new VlintError(
                t('writer.concurrent', { path: file.path }),
                2,
              );
            await io.rename(temporary, absolute);
          } finally {
            if (owned)
              await io.unlink(temporary).catch((error) => {
                if (!missing(error)) throw error;
              });
          }
        }
      }
    await verifyOwner();
    for (const file of stagedFiles) {
      await verifyOwner();
      const absolute = await validatePath(root, file.path, io, locale);
      const current = await currentHash(absolute, io, locale);
      if (current === null) continue;
      if (current !== file.hash)
        throw new VlintError(t('writer.concurrent', { path: file.path }), 2);
      await io.unlink(absolute);
    }
    await publish(
      root,
      { ...journal, phase: rollback ? 'rolled-back' : 'complete' },
      io,
      locale,
    );
    await io.unlink(lock);
    return rollback ? 'rolled-back' : 'preserved';
  } finally {
    if (!dryRun && (await io.readFile(claim, 'utf8')) === claimToken)
      await io.unlink(claim);
  }
}
