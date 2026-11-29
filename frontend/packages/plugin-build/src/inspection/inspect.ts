import fs from "node:fs";
import path from "node:path";

import { buildCurrentContractSnapshot } from "../compatibility";
import {
  buildPluginContractGraph,
  validateExtensionDependencyGraph,
} from "../graph";
import { materializeGeneratedFrontendManifest } from "../manifest";
import type { ExtensionGraphIssue } from "../graph/types";
import type { PluginManifestLike } from "../types";

/**
 * Structured inspection result combining compiler summary, extension contract, graph, and graph validation.
 */
export type PluginInspection = {
  /**
   * Plugin identifier.
   */
  pluginId: string;
  /**
   * Plugin version when available.
   */
  pluginVersion?: string;
  /**
   * Aggregated counts or inspection summary.
   */
  summary: {
    sourceFiles: number;
    semanticNodes: number;
    surfaces: number;
    events: number;
    providers: number;
    contributions: number;
    dependencies: number;
    exposedModules: number;
  };
  /**
   * Current extension contract extracted during inspection.
   */
  currentExtensionContract: ReturnType<
    typeof buildCurrentContractSnapshot
  >["contract"];
  /**
   * Generated plugin contract graph.
   */
  graph: ReturnType<typeof buildPluginContractGraph>;
  /**
   * Cross-plugin graph validation result.
   */
  graphValidation: ReturnType<typeof validateExtensionDependencyGraph>;
};

/**
 * Inspect plugin source and manifest contracts without building a runtime package.
 *
 * @param options - Options controlling the operation.
 * @returns Structured plugin inspection result.
 */
export function inspectPlugin(options: {
  sourceDir: string;
  manifestPath: string;
}): PluginInspection {
  const snapshot = buildCurrentContractSnapshot(options);
  const source = JSON.parse(
    fs.readFileSync(path.resolve(options.manifestPath), "utf8"),
  ) as PluginManifestLike;
  const manifest = materializeGeneratedFrontendManifest(
    source,
    snapshot.compilerResult,
  );
  const frontend = manifest.frontend;
  const graph = buildPluginContractGraph({
    manifest,
    compilerResult: snapshot.compilerResult,
  });
  const graphValidation = validateExtensionDependencyGraph([manifest], {
    partial: true,
  });

  return {
    pluginId: snapshot.pluginId,
    ...(snapshot.pluginVersion
      ? { pluginVersion: snapshot.pluginVersion }
      : {}),
    summary: {
      sourceFiles: snapshot.compilerResult.files.length,
      semanticNodes: snapshot.compilerResult.nodes.length,
      surfaces: snapshot.contract.surfaces.length,
      events: snapshot.contract.events.length,
      providers: snapshot.contract.providers.length,
      contributions: frontend?.extensions?.length ?? 0,
      dependencies: manifest.dependencies?.plugins?.length ?? 0,
      exposedModules: Array.isArray(frontend?.exposes)
        ? frontend.exposes.length
        : 0,
    },
    currentExtensionContract: snapshot.contract,
    graph,
    graphValidation,
  };
}

// Text-only guidance for existing structured graph issue codes. Do not mutate
// the graph validation result used by JSON/automation consumers; single-plugin
// source inspection is partial and cannot assert live host availability.
const graphIssueRepair: Partial<Record<ExtensionGraphIssue["code"], string>> = {
  duplicate_plugin_key: "Use a distinct key for each enabled plugin manifest.",
  self_dependency: "Remove this plugin from its own dependencies.plugins list.",
  missing_required_dependency:
    "Install/enable the declared dependency in the validation set, then check its version requirement.",
  incompatible_dependency_version:
    "Align dependencies.plugins version requirements with the installed provider version, or upgrade the provider.",
  undeclared_target_dependency:
    "Declare the target plugin in dependencies.plugins, or target a declared capability when provider selection is intentional.",
  unavailable_required_target:
    "Include the required target plugin in the validated manifest set and verify it is enabled at runtime.",
  unavailable_required_capability:
    "Include/install a provider exposing the required extension contract; check available provider versions.",
  ambiguous_capability_provider:
    "Select one compatible provider or target a specific plugin when a fixed owner is intended.",
  unavailable_required_shell_app:
    "Add or enable a plugin exposing the required shell application, then validate the whole manifest set.",
  ambiguous_shell_app_owner:
    "Ensure only one enabled plugin declares this shell application key.",
  missing_target_surface:
    "Compare the target plugin's declared extensionSurfaces and use an exact surface and key.",
  missing_target_point:
    "Use a point declared by the target extension surface, or ask its owner to publish that point.",
  missing_target_operation:
    "Use an operation published by the target extension surface.",
  missing_target_event:
    "Use a declared extension event key from the target plugin.",
  missing_target_provider:
    "Use a declared extension provider key from the target plugin.",
  incompatible_target_contract:
    "Align the extension contract ID and version with the target's published contract.",
  unexposed_extension_module:
    "Add the referenced module specifier to frontend.exposes or change the extension to a published module.",
};

/**
 * Format a complete plugin inspection report for CLI output.
 *
 * @param inspection - Plugin inspection result to format.
 * @returns Formatted complete inspection text.
 */
export function formatPluginInspection(inspection: PluginInspection): string {
  const s = inspection.summary;
  const lines = [
    `Plugmatica Plugin Inspection — ${inspection.pluginId}${inspection.pluginVersion ? `@${inspection.pluginVersion}` : ""}`,
    `Source: ${s.sourceFiles} file(s), ${s.semanticNodes} semantic node(s)`,
    `Current Extension Contract: ${s.surfaces} surface(s), ${s.events} event(s), ${s.providers} provider(s)`,
    `Contributions: ${s.contributions}; dependencies: ${s.dependencies}; exposed modules: ${s.exposedModules}`,
    `Graph validation: ${inspection.graphValidation.issues.length === 0 ? "OK" : `${inspection.graphValidation.issues.length} issue(s)`}`,
  ];
  for (const issue of inspection.graphValidation.issues) {
    lines.push(
      `  - ${issue.severity.toUpperCase()} [${issue.code}] ${issue.message}`,
    );
    const repair = graphIssueRepair[issue.code];
    if (repair) lines.push(`    Fix: ${repair}`);
  }
  if (inspection.graphValidation.dependencyCycles.length > 0) {
    lines.push(
      `Dependency cycles (allowed): ${inspection.graphValidation.dependencyCycles.map((cycle) => cycle.join(" -> ")).join("; ")}`,
    );
  }
  return lines.join("\n");
}

/**
 * Format the extension-contract inventory portion of a plugin inspection.
 *
 * @param inspection - Plugin inspection result to format.
 * @returns Formatted extension inventory text.
 */
export function formatExtensionInventory(inspection: PluginInspection): string {
  const lines = [
    `Plugmatica Extensions — ${inspection.pluginId}${inspection.pluginVersion ? `@${inspection.pluginVersion}` : ""}`,
    "Surfaces:",
    ...(inspection.currentExtensionContract.surfaces.length > 0
      ? inspection.currentExtensionContract.surfaces.map(
          (surface) =>
            `  - ${surface.surface}:${surface.key} (${surface.contract.id}@${surface.contract.version}) points=[${surface.points.map((point) => point.key).join(", ")}] operations=[${surface.operations.join(", ")}]`,
        )
      : ["  - none"]),
    "Events:",
    ...(inspection.currentExtensionContract.events.length > 0
      ? inspection.currentExtensionContract.events.map(
          (event) =>
            `  - ${event.key} (${event.contract.id}@${event.contract.version})`,
        )
      : ["  - none"]),
    "Providers:",
    ...(inspection.currentExtensionContract.providers.length > 0
      ? inspection.currentExtensionContract.providers.map(
          (provider) =>
            `  - ${provider.key} (${provider.contract.id}@${provider.contract.version})`,
        )
      : ["  - none"]),
  ];
  const contributions = inspection.graph.nodes.filter(
    (node) => node.kind === "contribution",
  );
  lines.push("Contributions:");
  lines.push(
    ...(contributions.length > 0
      ? contributions.map((node) => `  - ${node.label}`)
      : ["  - none"]),
  );
  return lines.join("\n");
}
