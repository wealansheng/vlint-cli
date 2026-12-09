import { isDeepStrictEqual } from 'node:util';
import { Range, rcompare, satisfies, subset, valid, validRange } from 'semver';
import { createTranslator } from '@vlint/i18n';
import type { Locale } from '@vlint/i18n';
import { INTEGRATION_ORDER, VlintError } from '@vlint/shared';
import type {
  ChangePlan,
  DependencyRequirement,
  IntegrationId,
  ManifestPatch,
  ProjectSnapshot,
} from '@vlint/shared';
import { containedPath, hash, patchManifest } from '@vlint/utils';
import { declarations } from './compatibility.js';
import { installArguments } from './installation.js';

/** Conjunction of semver unions, preserving every owner's constraint. */
function intersection(left: string, right: string): string | null {
  if (!validRange(left) || !validRange(right)) return null;
  const alternatives = new Range(left).set.flatMap((a) =>
    new Range(right).set.map(
      (b) =>
        [...a, ...b]
          .map((item) => item.value)
          .filter(Boolean)
          .join(' ') || '*',
    ),
  );
  const range = alternatives.join(' || ');
  // Candidate releases below must satisfy every comparator in this conjunction.
  return validRange(range);
}

export function finalizePlan(
  input: ChangePlan,
  snapshot: ProjectSnapshot,
  locale: Locale = 'en',
): ChangePlan {
  const plan: ChangePlan = { ...input, install: { ...input.install } };
  const t = createTranslator(locale);
  const fail = (detail: string): never => {
    throw new VlintError(t('plan.invalid', { detail }), 2);
  };
  const known = new Set(INTEGRATION_ORDER);
  const active = new Set(plan.activeTools);
  if (
    active.size !== plan.activeTools.length ||
    [...active].some((id) => !known.has(id)) ||
    plan.skipped.some((item) => active.has(item.tool))
  )
    fail('integration ownership');
  const requireOwner = (owners: readonly IntegrationId[]) => {
    if (!owners.length || owners.some((owner) => !active.has(owner)))
      fail('inactive integration owns changes');
  };
  const groups = new Map<string, DependencyRequirement[]>();
  for (const item of plan.dependencies) {
    requireOwner(item.tools ?? [item.tool]);
    if (!valid(item.version) || !validRange(item.supported))
      fail(`dependency ${item.name}`);
    groups.set(item.name, [...(groups.get(item.name) ?? []), item]);
  }
  plan.dependencies = [...groups].map(([name, items]) => {
    let supported = items[0]!.supported;
    let node: string | undefined;
    const sections = new Set(
      items.map(
        (item) =>
          declarations(snapshot, name)[0]?.section ??
          item.section ??
          'devDependencies',
      ),
    );
    if (sections.size > 1) fail(`dependency sections: ${name}`);
    for (const item of items) {
      supported =
        intersection(supported, item.supported) ??
        fail(`dependency ranges: ${name}`);
      if (item.node)
        node = node
          ? (intersection(node, item.node) ?? fail(`Node ranges: ${name}`))
          : item.node;
    }
    const existing = declarations(snapshot, name);
    if (existing.some((item) => !subset(item.value, supported)))
      fail(`declaration: ${name}`);
    const version = [...new Set(items.map((item) => item.version))]
      .sort(rcompare)
      .find((candidate) => satisfies(candidate, supported));
    if (!version) fail(`no compatible release: ${name}`);
    if (node && !satisfies(snapshot.nodeVersion, node))
      fail(`Node compatibility: ${name}`);
    return {
      ...items[0]!,
      version: version!,
      supported,
      ...(node ? { node } : {}),
      tools: [...new Set(items.flatMap((item) => item.tools ?? [item.tool]))],
    };
  });
  const patches: ManifestPatch[] = [];
  for (const patch of plan.manifestPatches) {
    requireOwner([patch.tool]);
    if (
      !patch.path.length ||
      patch.path.some(
        (part) =>
          !part || ['__proto__', 'prototype', 'constructor'].includes(part),
      )
    )
      fail('manifest path');
    const overlaps = patches.filter((other) =>
      other.path
        .slice(0, Math.min(patch.path.length, other.path.length))
        .every((part, index) => part === patch.path[index]),
    );
    if (
      overlaps.some(
        (other) =>
          other.path.length !== patch.path.length ||
          !isDeepStrictEqual(other.value, patch.value),
      )
    )
      fail(`manifest collision: ${patch.path.join('.')}`);
    if (!overlaps.length) patches.push(patch);
  }
  plan.manifestPatches = patches;
  const paths = new Set<string>();
  for (const file of plan.files) {
    requireOwner(file.tools);
    const path = containedPath(plan.root, file.path, locale);
    const canonical = /^[A-Za-z]:/.test(plan.root) ? path.toLowerCase() : path;
    if (paths.has(canonical) || file.path.split(/[\\/]/)[0] === '.vlint')
      fail(`file collision: ${file.path}`);
    paths.add(canonical);
    if (
      file.before === file.after ||
      (file.before === null ? null : hash(file.before)) !== file.expectedHash
    )
      fail(`file precondition: ${file.path}`);
  }
  const manifest = snapshot.files['package.json']!;
  const expected = patchManifest(manifest.content!, patches);
  const planned = plan.files.find((file) => file.path === 'package.json');
  if ((planned?.after ?? manifest.content) !== expected)
    fail('manifest output differs from approved patches');
  if (
    plan.install.cwd !== plan.root ||
    plan.install.command !== plan.install.manager ||
    !['npm', 'pnpm'].includes(plan.install.manager) ||
    !isDeepStrictEqual(
      plan.install.args,
      installArguments(snapshot, plan.install.manager),
    )
  )
    fail('installation request');
  const output = JSON.parse(
    expected.replace(/^\uFEFF/, ''),
  ) as ProjectSnapshot['manifest'];
  plan.install.requirements = plan.dependencies.map((item) => {
    const declared = [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ].flatMap((section) => {
      const values = output[section] as Record<string, string> | undefined;
      return values?.[item.name] === undefined ? [] : [values[item.name]!];
    });
    if (
      declared.length !== 1 ||
      !validRange(declared[0]) ||
      !subset(declared[0]!, item.supported)
    )
      fail(`manifest dependency: ${item.name}`);
    return { ...item, declared: declared[0]! };
  });
  plan.install.required = plan.install.requirements.some(
    (item) =>
      !declarations(snapshot, item.name).length ||
      !snapshot.installed[item.name] ||
      !satisfies(snapshot.installed[item.name]!, item.supported) ||
      !satisfies(snapshot.installed[item.name]!, item.declared!),
  );
  return plan;
}
