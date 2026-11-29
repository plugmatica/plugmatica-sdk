import fs from "node:fs";
import path from "node:path";

/**
 * Release-policy classification applied to frontend packages and export paths.
 */
export type PackageClassification =
  "public-plugin" | "public-protocol" | "host-internal";

/**
 * Release-policy declaration for one frontend package and its public/internal export paths.
 */
export type PackageReleasePolicyEntry = {
  /**
   * Package path relative to the frontend root.
   */
  path: string;
  /**
   * Public/internal release classification.
   */
  classification: PackageClassification;
  /**
   * Export-path classification map.
   */
  exports: Record<string, PackageClassification>;
};

/**
 * Parsed frontend package release-policy document.
 */
export type PackageReleasePolicy = {
  /**
   * Schema version.
   */
  schemaVersion: 1;
  /**
   * Package release-policy entries.
   */
  packages: Record<string, PackageReleasePolicyEntry>;
};

/**
 * One package publication, dependency, declaration, or classification policy violation.
 */
export type PackageReleaseIssue = {
  /**
   * Stable diagnostic code.
   */
  code:
    | "invalid_policy"
    | "unclassified_package"
    | "missing_package"
    | "package_name_mismatch"
    | "public_package_private"
    | "public_package_version"
    | "public_dependency_version"
    | "internal_package_public"
    | "missing_publish_config"
    | "missing_license"
    | "missing_readme"
    | "missing_dist_files_entry"
    | "workspace_protocol_leak"
    | "private_dependency_leak"
    | "export_surface_mismatch"
    | "unpublishable_declaration_dependency";
  /**
   * Package involved in the release issue.
   */
  packageName: string;
  /**
   * Source file path.
   */
  file: string;
  /**
   * Author-facing diagnostic message.
   */
  message: string;
};

/**
 * Result of auditing frontend packages against the release policy.
 */
export type PackageReleaseAudit = {
  /**
   * Root directory audited or represented by the result.
   */
  root: string;
  /**
   * Release policy source path.
   */
  policyPath: string;
  /**
   * Validation or audit issues.
   */
  issues: PackageReleaseIssue[];
};

const DEPENDENCY_FIELDS = [
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
  "devDependencies",
] as const;

const PUBLISHED_DEPENDENCY_FIELDS = [
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

/**
 * Load and validate the frontend package release policy.
 *
 * @param frontendRoot - Frontend workspace root to audit.
 * @returns Validated package release policy.
 */
export function loadPackageReleasePolicy(
  frontendRoot: string,
): PackageReleasePolicy {
  const policyPath = path.join(
    path.resolve(frontendRoot),
    "release",
    "package-policy.json",
  );
  const parsed = JSON.parse(
    fs.readFileSync(policyPath, "utf8"),
  ) as PackageReleasePolicy;
  if (
    parsed.schemaVersion !== 1 ||
    !parsed.packages ||
    typeof parsed.packages !== "object"
  ) {
    throw new Error(
      `Invalid Plugmatica package release policy at ${policyPath}.`,
    );
  }
  return parsed;
}

/**
 * Audit frontend package metadata, exports, dependencies, and declarations against release policy.
 *
 * @param frontendRoot - Frontend workspace root to audit.
 * @returns Complete package release audit.
 */
export function auditPackageReleaseContract(
  frontendRoot: string,
): PackageReleaseAudit {
  const root = path.resolve(frontendRoot);
  const policyPath = path.join(root, "release", "package-policy.json");
  const issues: PackageReleaseIssue[] = [];
  let policy: PackageReleasePolicy;

  try {
    policy = loadPackageReleasePolicy(root);
  } catch (error) {
    return {
      root,
      policyPath,
      issues: [
        {
          code: "invalid_policy",
          packageName: "<policy>",
          file: relative(root, policyPath),
          message: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }

  const manifests = findPackageManifests(root);
  const manifestsByName = new Map<
    string,
    { file: string; manifest: Record<string, unknown> }
  >();
  for (const file of manifests) {
    const manifest = readManifest(file);
    const name = typeof manifest.name === "string" ? manifest.name : "";
    if (name) manifestsByName.set(name, { file, manifest });
    if (name && !policy.packages[name]) {
      issues.push(
        issue(
          root,
          name,
          file,
          "unclassified_package",
          `${name} is not classified in release/package-policy.json.`,
        ),
      );
    }
  }

  for (const [packageName, entry] of Object.entries(policy.packages)) {
    const packageJson = path.join(root, entry.path, "package.json");
    if (!fs.existsSync(packageJson)) {
      issues.push(
        issue(
          root,
          packageName,
          packageJson,
          "missing_package",
          `Policy entry ${packageName} points to missing ${entry.path}/package.json.`,
        ),
      );
      continue;
    }

    const manifest = readManifest(packageJson);
    if (manifest.name !== packageName) {
      issues.push(
        issue(
          root,
          packageName,
          packageJson,
          "package_name_mismatch",
          `Policy expects ${packageName}, but package.json declares ${String(manifest.name)}.`,
        ),
      );
    }

    const isPublic = entry.classification !== "host-internal";
    if (isPublic) {
      auditPublicPackage(
        root,
        policy,
        packageName,
        entry,
        packageJson,
        manifest,
        issues,
      );
    } else if (manifest.private !== true) {
      issues.push(
        issue(
          root,
          packageName,
          packageJson,
          "internal_package_public",
          `${packageName} is host-internal and must remain private.`,
        ),
      );
    }

    auditExportSurface(root, packageName, entry, packageJson, manifest, issues);
  }

  return {
    root,
    policyPath,
    issues: issues.sort(
      (a, b) =>
        a.file.localeCompare(b.file) ||
        a.code.localeCompare(b.code) ||
        a.message.localeCompare(b.message),
    ),
  };
}

/**
 * Assert that all frontend packages satisfy the configured release contract.
 *
 * @param frontendRoot - Frontend workspace root to audit.
 */
export function assertPackageReleaseContract(frontendRoot: string): void {
  const audit = auditPackageReleaseContract(frontendRoot);
  if (audit.issues.length > 0)
    throw new Error(formatPackageReleaseAudit(audit));
}

/**
 * Format package release audit issues for release/CI output.
 *
 * @param audit - Audit result to format.
 * @returns Formatted release audit text.
 */
export function formatPackageReleaseAudit(audit: PackageReleaseAudit): string {
  if (audit.issues.length === 0) return "Frontend package release contract: OK";
  return [
    `Frontend package release contract: ${audit.issues.length} violation(s)`,
    ...audit.issues.map(
      (item) => `- ${item.file} [${item.code}] ${item.message}`,
    ),
  ].join("\n");
}

function auditPublicPackage(
  root: string,
  policy: PackageReleasePolicy,
  packageName: string,
  _entry: PackageReleasePolicyEntry,
  packageJson: string,
  manifest: Record<string, unknown>,
  issues: PackageReleaseIssue[],
): void {
  if (manifest.private === true) {
    issues.push(
      issue(
        root,
        packageName,
        packageJson,
        "public_package_private",
        `${packageName} is classified as public but package.json is private.`,
      ),
    );
  }

  if (
    typeof manifest.version !== "string" ||
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(
      manifest.version,
    )
  ) {
    issues.push(
      issue(
        root,
        packageName,
        packageJson,
        "public_package_version",
        `${packageName} must declare a valid independent semver package version; found ${String(manifest.version)}.`,
      ),
    );
  }

  const publishConfig = recordValue(manifest.publishConfig);
  if (publishConfig?.access !== "public") {
    issues.push(
      issue(
        root,
        packageName,
        packageJson,
        "missing_publish_config",
        `${packageName} must declare publishConfig.access = \"public\".`,
      ),
    );
  }

  if (typeof manifest.license !== "string" || !manifest.license.trim()) {
    issues.push(
      issue(
        root,
        packageName,
        packageJson,
        "missing_license",
        `${packageName} must declare a license before publication.`,
      ),
    );
  }

  const readme = path.join(path.dirname(packageJson), "README.md");
  if (!fs.existsSync(readme)) {
    issues.push(
      issue(
        root,
        packageName,
        readme,
        "missing_readme",
        `${packageName} must include README.md in its package root.`,
      ),
    );
  }

  const files = Array.isArray(manifest.files)
    ? manifest.files.filter(
        (value): value is string => typeof value === "string",
      )
    : [];
  if (!files.includes("dist")) {
    issues.push(
      issue(
        root,
        packageName,
        packageJson,
        "missing_dist_files_entry",
        `${packageName} must explicitly publish its dist directory.`,
      ),
    );
  }

  for (const field of DEPENDENCY_FIELDS) {
    const dependencies = recordValue(manifest[field]);
    if (!dependencies) continue;
    for (const [dependency, version] of Object.entries(dependencies)) {
      if (typeof version === "string" && version.startsWith("workspace:")) {
        issues.push(
          issue(
            root,
            packageName,
            packageJson,
            "workspace_protocol_leak",
            `${packageName} ${field}.${dependency} uses ${version}; packed public manifests must be workspace-independent.`,
          ),
        );
      }
      const target = policy.packages[dependency];
      if (
        dependency.startsWith("@plugmatica/") &&
        target &&
        target.classification !== "host-internal"
      ) {
        const targetManifestPath = path.join(root, target.path, "package.json");
        const targetManifest = readManifest(targetManifestPath);
        const expectedVersion = `^${String(targetManifest.version)}`;
        if (version !== expectedVersion) {
          issues.push(
            issue(
              root,
              packageName,
              packageJson,
              "public_dependency_version",
              `${packageName} ${field}.${dependency} must follow the independently versioned public package range ${expectedVersion}; found ${String(version)}.`,
            ),
          );
        }
      }
    }
  }

  for (const field of PUBLISHED_DEPENDENCY_FIELDS) {
    const dependencies = recordValue(manifest[field]);
    if (!dependencies) continue;
    for (const dependency of Object.keys(dependencies)) {
      if (!dependency.startsWith("@plugmatica/")) continue;
      const target = policy.packages[dependency];
      if (!target || target.classification === "host-internal") {
        issues.push(
          issue(
            root,
            packageName,
            packageJson,
            "private_dependency_leak",
            `${packageName} ${field} references ${dependency}, which is not a publishable Plugmatica package.`,
          ),
        );
      }
    }
  }
}

function auditExportSurface(
  root: string,
  packageName: string,
  entry: PackageReleasePolicyEntry,
  packageJson: string,
  manifest: Record<string, unknown>,
  issues: PackageReleaseIssue[],
): void {
  const actual = exportKeys(manifest.exports);
  const expected = Object.keys(entry.exports).sort();
  if (
    actual.length !== expected.length ||
    actual.some((value, index) => value !== expected[index])
  ) {
    issues.push(
      issue(
        root,
        packageName,
        packageJson,
        "export_surface_mismatch",
        `${packageName} exports [${actual.join(", ")}] but release policy declares [${expected.join(", ")}].`,
      ),
    );
  }
}

/**
 * After package builds, checks emitted declarations for imports of private
 * Plugmatica packages. This catches accidental .d.ts dependency leaks that
 * source/package.json auditing alone cannot prove away.
 *
 * @param frontendRoot - Frontend workspace root to audit.
 * @returns Declaration dependency issues.
 */
export function auditBuiltDeclarationDependencies(
  frontendRoot: string,
): PackageReleaseIssue[] {
  const root = path.resolve(frontendRoot);
  const policy = loadPackageReleasePolicy(root);
  const issues: PackageReleaseIssue[] = [];

  for (const [packageName, entry] of Object.entries(policy.packages)) {
    if (entry.classification === "host-internal") continue;
    const dist = path.join(root, entry.path, "dist");
    if (!fs.existsSync(dist)) continue;
    for (const file of walk(dist).filter((candidate) =>
      /\.d\.[cm]?ts$/.test(candidate),
    )) {
      const text = fs.readFileSync(file, "utf8");
      for (const dependency of plugmaticaDeclarationImports(text)) {
        const target = policy.packages[dependency];
        if (!target || target.classification === "host-internal") {
          issues.push(
            issue(
              root,
              packageName,
              file,
              "unpublishable_declaration_dependency",
              `${packageName} declaration output references ${dependency}, which external consumers cannot resolve as a supported public package.`,
            ),
          );
        }
      }
    }
  }

  return issues;
}

function exportKeys(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value as Record<string, unknown>).sort();
}

function plugmaticaDeclarationImports(text: string): string[] {
  const result = new Set<string>();
  const matcher =
    /(?:from\s+|import\s*\(|require\s*\()\s*["'](@plugmatica\/[^"'/]+)(?:\/[^"']*)?["']/g;
  for (const match of text.matchAll(matcher)) {
    if (match[1]) result.add(match[1]);
  }
  return [...result].sort();
}

function findPackageManifests(root: string): string[] {
  const result: string[] = [];
  for (const parent of ["packages", "apps"]) {
    const directory = path.join(root, parent);
    if (!fs.existsSync(directory)) continue;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const packageJson = path.join(directory, entry.name, "package.json");
      if (fs.existsSync(packageJson)) result.push(packageJson);
    }
  }
  return result.sort();
}

function walk(root: string): string[] {
  const result: string[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) result.push(...walk(target));
    else result.push(target);
  }
  return result;
}

function readManifest(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function issue(
  root: string,
  packageName: string,
  file: string,
  code: PackageReleaseIssue["code"],
  message: string,
): PackageReleaseIssue {
  return { packageName, file: relative(root, file), code, message };
}

function relative(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join("/");
}
