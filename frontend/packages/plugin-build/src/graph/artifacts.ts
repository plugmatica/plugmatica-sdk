import fs from "node:fs";
import path from "node:path";

import type { PluginCompilerResult } from "../compiler";
import type { PluginManifestLike } from "../types";
import {
  buildPluginContractGraph,
  renderPluginContractGraphMermaid,
} from "./build";
import type { PluginContractGraph } from "./types";

/**
 * Generated JSON and Mermaid artifacts for a plugin contract dependency graph.
 */
export type GeneratedPluginContractGraphArtifacts = {
  /**
   * Generated plugin contract graph.
   */
  graph: PluginContractGraph;
  /**
   * Serialized graph JSON.
   */
  json: string;
  /**
   * Rendered Mermaid graph source.
   */
  mermaid: string;
  /**
   * Generated or written files associated with the result.
   */
  files?: {
    json: string;
    mermaid: string;
  };
};

/**
 * Generate and optionally write plugin contract graph JSON and Mermaid artifacts.
 *
 * @param options - Options controlling the operation.
 * @returns Generated graph artifacts and written file paths.
 */
export function generatePluginContractGraphArtifacts(options: {
  manifest: PluginManifestLike;
  compilerResult?: PluginCompilerResult;
  outputDir?: string;
}): GeneratedPluginContractGraphArtifacts {
  const graph = buildPluginContractGraph({
    manifest: options.manifest,
    ...(options.compilerResult
      ? { compilerResult: options.compilerResult }
      : {}),
  });
  const json = `${JSON.stringify(graph, null, 2)}\n`;
  const mermaid = renderPluginContractGraphMermaid(graph);
  const result: GeneratedPluginContractGraphArtifacts = {
    graph,
    json,
    mermaid,
  };

  if (options.outputDir) {
    const outputDir = path.resolve(options.outputDir);
    fs.mkdirSync(outputDir, { recursive: true });
    const files = {
      json: path.join(outputDir, "extension-graph.json"),
      mermaid: path.join(outputDir, "extension-graph.mmd"),
    };
    fs.writeFileSync(files.json, json);
    fs.writeFileSync(files.mermaid, mermaid);
    result.files = files;
  }
  return result;
}
