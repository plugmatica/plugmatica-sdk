import type { CompatibilityReport, ContractChange } from "./types";

/**
 * Format a compatibility report into deterministic author-facing text.
 *
 * @param report - Compatibility report to format or enforce.
 * @returns Formatted compatibility report text.
 */
export function formatCompatibilityReport(report: CompatibilityReport): string {
  const lines: string[] = [];
  lines.push(
    `Plugmatica Compatibility Report — ${report.pluginId}${report.currentPluginVersion ? `@${report.currentPluginVersion}` : ""}`,
  );
  lines.push(`Status: ${statusLabel(report.status)}`);

  if (report.baseline) {
    const provenance = [
      report.baseline.description,
      report.baseline.pluginVersion
        ? `version ${report.baseline.pluginVersion}`
        : null,
      report.baseline.registry ? `registry ${report.baseline.registry}` : null,
      report.baseline.cache ? `cache ${report.baseline.cache}` : null,
      report.baseline.reference ? `source ${report.baseline.reference}` : null,
    ]
      .filter(Boolean)
      .join("; ");
    lines.push(`Baseline: ${provenance}`);
  } else {
    lines.push(
      "Baseline: none — no prior accepted contract exists, so compatibility cannot be determined.",
    );
  }

  if (report.baselineResolution?.attempts.length) {
    lines.push("Baseline resolution:");
    for (const attempt of report.baselineResolution.attempts) {
      lines.push(`  - ${attempt.kind}: ${attempt.status} — ${attempt.message}`);
    }
  }

  if (report.status === "no-baseline") return lines.join("\n");

  lines.push(
    `Summary: ${report.summary.added} added, ${report.summary.removed} removed, ` +
      `${report.summary.changed} changed, ${report.summary.preserved} preserved; ` +
      `${report.summary.breaking} breaking change(s).`,
  );

  appendChanges(lines, "Added", report.added);
  appendChanges(lines, "Removed", report.removed);
  appendChanges(lines, "Changed", report.changed);

  if (report.likelyRenames.length > 0) {
    lines.push("Likely rename/refactor candidates:");
    for (const candidate of report.likelyRenames) {
      lines.push(
        `  - ${candidate.from} -> ${candidate.to} (${candidate.confidence})`,
      );
      const fromSource = formatSourceHint(candidate.fromSource);
      const toSource = formatSourceHint(candidate.toSource);
      if (fromSource) lines.push(`    from: ${fromSource}`);
      if (toSource) lines.push(`    to: ${toSource}`);
      lines.push(`    ${candidate.reason}`);
    }
  }

  return lines.join("\n");
}

/**
 * Error raised when strict compatibility enforcement encounters a breaking extension-contract report.
 */
export class BreakingExtensionContractError extends Error {
  /**
   * Compatibility report for this release step.
   */
  readonly report: CompatibilityReport;

  constructor(report: CompatibilityReport) {
    super(
      `Breaking extension-contract changes detected for '${report.pluginId}': ` +
        `${report.summary.breaking} breaking change(s).`,
    );
    this.name = "BreakingExtensionContractError";
    this.report = report;
  }
}

/**
 * Throw when a compatibility report contains breaking changes.
 *
 * @param report - Compatibility report to format or enforce.
 */
export function enforceStrictCompatibility(report: CompatibilityReport): void {
  if (report.breaking) throw new BreakingExtensionContractError(report);
}

function appendChanges(
  lines: string[],
  title: string,
  changes: readonly ContractChange[],
): void {
  if (changes.length === 0) return;
  lines.push(`${title}:`);
  for (const change of changes) {
    lines.push(`  - ${change.identity}${change.breaking ? " [BREAKING]" : ""}`);
    const source =
      change.change === "removed"
        ? change.source?.baseline
        : (change.source?.current ?? change.source?.baseline);
    const sourceText = formatSourceHint(source);
    if (sourceText) lines.push(`    source: ${sourceText}`);
    for (const reason of change.reasons) lines.push(`    ${reason}`);
  }
}

function formatSourceHint(
  source:
    | { file?: string; component?: string; semanticSourceName?: string }
    | undefined,
): string | null {
  if (!source) return null;
  const details = [source.component, source.semanticSourceName]
    .filter(Boolean)
    .join(" / ");
  if (source.file && details) return `${source.file} (${details})`;
  if (source.file) return source.file;
  return details || null;
}

function statusLabel(status: CompatibilityReport["status"]): string {
  switch (status) {
    case "no-baseline":
      return "NO BASELINE";
    case "compatible":
      return "COMPATIBLE";
    case "breaking":
      return "BREAKING";
  }
}
