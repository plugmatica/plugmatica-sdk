import type { PluginManifestLike } from "../types";

/**
 * Kinds of nodes represented in a plugin contract graph.
 */
export type PluginContractGraphNodeKind =
  | "plugin"
  | "module"
  | "source"
  | "surface"
  | "event"
  | "provider"
  | "dependency"
  | "contribution"
  | "target";

/**
 * One plugin, extension, target, or contract node in the plugin contract graph.
 */
export type PluginContractGraphNode = {
  /**
   * Stable graph node identifier.
   */
  id: string;
  /**
   * Stable discriminator describing the record/provider kind.
   */
  kind: PluginContractGraphNodeKind;
  /**
   * Display label.
   */
  label: string;
  /**
   * Plugin key associated with a graph item.
   */
  plugin?: string;
  /**
   * Opaque extension metadata passed through compilation.
   */
  metadata?: Record<string, unknown>;
};

/**
 * Kinds of relationships represented in a plugin contract graph.
 */
export type PluginContractGraphEdgeKind =
  | "exposes"
  | "declares"
  | "compiled_from"
  | "depends_on"
  | "contributes"
  | "targets";

/**
 * Directed relationship between two nodes in the plugin contract graph.
 */
export type PluginContractGraphEdge = {
  /**
   * Source node identifier.
   */
  from: string;
  /**
   * Destination node identifier.
   */
  to: string;
  /**
   * Stable discriminator describing the record/provider kind.
   */
  kind: PluginContractGraphEdgeKind;
  /**
   * Display label.
   */
  label?: string;
};

/**
 * Serializable graph of plugin contract nodes and dependency/target edges.
 */
export type PluginContractGraph = {
  /**
   * Durable format version for the serialized artifact.
   */
  formatVersion: 1;
  /**
   * Plugin identifier.
   */
  pluginId: string;
  /**
   * Plugin version when available.
   */
  pluginVersion?: string;
  /**
   * Graph nodes.
   */
  nodes: readonly PluginContractGraphNode[];
  /**
   * Graph edges.
   */
  edges: readonly PluginContractGraphEdge[];
};

/**
 * Describes one dependency or extension-graph validation issue.
 */
export type ExtensionGraphIssue = {
  /**
   * Diagnostic severity.
   */
  severity: "error" | "warning";
  /**
   * Stable diagnostic code.
   */
  code:
    | "duplicate_plugin_key"
    | "self_dependency"
    | "missing_required_dependency"
    | "incompatible_dependency_version"
    | "undeclared_target_dependency"
    | "unavailable_required_target"
    | "unavailable_required_capability"
    | "ambiguous_capability_provider"
    | "unavailable_required_shell_app"
    | "ambiguous_shell_app_owner"
    | "missing_target_surface"
    | "missing_target_point"
    | "missing_target_operation"
    | "missing_target_event"
    | "missing_target_provider"
    | "incompatible_target_contract"
    | "unexposed_extension_module";
  /**
   * Plugin key associated with a graph item.
   */
  plugin: string;
  /**
   * Extension.
   */
  extension?: string;
  /**
   * Author-facing diagnostic message.
   */
  message: string;
};

/**
 * Result of validating extension dependencies across a set of plugin manifests.
 */
export type ExtensionGraphValidation = {
  /**
   * Validation or audit issues.
   */
  issues: readonly ExtensionGraphIssue[];
  /** Informational only. Runtime dependency cycles are intentionally allowed. */
  dependencyCycles: readonly (readonly string[])[];
};

/**
 * Minimal manifest metadata used when validating extension dependencies across an ecosystem.
 */
export type EcosystemPluginManifest = PluginManifestLike & {
  /**
   * Plugin version.
   */
  version?: string;
};
