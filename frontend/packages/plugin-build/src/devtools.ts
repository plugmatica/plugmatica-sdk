import fs from "node:fs";
import path from "node:path";

import {
  EXTENSION_DEVTOOLS_ARTIFACT_VERSION,
  type CurrentExtensionContract,
  type ExtensionDevtoolsArtifact,
  type ExtensionSemanticDiagnostic,
} from "@plugmatica/core-sdk";

import type { PluginCompilerResult } from "./compiler";

/**
 * Build the extension-devtools inspection artifact for a compiled plugin.
 *
 * @param options - Options controlling the operation.
 * @returns Serializable devtools artifact.
 */
export function createExtensionDevtoolsArtifact(options: {
  pluginKey: string;
  pluginVersion: string;
  currentExtensionContract: CurrentExtensionContract;
  compilerResult: PluginCompilerResult;
}): ExtensionDevtoolsArtifact {
  const diagnostics: ExtensionSemanticDiagnostic[] =
    options.compilerResult.nodes
      .map((node) => ({
        semanticKind: node.semanticKind,
        key: node.key,
        surface: node.surface,
        scope: node.scope,
        emitsSurface: node.emitsSurface,
        identitySource: node.identitySource,
        ...(node.operation ? { operation: node.operation } : {}),
        ...(node.point ? { point: node.point } : {}),
        source: {
          file: node.source.file,
          component: node.source.component,
          ...(node.source.semanticSourceName
            ? { semanticSourceName: node.source.semanticSourceName }
            : {}),
          ...(node.source.range
            ? {
                line: node.source.range.line,
                column: node.source.range.column,
              }
            : {}),
        },
      }))
      .sort(compareDiagnostic);

  return {
    formatVersion: EXTENSION_DEVTOOLS_ARTIFACT_VERSION,
    plugin: { key: options.pluginKey, version: options.pluginVersion },
    generatedFrom: "current-source",
    currentExtensionContract: options.currentExtensionContract,
    diagnostics,
  };
}

/**
 * Write an extension-devtools artifact as deterministic JSON.
 *
 * @param artifact - Artifact payload to write.
 * @param outputPath - Destination file path.
 * @returns Written output path.
 */
export function writeExtensionDevtoolsArtifact(
  artifact: ExtensionDevtoolsArtifact,
  outputPath: string,
): string {
  const resolved = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, `${JSON.stringify(artifact, null, 2)}\n`);
  return resolved;
}

function compareDiagnostic(
  left: ExtensionSemanticDiagnostic,
  right: ExtensionSemanticDiagnostic,
): number {
  return (
    left.key.localeCompare(right.key) ||
    left.surface.localeCompare(right.surface) ||
    left.semanticKind.localeCompare(right.semanticKind) ||
    left.source.file.localeCompare(right.source.file) ||
    (left.source.line ?? 0) - (right.source.line ?? 0) ||
    (left.source.column ?? 0) - (right.source.column ?? 0)
  );
}
