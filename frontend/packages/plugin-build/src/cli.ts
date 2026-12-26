#!/usr/bin/env node
import { createPluginScaffold, listPluginTemplates } from "./scaffold";
import fs from "node:fs";
import path from "node:path";

import {
  parsePluginBuildCliCommand,
  renderPluginBuildCliCommandHelp,
  renderPluginBuildCliRootHelp,
  resolvePluginBuildCliCommand,
} from "./cli/runtime";

import {
  ExplicitContractBaselineProvider,
  GitTagContractBaselineProvider,
  InstalledPluginContractBaselineProvider,
  RegistryContractBaselineProvider,
  RepositoryContractBaselineProvider,
  checkContractCompatibility,
  enforceStrictCompatibility,
  formatCompatibilityReport,
  initRepositoryContractBaseline,
  updateRepositoryContractBaseline,
  type ContractBaselineProvider,
} from "./compatibility";
import {
  formatPackageBoundaryAudit,
  auditFrontendPackageBoundaries,
} from "./boundaries";
import {
  compilerPageRoutesFromManifest,
  formatScanIssues,
  generatePluginManifest,
  PluginManifestGenerationError,
} from "./generate";
import {
  formatExtensionInventory,
  formatPluginInspection,
  inspectPlugin,
  formatWorkflowNodePackageInspection,
  inspectWorkflowNodePackage,
} from "./inspection";
import {
  auditPluginI18n,
  fixPluginI18n,
  formatI18nFixResult,
  formatPluginI18nAudit,
} from "./i18n";
import {
  fixRedundantExtensionOverrides,
  formatExtensionFixResult,
} from "./compiler";
import { renderPluginContractGraphMermaid } from "./graph";
import {
  buildReleaseCompatibilityHistory,
  loadReleaseContractSnapshots,
  writeReleaseCompatibilityHistory,
} from "./history";
import {
  formatProtocolParityReport,
  verifyFrontendProtocolAgainstRust,
} from "./protocol";
import {
  auditBuiltDeclarationDependencies,
  auditPackageReleaseContract,
  formatPackageReleaseAudit,
} from "./release";
import {
  buildPluginBackend,
  describePluginBackend,
  installPluginPackage,
  packagePlugin,
} from "./lifecycle";
import {
  installIntoPluginDevTarget,
  logsPluginDevTarget,
  resetPluginDevTarget,
  startPluginDevTarget,
  statusPluginDevTarget,
  stopPluginDevTarget,
} from "./dev-target";

await main();

async function main(): Promise<void> {
  try {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && argv[0] === "--help") {
      console.log(renderPluginBuildCliRootHelp());
      return;
    }

    const resolved = resolvePluginBuildCliCommand(argv);
    const parsed = parsePluginBuildCliCommand(resolved.spec, resolved.rest);
    if (booleanArg(parsed.options, "help")) {
      console.log(renderPluginBuildCliCommandHelp(resolved.spec));
      return;
    }

    switch (resolved.spec.id) {
      case "templates": {
        const templates = await listPluginTemplates();
        if (booleanArg(parsed.options, "json")) {
          console.log(JSON.stringify({ schemaVersion: 1, templates }, null, 2));
        } else {
          console.log(formatTemplateCatalogue(templates));
        }
        return;
      }
      case "create": {
        const directory = parsed.positionals[0]!;
        const result = await createPluginScaffold({
          directory,
          template: parsed.options.template,
          pluginKey: parsed.options["plugin-key"],
          name: parsed.options.name,
          description: parsed.options.description,
          author: parsed.options.author,
          moduleName: parsed.options["module-name"],
          targetSurface: parsed.options["target-surface"],
          targetKey: parsed.options["target-key"],
          targetPoint: parsed.options["target-point"],
          targetContractId: parsed.options["target-contract-id"],
          targetContractVersion: parsed.options["target-contract-version"],
          providerKey: parsed.options["provider-key"],
          providerContractId: parsed.options["provider-contract-id"],
          providerContractVersion: parsed.options["provider-contract-version"],
          eventKey: parsed.options["event-key"],
          eventContractId: parsed.options["event-contract-id"],
          eventContractVersion: parsed.options["event-contract-version"],
          force: booleanArg(parsed.options, "force"),
        });
        console.log(`Created ${result.template} starter at ${result.root}.`);
        return;
      }
      case "backend-build": {
        const result = buildPluginBackend({
          root: parsed.options.root,
          manifest: parsed.options.manifest,
          cargoManifest: parsed.options["cargo-manifest"],
          target: parsed.options.target,
          profile: parsed.options.profile as "release" | "debug" | undefined,
          descriptorOut: parsed.options["descriptor-out"],
          previousDescriptor: parsed.options["previous-descriptor"],
          describeBin: parsed.options["describe-bin"],
        });
        console.log(`Built backend WASM: ${result.wasm}`);
        console.log(`Generated backend descriptor: ${result.descriptor}`);
        return;
      }
      case "backend-describe": {
        const result = describePluginBackend({
          root: parsed.options.root,
          manifest: parsed.options.manifest,
          wasm: parsed.options.wasm,
          descriptorOut: parsed.options["descriptor-out"],
          previousDescriptor: parsed.options["previous-descriptor"],
          describeBin: parsed.options["describe-bin"],
        });
        console.log(`Generated backend descriptor: ${result.descriptor}`);
        return;
      }
      case "package": {
        const result = packagePlugin({
          root: parsed.options.root,
          manifest: parsed.options.manifest,
          generatedManifest: parsed.options["generated-manifest"],
          frontendDist: parsed.options["frontend-dist"],
          backendDescriptor: parsed.options["backend-descriptor"],
          out: parsed.options.out,
        });
        console.log(
          `Packaged ${result.pluginKey}@${result.version}: ${result.packageRoot}`,
        );
        return;
      }
      case "install": {
        const result = installPluginPackage({
          packageRoot: parsed.options.package,
          bundleRoot: parsed.options["bundle-root"],
        });
        console.log(
          `Installed ${result.pluginKey}@${result.version}: ${result.installRoot}`,
        );
        return;
      }
      case "dev-up": {
        const endpoints = await startPluginDevTarget({
          project: parsed.options.project,
        });
        console.log(`Plugmatica development target is ready.`);
        console.log(`Runtime Shell: ${endpoints.shell}`);
        console.log(`Runtime API: ${endpoints.runtimeApi}`);
        console.log(`Keycloak: ${endpoints.keycloak}`);
        return;
      }
      case "dev-status": {
        statusPluginDevTarget({ project: parsed.options.project });
        return;
      }
      case "dev-install": {
        const result = await installIntoPluginDevTarget({
          project: parsed.options.project,
          packageRoot: parsed.options.package,
          runtimeUrl: parsed.options["runtime-url"],
          keycloakUrl: parsed.options["keycloak-url"],
          username: parsed.options.username,
          password: parsed.options.password,
        });
        console.log(
          `Installed and reconciled ${result.pluginKey}@${result.version} in the local development target.`,
        );
        return;
      }
      case "dev-logs": {
        logsPluginDevTarget({
          project: parsed.options.project,
          service: parsed.options.service,
          follow: booleanArg(parsed.options, "follow"),
        });
        return;
      }
      case "dev-stop": {
        stopPluginDevTarget({ project: parsed.options.project });
        return;
      }
      case "dev-reset": {
        resetPluginDevTarget({ project: parsed.options.project });
        return;
      }
      case "contract-init":
      case "contract-check":
      case "contract-diff":
      case "contract-update":
        await runContractCommand(
          resolved.spec.id.slice("contract-".length),
          parsed.options,
        );
        return;
      case "contract-history":
        runContractHistoryCommand(parsed.options);
        return;
      case "workflow-inspect": {
        const report = inspectWorkflowNodePackage({
          packageRoot: path.resolve(parsed.options.package ?? "dist/plugin"),
          registryJson: parsed.options["registry-json"],
          requireUi: booleanArg(parsed.options, "require-ui"),
        });
        console.log(formatWorkflowNodePackageInspection(report));
        if (parsed.options["json-out"])
          writeJson(path.resolve(parsed.options["json-out"]), report);
        if (
          report.packageStatus === "invalid" ||
          report.registryStatus === "mismatch"
        )
          process.exitCode = 1;
        return;
      }
      case "inspect":
        runInspectCommand(parsed.options, false);
        return;
      case "extensions":
        runInspectCommand(parsed.options, true);
        return;
      case "extensions-fix":
        runExtensionFixCommand(parsed.options);
        return;
      case "protocol-verify":
        runProtocolCommand(parsed.options);
        return;
      case "boundaries-check":
        runBoundariesCommand(parsed.options);
        return;
      case "i18n-doctor":
        runI18nDoctorCommand(parsed.options);
        return;
      case "i18n-fix":
        runI18nCommand(parsed.options);
        return;
      case "release-check":
        runReleaseCommand(parsed.options);
        return;
      case "build":
        runManifestGeneration(parsed.options);
        return;
      default:
        throw new Error(`Unsupported CLI command '${resolved.spec.id}'.`);
    }
  } catch (error) {
    if (error instanceof PluginManifestGenerationError) {
      console.error(formatScanIssues(error.issues));
    } else {
      console.error(error instanceof Error ? error.message : String(error));
    }
    process.exitCode = 1;
  }
}

function pluginSourcePaths(args: Record<string, string>) {
  const manifestPath = path.resolve(args.manifest ?? "manifest.source.json");
  return {
    manifestPath,
    sourceDir: path.resolve(
      args.src ?? path.join(path.dirname(manifestPath), "frontend", "src"),
    ),
  };
}

function pluginLocaleOptions(args: Record<string, string>) {
  return {
    defaultLocale: args["default-locale"] ?? "en-GB",
    ...(args["locales-dir"] ? { localesDir: args["locales-dir"] } : {}),
  };
}

function pluginI18nOptions(
  args: Record<string, string>,
  { manifestPath, sourceDir }: ReturnType<typeof pluginSourcePaths>,
) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<
    string,
    unknown
  >;
  const pluginKey = typeof manifest.key === "string" ? manifest.key.trim() : "";
  if (!pluginKey)
    throw new Error(`Manifest '${manifestPath}' is missing a non-empty key.`);
  return {
    pluginKey,
    sourceDir,
    frontendRoot: path.join(path.dirname(manifestPath), "frontend"),
    ...pluginLocaleOptions(args),
  };
}

function runInspectCommand(
  args: Record<string, string>,
  extensionsOnly: boolean,
): void {
  const inspection = inspectPlugin({
    sourceDir: path.resolve(required(args, "src")),
    manifestPath: path.resolve(required(args, "manifest")),
  });
  const text = extensionsOnly
    ? formatExtensionInventory(inspection)
    : formatPluginInspection(inspection);
  console.log(text);

  if (args["json-out"]) writeJson(path.resolve(args["json-out"]), inspection);
  if (args["graph-json-out"])
    writeJson(path.resolve(args["graph-json-out"]), inspection.graph);
  if (args["graph-mermaid-out"]) {
    writeText(
      path.resolve(args["graph-mermaid-out"]),
      renderPluginContractGraphMermaid(inspection.graph),
    );
  }
  if (
    inspection.graphValidation.issues.some(
      (issue) => issue.severity === "error",
    )
  ) {
    process.exitCode = 1;
  }
}

function runProtocolCommand(args: Record<string, string>): void {
  const report = verifyFrontendProtocolAgainstRust(
    path.resolve(required(args, "backend-root")),
  );
  console.log(formatProtocolParityReport(report));
  if (args["json-out"]) writeJson(path.resolve(args["json-out"]), report);
  if (report.issues.length > 0) process.exitCode = 1;
}

function runBoundariesCommand(args: Record<string, string>): void {
  const root = path.resolve(args.root ?? process.cwd());
  const audit = auditFrontendPackageBoundaries(root);
  console.log(formatPackageBoundaryAudit(audit));
  if (audit.issues.length > 0) process.exitCode = 1;
}

function runReleaseCommand(args: Record<string, string>): void {
  const root = path.resolve(args.root ?? process.cwd());
  const audit = auditPackageReleaseContract(root);
  const declarationIssues = auditBuiltDeclarationDependencies(root);
  if (declarationIssues.length > 0) audit.issues.push(...declarationIssues);
  console.log(formatPackageReleaseAudit(audit));
  if (audit.issues.length > 0) process.exitCode = 1;
}

function runExtensionFixCommand(args: Record<string, string>): void {
  const { manifestPath, sourceDir } = pluginSourcePaths(args);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<
    string,
    unknown
  >;
  const result = fixRedundantExtensionOverrides({
    sourceDir,
    pageRoutes: compilerPageRoutesFromManifest(manifest),
    dryRun: booleanArg(args, "dry-run"),
  });
  console.log(formatExtensionFixResult(result));
}

function runI18nDoctorCommand(args: Record<string, string>): void {
  const { manifestPath, sourceDir } = pluginSourcePaths(args);

  const result = auditPluginI18n({
    ...pluginI18nOptions(args, { manifestPath, sourceDir }),
  });

  if (args["json-out"]) {
    const output = path.resolve(args["json-out"]);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
  }
  console.log(formatPluginI18nAudit(result));

  if (booleanArg(args, "strict")) {
    const hasFindings =
      result.stats.unusedKeys > 0 ||
      result.stats.exactDuplicateGroups > 0 ||
      result.stats.variantGroups > 0 ||
      result.stats.sharedCandidates > 0 ||
      result.scanIssues.some((issue) => issue.severity === "error");
    if (hasFindings) process.exitCode = 1;
  }
}

function runI18nCommand(args: Record<string, string>): void {
  const { manifestPath, sourceDir } = pluginSourcePaths(args);

  const result = fixPluginI18n({
    ...pluginI18nOptions(args, { manifestPath, sourceDir }),
    dryRun: booleanArg(args, "dry-run"),
  });

  console.log(formatI18nFixResult(result, booleanArg(args, "dry-run")));
  if (result.conflicts.length > 0 || result.skipped.length > 0)
    process.exitCode = 1;
}

function runManifestGeneration(args: Record<string, string>): void {
  const { manifestPath, sourceDir } = pluginSourcePaths(args);
  const outputPath = path.resolve(
    args.out ?? path.join(path.dirname(manifestPath), "manifest.json"),
  );

  if (booleanArg(args, "fix-i18n")) {
    const fixResult = fixPluginI18n(
      pluginI18nOptions(args, { manifestPath, sourceDir }),
    );
    console.log(formatI18nFixResult(fixResult));
    if (fixResult.conflicts.length > 0 || fixResult.skipped.length > 0) {
      throw new Error(
        "Cannot build until unresolved i18n strings and key conflicts are resolved.",
      );
    }
  }

  const result = generatePluginManifest({
    sourceDir,
    manifestPath,
    outputPath,
    failOnWarnings: booleanArg(args, "fail-on-warnings"),
    backendDescriptorPath: args["backend-descriptor"],
    targets: {
      emit: !booleanArg(args, "no-targets"),
      ...(args["targets-out"] ? { outputDir: args["targets-out"] } : {}),
    },
    currentContract: {
      emit: !booleanArg(args, "no-current-contract"),
      ...(args["current-contract-out"]
        ? { outputPath: args["current-contract-out"] }
        : {}),
    },
    devtools: {
      emit: booleanArg(args, "devtools") || Boolean(args["devtools-out"]),
      ...(args["devtools-out"] ? { outputPath: args["devtools-out"] } : {}),
    },
    docs: {
      emit: !booleanArg(args, "no-docs"),
      ...(args["docs-out"] ? { outputDir: args["docs-out"] } : {}),
    },
    graph: {
      emit: booleanArg(args, "graph") || Boolean(args["graph-out"]),
      ...(args["graph-out"] ? { outputDir: args["graph-out"] } : {}),
    },
    i18n: {
      ...pluginLocaleOptions(args),
      ...(booleanArg(args, "allow-raw-strings")
        ? { failOnRawStrings: false }
        : {}),
    },
  });

  for (const issue of result.issues) console.warn(formatScanIssues([issue]));

  console.log(
    `Generated ${result.surfaceCount} standard extension surface(s) into ${result.outputPath}.`,
  );
  if (result.currentExtensionContractPath) {
    console.log(
      `Generated Current Extension Contract at ${result.currentExtensionContractPath}.`,
    );
  }
  if (result.targetArtifacts?.files) {
    console.log(
      `Generated typed extension targets '${result.targetArtifacts.namespace}' into ${path.dirname(result.targetArtifacts.files.source)}.`,
    );
  }
  if (result.devtoolsArtifactPath) {
    console.log(
      `Generated extension devtools diagnostics at ${result.devtoolsArtifactPath}.`,
    );
  }
  if (result.documentationArtifacts?.files) {
    console.log(
      `Generated extension developer docs at ${path.dirname(result.documentationArtifacts.files.index)}.`,
    );
  }
  if (result.graphArtifacts?.files) {
    console.log(
      `Generated extension contract graph at ${path.dirname(result.graphArtifacts.files.json)}.`,
    );
  }
}

async function runContractCommand(
  command: string,
  args: Record<string, string>,
): Promise<void> {
  const sourceDir = path.resolve(required(args, "src"));
  const manifestPath = path.resolve(required(args, "manifest"));
  const projectRoot = path.resolve(
    args["project-root"] ?? path.dirname(manifestPath),
  );
  const baselinePath = args["repository-baseline"];

  if (command === "init") {
    const result = initRepositoryContractBaseline({
      sourceDir,
      manifestPath,
      projectRoot,
      ...(baselinePath ? { baselinePath } : {}),
    });
    console.log(`Initialized Repository Contract Baseline at ${result.path}.`);
    return;
  }

  if (command === "update") {
    const result = updateRepositoryContractBaseline({
      sourceDir,
      manifestPath,
      projectRoot,
      ...(baselinePath ? { baselinePath } : {}),
    });
    console.log(`Updated Repository Contract Baseline at ${result.path}.`);
    return;
  }

  const providers = contractProviders(args, projectRoot);
  const result = await checkContractCompatibility({
    sourceDir,
    manifestPath,
    projectRoot,
    providers,
    mode: booleanArg(args, "publish") ? "publish" : "development",
    offline: booleanArg(args, "offline"),
  });

  console.log(formatCompatibilityReport(result.report));

  const compatibilityOutput = args["json-out"]
    ? path.resolve(args["json-out"])
    : booleanArg(args, "no-devtools-report")
      ? null
      : path.resolve(
          projectRoot,
          "frontend/generated/compatibility-report.json",
        );
  if (compatibilityOutput) writeJson(compatibilityOutput, result.report);

  if (booleanArg(args, "strict")) enforceStrictCompatibility(result.report);
}

function runContractHistoryCommand(args: Record<string, string>): void {
  const files = required(args, "baselines")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => path.resolve(value));
  if (files.length === 0)
    throw new Error(
      "--baselines must contain at least one Contract Baseline file.",
    );
  const history = buildReleaseCompatibilityHistory(
    loadReleaseContractSnapshots(files),
  );
  const outputDir = path.resolve(
    args.out ?? "frontend/generated/contract-history",
  );
  const written = writeReleaseCompatibilityHistory({ history, outputDir });
  console.log(
    `Generated release-history compatibility visualisation for ${history.pluginId} at ${outputDir}.`,
  );
  console.log(`- ${written.markdown}`);
  console.log(`- ${written.mermaid}`);
  console.log(`- ${written.json}`);
}

function contractProviders(
  args: Record<string, string>,
  projectRoot: string,
): ContractBaselineProvider[] {
  const providers: ContractBaselineProvider[] = [];

  if (args.baseline) {
    providers.push(
      new ExplicitContractBaselineProvider(path.resolve(args.baseline)),
    );
  }

  if (args["git-tag"]) {
    providers.push(
      new GitTagContractBaselineProvider({
        tag: args["git-tag"],
        ...(args["git-baseline"] ? { baselinePath: args["git-baseline"] } : {}),
      }),
    );
  }

  if (!booleanArg(args, "no-repository-baseline")) {
    providers.push(
      new RepositoryContractBaselineProvider(
        args["repository-baseline"]
          ? path.resolve(projectRoot, args["repository-baseline"])
          : "plugmatica.contract.json",
      ),
    );
  }

  if (args["registry-url"]) {
    providers.push(
      new RegistryContractBaselineProvider({
        endpoint: args["registry-url"],
        cacheDir: path.resolve(
          args["registry-cache"] ??
            path.join(projectRoot, ".plugmatica", "cache", "contracts"),
        ),
        ...(args["registry-name"]
          ? { registryName: args["registry-name"] }
          : {}),
      }),
    );
  }

  if (args["installed-baseline"]) {
    const candidates = args["installed-baseline"]
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => path.resolve(value));
    providers.push(new InstalledPluginContractBaselineProvider(candidates));
  }

  return providers;
}

function formatTemplateCatalogue(
  templates: Awaited<ReturnType<typeof listPluginTemplates>>,
): string {
  const lines = ["Canonical Plugmatica starters:", ""];
  for (const template of templates) {
    const facets = template.facets.join(", ");
    lines.push(`${template.id}  [${facets}]`);
    lines.push(`  ${template.description}`);
    const required = template.templateParameters
      .filter((parameter) => parameter.required && !parameter.default)
      .map(
        (parameter) =>
          `--${parameter.name.replace(/[A-Z]/g, (character) => `-${character.toLowerCase()}`)}`,
      );
    if (required.length) lines.push(`  requires: ${required.join(", ")}`);
  }
  lines.push(
    "",
    "Use 'plugmatica templates --json' for machine-readable metadata.",
  );
  return lines.join("\n");
}

function booleanArg(values: Record<string, string>, key: string): boolean {
  return values[key] === "true";
}

function required(values: Record<string, string>, key: string): string {
  const value = values[key];
  if (!value) throw new Error(`Missing --${key}.`);
  return value;
}

function writeJson(file: string, value: unknown): void {
  writeText(file, `${JSON.stringify(value, null, 2)}\n`);
}

function writeText(file: string, value: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
}
