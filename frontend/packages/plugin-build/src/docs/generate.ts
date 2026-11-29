import {
  standardExtensionSurfaces,
  type CurrentExtensionContract,
} from "@plugmatica/core-sdk";
import fs from "node:fs";
import path from "node:path";

import type { PluginCompilerResult } from "../compiler";
import { generateExtensionTargets } from "../targets";

/**
 * Inputs for generating plugin-local extension and target documentation.
 */
export type GeneratePluginDocumentationOptions = {
  /**
   * Plugin key.
   */
  pluginKey: string;
  /**
   * Plugin version when available.
   */
  pluginVersion: string;
  /**
   * Normalized current extension contract.
   */
  contract: CurrentExtensionContract;
  /**
   * Semantic compiler result used to derive the contract.
   */
  compilerResult: PluginCompilerResult;
  /**
   * Destination directory for generated files.
   */
  outputDir?: string;
};

/**
 * Generated plugin-local documentation files derived from the extension contract and compiler result.
 */
export type GeneratedPluginDocumentationArtifacts = {
  /**
   * Generated documentation index path/content.
   */
  index: string;
  /**
   * Generated extension API reference path/content.
   */
  extensionApi: string;
  /**
   * Generated target reference documentation path/content.
   */
  targetReference: string;
  /**
   * Generated standard-surface reference path/content.
   */
  standardSurfaces: string;
  /**
   * Generated or written files associated with the result.
   */
  files?: {
    index: string;
    extensionApi: string;
    targetReference: string;
    standardSurfaces: string;
  };
};

/**
 * Generates human-facing docs from the same Current Extension Contract and
 * compiler IR used for manifest/target generation. Historical baselines are
 * deliberately not accepted here.
 *
 * @param options - Options controlling the operation.
 * @returns Generated documentation artifact metadata and files.
 */
export function generatePluginDocumentation(
  options: GeneratePluginDocumentationOptions,
): GeneratedPluginDocumentationArtifacts {
  const targetReference = generateExtensionTargets({
    pluginKey: options.pluginKey,
    pluginVersion: options.pluginVersion,
    contract: options.contract,
  }).documentation;
  const extensionApi = renderExtensionApi(options);
  const standardSurfaces = renderStandardSurfaceReference();
  const index = renderIndex(options.pluginKey, options.pluginVersion);

  const result: GeneratedPluginDocumentationArtifacts = {
    index,
    extensionApi,
    targetReference,
    standardSurfaces,
  };

  if (options.outputDir) {
    const outputDir = path.resolve(options.outputDir);
    fs.mkdirSync(outputDir, { recursive: true });
    const files = {
      index: path.join(outputDir, "README.md"),
      extensionApi: path.join(outputDir, "extension-api.md"),
      targetReference: path.join(outputDir, "target-reference.md"),
      standardSurfaces: path.join(outputDir, "standard-surfaces.md"),
    };
    fs.writeFileSync(files.index, index);
    fs.writeFileSync(files.extensionApi, extensionApi);
    fs.writeFileSync(files.targetReference, targetReference);
    fs.writeFileSync(files.standardSurfaces, standardSurfaces);
    result.files = files;
  }

  return result;
}

function renderIndex(pluginKey: string, pluginVersion: string): string {
  return (
    `# Generated Plugmatica extension documentation\n\n` +
    `Generated from the Current Extension Contract for **${pluginKey}@${pluginVersion}**. ` +
    `These files are derived from current source only and are not a Contract Baseline.\n\n` +
    `- [Extension API](./extension-api.md) — public surfaces, events and providers owned by this plugin.\n` +
    `- [Target reference](./target-reference.md) — typed targets consumers can import from \`./extensions\`.\n` +
    `- [Standard surfaces](./standard-surfaces.md) — canonical Plugmatica UI surface contracts.\n`
  );
}

function renderExtensionApi(
  options: GeneratePluginDocumentationOptions,
): string {
  const sourceByIdentity = new Map<
    string,
    PluginCompilerResult["nodes"][number]
  >(
    options.compilerResult.nodes
      .filter((node) => node.emitsSurface)
      .map((node) => [`${node.surface}:${node.key}`, node] as const),
  );
  const rows = options.contract.surfaces.map((surface) => {
    const source = sourceByIdentity.get(`${surface.surface}:${surface.key}`);
    const location = source?.source.range
      ? `${source.source.file}:${source.source.range.line}:${source.source.range.column}`
      : (source?.source.file ?? "manifest/custom contract");
    return `| \`${surface.key}\` | \`${surface.surface}\` | \`${surface.contract.id}@${surface.contract.version}\` | ${surface.points.map((point) => `\`${point.key}\``).join(", ") || "—"} | ${surface.operations.map((operation) => `\`${operation}\``).join(", ") || "—"} | \`${location}\` |`;
  });
  const eventRows = options.contract.events.map(
    (event) =>
      `| Event | \`${event.key}\` | \`${event.contract.id}@${event.contract.version}\` | ${event.multiple ? "multiple" : "single"} |`,
  );
  const providerRows = options.contract.providers.map(
    (provider) =>
      `| Provider | \`${provider.key}\` | \`${provider.contract.id}@${provider.contract.version}\` | ${provider.multiple ? "multiple" : "single"} |`,
  );

  return (
    `# ${options.pluginKey} extension API\n\n` +
    `This is the **Current Extension Contract** generated from current semantic source. ` +
    `Changing a field name, action declaration key, explicit extension name, tab/step key, column id/accessorKey, event key or provider key can change this public API.\n\n` +
    `## Surfaces\n\n` +
    `| Public key | Surface | Contract | Points | Operations | Source |\n| --- | --- | --- | --- | --- | --- |\n` +
    `${rows.join("\n") || "| — | — | — | No public surfaces | — | — |"}\n\n` +
    `## Events and providers\n\n` +
    `| Kind | Public key | Contract | Cardinality |\n| --- | --- | --- | --- |\n` +
    `${[...eventRows, ...providerRows].join("\n") || "| — | — | — | No public events/providers |"}\n`
  );
}

/**
 * Render the canonical standard extension-surface reference used in generated plugin documentation.
 *
 * @returns Markdown standard-surface reference.
 */
export function renderStandardSurfaceReference(): string {
  const sections = Object.entries(standardExtensionSurfaces).map(
    ([name, definition]) => {
      const points = definition.points
        .map(
          (point) =>
            `| \`${point.key}\` | ${point.label} | ${point.description} | ${point.multiple ? "multiple" : "single"} | ${point.importance} |`,
        )
        .join("\n");
      return (
        `## ${definition.component} (\`${name}\`)\n\n` +
        `Contract: \`${definition.contract.id}@${definition.contract.version}\`\n\n` +
        `Operations: ${definition.operations.map((operation) => `\`${operation}\``).join(", ") || "none"}\n\n` +
        `| Point | Label | Meaning | Cardinality | Level |\n| --- | --- | --- | --- | --- |\n${points || "| — | — | No extension points | — | — |"}`
      );
    },
  );

  return (
    `# Standard Plugmatica extension surfaces\n\n` +
    `Generated from the canonical \`standardExtensionSurfaces\` definitions in \`@plugmatica/core-sdk\`. ` +
    `Plugin authors should use normal semantic UI-kit components instead of copying these contracts into manifests.\n\n` +
    `${sections.join("\n\n")}\n`
  );
}
