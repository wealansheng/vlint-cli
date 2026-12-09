import type {
  InstallRequest,
  PackageManager,
  ProjectSnapshot,
} from '@vlint/shared';

/** Scaffolding changes the manifest, so an existing pnpm lockfile must be updated. */
export function installArguments(
  snapshot: Pick<ProjectSnapshot, 'files'>,
  manager: PackageManager,
): InstallRequest['args'] {
  return manager === 'pnpm' && snapshot.files['pnpm-lock.yaml']?.content != null
    ? ['install', '--no-frozen-lockfile']
    : ['install'];
}
