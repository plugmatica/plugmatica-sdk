import fs from "node:fs";
import path from "node:path";

/** Authored implementation inputs shared by semantic compilation and i18n tools. */
export function walkPluginSource(
  root: string,
  extraIgnored: readonly string[] = [],
): string[] {
  if (!fs.existsSync(root))
    throw new Error(`Source directory '${root}' does not exist.`);
  const result: string[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (
      ["node_modules", "dist", ".git", "__tests__", ...extraIgnored].includes(
        entry.name,
      )
    )
      continue;
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory())
      result.push(...walkPluginSource(absolute, extraIgnored));
    // Co-located native tests remain test-runner inputs, never public surfaces,
    // translation catalogue entries or automatic translation-fix targets.
    else if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name))
      result.push(absolute);
  }
  return result;
}
