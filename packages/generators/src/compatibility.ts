import { minVersion, subset, validRange } from 'semver';
import type { ProjectSnapshot } from '@vlint/shared';

export function declarations(
  snapshot: ProjectSnapshot,
  name: string,
): Array<{ section: string; value: string }> {
  return (
    [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ] as const
  ).flatMap((section) =>
    snapshot.manifest[section]?.[name] === undefined
      ? []
      : [{ section, value: snapshot.manifest[section]![name]! }],
  );
}

export function accepted(range: string, supported: string): boolean {
  try {
    return (
      !!validRange(range) && subset(range, supported) && !!minVersion(range)
    );
  } catch {
    return false;
  }
}
