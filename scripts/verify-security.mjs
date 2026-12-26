import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  sdk,
  sdkNames,
  packageDir,
  manifest,
  json,
  cleanEnv,
} from "./_internal/registry.mjs";

export function validateLicences(
  inventory,
  policy,
  { emptyAllowed = false } = {},
) {
  assert(
    inventory && typeof inventory === "object" && !Array.isArray(inventory),
    "Invalid pnpm licence inventory",
  );
  assert.equal(policy.schemaVersion, 1);
  assert(
    Array.isArray(policy.allowedLicences) &&
      policy.allowedLicences.length > 0 &&
      policy.allowedLicences.every(
        (licence) => typeof licence === "string" && licence.length > 0,
      ),
    "Invalid licence allowlist",
  );
  const allowed = new Set(policy.allowedLicences);
  const exceptions = policy.packageExceptions ?? {};
  assert(
    exceptions && typeof exceptions === "object" && !Array.isArray(exceptions),
    "Invalid package licence exceptions",
  );
  for (const [licence, names] of Object.entries(exceptions)) {
    assert(
      licence.length > 0 &&
        Array.isArray(names) &&
        names.length > 0 &&
        names.every((name) => typeof name === "string" && name.length > 0),
      `Invalid licence exception: ${licence}`,
    );
  }
  const groups = Object.entries(inventory);
  assert(
    emptyAllowed || groups.length > 0,
    "Unexpected empty production licence inventory",
  );
  for (const [licence, packages] of groups) {
    assert(
      Array.isArray(packages) && packages.length > 0,
      `Invalid licence group: ${licence}`,
    );
    for (const entry of packages)
      assert(
        entry && typeof entry.name === "string" && entry.name.length > 0,
        `Invalid package in ${licence} inventory`,
      );
    const approved = Object.hasOwn(exceptions, licence)
      ? exceptions[licence]
      : [];
    const unapproved = packages.filter(
      (entry) => !allowed.has(licence) && !approved.includes(entry.name),
    );
    assert(
      unapproved.length === 0,
      `Unapproved licence: ${licence} (${unapproved.map((entry) => entry.name).join(", ")}); review policy before release`,
    );
  }
}

// Read scanner results in memory. Console diagnostics and exit status are the
// only outputs: no report directory, copy/export option or retained JSON files.
function readReport(args, cwd, description) {
  const result = spawnSync("pnpm", args, {
    cwd,
    env: cleanEnv(),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    if (result.stdout) console.error(result.stdout.trimEnd());
    if (result.stderr) console.error(result.stderr.trimEnd());
    throw new Error(
      `${description} failed (${result.error?.message ?? result.signal ?? `exit ${result.status}`})`,
    );
  }
  // Keep useful scanner warnings visible without persisting the reports.
  if (result.stderr) console.error(result.stderr.trimEnd());
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`${description}: invalid JSON response`, { cause: error });
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const report = readReport(
    ["audit", "--prod", "--audit-level", "low", "--json"],
    sdk,
    "SDK production audit",
  );
  assert(
    report &&
      typeof report === "object" &&
      !Array.isArray(report) &&
      !report.error,
    "Invalid production audit report",
  );
  const policy = json(
    new URL("../release/dependency-licence-policy.json", import.meta.url),
  );
  for (const name of sdkNames) {
    const m = manifest(name);
    const inventory = readReport(
      ["licenses", "list", "--prod", "--json"],
      packageDir(name),
      `${name} production licence scan`,
    );
    validateLicences(inventory, policy, {
      emptyAllowed:
        Object.keys(m.dependencies ?? {}).length === 0 &&
        Object.keys(m.optionalDependencies ?? {}).length === 0,
    });
    console.log(`${name}: production licence policy PASS`);
  }
  console.log(
    "SDK npm production advisory and licence policy gates PASS; attribution and Rust dependency review still required.",
  );
}
