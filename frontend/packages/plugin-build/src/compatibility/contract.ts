import fs from "node:fs";
import path from "node:path";

import {
  createCurrentExtensionContract,
  type CurrentExtensionContract,
  type PluginExtensionEvent,
  type PluginExtensionProvider,
  type PluginExtensionSurface,
} from "@plugmatica/core-sdk";

import { compilePluginSource, type PluginCompilerResult } from "../compiler";
import {
  currentExtensionContractFromManifest,
  materializeGeneratedFrontendManifest,
} from "../manifest";
import type { PluginManifestLike } from "../types";
import {
  CONTRACT_BASELINE_FORMAT_VERSION,
  type ContractBaselineFile,
  type ContractDiagnosticReference,
} from "./types";

/**
 * Normalized current plugin extension contract plus compiler diagnostics used for compatibility workflows.
 */
export type CurrentContractSnapshot = {
  /**
   * Plugin identifier.
   */
  pluginId: string;
  /**
   * Plugin version when available.
   */
  pluginVersion?: string;
  /**
   * Normalized current extension contract.
   */
  contract: CurrentExtensionContract;
  /**
   * Source-oriented contract diagnostics.
   */
  diagnostics: readonly ContractDiagnosticReference[];
  /**
   * Semantic compiler result used to derive the contract.
   */
  compilerResult: PluginCompilerResult;
};

/**
 * Compile a plugin source tree and build its normalized current extension-contract snapshot.
 *
 * @param options - Options controlling the operation.
 * @returns Current normalized contract snapshot and compiler result.
 */
export function buildCurrentContractSnapshot(options: {
  sourceDir: string;
  manifestPath: string;
  compilerResult?: PluginCompilerResult;
}): CurrentContractSnapshot {
  const sourceDir = path.resolve(options.sourceDir);
  const manifestPath = path.resolve(options.manifestPath);
  const manifest = JSON.parse(
    fs.readFileSync(manifestPath, "utf8"),
  ) as PluginManifestLike;
  const pluginId = requiredString(manifest.key, "manifest.key");
  const compilerResult =
    options.compilerResult ??
    compilePluginSource(sourceDir, {
      pageRoutes: compilerPageRoutes(manifest as Record<string, unknown>),
    });

  if (path.resolve(compilerResult.root) !== sourceDir) {
    throw new Error(
      `Provided compilerResult root '${compilerResult.root}' does not match sourceDir '${sourceDir}'.`,
    );
  }

  const fatal = compilerResult.issues.filter(
    (issue) => issue.severity === "error",
  );
  if (fatal.length > 0) {
    throw new Error(
      `Cannot generate Current Extension Contract because semantic compilation produced ${fatal.length} error(s).`,
    );
  }

  const merged = materializeGeneratedFrontendManifest(manifest, compilerResult);
  const contract = currentExtensionContractFromManifest(merged);
  const diagnostics = diagnosticsFromCompiler(compilerResult);
  const version = optionalString((manifest as Record<string, unknown>).version);

  return {
    pluginId,
    ...(version ? { pluginVersion: version } : {}),
    contract,
    diagnostics,
    compilerResult,
  };
}

/**
 * Create the durable repository baseline payload accepted by compatibility tooling.
 *
 * @param snapshot - Current contract snapshot to serialize as a baseline.
 * @returns Durable repository baseline payload.
 */
export function createRepositoryBaselineFile(
  snapshot: Pick<
    CurrentContractSnapshot,
    "pluginId" | "pluginVersion" | "contract" | "diagnostics"
  >,
): ContractBaselineFile {
  return {
    formatVersion: CONTRACT_BASELINE_FORMAT_VERSION,
    pluginId: snapshot.pluginId,
    ...(snapshot.pluginVersion
      ? { pluginVersion: snapshot.pluginVersion }
      : {}),
    contract: normalizeCurrentExtensionContract(snapshot.contract),
    ...(snapshot.diagnostics.length > 0
      ? { diagnostics: canonicalizeDiagnostics(snapshot.diagnostics) }
      : {}),
  };
}

/**
 * Validate and normalize an unknown value into the current extension-contract shape.
 *
 * @param value - Unknown or string value to normalize or parse.
 * @returns Normalized extension contract.
 */
export function normalizeCurrentExtensionContract(
  value: unknown,
): CurrentExtensionContract {
  if (!isRecord(value)) {
    throw new Error("Extension contract must be a JSON object.");
  }

  const surfaces = readArray(value.surfaces, "contract.surfaces").map(
    readSurface,
  );
  const events = readArray(value.events ?? [], "contract.events").map(
    readEvent,
  );
  const providers = readArray(value.providers ?? [], "contract.providers").map(
    readProvider,
  );

  return createCurrentExtensionContract({ surfaces, events, providers });
}

/**
 * Validate and parse an unknown value as a repository contract baseline file.
 *
 * @param value - Unknown or string value to normalize or parse.
 * @returns Validated baseline file payload.
 */
export function parseContractBaselineFile(
  value: unknown,
): ContractBaselineFile {
  if (!isRecord(value)) {
    throw new Error("Contract baseline must be a JSON object.");
  }
  if (value.formatVersion !== CONTRACT_BASELINE_FORMAT_VERSION) {
    throw new Error(
      `Contract baseline formatVersion must be ${CONTRACT_BASELINE_FORMAT_VERSION}; received ${String(value.formatVersion)}.`,
    );
  }

  const pluginId = requiredString(value.pluginId, "baseline.pluginId");
  const pluginVersion = optionalString(value.pluginVersion);
  const contract = normalizeCurrentExtensionContract(value.contract);
  const diagnostics =
    value.diagnostics === undefined
      ? undefined
      : canonicalizeDiagnostics(
          readArray(value.diagnostics, "baseline.diagnostics").map(
            readDiagnostic,
          ),
        );

  return {
    formatVersion: CONTRACT_BASELINE_FORMAT_VERSION,
    pluginId,
    ...(pluginVersion ? { pluginVersion } : {}),
    contract,
    ...(diagnostics && diagnostics.length > 0 ? { diagnostics } : {}),
  };
}

/**
 * Read and parse a repository contract baseline JSON file.
 *
 * @param file - Path to the JSON file.
 * @returns Parsed baseline file payload.
 */
export function readContractBaselineFile(file: string): ContractBaselineFile {
  return parseContractBaselineFile(JSON.parse(fs.readFileSync(file, "utf8")));
}

/**
 * Write a repository contract baseline file using deterministic formatted JSON.
 *
 * @param file - Path to the JSON file.
 * @param baseline - Baseline payload to write.
 */
export function writeContractBaselineFile(
  file: string,
  baseline: ContractBaselineFile,
): void {
  const resolved = path.resolve(file);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const normalized = parseContractBaselineFile(baseline);
  fs.writeFileSync(resolved, `${JSON.stringify(normalized, null, 2)}\n`);
}

/**
 * Extract extension-contract and provenance metadata from a generated or installed manifest payload.
 *
 * @param value - Unknown or string value to normalize or parse.
 * @returns Extracted plugin identity/version timestamps, contract, and optional diagnostics.
 */
export function contractFromManifestPayload(value: unknown): {
  pluginId?: string;
  pluginVersion?: string;
  publishedAt?: string;
  installedAt?: string;
  contract: CurrentExtensionContract;
  diagnostics?: readonly ContractDiagnosticReference[];
} {
  if (!isRecord(value)) {
    throw new Error("Baseline payload must be a JSON object.");
  }

  if (
    value.formatVersion === CONTRACT_BASELINE_FORMAT_VERSION &&
    "contract" in value
  ) {
    const baseline = parseContractBaselineFile(value);
    return {
      pluginId: baseline.pluginId,
      ...(baseline.pluginVersion
        ? { pluginVersion: baseline.pluginVersion }
        : {}),
      contract: baseline.contract,
      ...(baseline.diagnostics ? { diagnostics: baseline.diagnostics } : {}),
    };
  }

  if (isRecord(value.manifest)) {
    const nested = contractFromManifestPayload(value.manifest);
    return {
      ...nested,
      ...readManifestMetadata({
        publishedAt: value.publishedAt,
        installedAt: value.installedAt,
      }),
    };
  }

  if ("contract" in value && isRecord(value.contract)) {
    return {
      ...readManifestMetadata({
        pluginId: value.pluginId ?? value.key,
        pluginVersion: value.pluginVersion ?? value.version,
        publishedAt: value.publishedAt,
        installedAt: value.installedAt,
      }),
      contract: normalizeCurrentExtensionContract(value.contract),
    };
  }

  if (
    typeof value.key === "string" &&
    ("frontend" in value || "manifestVersion" in value)
  ) {
    const manifest = value as unknown as PluginManifestLike;
    return {
      pluginId: manifest.key,
      ...readManifestMetadata({
        pluginVersion: value.version,
        publishedAt: value.publishedAt,
        installedAt: value.installedAt,
      }),
      contract: currentExtensionContractFromManifest(manifest),
    };
  }

  if ("surfaces" in value) {
    return { contract: normalizeCurrentExtensionContract(value) };
  }

  throw new Error(
    "Baseline payload is neither a Plugmatica contract baseline, Current Extension Contract, nor plugin manifest.",
  );
}

/** Optional manifest metadata is normalized in one place for nested,
 * contract-bearing, and compiled manifest payloads. Identity selection remains
 * branch-specific (notably `version` on a full plugin manifest). */
type ManifestMetadataKey =
  "pluginId" | "pluginVersion" | "publishedAt" | "installedAt";

function readManifestMetadata(
  values: Partial<Record<ManifestMetadataKey, unknown>>,
): Partial<Record<ManifestMetadataKey, string>> {
  const pluginId = optionalString(values.pluginId);
  const pluginVersion = optionalString(values.pluginVersion);
  const publishedAt = optionalString(values.publishedAt);
  const installedAt = optionalString(values.installedAt);
  return {
    ...(pluginId ? { pluginId } : {}),
    ...(pluginVersion ? { pluginVersion } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(installedAt ? { installedAt } : {}),
  };
}

function diagnosticsFromCompiler(
  result: PluginCompilerResult,
): ContractDiagnosticReference[] {
  return result.nodes
    .filter((node) => node.emitsSurface)
    .map((node) => ({
      kind: "surface" as const,
      key: node.key,
      surface: node.surface,
      source: {
        file: node.source.file,
        component: node.source.component,
        ...(node.source.semanticSourceName
          ? { semanticSourceName: node.source.semanticSourceName }
          : {}),
      },
    }))
    .sort(compareDiagnostics);
}

function canonicalizeDiagnostics(
  diagnostics: readonly ContractDiagnosticReference[],
): ContractDiagnosticReference[] {
  return diagnostics
    .map((entry) => ({
      kind: entry.kind,
      key: requiredString(entry.key, "diagnostic.key"),
      ...(entry.surface ? { surface: entry.surface } : {}),
      ...(entry.source
        ? {
            source: {
              ...(entry.source.file ? { file: entry.source.file } : {}),
              ...(entry.source.component
                ? { component: entry.source.component }
                : {}),
              ...(entry.source.semanticSourceName
                ? { semanticSourceName: entry.source.semanticSourceName }
                : {}),
            },
          }
        : {}),
    }))
    .sort(compareDiagnostics);
}

function compareDiagnostics(
  left: ContractDiagnosticReference,
  right: ContractDiagnosticReference,
): number {
  return (
    left.kind.localeCompare(right.kind) ||
    (left.surface ?? "").localeCompare(right.surface ?? "") ||
    left.key.localeCompare(right.key)
  );
}

function readDiagnostic(value: unknown): ContractDiagnosticReference {
  if (!isRecord(value))
    throw new Error("baseline.diagnostics[] must be an object.");
  const kind = requiredString(value.kind, "diagnostic.kind");
  if (kind !== "surface" && kind !== "event" && kind !== "provider") {
    throw new Error(`Unsupported diagnostic kind '${kind}'.`);
  }
  const source = isRecord(value.source)
    ? {
        ...(optionalString(value.source.file)
          ? { file: optionalString(value.source.file)! }
          : {}),
        ...(optionalString(value.source.component)
          ? { component: optionalString(value.source.component)! }
          : {}),
        ...(optionalString(value.source.semanticSourceName)
          ? {
              semanticSourceName: optionalString(
                value.source.semanticSourceName,
              )!,
            }
          : {}),
      }
    : undefined;
  return {
    kind,
    key: requiredString(value.key, "diagnostic.key"),
    ...(optionalString(value.surface)
      ? { surface: optionalString(value.surface)! }
      : {}),
    ...(source && Object.keys(source).length > 0 ? { source } : {}),
  };
}

function compilerPageRoutes(
  source: Record<string, unknown>,
): Array<{ key: string; module: string }> {
  const shell = source.shell;
  if (!isRecord(shell)) return [];
  const pages = Array.isArray(shell.pages) ? shell.pages : [];
  return pages.flatMap((page) => {
    if (!isRecord(page)) return [];
    const key = optionalString(page.key)?.trim() ?? "";
    const module = optionalString(page.module)?.trim() ?? "";
    return key && module ? [{ key, module }] : [];
  });
}

function readSurface(value: unknown): PluginExtensionSurface {
  if (!isRecord(value))
    throw new Error("contract.surfaces[] must be an object.");
  return {
    surface: requiredString(
      value.surface,
      "surface.surface",
    ) as PluginExtensionSurface["surface"],
    key: requiredString(value.key, "surface.key"),
    contract: readContractDefinition(value.contract, "surface.contract"),
    points: readArray(value.points ?? [], "surface.points").map((point) => {
      if (!isRecord(point))
        throw new Error("surface.points[] must be an object.");
      if (typeof point.multiple !== "boolean")
        throw new Error("surface.point.multiple must be boolean.");
      const ownerAnchors = readArray(
        point.ownerAnchors ?? [],
        "surface.point.ownerAnchors",
      ).map((anchor) => requiredString(anchor, "surface.point.ownerAnchors[]"));
      const ownerAnchorsComplete = point.ownerAnchorsComplete === true;
      return {
        key: requiredString(point.key, "surface.point.key"),
        multiple: point.multiple,
        ...(ownerAnchors.length > 0 ? { ownerAnchors } : {}),
        ...(ownerAnchorsComplete ? { ownerAnchorsComplete: true } : {}),
      };
    }),
    operations: readArray(value.operations ?? [], "surface.operations").map(
      (operation) => requiredString(operation, "surface.operation"),
    ),
  };
}

function readEvent(value: unknown): PluginExtensionEvent {
  if (!isRecord(value)) throw new Error("contract.events[] must be an object.");
  if (typeof value.multiple !== "boolean")
    throw new Error("event.multiple must be boolean.");
  return {
    key: requiredString(value.key, "event.key"),
    contract: readContractDefinition(value.contract, "event.contract"),
    multiple: value.multiple,
  };
}

function readProvider(value: unknown): PluginExtensionProvider {
  if (!isRecord(value))
    throw new Error("contract.providers[] must be an object.");
  if (typeof value.multiple !== "boolean")
    throw new Error("provider.multiple must be boolean.");
  return {
    key: requiredString(value.key, "provider.key"),
    contract: readContractDefinition(value.contract, "provider.contract"),
    multiple: value.multiple,
  };
}

function readContractDefinition(
  value: unknown,
  field: string,
): { id: string; version: string } {
  if (!isRecord(value)) throw new Error(`${field} must be an object.`);
  return {
    id: requiredString(value.id, `${field}.id`),
    version: requiredString(value.version, `${field}.version`),
  };
}

function readArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${field} must be an array.`);
  return value;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
