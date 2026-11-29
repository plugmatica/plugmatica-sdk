import fs from "node:fs";
import path from "node:path";

import {
  buildCurrentContractSnapshot,
  createRepositoryBaselineFile,
  writeContractBaselineFile,
} from "./contract";
import { compareExtensionContracts } from "./compare";
import { resolveContractBaseline } from "./providers";
import type {
  CompatibilityReport,
  ContractBaselineProvider,
  ContractBaselineResolution,
  ContractBaselineMode,
} from "./types";

/**
 * Resolve the repository contract-baseline path for a plugin project.
 *
 * @param projectRoot - Plugin project root directory.
 * @param configuredPath - Optional configured baseline path; relative paths are resolved from the project root.
 * @returns Absolute baseline file path.
 */
export function repositoryBaselinePath(
  projectRoot: string,
  configuredPath?: string,
): string {
  return configuredPath
    ? path.resolve(projectRoot, configuredPath)
    : path.resolve(projectRoot, "plugmatica.contract.json");
}

/**
 * Create an initial repository compatibility baseline from the current plugin contract.
 *
 * @param options - Options controlling the operation.
 * @returns Absolute path of the initialized baseline file.
 */
export function initRepositoryContractBaseline(options: {
  sourceDir: string;
  manifestPath: string;
  projectRoot?: string;
  baselinePath?: string;
}): {
  path: string;
  snapshot: ReturnType<typeof buildCurrentContractSnapshot>;
} {
  const projectRoot = path.resolve(
    options.projectRoot ?? path.dirname(path.resolve(options.manifestPath)),
  );
  const target = repositoryBaselinePath(projectRoot, options.baselinePath);
  if (fs.existsSync(target)) {
    throw new Error(
      `Repository Contract Baseline already exists at '${target}'. Use contract update to intentionally accept a new baseline.`,
    );
  }
  const snapshot = buildCurrentContractSnapshot(options);
  writeContractBaselineFile(target, createRepositoryBaselineFile(snapshot));
  return { path: target, snapshot };
}

/**
 * Replace the repository compatibility baseline with the current plugin contract.
 *
 * @param options - Options controlling the operation.
 * @returns Absolute path of the updated baseline file.
 */
export function updateRepositoryContractBaseline(options: {
  sourceDir: string;
  manifestPath: string;
  projectRoot?: string;
  baselinePath?: string;
}): {
  path: string;
  snapshot: ReturnType<typeof buildCurrentContractSnapshot>;
} {
  const projectRoot = path.resolve(
    options.projectRoot ?? path.dirname(path.resolve(options.manifestPath)),
  );
  const target = repositoryBaselinePath(projectRoot, options.baselinePath);
  if (!fs.existsSync(target)) {
    throw new Error(
      `Repository Contract Baseline does not exist at '${target}'. Use contract init first.`,
    );
  }
  const snapshot = buildCurrentContractSnapshot(options);
  writeContractBaselineFile(target, createRepositoryBaselineFile(snapshot));
  return { path: target, snapshot };
}

/**
 * Build the current contract, resolve a baseline, and produce the compatibility report.
 *
 * @param options - Options controlling the operation.
 * @returns Compatibility report for the current plugin contract.
 */
export async function checkContractCompatibility(options: {
  sourceDir: string;
  manifestPath: string;
  projectRoot?: string;
  providers?: readonly ContractBaselineProvider[];
  mode?: ContractBaselineMode;
  offline?: boolean;
}): Promise<{
  report: CompatibilityReport;
  resolution: ContractBaselineResolution;
  snapshot: ReturnType<typeof buildCurrentContractSnapshot>;
}> {
  const snapshot = buildCurrentContractSnapshot(options);
  const projectRoot = path.resolve(
    options.projectRoot ?? path.dirname(path.resolve(options.manifestPath)),
  );
  const resolution = await resolveContractBaseline({
    context: {
      pluginId: snapshot.pluginId,
      ...(snapshot.pluginVersion
        ? { pluginVersion: snapshot.pluginVersion }
        : {}),
      projectRoot,
      manifestPath: path.resolve(options.manifestPath),
      mode: options.mode ?? "development",
      offline: Boolean(options.offline),
    },
    providers: options.providers ?? [],
  });
  const report = compareExtensionContracts({
    pluginId: snapshot.pluginId,
    ...(snapshot.pluginVersion
      ? { currentPluginVersion: snapshot.pluginVersion }
      : {}),
    current: snapshot.contract,
    baseline: resolution.baseline,
    baselineResolution: resolution,
    currentDiagnostics: snapshot.diagnostics,
  });
  return { report, resolution, snapshot };
}
