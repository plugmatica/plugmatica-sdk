import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { assertValidBackendDescriptorFile } from "./backend-descriptor";
import {
  assertBackendManifestProjection,
  assertBackendProjectionSourceOwnership,
  projectBackendManifest,
} from "./backend-manifest.mjs";
import { PLUGIN_MANIFEST_VERSION, PLUGIN_PROTOCOL_VERSION } from "./types";
import {
  compareBackendWorkflowCompatibility,
  formatBackendWorkflowCompatibility,
  writeBackendWorkflowCompatibilityReport,
} from "./backend-workflow-compatibility";

const DEFAULT_WASM_TARGET = "wasm32-unknown-unknown";
const DEFAULT_BACKEND_PROFILE = "release";
const DEFAULT_DESCRIBE_BINARY = "plugmatica-plugin-describe";

/** Options for compiling and describing a backend facet with public tooling. */
export type PluginBackendBuildOptions = {
  /** Plugin package root. Defaults to the current working directory. */
  root?: string;
  /** Source manifest path relative to `root` or absolute. Defaults to `manifest.source.json`. */
  manifest?: string;
  /** Backend Cargo manifest path. Defaults to `backend/Cargo.toml`. */
  cargoManifest?: string;
  /** Rust compilation target. Defaults to `wasm32-unknown-unknown`. */
  target?: string;
  /** Cargo profile. Defaults to `release`. */
  profile?: "release" | "debug";
  /** Descriptor output path. Defaults to `backend/descriptor.json`. */
  descriptorOut?: string;
  /** Previous descriptor used for explicit schema-upgrade validation. */
  previousDescriptor?: string;
  /** Public descriptor binary. Defaults to `plugmatica-plugin-describe` or `PLUGMATICA_PLUGIN_DESCRIBE_BIN`. */
  describeBin?: string;
  /** Workflow compatibility report path. Defaults to `backend/generated/workflow-compatibility-report.json`. */
  compatibilityReportOut?: string;
};

/** Result from the public backend build/descriptor lifecycle. */
export type PluginBackendBuildResult = {
  root: string;
  wasm: string;
  descriptor: string;
  target: string;
  profile: "release" | "debug";
};

/** Options for inspecting an already-built backend WASM artifact. */
export type PluginBackendDescribeOptions = {
  root?: string;
  manifest?: string;
  wasm?: string;
  descriptorOut?: string;
  previousDescriptor?: string;
  describeBin?: string;
  compatibilityReportOut?: string;
};

/** Options for assembling a runtime plugin package directory. */
export type PluginPackageOptions = {
  /** Plugin package root. Defaults to the current working directory. */
  root?: string;
  /** Source manifest path. Defaults to `manifest.source.json`. */
  manifest?: string;
  /** Generated frontend manifest. Defaults to `manifest.json`. */
  generatedManifest?: string;
  /** Built frontend directory. Defaults to `frontend/dist`. */
  frontendDist?: string;
  /** Backend descriptor path. Defaults to `backend/descriptor.json`. */
  backendDescriptor?: string;
  /** Output package root. Defaults to `dist/plugin`. */
  out?: string;
};

/** Result from package assembly. */
export type PluginPackageResult = {
  root: string;
  packageRoot: string;
  pluginKey: string;
  version: string;
  facets: {
    frontend: boolean;
    backend: boolean;
    localization: boolean;
  };
};

/** Options for installing an assembled package into a Plugmatica plugin bundle root. */
export type PluginInstallOptions = {
  /** Assembled package root. Defaults to `dist/plugin`. */
  packageRoot?: string;
  /** Runtime/dev-target bundle root. `PLUGMATICA_PLUGIN_BUNDLE_ROOT` is used when omitted. */
  bundleRoot?: string;
};

/**
 * Compile a backend facet to WASM and generate its descriptor using the public
 * `plugmatica-plugin-describe` binary.
 */
export function buildPluginBackend(
  options: PluginBackendBuildOptions = {},
): PluginBackendBuildResult {
  const root = path.resolve(options.root ?? process.cwd());
  const sourceManifestPath = resolveFrom(
    root,
    options.manifest ?? "manifest.source.json",
  );
  const source = readJsonObject(sourceManifestPath, "source manifest");
  const backend = requiredRecord(
    source.backend,
    "manifest.source.json backend",
  );
  const entryPoint = requiredString(backend.entryPoint, "backend.entryPoint");
  const wasmDestination = resolvePackagePath(
    root,
    entryPoint,
    "backend.entryPoint",
  );
  const cargoManifest = resolveFrom(
    root,
    options.cargoManifest ?? "backend/Cargo.toml",
  );
  assertRegularFile(cargoManifest, "backend Cargo manifest");

  const target = options.target ?? DEFAULT_WASM_TARGET;
  const profile = options.profile ?? DEFAULT_BACKEND_PROFILE;
  const targetDir = path.resolve(path.dirname(cargoManifest), "target");
  const targetName = backendTargetName(cargoManifest);
  const profileDir = profile === "release" ? "release" : "debug";
  const wasmSource = path.join(
    targetDir,
    target,
    profileDir,
    `${targetName.replaceAll("-", "_")}.wasm`,
  );

  const cargoArgs = [
    "build",
    "--manifest-path",
    cargoManifest,
    "--target",
    target,
    "--target-dir",
    targetDir,
  ];
  if (profile === "release") cargoArgs.push("--release");
  runCommand("cargo", cargoArgs, {
    cwd: root,
    missingHint: "Install Rust/Cargo before building backend starters.",
  });
  assertRegularFile(wasmSource, "compiled backend WASM");

  fs.mkdirSync(path.dirname(wasmDestination), { recursive: true });
  fs.copyFileSync(wasmSource, wasmDestination);

  const described = describePluginBackend({
    root,
    manifest: sourceManifestPath,
    wasm: wasmDestination,
    descriptorOut: options.descriptorOut,
    previousDescriptor: options.previousDescriptor,
    describeBin: options.describeBin,
    compatibilityReportOut: options.compatibilityReportOut,
  });

  return {
    root,
    wasm: described.wasm,
    descriptor: described.descriptor,
    target,
    profile,
  };
}

/** Generate and validate a descriptor for an already-built backend WASM artifact. */
export function describePluginBackend(
  options: PluginBackendDescribeOptions = {},
): { root: string; wasm: string; descriptor: string } {
  const root = path.resolve(options.root ?? process.cwd());
  const sourceManifestPath = resolveFrom(
    root,
    options.manifest ?? "manifest.source.json",
  );
  const source = readJsonObject(sourceManifestPath, "source manifest");
  const backend = requiredRecord(
    source.backend,
    "manifest.source.json backend",
  );
  const entryPoint = requiredString(backend.entryPoint, "backend.entryPoint");
  const wasm = resolveFrom(root, options.wasm ?? entryPoint);
  const descriptor = resolveFrom(
    root,
    options.descriptorOut ?? "backend/descriptor.json",
  );
  assertRegularFile(wasm, "backend WASM");

  const binary =
    options.describeBin ??
    process.env.PLUGMATICA_PLUGIN_DESCRIBE_BIN ??
    DEFAULT_DESCRIBE_BINARY;
  const commandOptions = {
    cwd: root,
    missingHint:
      "Install the public descriptor tool with `cargo install --locked plugmatica-describe`, or set PLUGMATICA_PLUGIN_DESCRIBE_BIN.",
  } as const;
  const previousDescriptor = options.previousDescriptor
    ? resolveFrom(root, options.previousDescriptor)
    : fs.existsSync(descriptor)
      ? descriptor
      : undefined;

  if (previousDescriptor) {
    assertRegularFile(previousDescriptor, "previous backend descriptor");
    const candidate = `${descriptor}.workflow-candidate`;
    fs.rmSync(candidate, { force: true });
    runCommand(binary, [wasm, candidate], commandOptions);
    assertRegularFile(candidate, "candidate backend descriptor");
    assertValidBackendDescriptorFile(candidate);

    const previous = readJsonObject(
      previousDescriptor,
      "previous backend descriptor",
    );
    const next = readJsonObject(candidate, "candidate backend descriptor");
    const workflowReport = compareBackendWorkflowCompatibility(previous, next);
    const reportPath = writeBackendWorkflowCompatibilityReport(
      resolveFrom(
        root,
        options.compatibilityReportOut ??
          "backend/generated/workflow-compatibility-report.json",
      ),
      workflowReport,
    );
    fs.rmSync(candidate, { force: true });

    try {
      runCommand(
        binary,
        [wasm, descriptor, "--previous", previousDescriptor],
        commandOptions,
      );
    } catch (error) {
      throw new Error(
        `${formatBackendWorkflowCompatibility(workflowReport)}\nReport: ${path.relative(root, reportPath)}\n\n${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    runCommand(binary, [wasm, descriptor], commandOptions);
  }
  assertRegularFile(descriptor, "backend descriptor");
  assertValidBackendDescriptorFile(descriptor);
  return { root, wasm, descriptor };
}

/**
 * Assemble a deterministic runtime package from already-built public starter
 * artifacts. This replaces repository-only `plugin-package`/build scripts for
 * external plugin authors.
 */
export function packagePlugin(
  options: PluginPackageOptions = {},
): PluginPackageResult {
  const root = path.resolve(options.root ?? process.cwd());
  const sourceManifestPath = resolveFrom(
    root,
    options.manifest ?? "manifest.source.json",
  );
  const source = readJsonObject(sourceManifestPath, "source manifest");
  assertSourceManifestOwnership(source, sourceManifestPath);

  const pluginKey = requiredString(source.key, "plugin key");
  const version = requiredString(source.version, "plugin version");
  const hasFrontend = isRecord(source.frontend);
  const hasBackend = isRecord(source.backend);
  const hasLocalization = isRecord(source.localization);
  if (!hasFrontend && !hasBackend && !hasLocalization) {
    throw new Error(
      `${sourceManifestPath}: plugin declares no frontend, backend, or localization facet.`,
    );
  }

  const packageRoot = resolveFrom(root, options.out ?? "dist/plugin");
  assertOutputOutsideInputs(root, packageRoot, sourceManifestPath);
  fs.rmSync(packageRoot, { recursive: true, force: true });
  fs.mkdirSync(packageRoot, { recursive: true });

  let manifest = materializeBaseManifest(source);
  if (hasFrontend) {
    const generatedManifestPath = resolveFrom(
      root,
      options.generatedManifest ?? "manifest.json",
    );
    const generated = readJsonObject(
      generatedManifestPath,
      "generated frontend manifest",
    );
    assertGeneratedManifestMatchesSource(
      source,
      generated,
      generatedManifestPath,
    );
    manifest = generated;

    const frontendDist = resolveFrom(
      root,
      options.frontendDist ?? "frontend/dist",
    );
    assertDirectory(frontendDist, "frontend build output");
    copyRegularTree(frontendDist, path.join(packageRoot, "frontend"));

    const frontendI18n = path.join(root, "frontend", "i18n");
    if (fs.existsSync(frontendI18n)) {
      assertDirectory(frontendI18n, "frontend localization directory");
      copyRegularTree(frontendI18n, path.join(packageRoot, "frontend", "i18n"));
    }
  }

  if (hasBackend) {
    const backend = requiredRecord(
      manifest.backend,
      "generated backend manifest",
    );
    if (Object.hasOwn(backend, "descriptor")) {
      throw new Error(
        "Generated/runtime manifest must not embed backend.descriptor; use backend/descriptor.json.",
      );
    }
    const entryPoint = requiredString(backend.entryPoint, "backend.entryPoint");
    const wasm = resolvePackagePath(root, entryPoint, "backend.entryPoint");
    assertRegularFile(wasm, "backend entry point");
    copyRegularFile(
      wasm,
      resolvePackagePath(packageRoot, entryPoint, "backend.entryPoint"),
    );

    const descriptor = resolveFrom(
      root,
      options.backendDescriptor ?? "backend/descriptor.json",
    );
    assertRegularFile(descriptor, "backend descriptor");
    assertValidBackendDescriptorFile(descriptor);
    const backendDescriptor = readJsonObject(descriptor, "backend descriptor");
    if (hasFrontend) {
      // A stale frontend-generated manifest must fail rather than silently
      // losing a connection type or retaining a removed backend action.
      assertBackendManifestProjection(manifest, backendDescriptor);
    } else {
      Object.assign(
        manifest,
        projectBackendManifest(source, backendDescriptor),
      );
    }
    copyRegularFile(
      descriptor,
      path.join(packageRoot, "backend", "descriptor.json"),
    );
  }

  const seeds = path.join(root, "backend", "seeds");
  if (fs.existsSync(seeds)) {
    assertDirectory(seeds, "backend seed directory");
    const development = path.join(seeds, "development.yaml");
    assertRegularFile(development, "backend/seeds/development.yaml");
    copyRegularTree(seeds, path.join(packageRoot, "backend", "seeds"));
  }

  copyDeclaredLocalizationResources(root, packageRoot, manifest);
  writeJson(path.join(packageRoot, "manifest.json"), manifest);
  validateAssembledPackage(packageRoot, manifest);

  return {
    root,
    packageRoot,
    pluginKey,
    version,
    facets: {
      frontend: hasFrontend,
      backend: hasBackend,
      localization: hasLocalization,
    },
  };
}

/** Install an assembled plugin package into `<bundleRoot>/<key>/<version>`. */
export function installPluginPackage(options: PluginInstallOptions = {}): {
  packageRoot: string;
  installRoot: string;
  pluginKey: string;
  version: string;
} {
  const packageRoot = path.resolve(
    options.packageRoot ?? path.join(process.cwd(), "dist/plugin"),
  );
  assertDirectory(packageRoot, "assembled plugin package");
  const manifestPath = path.join(packageRoot, "manifest.json");
  const manifest = readJsonObject(manifestPath, "assembled plugin manifest");
  // These values become filesystem directory names. A manifest supplied by a
  // third party must not be able to move the install destination outside the
  // configured bundle root (and potentially remove an unrelated directory).
  const pluginKey = assertBundlePathSegment(
    requiredString(manifest.key, "plugin key"),
    "plugin key",
  );
  const version = assertBundlePathSegment(
    requiredString(manifest.version, "plugin version"),
    "plugin version",
  );
  validateAssembledPackage(packageRoot, manifest);

  const configuredBundleRoot =
    options.bundleRoot ?? process.env.PLUGMATICA_PLUGIN_BUNDLE_ROOT;
  if (!configuredBundleRoot?.trim()) {
    throw new Error(
      "A runtime/dev-target bundle root is required. Pass --bundle-root or set PLUGMATICA_PLUGIN_BUNDLE_ROOT.",
    );
  }
  const bundleRoot = path.resolve(configuredBundleRoot);
  const installRoot = path.join(bundleRoot, pluginKey, version);
  if (pathsOverlap(packageRoot, installRoot)) {
    throw new Error(
      `Install destination '${installRoot}' overlaps assembled package '${packageRoot}'. Choose a separate bundle root.`,
    );
  }
  fs.mkdirSync(bundleRoot, { recursive: true });
  fs.rmSync(installRoot, { recursive: true, force: true });
  copyRegularTree(packageRoot, installRoot);
  return { packageRoot, installRoot, pluginKey, version };
}

function backendTargetName(cargoManifest: string): string {
  const output = runCommand(
    "cargo",
    [
      "metadata",
      "--manifest-path",
      cargoManifest,
      "--format-version",
      "1",
      "--no-deps",
    ],
    {
      cwd: path.dirname(cargoManifest),
      capture: true,
      missingHint: "Install Rust/Cargo before building backend starters.",
    },
  );
  let metadata: any;
  try {
    metadata = JSON.parse(output);
  } catch {
    throw new Error(
      `cargo metadata returned invalid JSON for ${cargoManifest}.`,
    );
  }
  const canonical = fs.realpathSync(cargoManifest);
  const pkg = (metadata.packages ?? []).find((candidate: any) => {
    if (typeof candidate?.manifest_path !== "string") return false;
    try {
      return fs.realpathSync(candidate.manifest_path) === canonical;
    } catch {
      return (
        path.resolve(candidate.manifest_path) === path.resolve(cargoManifest)
      );
    }
  });
  const target = pkg?.targets?.find(
    (candidate: any) =>
      candidate?.crate_types?.includes("cdylib") ||
      candidate?.kind?.includes("cdylib"),
  );
  if (!target?.name)
    throw new Error(`Unable to determine cdylib target from ${cargoManifest}.`);
  return String(target.name);
}

function materializeBaseManifest(
  source: Record<string, unknown>,
): Record<string, unknown> {
  return {
    manifestVersion: PLUGIN_MANIFEST_VERSION,
    protocolVersion: PLUGIN_PROTOCOL_VERSION,
    ...source,
  };
}

function assertSourceManifestOwnership(
  source: Record<string, unknown>,
  file: string,
): void {
  for (const field of ["kind", "manifestVersion", "protocolVersion"]) {
    if (Object.hasOwn(source, field)) {
      throw new Error(
        `${file}: source manifests must omit compiler-owned '${field}'.`,
      );
    }
  }
  if (isRecord(source.backend)) assertBackendProjectionSourceOwnership(source);
  if (isRecord(source.backend) && Object.hasOwn(source.backend, "descriptor")) {
    throw new Error(
      `${file}: backend.descriptor is generated and must not be authored.`,
    );
  }
}

function assertGeneratedManifestMatchesSource(
  source: Record<string, unknown>,
  generated: Record<string, unknown>,
  file: string,
): void {
  if (
    requiredString(generated.key, "generated plugin key") !==
    requiredString(source.key, "plugin key")
  ) {
    throw new Error(
      `${file}: generated plugin key does not match manifest.source.json.`,
    );
  }
  if (
    requiredString(generated.version, "generated plugin version") !==
    requiredString(source.version, "plugin version")
  ) {
    throw new Error(
      `${file}: generated plugin version does not match manifest.source.json.`,
    );
  }
  if (generated.manifestVersion !== PLUGIN_MANIFEST_VERSION) {
    throw new Error(
      `${file}: manifestVersion must be ${PLUGIN_MANIFEST_VERSION}.`,
    );
  }
  if (generated.protocolVersion !== PLUGIN_PROTOCOL_VERSION) {
    throw new Error(
      `${file}: protocolVersion must be '${PLUGIN_PROTOCOL_VERSION}'.`,
    );
  }
}

function validateAssembledPackage(
  packageRoot: string,
  manifest: Record<string, unknown>,
): void {
  if (manifest.manifestVersion !== PLUGIN_MANIFEST_VERSION) {
    throw new Error(
      `Assembled manifest must use manifestVersion ${PLUGIN_MANIFEST_VERSION}.`,
    );
  }
  if (manifest.protocolVersion !== PLUGIN_PROTOCOL_VERSION) {
    throw new Error(
      `Assembled manifest must use protocolVersion '${PLUGIN_PROTOCOL_VERSION}'.`,
    );
  }
  if (isRecord(manifest.frontend)) {
    const entry = requiredString(
      manifest.frontend.entryPoint,
      "frontend.entryPoint",
    );
    assertRegularFile(
      resolvePackagePath(packageRoot, entry, "frontend.entryPoint"),
      "packaged frontend entry point",
    );
  }
  if (isRecord(manifest.backend)) {
    const entry = requiredString(
      manifest.backend.entryPoint,
      "backend.entryPoint",
    );
    assertRegularFile(
      resolvePackagePath(packageRoot, entry, "backend.entryPoint"),
      "packaged backend entry point",
    );
    const descriptor = path.join(packageRoot, "backend", "descriptor.json");
    assertRegularFile(descriptor, "packaged backend descriptor");
    assertValidBackendDescriptorFile(descriptor);
    assertBackendManifestProjection(
      manifest,
      readJsonObject(descriptor, "packaged backend descriptor"),
    );
  }
  for (const resource of localizationResourcePaths(manifest)) {
    assertRegularFile(
      resolvePackagePath(packageRoot, resource, "localization resource"),
      `packaged localization resource '${resource}'`,
    );
  }
}

function copyDeclaredLocalizationResources(
  sourceRoot: string,
  packageRoot: string,
  manifest: Record<string, unknown>,
): void {
  for (const resource of localizationResourcePaths(manifest)) {
    const from = resolvePackagePath(
      sourceRoot,
      resource,
      "localization resource",
    );
    const to = resolvePackagePath(
      packageRoot,
      resource,
      "localization resource",
    );
    assertRegularFile(from, `localization resource '${resource}'`);
    copyRegularFile(from, to);
  }
}

function localizationResourcePaths(
  manifest: Record<string, unknown>,
): string[] {
  if (
    !isRecord(manifest.localization) ||
    !Array.isArray(manifest.localization.resources)
  )
    return [];
  return manifest.localization.resources.flatMap((entry) => {
    if (
      !isRecord(entry) ||
      typeof entry.path !== "string" ||
      !entry.path.trim()
    )
      return [];
    return [entry.path.trim()];
  });
}

function resolveFrom(root: string, value: string): string {
  return path.isAbsolute(value)
    ? path.normalize(value)
    : path.resolve(root, value);
}

function resolvePackagePath(
  root: string,
  relative: string,
  label: string,
): string {
  if (path.isAbsolute(relative))
    throw new Error(`${label} must be package-relative: ${relative}`);
  const normalized = relative.replaceAll("\\", "/");
  if (
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    normalized.endsWith("/..")
  ) {
    throw new Error(`${label} escapes the plugin package: ${relative}`);
  }
  const resolved = path.resolve(root, ...normalized.split("/"));
  const prefix = `${path.resolve(root)}${path.sep}`;
  if (resolved !== path.resolve(root) && !resolved.startsWith(prefix)) {
    throw new Error(`${label} escapes the plugin package: ${relative}`);
  }
  return resolved;
}

function assertOutputOutsideInputs(
  root: string,
  output: string,
  manifestPath: string,
): void {
  const resolvedRoot = path.resolve(root);
  const resolvedOutput = path.resolve(output);
  if (
    resolvedOutput === resolvedRoot ||
    resolvedRoot.startsWith(`${resolvedOutput}${path.sep}`)
  ) {
    throw new Error(
      `Package output '${output}' would replace the plugin source root. Choose an output such as dist/plugin or a separate directory.`,
    );
  }
  if (resolvedOutput === path.resolve(manifestPath)) {
    throw new Error(
      `Package output '${output}' conflicts with the source manifest.`,
    );
  }
  for (const protectedPath of [
    path.join(root, "frontend"),
    path.join(root, "backend"),
    path.join(root, "localization"),
  ]) {
    if (pathsOverlap(output, protectedPath)) {
      throw new Error(
        `Package output '${output}' overlaps protected plugin input '${protectedPath}'. ` +
          "Choose an output such as dist/plugin or a directory outside the source package.",
      );
    }
  }
}

function pathsOverlap(left: string, right: string): boolean {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return (
    a === b ||
    a.startsWith(`${b}${path.sep}`) ||
    b.startsWith(`${a}${path.sep}`)
  );
}

function readJsonObject(file: string, label: string): Record<string, unknown> {
  assertRegularFile(file, label);
  let value: unknown;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(
      `${label} ${file} is invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(value))
    throw new Error(`${label} ${file} must be a JSON object.`);
  return value;
}

function requiredRecord(
  value: unknown,
  label: string,
): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${label} must be an object.`);
  return value;
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${label} must be a non-empty string.`);
  return value.trim();
}

function assertBundlePathSegment(value: string, label: string): string {
  if (value === "." || value === ".." || /[\/\\\x00-\x1f]/.test(value)) {
    throw new Error(`${label} must be a single filesystem path segment.`);
  }
  return value;
}

function assertRegularFile(file: string, label: string): void {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new Error(`${label} is missing: ${file}`);
  }
  if (fs.lstatSync(file).isSymbolicLink())
    throw new Error(`${label} may not be a symlink: ${file}`);
}

function assertDirectory(directory: string, label: string): void {
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
    throw new Error(`${label} is missing: ${directory}`);
  }
  if (fs.lstatSync(directory).isSymbolicLink())
    throw new Error(`${label} may not be a symlink: ${directory}`);
}

function copyRegularFile(from: string, to: string): void {
  assertRegularFile(from, "package artifact");
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function copyRegularTree(from: string, to: string): void {
  assertDirectory(from, "package source directory");
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    const metadata = fs.lstatSync(source);
    if (metadata.isSymbolicLink())
      throw new Error(
        `Plugin package resources may not contain symlinks: ${source}`,
      );
    if (metadata.isDirectory()) copyRegularTree(source, target);
    else if (metadata.isFile()) copyRegularFile(source, target);
    else throw new Error(`Unsupported package resource: ${source}`);
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function runCommand(
  command: string,
  args: string[],
  options: { cwd: string; capture?: boolean; missingHint?: string },
): string {
  const executable =
    process.platform === "win32" && command === "cargo" ? "cargo.exe" : command;
  const result = spawnSync(executable, args, {
    cwd: options.cwd,
    env: process.env,
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    shell: false,
  });
  if (result.error) {
    const hint = options.missingHint ? ` ${options.missingHint}` : "";
    throw new Error(
      `Unable to start '${command}': ${result.error.message}.${hint}`,
    );
  }
  if (result.status !== 0) {
    const detail = options.capture
      ? `${result.stderr ?? ""}${result.stdout ?? ""}`.trim()
      : "";
    throw new Error(
      detail ||
        `'${command}' exited with status ${result.status ?? "unknown"}.`,
    );
  }
  return options.capture ? String(result.stdout ?? "").trim() : "";
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
