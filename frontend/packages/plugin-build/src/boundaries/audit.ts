import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Describes one frontend package-boundary violation.
 */
export type PackageBoundaryIssue = {
  /**
   * Stable diagnostic code.
   */
  code:
    | "forbidden_internal_dependency"
    | "runtime_shell_leak"
    | "plugin_host_internal_import"
    | "host_networking_leak"
    | "identity_history_leak";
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
 * Result of auditing frontend packages for forbidden dependency-boundary crossings.
 */
export type PackageBoundaryAudit = {
  /**
   * Root directory audited or represented by the result.
   */
  root: string;
  /**
   * Validation or audit issues.
   */
  issues: PackageBoundaryIssue[];
};

const allowedInternalDependencies = new Map<string, ReadonlySet<string>>([
  ["@plugmatica/semantic-contracts", new Set()],
  ["@plugmatica/i18n", new Set()],
  ["@plugmatica/core-sdk", new Set(["@plugmatica/semantic-contracts"])],
  ["@plugmatica/api-client", new Set()],
  [
    "@plugmatica/ui-kit",
    new Set(["@plugmatica/semantic-contracts", "@plugmatica/i18n"]),
  ],
  ["@plugmatica/data-viz", new Set(["@plugmatica/ui-kit"])],
  ["@plugmatica/graph", new Set(["@plugmatica/ui-kit"])],
  [
    "@plugmatica/plugin-sdk",
    new Set(["@plugmatica/core-sdk", "@plugmatica/i18n", "@plugmatica/ui-kit"]),
  ],
  ["@plugmatica/plugin-query", new Set(["@plugmatica/plugin-sdk"])],
  [
    "@plugmatica/blocks",
    new Set(["@plugmatica/plugin-sdk", "@plugmatica/ui-kit"]),
  ],
  [
    "@plugmatica/plugin-build",
    new Set(["@plugmatica/core-sdk", "@plugmatica/i18n"]),
  ],
  [
    "@plugmatica/plugin-devtools",
    new Set([
      "@plugmatica/core-sdk",
      "@plugmatica/plugin-sdk",
      "@plugmatica/ui-kit",
    ]),
  ],
]);

/**
 * Enforces the frontend dependency direction without coupling packages to the
 * runtime shell. This is architecture linting only; it does not participate in
 * extension identity or Contract Baseline resolution.
 *
 * @param frontendRoot - Frontend workspace root to audit.
 * @returns Structured package-boundary audit.
 */
export function auditFrontendPackageBoundaries(
  frontendRoot: string,
): PackageBoundaryAudit {
  const root = path.resolve(frontendRoot);
  const issues: PackageBoundaryIssue[] = [];

  for (const packageJson of findPackageJsonFiles(root)) {
    const manifest = JSON.parse(fs.readFileSync(packageJson, "utf8")) as Record<
      string,
      unknown
    >;
    const packageName =
      typeof manifest.name === "string" ? manifest.name : null;
    if (!packageName) continue;
    const allowed = allowedInternalDependencies.get(packageName);
    if (!allowed) continue;

    for (const dependency of internalDependencies(manifest)) {
      if (!allowed.has(dependency)) {
        issues.push({
          code: "forbidden_internal_dependency",
          file: relative(root, packageJson),
          message: `${packageName} must not depend on ${dependency}. Allowed Plugmatica dependencies: ${[...allowed].join(", ") || "none"}.`,
        });
      }
    }
  }

  for (const file of sourceFiles(root)) {
    const text = fs.readFileSync(file, "utf8");
    const packageName = owningPackageName(root, file);
    const pluginAuthorSource = isPluginAuthorSource(root, file);
    const allowed =
      !pluginAuthorSource && packageName
        ? allowedInternalDependencies.get(packageName)
        : undefined;
    for (const reference of importReferences(text, file)) {
      const specifier = reference.specifier;
      if (
        specifier.includes("runtime-shell") &&
        !isRuntimeShellFile(root, file)
      ) {
        issues.push({
          code: "runtime_shell_leak",
          file: relative(root, file),
          message: `Host orchestration '${specifier}' must not be imported outside apps/runtime-shell. Use core-sdk, ui-kit, plugin-sdk or an explicit host adapter instead.`,
        });
      }

      const internal = internalPackageName(specifier);
      if (
        allowed &&
        internal &&
        !allowed.has(internal) &&
        internal !== packageName
      ) {
        issues.push({
          code: "forbidden_internal_dependency",
          file: relative(root, file),
          message: `${packageName} imports ${specifier}, which violates the allowed frontend package direction.`,
        });
      }

      if (pluginAuthorSource && isHostOnlyPluginImport(specifier)) {
        issues.push({
          code: "plugin_host_internal_import",
          file: relative(root, file),
          message: `Plugin source must not import host-only API '${specifier}'. Normal plugins use the public @plugmatica/plugin-sdk, @plugmatica/ui-kit and build/testing contracts.`,
        });
      }

      if (
        pluginAuthorSource &&
        specifier === "@plugmatica/ui-kit" &&
        reference.importedNames.some((name) =>
          UI_KIT_HOST_BRIDGE_EXPORTS.has(name),
        )
      ) {
        const names = reference.importedNames.filter((name) =>
          UI_KIT_HOST_BRIDGE_EXPORTS.has(name),
        );
        issues.push({
          code: "plugin_host_internal_import",
          file: relative(root, file),
          message: `Plugin source imports UI-kit host runtime bridge ${names.join(", ")}. These APIs are host-only; normal plugins consume semantic UI components instead.`,
        });
      }
    }
  }

  const identityFile = path.join(
    root,
    "packages/semantic-contracts/src/extensions/identity.ts",
  );
  if (fs.existsSync(identityFile)) {
    const text = fs.readFileSync(identityFile, "utf8");
    for (const { specifier } of importReferences(text, identityFile)) {
      if (/compatibility|baseline|registry/i.test(specifier)) {
        issues.push({
          code: "identity_history_leak",
          file: relative(root, identityFile),
          message: `Canonical identity derivation imports historical/registry concern '${specifier}'. Identity must depend on current semantic inputs only.`,
        });
      }
    }
  }

  return {
    root,
    issues: issues.sort(
      (left, right) =>
        left.file.localeCompare(right.file) ||
        left.code.localeCompare(right.code) ||
        left.message.localeCompare(right.message),
    ),
  };
}

/**
 * Assert that frontend packages respect the supported Plugmatica package boundaries.
 *
 * @param frontendRoot - Frontend workspace root to audit.
 */
export function assertFrontendPackageBoundaries(frontendRoot: string): void {
  const audit = auditFrontendPackageBoundaries(frontendRoot);
  if (audit.issues.length === 0) return;
  throw new Error(formatPackageBoundaryAudit(audit));
}

/**
 * Format a frontend package-boundary audit for CLI output.
 *
 * @param audit - Audit result to format.
 * @returns Formatted audit text suitable for CLI/CI output.
 */
export function formatPackageBoundaryAudit(
  audit: PackageBoundaryAudit,
): string {
  if (audit.issues.length === 0) return "Frontend package boundaries: OK";
  return [
    `Frontend package boundaries: ${audit.issues.length} violation(s)`,
    ...audit.issues.map(
      (issue) => `- ${issue.file} [${issue.code}] ${issue.message}`,
    ),
  ].join("\n");
}

function findPackageJsonFiles(root: string): string[] {
  const roots = [path.join(root, "packages"), path.join(root, "apps")];
  return roots.flatMap((directory) => {
    if (!fs.existsSync(directory)) return [];
    return fs
      .readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(directory, entry.name, "package.json"))
      .filter((file) => fs.existsSync(file));
  });
}

function sourceFiles(root: string): string[] {
  const result: string[] = [];
  const walk = (directory: string): void => {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (
        entry.name === "node_modules" ||
        entry.name === "dist" ||
        entry.name === "generated"
      )
        continue;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (isDetachedConsumerFixture(root, target)) continue;
        walk(target);
      } else if (
        /\.(?:[cm]?[jt]sx?)$/.test(entry.name) &&
        !/\.d\.[cm]?ts$/.test(entry.name)
      )
        result.push(target);
    }
  };
  walk(path.join(root, "packages"));
  walk(path.join(root, "apps"));
  return result.sort();
}

function isDetachedConsumerFixture(root: string, directory: string): boolean {
  const value = relative(root, directory);
  return /^(?:packages|apps)\/[^/]+\/scripts\/release\/(?:consumer-fixture|standalone-fixture)(?:\/|$)/.test(
    value,
  );
}

function internalDependencies(manifest: Record<string, unknown>): string[] {
  const result = new Set<string>();
  for (const field of [
    "dependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const record = manifest[field];
    if (!record || typeof record !== "object" || Array.isArray(record))
      continue;
    for (const name of Object.keys(record)) {
      if (name.startsWith("@plugmatica/")) result.add(name);
    }
  }
  return [...result].sort();
}

function owningPackageName(root: string, file: string): string | null {
  const relativeFile = relative(root, file);
  const match = relativeFile.match(/^(packages|apps)\/([^/]+)\//);
  if (!match) return null;
  const packageJson = path.join(root, match[1]!, match[2]!, "package.json");
  if (!fs.existsSync(packageJson)) return null;
  const manifest = JSON.parse(fs.readFileSync(packageJson, "utf8")) as Record<
    string,
    unknown
  >;
  return typeof manifest.name === "string" ? manifest.name : null;
}

type ImportReference = {
  specifier: string;
  typeOnly: boolean;
  importedNames: readonly string[];
};

function importReferences(text: string, file: string): ImportReference[] {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const result = new Map<string, ImportReference>();

  const add = (
    specifier: string,
    typeOnly: boolean,
    importedNames: readonly string[] = [],
  ): void => {
    const current = result.get(specifier);
    result.set(specifier, {
      specifier,
      // If a module is imported both as a type and as a runtime value, it is a
      // runtime dependency for boundary purposes.
      typeOnly: current ? current.typeOnly && typeOnly : typeOnly,
      importedNames: [
        ...new Set([...(current?.importedNames ?? []), ...importedNames]),
      ].sort(),
    });
  };

  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      add(
        node.moduleSpecifier.text,
        importDeclarationIsTypeOnly(node),
        importedNamesFromImport(node),
      );
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      add(
        node.moduleSpecifier.text,
        exportDeclarationIsTypeOnly(node),
        importedNamesFromExport(node),
      );
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      const expression = node.moduleReference.expression;
      if (expression && ts.isStringLiteralLike(expression))
        add(expression.text, Boolean(node.isTypeOnly));
    } else if (ts.isCallExpression(node) && node.arguments.length === 1) {
      const argument = node.arguments[0];
      if (argument && ts.isStringLiteralLike(argument)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword)
          add(argument.text, false);
        if (
          ts.isIdentifier(node.expression) &&
          node.expression.text === "require"
        )
          add(argument.text, false);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...result.values()];
}

function importedNamesFromImport(node: ts.ImportDeclaration): string[] {
  const clause = node.importClause;
  if (!clause) return [];
  const result: string[] = [];
  if (clause.name) result.push("default");
  const bindings = clause.namedBindings;
  if (bindings && ts.isNamedImports(bindings)) {
    for (const element of bindings.elements) {
      result.push((element.propertyName ?? element.name).text);
    }
  }
  return result;
}

function importedNamesFromExport(node: ts.ExportDeclaration): string[] {
  if (!node.exportClause || !ts.isNamedExports(node.exportClause)) return [];
  return node.exportClause.elements.map(
    (element) => (element.propertyName ?? element.name).text,
  );
}

function importDeclarationIsTypeOnly(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name) return false;
  const bindings = clause.namedBindings;
  if (!bindings || ts.isNamespaceImport(bindings)) return false;
  return (
    bindings.elements.length > 0 &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
}

function exportDeclarationIsTypeOnly(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) return true;
  const clause = node.exportClause;
  if (!clause || !ts.isNamedExports(clause)) return false;
  return (
    clause.elements.length > 0 &&
    clause.elements.every((element) => element.isTypeOnly)
  );
}

function internalPackageName(specifier: string): string | null {
  if (!specifier.startsWith("@plugmatica/")) return null;
  const [scope, name] = specifier.split("/");
  return scope && name ? `${scope}/${name}` : null;
}

function isRuntimeShellFile(root: string, file: string): boolean {
  return relative(root, file).startsWith("apps/runtime-shell/");
}

function isPluginAuthorSource(root: string, file: string): boolean {
  const value = relative(root, file);
  return (
    value.startsWith("packages/reference-plugins/plugins/") ||
    value.startsWith("packages/plugin-build/templates/") ||
    value.startsWith("packages/plugin-build/test-fixtures/") ||
    value.startsWith("packages/plugin-build/test-fixtures-invalid/")
  );
}

const UI_KIT_HOST_BRIDGE_EXPORTS = new Set([
  "UiExtensionRuntimeProvider",
  "useUiExtensionEnvironmentKey",
  "useUiExtensionRuntime",
]);

function isHostOnlyPluginImport(specifier: string): boolean {
  if (specifier.includes("runtime-shell")) return true;
  if (specifier === "@plugmatica/plugin-sdk/host") return true;
  if (specifier === "@plugmatica/plugin-sdk/extension-index") return true;
  if (
    specifier === "@plugmatica/ui-kit/host" ||
    specifier.startsWith("@plugmatica/ui-kit/host/") ||
    specifier === "@plugmatica/ui-kit/semantic" ||
    specifier.startsWith("@plugmatica/ui-kit/semantic/")
  )
    return true;
  if (specifier.startsWith("@plugmatica/ui-kit/auto-extensibility"))
    return true;
  if (specifier.startsWith("@plugmatica/ui-kit/src/")) return true;

  return [
    "@plugmatica/api-client",
    "@plugmatica/auth-client",
    "@plugmatica/plugin-devtools",
  ].some(
    (packageName) =>
      specifier === packageName || specifier.startsWith(`${packageName}/`),
  );
}

function relative(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join("/");
}

/** Result of auditing first-party plugin frontend packages for authoring boundaries. */
export type PluginAuthoringBoundaryAudit = {
  root: string;
  issues: Array<{
    code:
      | "sibling_plugin_frontend_dependency"
      | "handwritten_extension_target_token";
    file: string;
    message: string;
  }>;
};

/**
 * Enforce the self-contained first-party plugin rule across first-party plugin frontend packages under `plugins/<plugin>/frontend`.
 *
 * A plugin may depend on shared Plugmatica SDK/UI packages, but it must not
 * import or declare another sibling plugin's frontend package merely to reach
 * extension targets. Public capability selectors belong in the consuming
 * plugin and generated direct target packages remain an external compatibility
 * mechanism, not a first-party coupling convention.
 *
 * Hand-authored `__pmTarget` token objects are also rejected in plugin source;
 * authors should use `extensionTarget.*(...)` for capability selectors or a
 * compiler-generated target artifact when concrete coupling is intentional.
 */
export function auditRepositoryPluginAuthoringBoundaries(
  repositoryRoot: string,
): PluginAuthoringBoundaryAudit {
  const root = path.resolve(repositoryRoot);
  const pluginsRoot = path.join(root, "plugins");
  const issues: PluginAuthoringBoundaryAudit["issues"] = [];
  if (!fs.existsSync(pluginsRoot)) return { root, issues };

  const packages = new Map<
    string,
    { pluginRoot: string; frontendRoot: string }
  >();
  for (const entry of fs.readdirSync(pluginsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const pluginRoot = path.join(pluginsRoot, entry.name);
    const frontendRoot = path.join(pluginRoot, "frontend");
    const packageJson = path.join(frontendRoot, "package.json");
    if (!fs.existsSync(packageJson)) continue;
    const manifest = JSON.parse(fs.readFileSync(packageJson, "utf8")) as Record<
      string,
      unknown
    >;
    if (typeof manifest.name === "string") {
      packages.set(manifest.name, { pluginRoot, frontendRoot });
    }
  }

  for (const [packageName, owner] of packages) {
    const packageJson = path.join(owner.frontendRoot, "package.json");
    const manifest = JSON.parse(fs.readFileSync(packageJson, "utf8")) as Record<
      string,
      unknown
    >;
    for (const dependency of internalDependencies(manifest)) {
      if (dependency !== packageName && packages.has(dependency)) {
        issues.push({
          code: "sibling_plugin_frontend_dependency",
          file: relative(root, packageJson),
          message: `${packageName} must not depend on sibling plugin frontend package ${dependency}. Target the public runtime capability with extensionTarget.*(...) instead.`,
        });
      }
    }

    const src = path.join(owner.frontendRoot, "src");
    for (const file of walkSourceFiles(src)) {
      const text = fs.readFileSync(file, "utf8");
      for (const reference of importReferences(text, file)) {
        const importedPackage = packageNameFromSpecifier(reference.specifier);
        if (
          importedPackage &&
          importedPackage !== packageName &&
          packages.has(importedPackage)
        ) {
          issues.push({
            code: "sibling_plugin_frontend_dependency",
            file: relative(root, file),
            message: `${packageName} imports sibling plugin frontend package ${reference.specifier}. Keep the plugin self-contained and target the public runtime capability instead.`,
          });
        }
      }
      if (/\b__pmTarget\s*:/.test(text)) {
        issues.push({
          code: "handwritten_extension_target_token",
          file: relative(root, file),
          message:
            "Plugin source contains a hand-authored __pmTarget token. Use extensionTarget.*(...) for provider-independent capability targeting or generated targets for intentional concrete coupling.",
        });
      }
    }
  }

  return {
    root,
    issues: issues.sort(
      (left, right) =>
        left.file.localeCompare(right.file) ||
        left.code.localeCompare(right.code) ||
        left.message.localeCompare(right.message),
    ),
  };
}

function walkSourceFiles(directory: string): string[] {
  const output: string[] = [];
  const visit = (current: string): void => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (
        entry.name === "generated" ||
        entry.name === "dist" ||
        entry.name === "node_modules"
      )
        continue;
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (
        entry.isFile() &&
        /\.(?:[cm]?[jt]sx?)$/.test(entry.name) &&
        !/\.d\.[cm]?ts$/.test(entry.name)
      )
        output.push(target);
    }
  };
  visit(directory);
  return output.sort();
}

function packageNameFromSpecifier(specifier: string): string | null {
  if (specifier.startsWith("@")) {
    const parts = specifier.split("/");
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
  }
  const [first] = specifier.split("/");
  return first && !first.startsWith(".") ? first : null;
}
