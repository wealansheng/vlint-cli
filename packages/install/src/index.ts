import { execa } from 'execa';
import { satisfies } from 'semver';
import { inspectInstalledVersions } from '@vlint/utils';
import type { InstallRequest, InstallResult } from '@vlint/shared';

export type InstallRunner = (
  command: string,
  args: string[],
  options: { cwd: string; stdio: 'inherit' },
) => Promise<unknown>;

export async function installDependencies(
  request: InstallRequest,
  runner: InstallRunner = execa,
  inspect: typeof inspectInstalledVersions = inspectInstalledVersions,
): Promise<InstallResult> {
  if (!request.required || !request.requirements.length)
    return { status: 'skipped' };
  try {
    // execa handles Windows command shims; user-provided shell strings are never evaluated.
    await runner(request.command, request.args, {
      cwd: request.cwd,
      stdio: 'inherit',
    });
    const versions = await inspect(
      request.cwd,
      request.requirements.map((dependency) => dependency.name),
    );
    const invalid = request.requirements.filter((dependency) => {
      const version = versions[dependency.name];
      return (
        !version ||
        !satisfies(version, dependency.supported) ||
        !satisfies(version, dependency.declared ?? dependency.version)
      );
    });
    if (invalid.length)
      return {
        status: 'failed',
        error: `Installation finished but required dependencies are missing or incompatible: ${invalid.map((item) => item.name).join(', ')}. Check production/omit-dev settings.`,
      };
    return { status: 'installed' };
  } catch (error) {
    return {
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
