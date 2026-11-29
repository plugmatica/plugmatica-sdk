import fs from "node:fs";
import path from "node:path";

import type { CurrentExtensionContract } from "@plugmatica/core-sdk";

import {
  compareExtensionContracts,
  readContractBaselineFile,
  type CompatibilityReport,
  type ContractBaseline,
} from "../compatibility";

/**
 * One labelled plugin contract snapshot used to build compatibility history.
 */
export type ReleaseContractSnapshot = {
  /**
   * Display label.
   */
  label: string;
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
   * Source metadata for diagnostics or compiler output.
   */
  source?: string;
};

/**
 * Compatibility comparison between two adjacent release snapshots.
 */
export type ReleaseCompatibilityStep = {
  /**
   * Source node identifier.
   */
  from: ReleaseContractSnapshot;
  /**
   * Destination node identifier.
   */
  to: ReleaseContractSnapshot;
  /**
   * Compatibility report for this release step.
   */
  report: CompatibilityReport;
};

/**
 * Ordered compatibility history across a plugin release sequence.
 */
export type ReleaseCompatibilityHistory = {
  /**
   * Plugin identifier.
   */
  pluginId: string;
  /**
   * Ordered release snapshots.
   */
  releases: readonly ReleaseContractSnapshot[];
  /**
   * Compatibility comparisons between adjacent releases.
   */
  steps: readonly ReleaseCompatibilityStep[];
};

/**
 * Load normalized contract snapshots from baseline/manifest files.
 *
 * @param files - Contract baseline or manifest files to load.
 * @returns Normalized release snapshots in input order.
 */
export function loadReleaseContractSnapshots(
  files: readonly string[],
): ReleaseContractSnapshot[] {
  return files.map((file) => {
    const resolved = path.resolve(file);
    const baseline = readContractBaselineFile(resolved);
    return {
      label: baseline.pluginVersion ?? path.basename(resolved),
      pluginId: baseline.pluginId,
      ...(baseline.pluginVersion
        ? { pluginVersion: baseline.pluginVersion }
        : {}),
      contract: baseline.contract,
      source: resolved,
    };
  });
}

/**
 * Build pairwise compatibility history across ordered plugin release snapshots.
 *
 * @param releases - Ordered release snapshots to compare.
 * @returns Compatibility history across the release sequence.
 */
export function buildReleaseCompatibilityHistory(
  releases: readonly ReleaseContractSnapshot[],
): ReleaseCompatibilityHistory {
  if (releases.length === 0)
    throw new Error(
      "Release compatibility history requires at least one contract snapshot.",
    );
  const pluginId = releases[0]!.pluginId;
  for (const release of releases) {
    if (release.pluginId !== pluginId) {
      throw new Error(
        `Release history mixes plugin '${pluginId}' with '${release.pluginId}'.`,
      );
    }
  }
  const steps: ReleaseCompatibilityStep[] = [];
  for (let index = 1; index < releases.length; index += 1) {
    const from = releases[index - 1]!;
    const to = releases[index]!;
    const baseline: ContractBaseline = {
      pluginId,
      ...(from.pluginVersion ? { pluginVersion: from.pluginVersion } : {}),
      contract: from.contract,
      provenance: {
        kind: "explicit",
        description: "Release-history snapshot",
        ...(from.source ? { reference: from.source } : {}),
        ...(from.pluginVersion ? { pluginVersion: from.pluginVersion } : {}),
      },
    };
    steps.push({
      from,
      to,
      report: compareExtensionContracts({
        pluginId,
        ...(to.pluginVersion ? { currentPluginVersion: to.pluginVersion } : {}),
        current: to.contract,
        baseline,
      }),
    });
  }
  return { pluginId, releases: [...releases], steps };
}

/**
 * Render release compatibility history as Mermaid source.
 *
 * @param history - Release compatibility history to render.
 * @returns Mermaid compatibility history diagram.
 */
export function renderReleaseCompatibilityHistoryMermaid(
  history: ReleaseCompatibilityHistory,
): string {
  const lines = ["flowchart LR"];
  history.releases.forEach((release, index) => {
    lines.push(`  r${index + 1}[\"${escapeMermaid(release.label)}\"]`);
  });
  history.steps.forEach((step, index) => {
    const summary = step.report.summary;
    const label =
      step.report.status === "breaking"
        ? `BREAKING: ${summary.breaking}`
        : `${summary.added} added / ${summary.changed} changed`;
    lines.push(`  r${index + 1} -- \"${label}\" --> r${index + 2}`);
  });
  return `${lines.join("\n")}\n`;
}

/**
 * Render release compatibility history as Markdown.
 *
 * @param history - Release compatibility history to render.
 * @returns Markdown compatibility history.
 */
export function renderReleaseCompatibilityHistoryMarkdown(
  history: ReleaseCompatibilityHistory,
): string {
  const lines = [
    `# ${history.pluginId} extension contract history`,
    "",
    "This is compatibility history only. It is never an input to Current Extension Contract identity generation.",
    "",
    "| From | To | Status | Added | Removed | Changed | Breaking |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: |",
  ];
  if (history.steps.length === 0) {
    lines.push(
      `| — | ${history.releases[0]!.label} | baseline | 0 | 0 | 0 | 0 |`,
    );
  } else {
    for (const step of history.steps) {
      lines.push(
        `| ${step.from.label} | ${step.to.label} | ${step.report.status} | ${step.report.summary.added} | ${step.report.summary.removed} | ${step.report.summary.changed} | ${step.report.summary.breaking} |`,
      );
    }
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * Generate and write release compatibility history artifacts.
 *
 * @param options - Options controlling the operation.
 * @returns Written history artifact paths.
 */
export function writeReleaseCompatibilityHistory(options: {
  history: ReleaseCompatibilityHistory;
  outputDir: string;
}): { json: string; markdown: string; mermaid: string } {
  const outputDir = path.resolve(options.outputDir);
  fs.mkdirSync(outputDir, { recursive: true });
  const files = {
    json: path.join(outputDir, "contract-history.json"),
    markdown: path.join(outputDir, "contract-history.md"),
    mermaid: path.join(outputDir, "contract-history.mmd"),
  };
  fs.writeFileSync(files.json, `${JSON.stringify(options.history, null, 2)}\n`);
  fs.writeFileSync(
    files.markdown,
    renderReleaseCompatibilityHistoryMarkdown(options.history),
  );
  fs.writeFileSync(
    files.mermaid,
    renderReleaseCompatibilityHistoryMermaid(options.history),
  );
  return files;
}

function escapeMermaid(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', "'")
    .replaceAll("\n", " ");
}
