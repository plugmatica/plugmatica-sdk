import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type {
  CurrentExtensionContract,
  ExtensionDevtoolsArtifact,
} from "@plugmatica/core-sdk";
import { compilePluginSource, type PluginCompilerResult } from "./compiler";
import { RESERVED_I18N_NAMESPACES } from "@plugmatica/i18n/core";
import { assertValidBackendDescriptorFile } from "./backend-descriptor";
import { validateWorkflowNodeDefinitions } from "./workflow-nodes";
import {
  assertWorkflowLocalizationCatalog,
  projectBackendManifest,
  workflowLocalizationKeys,
} from "./backend-manifest.mjs";
import {
  createExtensionDevtoolsArtifact,
  writeExtensionDevtoolsArtifact,
} from "./devtools";
import {
  generatePluginDocumentation,
  type GeneratedPluginDocumentationArtifacts,
} from "./docs";
import {
  generatePluginI18n,
  materializeLocaleFragments,
  messagePlaceholders,
  scanPluginI18nSource,
} from "./i18n";
import {
  currentExtensionContractFromManifest,
  materializeGeneratedFrontendManifest,
} from "./manifest";
import {
  generateExtensionTargets,
  type GeneratedExtensionTargetArtifacts,
} from "./targets";
import {
  generatePluginContractGraphArtifacts,
  type GeneratedPluginContractGraphArtifacts,
} from "./graph";
import {
  PLUGIN_MANIFEST_VERSION,
  PLUGIN_PROTOCOL_VERSION,
  type PluginManifestLike,
  type ScanIssue,
} from "./types";

export {
  synthesizeWorkflowEventTriggers,
  workflowActionContractFingerprint,
  workflowEventContractFingerprint,
} from "./backend-manifest.mjs";

/** Options for compiling plugin source and materialising generated manifest/build artifacts. */
export type GeneratePluginManifestOptions = {
  /** Frontend source directory scanned by the semantic compiler. */
  sourceDir: string;
  /** Path to the source-owned `manifest.source.json`. */
  manifestPath: string;
  /** Generated runtime manifest path. Defaults to `manifest.json` beside the source manifest. */
  outputPath?: string;
  /** Promote compiler warnings to build failures. */
  failOnWarnings?: boolean;
  /** Optional compiled backend descriptor to validate before packaging. */
  backendDescriptorPath?: string;
  /** Precompiled source IR. Vite uses this so manifest generation and runtime transforms share one compile result. */
  compilerResult?: PluginCompilerResult;
  /** Typed extension-target generation settings. */
  targets?: {
    /** Emit generated target package artifacts. Defaults to true. */
    emit?: boolean;
    /** Output directory. Defaults to `frontend/generated/extensions` relative to the plugin root. */
    outputDir?: string;
  };
  /** Current Extension Contract artifact settings. */
  currentContract?: {
    /** Emit the reusable Current Extension Contract JSON artifact. Defaults to true. */
    emit?: boolean;
    /** Output path. Defaults to `frontend/generated/extension-contract.json` relative to the plugin root. */
    outputPath?: string;
  };
  /** Developer-tooling diagnostics settings. */
  devtools?: {
    /** Emit development-only compiler identity diagnostics. Defaults to false; Vite serve enables it. */
    emit?: boolean;
    /** Output path. Defaults to `frontend/generated/extension-devtools.json` relative to the plugin root. */
    outputPath?: string;
  };
  /** Generated extension-reference documentation settings. */
  docs?: {
    /** Emit generated extension developer docs. Defaults to true. */
    emit?: boolean;
    /** Output directory. Defaults to `frontend/generated/docs` relative to the plugin root. */
    outputDir?: string;
  };
  /** Extension-contract graph artifact settings. */
  graph?: {
    /** Emit optional contract visualisation artifacts. Defaults to false. */
    emit?: boolean;
    /** Output directory. Defaults to `frontend/generated/graph` relative to the plugin root. */
    outputDir?: string;
  };
  /** Localization scanning, validation and catalogue-generation settings. */
  i18n?: {
    /** Default plugin locale used for generated/validated messages. Defaults to `en-GB`. */
    defaultLocale?: string;
    /** Localization directory relative to the frontend root. */
    localesDir?: string;
    /** Generated localization catalogue output path. */
    catalogOutput?: string;
    /** Root containing shared localization catalogues. */
    sharedCatalogRoot?: string;
    /** Default locale used for shared localization catalogues. */
    sharedDefaultLocale?: string;
    /** Fail on raw user-visible strings. Defaults to true for plugins with a frontend contract and false for headless plugins. */
    failOnRawStrings?: boolean;
  };
};

/** Result returned after plugin manifest generation and optional build-artifact emission. */
export type GeneratePluginManifestResult<
  T extends PluginManifestLike = PluginManifestLike,
> = {
  /** Generated runtime manifest. */
  manifest: T;
  /** Absolute path of the generated runtime manifest. */
  outputPath: string;
  /** Compiler/build diagnostics collected during generation. */
  issues: ScanIssue[];
  /** Number of standard extension surfaces materialised into the generated manifest. */
  surfaceCount: number;
  /** Number of localization message references discovered by the build. */
  i18nMessageCount: number;
  /** Current Extension Contract derived from the generated manifest. */
  currentExtensionContract: CurrentExtensionContract;
  /** Written Current Extension Contract path when emission is enabled. */
  currentExtensionContractPath?: string;
  /** In-memory devtools diagnostics artifact when emission is enabled. */
  devtoolsArtifact?: ExtensionDevtoolsArtifact;
  /** Written devtools diagnostics path when emission is enabled. */
  devtoolsArtifactPath?: string;
  /** Semantic compiler result used to generate the manifest and runtime transforms. */
  compilerResult: PluginCompilerResult;
  /** Generated typed extension-target artifacts when enabled. */
  targetArtifacts?: GeneratedExtensionTargetArtifacts;
  /** Generated extension documentation artifacts when enabled. */
  documentationArtifacts?: GeneratedPluginDocumentationArtifacts;
  /** Generated extension graph artifacts when enabled. */
  graphArtifacts?: GeneratedPluginContractGraphArtifacts;
};

/**
 * Compiles plugin source and materialises the canonical runtime manifest plus selected generated artifacts.
 *
 * @param options - Source paths, validation policy and artifact-generation settings.
 * @returns The generated manifest, diagnostics, compiler result and any emitted artifact metadata.
 *
 * @example
 * ```ts
 * const result = generatePluginManifest({
 *   sourceDir: "./frontend/src",
 *   manifestPath: "./manifest.source.json",
 * });
 * console.log(result.outputPath);
 * ```
 */
export function generatePluginManifest<
  T extends PluginManifestLike = PluginManifestLike,
>({
  sourceDir,
  manifestPath,
  outputPath,
  failOnWarnings = false,
  backendDescriptorPath,
  compilerResult: providedCompilerResult,
  targets: targetOptions,
  currentContract: currentContractOptions,
  devtools: devtoolsOptions,
  docs: docsOptions,
  graph: graphOptions,
  i18n: i18nOptions,
}: GeneratePluginManifestOptions): GeneratePluginManifestResult<T> {
  const resolvedSourceDir = path.resolve(sourceDir);
  const resolvedManifestPath = path.resolve(manifestPath);
  const resolvedOutputPath = path.resolve(
    outputPath ?? path.join(path.dirname(manifestPath), "manifest.json"),
  );
  const pluginRoot = path.dirname(resolvedManifestPath);
  const frontendRoot = path.join(pluginRoot, "frontend");

  // Read source manifest before scanning i18n because plugin key and plugin
  // dependency versions are authoritative build inputs.
  const source = normalizeSourceManifestDefaults(
    JSON.parse(fs.readFileSync(resolvedManifestPath, "utf8")) as T &
      Record<string, unknown>,
  );

  assertCurrentManifest(source);
  const pluginKey = requiredString(source.key, "manifest.key");
  const pluginVersion = requiredString(source.version, "manifest.version");

  // `plugin-describe` is the authoritative backend descriptor gate. When the
  // descriptor is already available to plugin-build, validate it here too so
  // package/frontend build pipelines fail before publishing a broken package.
  const conventionalBackendDescriptor = path.join(
    pluginRoot,
    "backend",
    "descriptor.json",
  );
  const descriptorToValidate = backendDescriptorPath
    ? path.resolve(backendDescriptorPath)
    : fs.existsSync(conventionalBackendDescriptor)
      ? conventionalBackendDescriptor
      : undefined;
  let assembledBackendDescriptor: Record<string, unknown> | undefined;
  if (descriptorToValidate) {
    assertValidBackendDescriptorFile(descriptorToValidate);
    const backendDescriptor = JSON.parse(
      fs.readFileSync(descriptorToValidate, "utf8"),
    ) as Record<string, unknown>;
    assembledBackendDescriptor = backendDescriptor;
    Object.assign(source, projectBackendManifest(source, backendDescriptor));
  }
  const compilerResult =
    providedCompilerResult ??
    compilePluginSource(resolvedSourceDir, {
      pageRoutes: compilerPageRoutesFromManifest(source),
    });
  if (path.resolve(compilerResult.root) !== resolvedSourceDir) {
    throw new Error(
      `Provided compilerResult root '${compilerResult.root}' does not match sourceDir '${resolvedSourceDir}'.`,
    );
  }
  const allIssues: ScanIssue[] = [...compilerResult.issues];

  validateTypedContributionDependencies(source, compilerResult, allIssues);
  validateShellApplicationDependencies(
    source,
    pluginRoot,
    resolvedManifestPath,
    allIssues,
  );

  let manifest = materializeGeneratedFrontendManifest(
    source,
    compilerResult,
  ) as T & Record<string, unknown>;
  let i18nMessageCount = 0;

  const defaultLocale = i18nOptions?.defaultLocale ?? "en-GB";
  const localesDir = path.resolve(
    frontendRoot,
    i18nOptions?.localesDir ?? "i18n",
  );
  const defaultLocaleFile = path.join(localesDir, `${defaultLocale}.json`);

  // Large plugins may author flat locale fragments under frontend/i18n-src/<locale>/.
  // Materialise them into the unchanged runtime resource contract before scanning/validation.
  materializeLocaleFragments({ frontendRoot, localesDir });
  // The author-owned React node metadata must match the compiled Rust action
  // and owner-local translations before a manifest is emitted.
  allIssues.push(
    ...validateWorkflowNodeDefinitions({
      pluginKey,
      definitions: compilerResult.sdkDefinitions,
      backendDescriptor: assembledBackendDescriptor,
      ...(fs.existsSync(defaultLocaleFile)
        ? {
            localeMessages: JSON.parse(
              fs.readFileSync(defaultLocaleFile, "utf8"),
            ) as Record<string, unknown>,
          }
        : {}),
    }),
  );

  // Executable frontend facets are translation-safe by default. An explicit
  // false remains available for exceptional UI that is intentionally not
  // translated, while packages without a frontend facet retain warning behavior.
  const failOnRawStrings =
    i18nOptions?.failOnRawStrings ?? hasExecutableFrontend(source);

  // Scan even when the dictionary is missing, so raw user-facing text and
  // t(...) calls cannot silently avoid validation by omitting frontend/i18n.
  const i18nScan = scanPluginI18nSource(
    resolvedSourceDir,
    pluginKey,
    failOnRawStrings,
  );
  i18nMessageCount = i18nScan.messages.length;
  allIssues.push(...(i18nScan.issues as ScanIssue[]));

  const enforcedRawUiIssues = failOnRawStrings
    ? i18nScan.issues.filter(
        (issue) =>
          issue.code === "raw_ui_string" ||
          issue.code === "raw_ui_attribute" ||
          issue.code === "raw_ui_property",
      )
    : [];

  const hasI18nSource =
    i18nScan.messages.length > 0 ||
    enforcedRawUiIssues.length > 0 ||
    fs.existsSync(defaultLocaleFile) ||
    fs.existsSync(localesDir);

  if (hasI18nSource) {
    if (!fs.existsSync(defaultLocaleFile)) {
      const reason =
        enforcedRawUiIssues.length > 0
          ? "contains user-facing frontend text that must be translated"
          : "uses i18n";
      allIssues.push({
        severity: "error",
        code: "missing_default_i18n_catalog",
        message:
          `Plugin '${pluginKey}' ${reason} but is missing ` +
          `${path.relative(pluginRoot, defaultLocaleFile)}.`,
        file: path.relative(pluginRoot, resolvedManifestPath),
        line: 1,
        column: 1,
        suggestion:
          `Add ${path.relative(pluginRoot, defaultLocaleFile)} and replace user-facing raw strings ` +
          `with static t(\"...\") references.`,
      } as ScanIssue);
    } else {
      const requiredNamespaces = deriveI18nDependencies(
        source,
        i18nScan.messages
          .filter((message) => !message.local)
          .map((message) => message.namespace),
      );

      const generated = generatePluginI18n({
        pluginKey,
        sourceDir: resolvedSourceDir,
        frontendRoot,
        defaultLocale,
        localesDir: i18nOptions?.localesDir ?? "i18n",
        catalogOutput: i18nOptions?.catalogOutput ?? "i18n/catalog.json",
        sharedCatalogRoot:
          i18nOptions?.sharedCatalogRoot ?? resolveSharedCatalogRoot(),
        sharedDefaultLocale: i18nOptions?.sharedDefaultLocale,
        requiredNamespaces,
        failOnRawStrings,
        scanResult: i18nScan,
      });

      // generatePluginI18n reuses the scan above; only append validation issues
      // that were added after scanning to avoid duplicate raw-string diagnostics.
      allIssues.push(
        ...(generated.issues.filter(
          (issue) => !i18nScan.issues.includes(issue),
        ) as ScanIssue[]),
      );
      const workflowKeys = [
        ...new Set([
          ...workflowLocalizationKeys(manifest as Record<string, unknown>),
          ...compilerResult.sdkDefinitions.flatMap(
            (definition) => definition.workflowNode?.catalogKeys ?? [],
          ),
        ]),
      ];
      if (workflowKeys.length > 0) {
        const defaultMessages = JSON.parse(
          fs.readFileSync(defaultLocaleFile, "utf8"),
        ) as Record<string, string>;
        const descriptorSource = path.relative(
          frontendRoot,
          descriptorToValidate ?? resolvedManifestPath,
        );
        for (const key of workflowKeys) {
          const defaultMessage = defaultMessages[key];
          if (typeof defaultMessage !== "string" || defaultMessage.length === 0)
            continue;
          if (!generated.catalog.messages[key]) {
            generated.catalog.messages[key] = {
              defaultMessage,
              placeholders: messagePlaceholders(defaultMessage),
              sources: [{ file: descriptorSource, line: 1, column: 1 }],
            };
          }
        }
        generated.catalog.messages = Object.fromEntries(
          Object.entries(generated.catalog.messages).sort(([left], [right]) =>
            left.localeCompare(right),
          ),
        );
        const catalogOutput = path.resolve(
          frontendRoot,
          i18nOptions?.catalogOutput ?? "i18n/catalog.json",
        );
        fs.writeFileSync(
          catalogOutput,
          `${JSON.stringify(generated.catalog, null, 2)}\n`,
        );
        generated.manifest.catalogChecksum = `sha256:${crypto
          .createHash("sha256")
          .update(fs.readFileSync(catalogOutput))
          .digest("hex")}`;
      }
      manifest = {
        ...manifest,
        i18n: generated.manifest,
      };
    }
  } else {
    // Generated metadata must never survive after a plugin removes i18n.
    const { i18n: _obsoleteI18n, ...withoutI18n } = manifest as Record<
      string,
      unknown
    >;
    manifest = withoutI18n as typeof manifest;
  }

  if (fs.existsSync(defaultLocaleFile)) {
    const defaultMessages = JSON.parse(
      fs.readFileSync(defaultLocaleFile, "utf8"),
    ) as Record<string, unknown>;
    assertWorkflowLocalizationCatalog(
      manifest as Record<string, unknown>,
      defaultMessages,
    );
  }

  const fatal = allIssues.filter(
    (issue) =>
      issue.severity === "error" ||
      (failOnWarnings && issue.severity === "warning"),
  );

  if (fatal.length > 0) {
    throw new PluginManifestGenerationError(allIssues);
  }

  const currentExtensionContract =
    currentExtensionContractFromManifest(manifest);
  const currentExtensionContractPath =
    currentContractOptions?.emit === false
      ? undefined
      : writeCurrentExtensionContractArtifact(
          currentExtensionContract,
          path.resolve(
            pluginRoot,
            currentContractOptions?.outputPath ??
              "frontend/generated/extension-contract.json",
          ),
        );
  const resolvedDevtoolsArtifactPath = path.resolve(
    pluginRoot,
    devtoolsOptions?.outputPath ?? "frontend/generated/extension-devtools.json",
  );
  const devtoolsArtifact =
    devtoolsOptions?.emit === true
      ? createExtensionDevtoolsArtifact({
          pluginKey,
          pluginVersion,
          currentExtensionContract,
          compilerResult,
        })
      : undefined;
  const devtoolsArtifactPath = devtoolsArtifact
    ? writeExtensionDevtoolsArtifact(
        devtoolsArtifact,
        resolvedDevtoolsArtifactPath,
      )
    : undefined;

  // Source file/line metadata is development-only. A production/default build
  // also removes a stale artifact left behind by a previous Vite dev session.
  if (!devtoolsArtifact && fs.existsSync(resolvedDevtoolsArtifactPath)) {
    fs.rmSync(resolvedDevtoolsArtifactPath, { force: true });
  }

  const targetArtifacts =
    targetOptions?.emit === false
      ? undefined
      : generateExtensionTargets({
          pluginKey,
          pluginVersion,
          contract: currentExtensionContract,
          outputDir: path.resolve(
            pluginRoot,
            targetOptions?.outputDir ?? "frontend/generated/extensions",
          ),
          packageRoot: pluginRoot,
        });

  const documentationArtifacts =
    docsOptions?.emit === false
      ? undefined
      : generatePluginDocumentation({
          pluginKey,
          pluginVersion,
          contract: currentExtensionContract,
          compilerResult,
          outputDir: path.resolve(
            pluginRoot,
            docsOptions?.outputDir ?? "frontend/generated/docs",
          ),
        });

  const graphArtifacts =
    graphOptions?.emit === true
      ? generatePluginContractGraphArtifacts({
          manifest,
          compilerResult,
          outputDir: path.resolve(
            pluginRoot,
            graphOptions.outputDir ?? "frontend/generated/graph",
          ),
        })
      : undefined;

  fs.mkdirSync(path.dirname(resolvedOutputPath), { recursive: true });
  fs.writeFileSync(
    resolvedOutputPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  return {
    manifest: manifest as T,
    outputPath: resolvedOutputPath,
    issues: allIssues,
    surfaceCount: compilerResult.surfaces.length,
    i18nMessageCount,
    currentExtensionContract,
    ...(currentExtensionContractPath ? { currentExtensionContractPath } : {}),
    ...(devtoolsArtifact ? { devtoolsArtifact } : {}),
    ...(devtoolsArtifactPath ? { devtoolsArtifactPath } : {}),
    compilerResult,
    ...(targetArtifacts ? { targetArtifacts } : {}),
    ...(documentationArtifacts ? { documentationArtifacts } : {}),
    ...(graphArtifacts ? { graphArtifacts } : {}),
  };
}

function writeCurrentExtensionContractArtifact(
  contract: CurrentExtensionContract,
  outputPath: string,
): string {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(contract, null, 2)}\n`);
  return outputPath;
}

/**
 * Error containing semantic compiler issues that prevent manifest generation.
 */
export class PluginManifestGenerationError extends Error {
  /**
   * Validation or audit issues.
   */
  readonly issues: readonly ScanIssue[];

  constructor(issues: readonly ScanIssue[]) {
    super(formatScanIssues(issues));
    this.name = "PluginManifestGenerationError";
    this.issues = issues;
  }
}

/**
 * Format semantic compiler scan issues for CLI/build diagnostics.
 *
 * @param issues - Issues.
 * @returns Formatted scan diagnostics.
 */
export function formatScanIssues(issues: readonly ScanIssue[]): string {
  return issues
    .map((issue) => {
      const location = [issue.file, issue.line, issue.column]
        .filter((value) => value !== undefined)
        .join(":");
      const lines = [
        `${issue.severity.toUpperCase()}${location ? ` ${location}` : ""}: ${issue.message}`,
      ];
      if (issue.snippet) lines.push(`  > ${issue.snippet}`);
      if (issue.suggestion) lines.push(`  Fix: ${issue.suggestion}`);
      lines.push(`  Diagnostic: ${issue.code}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

function hasExecutableFrontend(manifest: Record<string, unknown>): boolean {
  const frontend = manifest.frontend;
  if (!frontend || typeof frontend !== "object") return false;

  // Presence of the frontend contract means this package can execute browser
  // code. Do not require a particular federation field here: source manifests
  // may evolve, while frontend ownership remains the durable policy boundary.
  return true;
}

function deriveI18nDependencies(
  manifest: Record<string, unknown>,
  referencedNamespaces: string[],
): Array<{ namespace: string; version: string }> {
  const reserved = new Set<string>(RESERVED_I18N_NAMESPACES);
  const wanted = Array.from(
    new Set(
      referencedNamespaces.filter((namespace) => !reserved.has(namespace)),
    ),
  ).sort();

  const dependencies = readPluginDependencies(manifest);

  return wanted.flatMap((namespace) => {
    const dependency = dependencies.find((item) => item.key === namespace);
    return dependency ? [{ namespace, version: dependency.version }] : [];
  });
}

function readPluginDependencies(
  manifest: Record<string, unknown>,
): Array<{ key: string; version: string }> {
  const dependencies = manifest.dependencies;
  if (!dependencies || typeof dependencies !== "object") return [];
  const plugins = (dependencies as Record<string, unknown>).plugins;
  if (!Array.isArray(plugins)) return [];

  return plugins.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const record = value as Record<string, unknown>;
    if (typeof record.key !== "string" || typeof record.version !== "string") {
      return [];
    }
    return [{ key: record.key, version: record.version }];
  });
}

type LocalShellAppOwner = {
  pluginKey: string;
  version?: string;
};

/**
 * Direct cross-plugin shell composition retains the concrete dependency rule:
 * `appKey` means the author intentionally couples to the plugin that owns that
 * application. Provider-independent `appTarget` is different: it targets only
 * the stable public application identity and is resolved from the installed
 * shell graph, so it must not require a concrete plugin dependency.
 *
 * Application keys are runtime contracts, so a standalone plugin package may
 * not always have the owner's manifest available locally. The ecosystem graph
 * validates required/optional `appTarget` selectors once all participating
 * manifests are available.
 */
function validateShellApplicationDependencies(
  manifest: Record<string, unknown>,
  pluginRoot: string,
  manifestPath: string,
  issues: ScanIssue[],
): void {
  const shell = manifest.shell;
  if (!shell || typeof shell !== "object" || Array.isArray(shell)) return;

  const shellRecord = shell as Record<string, unknown>;
  const ownedApps = new Set(
    readShellApps(shellRecord.apps).map((app) => app.key),
  );
  const externalTargets = new Map<
    string,
    { pages: string[]; navigation: string[] }
  >();

  const pages = Array.isArray(shellRecord.pages) ? shellRecord.pages : [];
  for (const value of pages) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const page = value as Record<string, unknown>;
    const appKey = optionalTrimmedString(page.appKey);
    const appTarget = readShellCapabilityAppTarget(page.appTarget);
    if (appKey && appTarget) {
      issues.push({
        severity: "error",
        code: "ambiguous_shell_app_target",
        message: `Shell page '${optionalTrimmedString(page.key) || "<unnamed page>"}' cannot declare both appKey and appTarget.`,
        file:
          path.relative(pluginRoot, manifestPath) ||
          path.basename(manifestPath),
        line: 1,
        column: 1,
        suggestion:
          "Use appKey for intentional concrete plugin coupling or appTarget for provider-independent shell ownership.",
      });
      continue;
    }
    if (appTarget) continue;
    if (!appKey || ownedApps.has(appKey)) continue;
    const target = getShellTarget(externalTargets, appKey);
    target.pages.push(optionalTrimmedString(page.key) || "<unnamed page>");
  }

  validateNavigationAppTargetConflicts(
    shellRecord.navigation,
    issues,
    path.relative(pluginRoot, manifestPath) || path.basename(manifestPath),
  );
  collectExternalNavigationTargets(
    shellRecord.navigation,
    ownedApps,
    externalTargets,
  );

  if (externalTargets.size === 0) return;

  const dependencies = readPluginDependencies(manifest);
  const dependencyKeys = new Set(
    dependencies.map((dependency) => dependency.key),
  );
  const localOwners = discoverLocalShellAppOwners(pluginRoot);
  const issueFile =
    path.relative(pluginRoot, manifestPath) || path.basename(manifestPath);

  for (const [appKey, target] of externalTargets) {
    const owners = localOwners.get(appKey) ?? [];
    const uniqueOwners = Array.from(
      new Map(
        owners.map((owner) => [owner.pluginKey, owner] as const),
      ).values(),
    );

    if (uniqueOwners.length > 0) {
      if (uniqueOwners.some((owner) => dependencyKeys.has(owner.pluginKey))) {
        continue;
      }

      const contributions = describeShellContributions(target);
      const ownerDescription =
        uniqueOwners.length === 1
          ? `owned by '${uniqueOwners[0]!.pluginKey}'`
          : `declared by local plugins ${uniqueOwners
              .map((owner) => `'${owner.pluginKey}'`)
              .join(", ")}`;
      const suggestedOwners = uniqueOwners
        .map(
          (owner) =>
            `'${owner.pluginKey}'${owner.version ? ` (${owner.version})` : ""}`,
        )
        .join(" or ");
      issues.push({
        severity: "error",
        code: "missing_shell_app_dependency",
        message:
          `Plugin '${String(manifest.key)}' contributes ${contributions} to application '${appKey}' ` +
          `${ownerDescription}, but manifest.dependencies.plugins does not declare a matching owner plugin.`,
        file: issueFile,
        line: 1,
        column: 1,
        suggestion:
          `Add ${suggestedOwners} to manifest.dependencies.plugins. ` +
          "Cross-plugin shell pages/navigation require an explicit dependency on the application owner.",
      });
      continue;
    }

    if (dependencies.length === 0) {
      const contributions = describeShellContributions(target);
      issues.push({
        severity: "error",
        code: "missing_shell_app_dependency",
        message:
          `Plugin '${String(manifest.key)}' contributes ${contributions} to external application '${appKey}', ` +
          "but manifest.dependencies.plugins is empty. Cross-plugin shell contributions must declare the application owner as a plugin dependency.",
        file: issueFile,
        line: 1,
        column: 1,
        suggestion: `Add the plugin that owns application '${appKey}' to manifest.dependencies.plugins.`,
      });
    }
  }
}

function readShellApps(value: unknown): Array<{ key: string }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const key = optionalTrimmedString((entry as Record<string, unknown>).key);
    return key ? [{ key }] : [];
  });
}

function validateNavigationAppTargetConflicts(
  value: unknown,
  issues: ScanIssue[],
  file: string,
): void {
  if (!Array.isArray(value)) return;
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const appKey = optionalTrimmedString(item.appKey);
    const appTarget = readShellCapabilityAppTarget(item.appTarget);
    if (appKey && appTarget) {
      issues.push({
        severity: "error",
        code: "ambiguous_shell_app_target",
        message: `Shell navigation '${optionalTrimmedString(item.key) || "<unnamed navigation>"}' cannot declare both appKey and appTarget.`,
        file,
        line: 1,
        column: 1,
        suggestion:
          "Use appKey for intentional concrete plugin coupling or appTarget for provider-independent shell ownership.",
      });
    }
    validateNavigationAppTargetConflicts(item.children, issues, file);
  }
}

function collectExternalNavigationTargets(
  value: unknown,
  ownedApps: ReadonlySet<string>,
  targets: Map<string, { pages: string[]; navigation: string[] }>,
): void {
  if (!Array.isArray(value)) return;
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const appKey = optionalTrimmedString(item.appKey);
    const appTarget = readShellCapabilityAppTarget(item.appTarget);
    if (!appTarget && appKey && !ownedApps.has(appKey)) {
      getShellTarget(targets, appKey).navigation.push(
        optionalTrimmedString(item.key) || "<unnamed navigation>",
      );
    }
    collectExternalNavigationTargets(item.children, ownedApps, targets);
  }
}

function readShellCapabilityAppTarget(
  value: unknown,
): { key: string; required: boolean } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const key = optionalTrimmedString(record.key);
  if (!key) return null;
  return { key, required: record.required !== false };
}

function getShellTarget(
  targets: Map<string, { pages: string[]; navigation: string[] }>,
  appKey: string,
): { pages: string[]; navigation: string[] } {
  const existing = targets.get(appKey);
  if (existing) return existing;
  const created = { pages: [], navigation: [] };
  targets.set(appKey, created);
  return created;
}

function describeShellContributions(target: {
  pages: string[];
  navigation: string[];
}): string {
  const parts: string[] = [];
  if (target.pages.length > 0) {
    parts.push(
      `shell page${target.pages.length === 1 ? "" : "s"} ${target.pages
        .map((key) => `'${key}'`)
        .join(", ")}`,
    );
  }
  if (target.navigation.length > 0) {
    parts.push(
      `shell navigation ${target.navigation.map((key) => `'${key}'`).join(", ")}`,
    );
  }
  return parts.join(" and ") || "shell contributions";
}

function discoverLocalShellAppOwners(
  pluginRoot: string,
): Map<string, LocalShellAppOwner[]> {
  const owners = new Map<string, LocalShellAppOwner[]>();
  const parent = path.dirname(pluginRoot);
  if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory())
    return owners;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(parent, { withFileTypes: true });
  } catch {
    return owners;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidateRoot = path.join(parent, entry.name);
    if (path.resolve(candidateRoot) === path.resolve(pluginRoot)) continue;

    const candidateManifest = [
      path.join(candidateRoot, "manifest.source.json"),
      path.join(candidateRoot, "manifest.json"),
    ].find((candidate) => fs.existsSync(candidate));
    if (!candidateManifest) continue;

    let candidate: Record<string, unknown>;
    try {
      candidate = JSON.parse(
        fs.readFileSync(candidateManifest, "utf8"),
      ) as Record<string, unknown>;
    } catch {
      continue;
    }

    const pluginKey = optionalTrimmedString(candidate.key);
    if (!pluginKey) continue;
    const version = optionalTrimmedString(candidate.version) || undefined;
    const candidateShell = candidate.shell;
    if (
      !candidateShell ||
      typeof candidateShell !== "object" ||
      Array.isArray(candidateShell)
    ) {
      continue;
    }

    for (const app of readShellApps(
      (candidateShell as Record<string, unknown>).apps,
    )) {
      const list = owners.get(app.key) ?? [];
      list.push({ pluginKey, version });
      owners.set(app.key, list);
    }
  }

  return owners;
}

function optionalTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function validateTypedContributionDependencies(
  manifest: Record<string, unknown>,
  compilerResult: PluginCompilerResult,
  issues: ScanIssue[],
): void {
  const dependencies = readPluginDependencies(manifest);
  const dependencyByKey = new Map(
    dependencies.map((dependency) => [dependency.key, dependency] as const),
  );
  const frontend = manifest.frontend;
  const exposes = new Set<string>(
    frontend &&
      typeof frontend === "object" &&
      Array.isArray((frontend as Record<string, unknown>).exposes)
      ? ((frontend as Record<string, unknown>).exposes as unknown[]).filter(
          (value): value is string => typeof value === "string",
        )
      : [],
  );

  for (const definition of compilerResult.sdkDefinitions) {
    if (!definition.contribution) continue;
    // defineWorkflowNode declares host capability targets through the
    // compiler, not through an authored direct provider dependency.
    if (definition.target && definition.target.resolution !== "capability") {
      const dependency = dependencyByKey.get(definition.target.plugin);
      if (!dependency) {
        issues.push({
          severity: "error",
          code: "missing_typed_target_dependency",
          message: `${definition.helper}() targets '${definition.target.plugin}@${definition.target.pluginVersion}', but manifest.dependencies.plugins has no matching plugin dependency. Direct generated targets complement the existing plugin dependency model; use extensionTarget.*() for provider-independent capability targeting.`,
          file: definition.source.file,
          line: definition.source.range?.line ?? 1,
          column: definition.source.range?.column ?? 1,
        });
      } else if (
        dependencyRangeAcceptsExactVersion(
          dependency.version,
          definition.target.pluginVersion,
        ) === false
      ) {
        issues.push({
          severity: "error",
          code: "typed_target_dependency_version_mismatch",
          message: `${definition.helper}() uses a target generated by '${definition.target.plugin}@${definition.target.pluginVersion}', but manifest.dependencies.plugins declares '${dependency.version}'. Update the dependency package/target definitions or the declared dependency range so they describe the same plugin version.`,
          file: definition.source.file,
          line: definition.source.range?.line ?? 1,
          column: definition.source.range?.column ?? 1,
        });
      }
    }

    if (!exposes.has(definition.contribution.module)) {
      issues.push({
        severity: "error",
        code: "typed_extension_module_not_exposed",
        message:
          `${definition.helper}() uses module '${definition.contribution.module}', but manifest.frontend.exposes does not declare it. ` +
          "The generated backend manifest can only reference explicit Module Federation exposes.",
        file: definition.source.file,
        line: definition.source.range?.line ?? 1,
        column: definition.source.range?.column ?? 1,
      });
    }
  }
}

/**
 * Validate only range forms Plugmatica can interpret without introducing a
 * second dependency resolver. Unknown/package-manager-specific range syntax is
 * left to the existing dependency system. A `false` result therefore means
 * "definitely incompatible", while `null` means "not interpreted here".
 */
function dependencyRangeAcceptsExactVersion(
  range: string,
  exactVersion: string,
): boolean | null {
  const normalizedRange = range.trim();
  const exact = parseSemver(exactVersion);
  if (!exact) return null;
  if (normalizedRange === "*" || normalizedRange === "latest") return true;

  const direct = parseSemver(normalizedRange);
  if (direct) return compareSemver(exact, direct) === 0;

  const operator = normalizedRange[0];
  if (operator !== "^" && operator !== "~") return null;
  const base = parseSemver(normalizedRange.slice(1));
  if (!base || compareSemver(exact, base) < 0) return base ? false : null;

  if (operator === "~") {
    return exact.major === base.major && exact.minor === base.minor;
  }

  if (base.major > 0) return exact.major === base.major;
  if (base.minor > 0) {
    return exact.major === 0 && exact.minor === base.minor;
  }
  return exact.major === 0 && exact.minor === 0 && exact.patch === base.patch;
}

type ParsedSemver = { major: number; minor: number; patch: number };

function parseSemver(value: string): ParsedSemver | null {
  // Pre-release/build metadata and package-manager-specific syntax are left to
  // the real dependency resolver rather than approximated here.
  const match = /^(?:v)?(\d+)\.(\d+)\.(\d+)$/.exec(value.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function compareSemver(left: ParsedSemver, right: ParsedSemver): number {
  return (
    left.major - right.major ||
    left.minor - right.minor ||
    left.patch - right.patch
  );
}

function normalizeSourceManifestDefaults<T extends PluginManifestLike>(
  manifest: T & Record<string, unknown>,
): T & Record<string, unknown> {
  if (manifest.kind !== undefined) {
    throw new Error(
      "manifest.source.json must omit kind; a Plugmatica plugin is one package and frontend/backend/localization are optional facets.",
    );
  }
  if (manifest.manifestVersion !== undefined) {
    throw new Error(
      `manifest.source.json must omit manifestVersion; @plugmatica/plugin-build owns the canonical v${PLUGIN_MANIFEST_VERSION} value.`,
    );
  }
  if (manifest.protocolVersion !== undefined) {
    throw new Error(
      `manifest.source.json must omit protocolVersion; @plugmatica/plugin-build owns the canonical v${PLUGIN_PROTOCOL_VERSION} value.`,
    );
  }

  const frontend = manifest.frontend;
  return {
    ...manifest,
    manifestVersion: PLUGIN_MANIFEST_VERSION,
    protocolVersion: PLUGIN_PROTOCOL_VERSION,
    ...(frontend && typeof frontend === "object"
      ? {
          frontend: {
            ...frontend,
            styles: Array.isArray(frontend.styles) ? frontend.styles : [],
          },
        }
      : {}),
  } as T & Record<string, unknown>;
}

function assertCurrentManifest(manifest: Record<string, unknown>): void {
  if (manifest.manifestVersion !== PLUGIN_MANIFEST_VERSION) {
    throw new Error(
      `manifest.manifestVersion must be ${PLUGIN_MANIFEST_VERSION}; received ${String(manifest.manifestVersion)}.`,
    );
  }

  if (manifest.protocolVersion !== PLUGIN_PROTOCOL_VERSION) {
    throw new Error(
      `manifest.protocolVersion must be '${PLUGIN_PROTOCOL_VERSION}'; received ${String(manifest.protocolVersion)}.`,
    );
  }
}

/**
 * Extract compiler-owned page routes from a source manifest without accepting authored generated routes.
 *
 * @param source - Source.
 * @returns Compiler-owned page routes discovered in the manifest.
 */
export function compilerPageRoutesFromManifest(
  source: Record<string, unknown>,
): Array<{ key: string; module: string }> {
  const shell = source.shell;
  if (!shell || typeof shell !== "object" || Array.isArray(shell)) return [];
  const pages = (shell as Record<string, unknown>).pages;
  if (!Array.isArray(pages)) return [];
  return pages.flatMap((page) => {
    if (!page || typeof page !== "object" || Array.isArray(page)) return [];
    const record = page as Record<string, unknown>;
    const key = typeof record.key === "string" ? record.key.trim() : "";
    const module =
      typeof record.module === "string" ? record.module.trim() : "";
    return key && module ? [{ key, module }] : [];
  });
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

function resolveSharedCatalogRoot(): string {
  const require = createRequire(import.meta.url);
  const common = require.resolve("@plugmatica/i18n/catalogs/common/en-GB.json");
  return path.resolve(path.dirname(common), "..");
}
