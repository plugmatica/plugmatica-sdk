import fs from "node:fs";
import path from "node:path";

import { compilePluginSource, type PluginCompilerPageRoute } from "./analyze";

export type ExtensionFixChange = {
  file: string;
  removed: number;
};

export type ExtensionFixResult = {
  sourceDir: string;
  dryRun: boolean;
  candidates: number;
  changedFiles: readonly ExtensionFixChange[];
};

/**
 * Remove compiler-proven redundant `extension` props.
 *
 * Only diagnostics carrying a deterministic `remove-range` edit are applied.
 * Intentional ABI overrides are never rewritten automatically.
 */
export function fixRedundantExtensionOverrides(options: {
  sourceDir: string;
  pageRoutes?: readonly PluginCompilerPageRoute[];
  dryRun?: boolean;
}): ExtensionFixResult {
  const sourceDir = path.resolve(options.sourceDir);
  const compiled = compilePluginSource(sourceDir, {
    pageRoutes: options.pageRoutes ?? [],
  });
  const fixes = compiled.issues.filter(
    (issue) =>
      issue.code === "redundant_extension_override" &&
      issue.fix?.kind === "remove-range",
  );

  const byFile = new Map<string, typeof fixes>();
  for (const fix of fixes) {
    const entries = byFile.get(fix.file) ?? [];
    entries.push(fix);
    byFile.set(fix.file, entries);
  }

  const changedFiles: ExtensionFixChange[] = [];
  for (const [relativeFile, fileFixes] of [...byFile.entries()].sort(
    ([a], [b]) => a.localeCompare(b),
  )) {
    const absoluteFile = path.resolve(sourceDir, relativeFile);
    let source = fs.readFileSync(absoluteFile, "utf8");
    const ranges = fileFixes
      .map((issue) => issue.fix!)
      .sort((left, right) => right.start - left.start);

    for (const range of ranges) {
      source = `${source.slice(0, range.start)}${source.slice(range.end)}`;
    }

    if (!options.dryRun) fs.writeFileSync(absoluteFile, source);
    changedFiles.push({ file: relativeFile, removed: ranges.length });
  }

  return {
    sourceDir,
    dryRun: Boolean(options.dryRun),
    candidates: fixes.length,
    changedFiles,
  };
}

/** Format one deterministic author-facing summary for the redundant-extension fixer. */
export function formatExtensionFixResult(result: ExtensionFixResult): string {
  const verb = result.dryRun ? "Would remove" : "Removed";
  const lines = [
    `${verb} ${result.candidates} redundant extension override(s) across ${result.changedFiles.length} file(s).`,
  ];
  for (const change of result.changedFiles) {
    lines.push(`- ${change.file}: ${change.removed}`);
  }
  return lines.join("\n");
}
