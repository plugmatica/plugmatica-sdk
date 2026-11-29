import type {
  PluginExtensionContribution,
  PluginExtensionSurface,
} from "@plugmatica/core-sdk";

import type {
  EcosystemPluginManifest,
  ExtensionGraphIssue,
  ExtensionGraphValidation,
} from "./types";

/**
 * Validate cross-plugin extension dependencies, required targets, and version requirements.
 *
 * @param manifests - Plugin manifests participating in ecosystem dependency validation.
 * @param options - Options controlling the operation.
 * @returns Graph validation result containing all discovered issues.
 */
export function validateExtensionDependencyGraph(
  manifests: readonly EcosystemPluginManifest[],
  options: { partial?: boolean } = {},
): ExtensionGraphValidation {
  const issues: ExtensionGraphIssue[] = [];
  const byKey = new Map<string, EcosystemPluginManifest>();

  for (const manifest of manifests) {
    if (byKey.has(manifest.key)) {
      issues.push({
        severity: "error",
        code: "duplicate_plugin_key",
        plugin: manifest.key,
        message: `Multiple enabled manifests use plugin key '${manifest.key}'.`,
      });
      continue;
    }
    byKey.set(manifest.key, manifest);
  }

  for (const manifest of manifests) {
    validateDependencies(manifest, byKey, issues, Boolean(options.partial));
    validateContributions(manifest, byKey, issues, Boolean(options.partial));
    validateShellTargets(manifest, manifests, issues, Boolean(options.partial));
  }

  return {
    issues: issues.sort(compareIssues),
    // Runtime explicitly allows dependency cycles; expose them as observability
    // only so tooling does not incorrectly reject legitimate mutual integration.
    dependencyCycles: findDependencyCycles(manifests),
  };
}

type ShellAppTarget = { key: string; required: boolean };

function validateShellTargets(
  source: EcosystemPluginManifest,
  manifests: readonly EcosystemPluginManifest[],
  issues: ExtensionGraphIssue[],
  partial: boolean,
): void {
  const shell = source.shell;
  if (!shell || typeof shell !== "object" || Array.isArray(shell)) return;
  const shellRecord = shell as Record<string, unknown>;
  const targets: Array<{ sourceKey: string; target: ShellAppTarget }> = [];

  for (const entry of Array.isArray(shellRecord.pages)
    ? shellRecord.pages
    : []) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const target = readShellAppTarget(record.appTarget);
    if (target)
      targets.push({
        sourceKey: String(record.key ?? "<unnamed page>"),
        target,
      });
  }
  collectNavigationAppTargets(shellRecord.navigation, targets);

  for (const { sourceKey, target } of targets) {
    const owners = manifests.filter((manifest) =>
      manifestDeclaresShellApp(manifest, target.key),
    );
    if (owners.length === 0) {
      if (!partial && target.required) {
        issue(
          issues,
          source.key,
          sourceKey,
          "unavailable_required_shell_app",
          `Shell contribution '${source.key}::${sourceKey}' requires application '${target.key}', but no provider is present.`,
        );
      }
      continue;
    }
    if (owners.length > 1) {
      issue(
        issues,
        source.key,
        sourceKey,
        "ambiguous_shell_app_owner",
        `Shell contribution '${source.key}::${sourceKey}' targets application '${target.key}', but multiple plugins provide it: ${owners.map((owner) => `'${owner.key}'`).join(", ")}.`,
      );
    }
  }
}

function collectNavigationAppTargets(
  value: unknown,
  targets: Array<{ sourceKey: string; target: ShellAppTarget }>,
): void {
  if (!Array.isArray(value)) return;
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const target = readShellAppTarget(record.appTarget);
    if (target)
      targets.push({
        sourceKey: String(record.key ?? "<unnamed navigation>"),
        target,
      });
    collectNavigationAppTargets(record.children, targets);
  }
}

function readShellAppTarget(value: unknown): ShellAppTarget | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const key = typeof record.key === "string" ? record.key.trim() : "";
  if (!key) return null;
  return { key, required: record.required !== false };
}

function manifestDeclaresShellApp(
  manifest: EcosystemPluginManifest,
  appKey: string,
): boolean {
  const shell = manifest.shell;
  if (!shell || typeof shell !== "object" || Array.isArray(shell)) return false;
  const apps = (shell as Record<string, unknown>).apps;
  if (!Array.isArray(apps)) return false;
  return apps.some((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      return false;
    const key = (entry as Record<string, unknown>).key;
    return typeof key === "string" && key.trim() === appKey;
  });
}

function validateDependencies(
  manifest: EcosystemPluginManifest,
  byKey: ReadonlyMap<string, EcosystemPluginManifest>,
  issues: ExtensionGraphIssue[],
  partial: boolean,
): void {
  for (const dependency of manifest.dependencies?.plugins ?? []) {
    if (dependency.key === manifest.key) {
      issues.push({
        severity: "error",
        code: "self_dependency",
        plugin: manifest.key,
        message: `Plugin '${manifest.key}' cannot depend on itself.`,
      });
      continue;
    }
    const target = byKey.get(dependency.key);
    if (!target) {
      if (!partial && dependency.required !== false) {
        issues.push({
          severity: "error",
          code: "missing_required_dependency",
          plugin: manifest.key,
          message: `Plugin '${manifest.key}' requires '${dependency.key}' ${dependency.version}, but that plugin is not present.`,
        });
      }
      continue;
    }
    const compatible = versionRequirementAccepts(
      dependency.version,
      target.version,
    );
    if (compatible === false) {
      issues.push({
        severity: "error",
        code: "incompatible_dependency_version",
        plugin: manifest.key,
        message: `Plugin '${manifest.key}' requires '${dependency.key}' ${dependency.version}, but available version is '${target.version ?? "unknown"}'.`,
      });
    }
  }
}

function validateContributions(
  manifest: EcosystemPluginManifest,
  byKey: ReadonlyMap<string, EcosystemPluginManifest>,
  issues: ExtensionGraphIssue[],
  partial: boolean,
): void {
  const frontend = manifest.frontend;
  if (!frontend) return;
  const exposes = new Set(
    Array.isArray(frontend.exposes) ? frontend.exposes : [],
  );
  const dependencyByKey = new Map(
    (manifest.dependencies?.plugins ?? []).map(
      (dependency) => [dependency.key, dependency] as const,
    ),
  );
  for (const contribution of frontend.extensions ?? []) {
    if (!exposes.has(contribution.module))
      issue(
        issues,
        manifest.key,
        contribution.key,
        "unexposed_extension_module",
        `Extension '${manifest.key}::${contribution.key}' loads module '${contribution.module}', but frontend.exposes does not publish it.`,
      );
    if (contribution.target.capability !== undefined) {
      validateCapabilityContribution(
        manifest,
        contribution,
        byKey,
        issues,
        partial,
      );
      continue;
    }
    const targetPlugin = contribution.target.plugin;
    const selfTarget = targetPlugin === manifest.key;
    const dependency = selfTarget
      ? undefined
      : dependencyByKey.get(targetPlugin);
    if (!selfTarget && !dependency) {
      issue(
        issues,
        manifest.key,
        contribution.key,
        "undeclared_target_dependency",
        `Extension '${manifest.key}::${contribution.key}' targets '${targetPlugin}' without a matching dependencies.plugins declaration.`,
      );
      continue;
    }
    const target = byKey.get(targetPlugin);
    if (!target) {
      if (!partial && (selfTarget || dependency?.required !== false))
        issue(
          issues,
          manifest.key,
          contribution.key,
          "unavailable_required_target",
          `Extension '${manifest.key}::${contribution.key}' targets unavailable required plugin '${targetPlugin}'.`,
        );
      continue;
    }
    if (
      dependency &&
      versionRequirementAccepts(dependency.version, target.version) === false
    )
      continue;
    validateContributionTarget(manifest.key, contribution, target, issues);
  }
}

function validateCapabilityContribution(
  source: EcosystemPluginManifest,
  contribution: PluginExtensionContribution,
  byKey: ReadonlyMap<string, EcosystemPluginManifest>,
  issues: ExtensionGraphIssue[],
  partial: boolean,
): void {
  const target = contribution.target;
  if (target.capability === undefined) return;
  const candidates = [...byKey.values()]
    .filter((candidate) =>
      contributionTargetCompatible(contribution, candidate),
    )
    .sort((left, right) => left.key.localeCompare(right.key));
  if (candidates.length === 0) {
    if (!partial && target.capability.required)
      issue(
        issues,
        source.key,
        contribution.key,
        "unavailable_required_capability",
        `Extension '${source.key}::${contribution.key}' requires capability '${describeCapabilityTarget(contribution)}', but no compatible provider is present.`,
      );
    return;
  }
  if (candidates.length > 1) {
    issue(
      issues,
      source.key,
      contribution.key,
      "ambiguous_capability_provider",
      `Extension '${source.key}::${contribution.key}' capability '${describeCapabilityTarget(contribution)}' matches multiple providers: ${candidates.map((candidate) => `'${candidate.key}'`).join(", ")}. Install/enable exactly one compatible provider or use a direct generated target when provider identity is intentional.`,
    );
    return;
  }
  validateContributionTarget(source.key, contribution, candidates[0]!, issues);
}

function contributionTargetCompatible(
  contribution: PluginExtensionContribution,
  candidate: EcosystemPluginManifest,
): boolean {
  const frontend = candidate.frontend;
  if (!frontend) return false;
  let provided: { id: string; version: string } | undefined;
  if (contribution.kind === "ui" || contribution.kind === "operation_hook") {
    const surface = (frontend.extensionSurfaces ?? []).find(
      (item) =>
        item.surface === contribution.target.surface &&
        item.key === contribution.target.key,
    );
    if (!surface) return false;
    if (
      contribution.kind === "ui" &&
      !surface.points.some((point) => point.key === contribution.target.point)
    )
      return false;
    if (
      contribution.kind === "operation_hook" &&
      !surface.operations.includes(contribution.target.operation)
    )
      return false;
    provided = surface.contract;
  } else if (contribution.kind === "event_handler")
    provided = (frontend.extensionEvents ?? []).find(
      (item) => item.key === contribution.target.event,
    )?.contract;
  else
    provided = (frontend.extensionProviders ?? []).find(
      (item) => item.key === contribution.target.provider,
    )?.contract;
  if (!provided || provided.id !== contribution.contract.id) return false;
  return (
    versionRequirementAccepts(
      contribution.contract.version,
      provided.version,
    ) !== false
  );
}

function describeCapabilityTarget(
  contribution: PluginExtensionContribution,
): string {
  const contract = `${contribution.contract.id}@${contribution.contract.version}`;
  if (contribution.kind === "ui")
    return `${contract} ${contribution.target.surface}:${contribution.target.key}.${contribution.target.point}`;
  if (contribution.kind === "operation_hook")
    return `${contract} ${contribution.target.surface}:${contribution.target.key}#${contribution.target.operation}`;
  if (contribution.kind === "event_handler")
    return `${contract} event:${contribution.target.event}`;
  return `${contract} provider:${contribution.target.provider}`;
}

function validateContributionTarget(
  sourcePlugin: string,
  contribution: PluginExtensionContribution,
  targetManifest: EcosystemPluginManifest,
  issues: ExtensionGraphIssue[],
): void {
  const targetFrontend = targetManifest.frontend;
  if (!targetFrontend) {
    issue(
      issues,
      sourcePlugin,
      contribution.key,
      targetMissingCode(contribution),
      `Extension '${sourcePlugin}::${contribution.key}' targets '${targetManifest.key}', which has no frontend extension contract.`,
    );
    return;
  }

  if (contribution.kind === "ui" || contribution.kind === "operation_hook") {
    const surface = (targetFrontend.extensionSurfaces ?? []).find(
      (candidate) =>
        candidate.surface === contribution.target.surface &&
        candidate.key === contribution.target.key,
    );
    if (!surface) {
      issue(
        issues,
        sourcePlugin,
        contribution.key,
        "missing_target_surface",
        `Extension '${sourcePlugin}::${contribution.key}' targets undeclared surface '${contribution.target.surface}:${contribution.target.key}' on '${targetManifest.key}'.`,
      );
      return;
    }
    if (
      contribution.kind === "ui" &&
      !surface.points.some((point) => point.key === contribution.target.point)
    ) {
      issue(
        issues,
        sourcePlugin,
        contribution.key,
        "missing_target_point",
        `Extension '${sourcePlugin}::${contribution.key}' targets undeclared point '${contribution.target.point}' on '${targetManifest.key}:${surface.key}'.`,
      );
      return;
    }
    if (
      contribution.kind === "operation_hook" &&
      !surface.operations.includes(contribution.target.operation)
    ) {
      issue(
        issues,
        sourcePlugin,
        contribution.key,
        "missing_target_operation",
        `Extension '${sourcePlugin}::${contribution.key}' targets undeclared operation '${contribution.target.operation}' on '${targetManifest.key}:${surface.key}'.`,
      );
      return;
    }
    validateTargetContract(sourcePlugin, contribution, surface, issues);
    return;
  }

  if (contribution.kind === "event_handler") {
    const event = (targetFrontend.extensionEvents ?? []).find(
      (candidate) => candidate.key === contribution.target.event,
    );
    if (!event) {
      issue(
        issues,
        sourcePlugin,
        contribution.key,
        "missing_target_event",
        `Extension '${sourcePlugin}::${contribution.key}' targets undeclared event '${contribution.target.event}' on '${targetManifest.key}'.`,
      );
      return;
    }
    validateContractIdentityAndVersion(
      sourcePlugin,
      contribution,
      event.contract,
      issues,
    );
    return;
  }

  const provider = (targetFrontend.extensionProviders ?? []).find(
    (candidate) => candidate.key === contribution.target.provider,
  );
  if (!provider) {
    issue(
      issues,
      sourcePlugin,
      contribution.key,
      "missing_target_provider",
      `Extension '${sourcePlugin}::${contribution.key}' targets undeclared provider '${contribution.target.provider}' on '${targetManifest.key}'.`,
    );
    return;
  }
  validateContractIdentityAndVersion(
    sourcePlugin,
    contribution,
    provider.contract,
    issues,
  );
}

function validateTargetContract(
  sourcePlugin: string,
  contribution: PluginExtensionContribution,
  surface: PluginExtensionSurface,
  issues: ExtensionGraphIssue[],
): void {
  validateContractIdentityAndVersion(
    sourcePlugin,
    contribution,
    surface.contract,
    issues,
  );
}

function validateContractIdentityAndVersion(
  sourcePlugin: string,
  contribution: PluginExtensionContribution,
  definition: { id: string; version: string },
  issues: ExtensionGraphIssue[],
): void {
  const required = contribution.contract;
  const versionMatches = versionRequirementAccepts(
    required.version,
    definition.version,
  );
  if (required.id !== definition.id || versionMatches === false) {
    issue(
      issues,
      sourcePlugin,
      contribution.key,
      "incompatible_target_contract",
      `Extension '${sourcePlugin}::${contribution.key}' requires '${required.id}@${required.version}', but target provides '${definition.id}@${definition.version}'.`,
    );
  }
}

function targetMissingCode(
  contribution: PluginExtensionContribution,
): ExtensionGraphIssue["code"] {
  if (contribution.kind === "event_handler") return "missing_target_event";
  if (contribution.kind === "provider") return "missing_target_provider";
  return "missing_target_surface";
}

function issue(
  issues: ExtensionGraphIssue[],
  plugin: string,
  extension: string,
  code: ExtensionGraphIssue["code"],
  message: string,
): void {
  issues.push({ severity: "error", code, plugin, extension, message });
}

/**
 * Deliberately conservative semver check. `null` means the requirement uses a
 * form this lightweight frontend graph inspector does not evaluate; runtime is
 * still authoritative. False is returned only when incompatibility is clear.
 *
 * @param requirement - Supported plugin-version requirement expression.
 * @param version - Plugin version to test against the requirement.
 * @returns True when the version satisfies the requirement.
 */
export function versionRequirementAccepts(
  requirement: string,
  version?: string,
): boolean | null {
  if (!version) return null;
  const exact = parseVersion(version);
  if (!exact) return null;
  const range = requirement.trim();
  if (range === "*" || range === "latest") return true;
  const direct = parseVersion(range);
  if (direct) return compareVersion(exact, direct) === 0;
  if (range.startsWith("^")) {
    const base = parseVersion(range.slice(1));
    if (!base) return null;
    if (compareVersion(exact, base) < 0) return false;
    if (base.major > 0) return exact.major === base.major;
    if (base.minor > 0) return exact.major === 0 && exact.minor === base.minor;
    return exact.major === 0 && exact.minor === 0 && exact.patch === base.patch;
  }
  if (range.startsWith("~")) {
    const base = parseVersion(range.slice(1));
    if (!base) return null;
    return (
      compareVersion(exact, base) >= 0 &&
      exact.major === base.major &&
      exact.minor === base.minor
    );
  }
  return null;
}

type ParsedVersion = { major: number; minor: number; patch: number };

function parseVersion(value: string): ParsedVersion | null {
  const match =
    /^(?:v)?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(
      value.trim(),
    );
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function compareVersion(left: ParsedVersion, right: ParsedVersion): number {
  return (
    left.major - right.major ||
    left.minor - right.minor ||
    left.patch - right.patch
  );
}

function findDependencyCycles(
  manifests: readonly EcosystemPluginManifest[],
): readonly (readonly string[])[] {
  const keys = new Set(manifests.map((manifest) => manifest.key));
  const graph = new Map<string, string[]>();
  for (const manifest of manifests) {
    graph.set(
      manifest.key,
      (manifest.dependencies?.plugins ?? [])
        .map((item) => item.key)
        .filter((key) => keys.has(key))
        .sort(),
    );
  }
  const cycles = new Map<string, readonly string[]>();
  const stack: string[] = [];
  const active = new Set<string>();
  const visited = new Set<string>();

  const visit = (node: string): void => {
    if (active.has(node)) {
      const index = stack.indexOf(node);
      if (index >= 0) {
        const cycle = [...stack.slice(index), node];
        const canonical = canonicalCycle(cycle);
        cycles.set(canonical.join("->"), canonical);
      }
      return;
    }
    if (visited.has(node)) return;
    active.add(node);
    stack.push(node);
    for (const next of graph.get(node) ?? []) visit(next);
    stack.pop();
    active.delete(node);
    visited.add(node);
  };

  for (const key of [...keys].sort()) visit(key);
  return [...cycles.values()].sort((a, b) =>
    a.join("\0").localeCompare(b.join("\0")),
  );
}

function canonicalCycle(cycle: readonly string[]): readonly string[] {
  const body = cycle.slice(0, -1);
  if (body.length === 0) return cycle;
  const rotations = body.map((_, index) => [
    ...body.slice(index),
    ...body.slice(0, index),
  ]);
  rotations.sort((a, b) => a.join("\0").localeCompare(b.join("\0")));
  const best = rotations[0]!;
  return [...best, best[0]!];
}

function compareIssues(
  left: ExtensionGraphIssue,
  right: ExtensionGraphIssue,
): number {
  return (
    left.plugin.localeCompare(right.plugin) ||
    (left.extension ?? "").localeCompare(right.extension ?? "") ||
    left.code.localeCompare(right.code)
  );
}
