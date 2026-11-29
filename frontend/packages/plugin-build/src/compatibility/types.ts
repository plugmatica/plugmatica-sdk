import type { CurrentExtensionContract } from "@plugmatica/core-sdk";

/**
 * Current durable repository contract-baseline file format version.
 */
export const CONTRACT_BASELINE_FORMAT_VERSION = 1 as const;

/**
 * Supported source kinds from which a compatibility baseline can be resolved.
 */
export type ContractBaselineKind =
  "explicit" | "repository" | "git" | "registry" | "installed";

/**
 * Compatibility-resolution mode controlling development fallback versus authoritative publish behavior.
 */
export type ContractBaselineMode = "development" | "publish";

/**
 * Source-oriented reference to an extension contract item used in compatibility diagnostics.
 */
export type ContractDiagnosticReference = {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  kind: "surface" | "event" | "provider";
  /**
   * Extension-contract key associated with the diagnostic or change.
   */
  key: string;
  /**
   * Extension surface associated with the record when applicable.
   */
  surface?: string;
  /**
   * Source metadata for diagnostics or compiler output.
   */
  source?: {
    file?: string;
    component?: string;
    semanticSourceName?: string;
  };
};

/**
 * Durable, source-control friendly baseline payload. Provider provenance is
 * deliberately not stored here because it is environmental comparison input,
 * not part of the accepted public contract itself.
 */
export type ContractBaselineFile = {
  /**
   * Durable format version for the serialized artifact.
   */
  formatVersion: typeof CONTRACT_BASELINE_FORMAT_VERSION;
  /**
   * Plugin identifier.
   */
  pluginId: string;
  /**
   * Plugin version when available.
   */
  pluginVersion?: string;
  /**
   * Normalized current extension contract.
   */
  contract: CurrentExtensionContract;
  /**
   * Source-oriented contract diagnostics.
   */
  diagnostics?: readonly ContractDiagnosticReference[];
};

/**
 * Describes where a resolved compatibility baseline came from.
 */
export type ContractBaselineProvenance = {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  kind: ContractBaselineKind;
  /**
   * Human-readable description.
   */
  description: string;
  /**
   * Provider-specific source reference, such as a file path, Git object, installed manifest, or registry URL.
   */
  reference?: string;
  /**
   * Plugin version when available.
   */
  pluginVersion?: string;
  /**
   * Publication timestamp when supplied by the baseline source.
   */
  publishedAt?: string;
  /**
   * Installation timestamp when supplied by an installed manifest.
   */
  installedAt?: string;
  /**
   * Registry name when a registry provider supplied the baseline.
   */
  registry?: string;
  /**
   * Registry cache state used for the resolved baseline.
   */
  cache?: "fresh" | "stale-fallback" | "offline";
};

/**
 * Resolved extension contract baseline plus its source provenance.
 */
export type ContractBaseline = {
  /**
   * Plugin identifier.
   */
  pluginId: string;
  /**
   * Plugin version when available.
   */
  pluginVersion?: string;
  /**
   * Publication timestamp when supplied by the baseline source.
   */
  publishedAt?: string;
  /**
   * Installation timestamp when supplied by an installed manifest.
   */
  installedAt?: string;
  /**
   * Normalized current extension contract.
   */
  contract: CurrentExtensionContract;
  /**
   * Source-oriented contract diagnostics.
   */
  diagnostics?: readonly ContractDiagnosticReference[];
  /**
   * Metadata describing the baseline source.
   */
  provenance: ContractBaselineProvenance;
};

/**
 * Plugin/project context supplied to compatibility baseline providers.
 */
export type ContractBaselineContext = {
  /**
   * Plugin identifier.
   */
  pluginId: string;
  /**
   * Plugin version when available.
   */
  pluginVersion?: string;
  /**
   * Plugin project root directory.
   */
  projectRoot: string;
  /**
   * Plugin source manifest path when available.
   */
  manifestPath?: string;
  /**
   * Compatibility resolution mode.
   */
  mode: ContractBaselineMode;
  /**
   * Whether network-backed baseline resolution is disabled.
   */
  offline?: boolean;
};

/**
 * Contract implemented by compatibility baseline sources.
 */
export interface ContractBaselineProvider {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  readonly kind: ContractBaselineKind;
  /**
   * Resolve a compatibility baseline for the supplied plugin context.
   *
   * @param context - Plugin/project compatibility context.
   * @returns Resolved baseline, or null when this provider has no applicable baseline.
   */
  resolve(context: ContractBaselineContext): Promise<ContractBaseline | null>;
}

/**
 * Records one provider attempt made while resolving a compatibility baseline.
 */
export type BaselineResolutionAttempt = {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  kind: ContractBaselineKind;
  /**
   * High-level status.
   */
  status: "selected" | "not-found" | "unavailable" | "skipped";
  /**
   * Author-facing diagnostic message.
   */
  message: string;
};

/**
 * Result of resolving a compatibility baseline, including the attempted providers.
 */
export type ContractBaselineResolution = {
  /**
   * Selected compatibility baseline, or null when no prior baseline exists.
   */
  baseline: ContractBaseline | null;
  /**
   * Ordered provider attempts made during baseline resolution.
   */
  attempts: readonly BaselineResolutionAttempt[];
  /**
   * Compatibility resolution mode.
   */
  mode: ContractBaselineMode;
};

/**
 * Kinds of extension-contract elements compared for compatibility.
 */
export type ContractElementKind = "surface" | "event" | "provider";

/**
 * Compatibility change to one extension point exposed by a surface contract.
 */
export type ContractPointChange = {
  /**
   * Extension-contract key associated with the diagnostic or change.
   */
  key: string;
  /**
   * Kind of compatibility change.
   */
  change: "added" | "removed" | "changed";
  /**
   * Whether the change is compatibility-breaking.
   */
  breaking: boolean;
  /**
   * Previous multiplicity when relevant.
   */
  beforeMultiple?: boolean;
  /**
   * Current multiplicity when relevant.
   */
  afterMultiple?: boolean;
};

/**
 * Compatibility change to one operation exposed by an extension contract.
 */
export type ContractOperationChange = {
  /**
   * Extension-contract key associated with the diagnostic or change.
   */
  key: string;
  /**
   * Kind of compatibility change.
   */
  change: "added" | "removed";
  /**
   * Whether the change is compatibility-breaking.
   */
  breaking: boolean;
};

/**
 * Normalized compatibility change for one surface, event, or provider contract element.
 */
export type ContractChange = {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  kind: ContractElementKind;
  /**
   * Stable contract identity used for comparison.
   */
  identity: string;
  /**
   * Extension-contract key associated with the diagnostic or change.
   */
  key: string;
  /**
   * Extension surface associated with the record when applicable.
   */
  surface?: string;
  /**
   * Kind of compatibility change.
   */
  change: "added" | "removed" | "changed" | "preserved";
  /**
   * Whether the change is compatibility-breaking.
   */
  breaking: boolean;
  /**
   * Reasons the comparison classified this change.
   */
  reasons: readonly string[];
  /**
   * Nested extension-point changes.
   */
  pointChanges?: readonly ContractPointChange[];
  /**
   * Nested operation changes.
   */
  operationChanges?: readonly ContractOperationChange[];
  /** Source hints from the accepted baseline and current compiler snapshot. */
  source?: {
    baseline?: ContractDiagnosticReference["source"];
    current?: ContractDiagnosticReference["source"];
  };
};

/**
 * Heuristic pairing of removed/added contract elements that likely represent a rename.
 */
export type LikelyContractRename = {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  kind: ContractElementKind;
  /**
   * Extension surface associated with the record when applicable.
   */
  surface?: string;
  /**
   * Removed/previous contract identity in the likely rename pair.
   */
  from: string;
  /**
   * Added/current contract identity in the likely rename pair.
   */
  to: string;
  /**
   * Heuristic confidence assigned to the likely rename.
   */
  confidence: "high" | "medium";
  /**
   * Reason for a skip, rename inference, or compatibility classification.
   */
  reason: string;
  /** Source hint for the removed baseline identity when available. */
  fromSource?: ContractDiagnosticReference["source"];
  /** Source hint for the added current identity when available. */
  toSource?: ContractDiagnosticReference["source"];
};

/**
 * High-level compatibility outcome for a current contract versus its baseline.
 */
export type CompatibilityStatus = "no-baseline" | "compatible" | "breaking";

/**
 * Complete compatibility comparison report for one plugin version.
 */
export type CompatibilityReport = {
  /**
   * Plugin identifier.
   */
  pluginId: string;
  /**
   * Current plugin version being compared.
   */
  currentPluginVersion?: string;
  /**
   * High-level status.
   */
  status: CompatibilityStatus;
  /**
   * Whether the change is compatibility-breaking.
   */
  breaking: boolean;
  /**
   * Selected compatibility baseline, or null when no prior baseline exists.
   */
  baseline: ContractBaselineProvenance | null;
  /**
   * Detailed baseline resolution result.
   */
  baselineResolution?: ContractBaselineResolution;
  /**
   * Added contract elements or count, depending on the containing record.
   */
  added: readonly ContractChange[];
  /**
   * Removed contract elements or count, depending on the containing record.
   */
  removed: readonly ContractChange[];
  /**
   * Changed contract elements or count, depending on the containing record.
   */
  changed: readonly ContractChange[];
  /**
   * Preserved contract elements or count, depending on the containing record.
   */
  preserved: readonly ContractChange[];
  /**
   * Likely rename pairs inferred from removed/added elements.
   */
  likelyRenames: readonly LikelyContractRename[];
  /**
   * Aggregated counts or inspection summary.
   */
  summary: {
    added: number;
    removed: number;
    changed: number;
    preserved: number;
    breaking: number;
  };
};
