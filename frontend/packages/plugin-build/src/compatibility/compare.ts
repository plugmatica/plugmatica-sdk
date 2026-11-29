import type {
  CurrentExtensionContract,
  CurrentExtensionEventContract,
  CurrentExtensionProviderContract,
  CurrentExtensionSurfaceContract,
} from "@plugmatica/core-sdk";

import type {
  CompatibilityReport,
  ContractBaseline,
  ContractBaselineResolution,
  ContractChange,
  ContractElementKind,
  ContractDiagnosticReference,
  ContractOperationChange,
  ContractPointChange,
  LikelyContractRename,
} from "./types";

/**
 * Compare a current extension contract with a resolved baseline and classify compatibility changes.
 *
 * @param options - Options controlling the operation.
 * @returns Compatibility report describing added, removed, changed, preserved, and breaking contract elements.
 */
export function compareExtensionContracts(options: {
  pluginId: string;
  currentPluginVersion?: string;
  current: CurrentExtensionContract;
  baseline: ContractBaseline | null;
  baselineResolution?: ContractBaselineResolution;
  currentDiagnostics?: readonly ContractDiagnosticReference[];
}): CompatibilityReport {
  const {
    pluginId,
    currentPluginVersion,
    current,
    baseline,
    baselineResolution,
    currentDiagnostics = [],
  } = options;

  if (!baseline) {
    return {
      pluginId,
      ...(currentPluginVersion ? { currentPluginVersion } : {}),
      status: "no-baseline",
      breaking: false,
      baseline: null,
      ...(baselineResolution ? { baselineResolution } : {}),
      added: [],
      removed: [],
      changed: [],
      preserved: [],
      likelyRenames: [],
      summary: { added: 0, removed: 0, changed: 0, preserved: 0, breaking: 0 },
    };
  }

  if (baseline.pluginId !== pluginId) {
    throw new Error(
      `Contract Baseline plugin '${baseline.pluginId}' does not match Current Extension Contract plugin '${pluginId}'.`,
    );
  }

  const changes = [
    ...compareSurfaces(baseline.contract.surfaces, current.surfaces),
    ...compareSimple("event", baseline.contract.events, current.events),
    ...compareSimple(
      "provider",
      baseline.contract.providers,
      current.providers,
    ),
  ]
    .map((change) =>
      attachDiagnosticSources(
        change,
        baseline.diagnostics ?? [],
        currentDiagnostics,
      ),
    )
    .sort(compareChanges);

  const added = changes.filter((change) => change.change === "added");
  const removed = changes.filter((change) => change.change === "removed");
  const changed = changes.filter((change) => change.change === "changed");
  const preserved = changes.filter((change) => change.change === "preserved");
  const likelyRenames = detectLikelyRenames(removed, added);
  const breakingCount = changes.filter((change) => change.breaking).length;

  return {
    pluginId,
    ...(currentPluginVersion ? { currentPluginVersion } : {}),
    status: breakingCount > 0 ? "breaking" : "compatible",
    breaking: breakingCount > 0,
    baseline: baseline.provenance,
    ...(baselineResolution ? { baselineResolution } : {}),
    added,
    removed,
    changed,
    preserved,
    likelyRenames,
    summary: {
      added: added.length,
      removed: removed.length,
      changed: changed.length,
      preserved: preserved.length,
      breaking: breakingCount,
    },
  };
}

function compareSurfaces(
  baseline: readonly CurrentExtensionSurfaceContract[],
  current: readonly CurrentExtensionSurfaceContract[],
): ContractChange[] {
  const before = new Map(
    baseline.map((surface) => [surfaceIdentity(surface), surface]),
  );
  const after = new Map(
    current.map((surface) => [surfaceIdentity(surface), surface]),
  );
  const identities = [...new Set([...before.keys(), ...after.keys()])].sort();

  return identities.map((identity) => {
    const oldValue = before.get(identity);
    const newValue = after.get(identity);
    if (!oldValue) {
      return baseChange(
        "surface",
        identity,
        newValue!.key,
        "added",
        false,
        [],
        newValue!.surface,
      );
    }
    if (!newValue) {
      return baseChange(
        "surface",
        identity,
        oldValue.key,
        "removed",
        true,
        ["Public extension surface was removed."],
        oldValue.surface,
      );
    }

    const reasons: string[] = [];
    const pointChanges = comparePoints(oldValue.points, newValue.points);
    const operationChanges = compareOperations(
      oldValue.operations,
      newValue.operations,
    );
    let breaking = false;

    if (!sameContract(oldValue.contract, newValue.contract)) {
      reasons.push(
        `Surface contract changed from ${oldValue.contract.id}@${oldValue.contract.version} to ${newValue.contract.id}@${newValue.contract.version}.`,
      );
      breaking = true;
    }
    for (const point of pointChanges) {
      if (point.change === "removed")
        reasons.push(`Extension point '${point.key}' was removed.`);
      if (point.change === "changed")
        reasons.push(`Extension point '${point.key}' multiplicity changed.`);
      if (point.breaking) breaking = true;
    }
    for (const operation of operationChanges) {
      if (operation.change === "removed")
        reasons.push(`Operation '${operation.key}' was removed.`);
      if (operation.breaking) breaking = true;
    }

    if (
      reasons.length === 0 &&
      pointChanges.length === 0 &&
      operationChanges.length === 0
    ) {
      return baseChange(
        "surface",
        identity,
        newValue.key,
        "preserved",
        false,
        [],
        newValue.surface,
      );
    }

    if (pointChanges.some((change) => change.change === "added")) {
      reasons.push(
        ...pointChanges
          .filter((change) => change.change === "added")
          .map((change) => `Extension point '${change.key}' was added.`),
      );
    }
    if (operationChanges.some((change) => change.change === "added")) {
      reasons.push(
        ...operationChanges
          .filter((change) => change.change === "added")
          .map((change) => `Operation '${change.key}' was added.`),
      );
    }

    return {
      ...baseChange(
        "surface",
        identity,
        newValue.key,
        "changed",
        breaking,
        reasons,
        newValue.surface,
      ),
      ...(pointChanges.length > 0 ? { pointChanges } : {}),
      ...(operationChanges.length > 0 ? { operationChanges } : {}),
    };
  });
}

function compareSimple(
  kind: "event" | "provider",
  baseline: readonly (
    CurrentExtensionEventContract | CurrentExtensionProviderContract
  )[],
  current: readonly (
    CurrentExtensionEventContract | CurrentExtensionProviderContract
  )[],
): ContractChange[] {
  const before = new Map(baseline.map((entry) => [String(entry.key), entry]));
  const after = new Map(current.map((entry) => [String(entry.key), entry]));
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();

  return keys.map((key) => {
    const oldValue = before.get(key);
    const newValue = after.get(key);
    const identity = `${kind}:${key}`;
    if (!oldValue) return baseChange(kind, identity, key, "added", false, []);
    if (!newValue) {
      return baseChange(kind, identity, key, "removed", true, [
        `Public extension ${kind} was removed.`,
      ]);
    }

    const reasons: string[] = [];
    if (!sameContract(oldValue.contract, newValue.contract)) {
      reasons.push(
        `${title(kind)} contract changed from ${oldValue.contract.id}@${oldValue.contract.version} to ${newValue.contract.id}@${newValue.contract.version}.`,
      );
    }
    if (oldValue.multiple !== newValue.multiple) {
      reasons.push(
        `${title(kind)} multiplicity changed from ${oldValue.multiple} to ${newValue.multiple}.`,
      );
    }
    if (reasons.length === 0)
      return baseChange(kind, identity, key, "preserved", false, []);
    return baseChange(kind, identity, key, "changed", true, reasons);
  });
}

function comparePoints(
  baseline: readonly { key: string; multiple: boolean }[],
  current: readonly { key: string; multiple: boolean }[],
): ContractPointChange[] {
  const before = new Map(baseline.map((point) => [String(point.key), point]));
  const after = new Map(current.map((point) => [String(point.key), point]));
  const changes: ContractPointChange[] = [];
  for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const oldValue = before.get(key);
    const newValue = after.get(key);
    if (!oldValue) {
      changes.push({
        key,
        change: "added",
        breaking: false,
        afterMultiple: newValue!.multiple,
      });
      continue;
    }
    if (!newValue) {
      changes.push({
        key,
        change: "removed",
        breaking: true,
        beforeMultiple: oldValue.multiple,
      });
      continue;
    }
    if (oldValue.multiple !== newValue.multiple) {
      changes.push({
        key,
        change: "changed",
        breaking: true,
        beforeMultiple: oldValue.multiple,
        afterMultiple: newValue.multiple,
      });
    }
  }
  return changes;
}

function compareOperations(
  baseline: readonly string[],
  current: readonly string[],
): ContractOperationChange[] {
  const before = new Set(baseline.map(String));
  const after = new Set(current.map(String));
  const changes: ContractOperationChange[] = [];
  for (const key of [...new Set([...before, ...after])].sort()) {
    if (!before.has(key)) {
      changes.push({ key, change: "added", breaking: false });
    } else if (!after.has(key)) {
      changes.push({ key, change: "removed", breaking: true });
    }
  }
  return changes;
}

function detectLikelyRenames(
  removed: readonly ContractChange[],
  added: readonly ContractChange[],
): LikelyContractRename[] {
  const candidates: LikelyContractRename[] = [];
  const consumedAdded = new Set<string>();

  for (const oldValue of removed) {
    const matches = added.filter(
      (newValue) =>
        !consumedAdded.has(newValue.identity) &&
        oldValue.kind === newValue.kind &&
        oldValue.surface === newValue.surface &&
        parentKey(oldValue.key) === parentKey(newValue.key),
    );
    if (matches.length !== 1) continue;
    const next = matches[0]!;
    consumedAdded.add(next.identity);
    candidates.push({
      kind: oldValue.kind,
      ...(oldValue.surface ? { surface: oldValue.surface } : {}),
      from: oldValue.key,
      to: next.key,
      confidence: "high",
      reason:
        "A removed and added public identity have the same extension kind and enclosing semantic scope. Review as a possible rename/refactor; no alias was applied automatically.",
      ...(oldValue.source?.baseline
        ? { fromSource: oldValue.source.baseline }
        : {}),
      ...(next.source?.current ? { toSource: next.source.current } : {}),
    });
  }

  return candidates.sort((left, right) => left.from.localeCompare(right.from));
}

function attachDiagnosticSources(
  change: ContractChange,
  baselineDiagnostics: readonly ContractDiagnosticReference[],
  currentDiagnostics: readonly ContractDiagnosticReference[],
): ContractChange {
  const matches = (entry: ContractDiagnosticReference) =>
    entry.kind === change.kind &&
    entry.key === change.key &&
    (change.kind !== "surface" || entry.surface === change.surface);
  const baseline = baselineDiagnostics.find(matches)?.source;
  const current = currentDiagnostics.find(matches)?.source;
  if (!baseline && !current) return change;
  return {
    ...change,
    source: {
      ...(baseline ? { baseline } : {}),
      ...(current ? { current } : {}),
    },
  };
}

function baseChange(
  kind: ContractElementKind,
  identity: string,
  key: string,
  change: ContractChange["change"],
  breaking: boolean,
  reasons: readonly string[],
  surface?: string,
): ContractChange {
  return {
    kind,
    identity,
    key: String(key),
    ...(surface ? { surface } : {}),
    change,
    breaking,
    reasons,
  };
}

function surfaceIdentity(surface: CurrentExtensionSurfaceContract): string {
  return `surface:${surface.surface}:${surface.key}`;
}

function sameContract(
  left: { id: string; version: string },
  right: { id: string; version: string },
): boolean {
  return left.id === right.id && left.version === right.version;
}

function parentKey(key: string): string {
  const index = key.lastIndexOf(".");
  return index === -1 ? "" : key.slice(0, index);
}

function title(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function compareChanges(left: ContractChange, right: ContractChange): number {
  return left.identity.localeCompare(right.identity);
}
