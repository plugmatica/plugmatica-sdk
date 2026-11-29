import fs from "node:fs";
import path from "node:path";

import {
  EXTENSION_KINDS,
  EXTENSION_SURFACES,
  OPERATION_EXTENSION_PHASES,
  PLUGIN_MANIFEST_VERSION,
  PLUGIN_PROTOCOL_VERSION,
} from "@plugmatica/core-sdk";

/**
 * Comparable frontend projection of protocol constants and enum sets owned by the Rust contract.
 */
export type ProtocolParitySnapshot = {
  /**
   * Plugin manifest format version.
   */
  manifestVersion: number;
  /**
   * Plugin protocol version.
   */
  protocolVersion: string;
  /**
   * Supported extension surface identifiers.
   */
  extensionSurfaces: readonly string[];
  /**
   * Supported operation-hook phases.
   */
  operationExtensionPhases: readonly string[];
  /**
   * Supported extension contribution kinds.
   */
  extensionKinds: readonly string[];
};

/**
 * Result of comparing frontend protocol metadata with the canonical Rust protocol metadata.
 */
export type ProtocolParityReport = {
  /**
   * Canonical backend root used for protocol comparison.
   */
  backendRoot: string;
  /**
   * Protocol snapshot expected from canonical Rust metadata.
   */
  expected: ProtocolParitySnapshot;
  /**
   * Protocol snapshot observed in frontend constants.
   */
  actual: ProtocolParitySnapshot;
  /**
   * Validation or audit issues.
   */
  issues: readonly string[];
};

const FRONTEND_PROTOCOL_SNAPSHOT: ProtocolParitySnapshot = {
  manifestVersion: PLUGIN_MANIFEST_VERSION,
  protocolVersion: PLUGIN_PROTOCOL_VERSION,
  extensionSurfaces: EXTENSION_SURFACES,
  operationExtensionPhases: OPERATION_EXTENSION_PHASES,
  extensionKinds: EXTENSION_KINDS,
};

/**
 * Compare frontend protocol constants and generated enum sets against canonical Rust metadata.
 *
 * @param backendRoot - Canonical Rust backend workspace root containing protocol metadata.
 * @returns Protocol parity report.
 */
export function verifyFrontendProtocolAgainstRust(
  backendRoot: string,
): ProtocolParityReport {
  const root = path.resolve(backendRoot);
  const file = [
    path.join(root, "crates/plugin-manifest/protocol-metadata.json"),
    path.join(root, "backend/crates/plugin-manifest/protocol-metadata.json"),
  ].find((candidate) => fs.existsSync(candidate));
  if (!file)
    throw new Error(`Could not find protocol-metadata.json below '${root}'.`);

  const actual = JSON.parse(
    fs.readFileSync(file, "utf8"),
  ) as ProtocolParitySnapshot;
  const issues: string[] = [];
  compareScalar(
    issues,
    "manifestVersion",
    FRONTEND_PROTOCOL_SNAPSHOT.manifestVersion,
    actual.manifestVersion,
  );
  compareScalar(
    issues,
    "protocolVersion",
    FRONTEND_PROTOCOL_SNAPSHOT.protocolVersion,
    actual.protocolVersion,
  );
  compareList(
    issues,
    "extensionSurfaces",
    FRONTEND_PROTOCOL_SNAPSHOT.extensionSurfaces,
    actual.extensionSurfaces,
  );
  compareList(
    issues,
    "operationExtensionPhases",
    FRONTEND_PROTOCOL_SNAPSHOT.operationExtensionPhases,
    actual.operationExtensionPhases,
  );
  compareList(
    issues,
    "extensionKinds",
    FRONTEND_PROTOCOL_SNAPSHOT.extensionKinds,
    actual.extensionKinds,
  );
  return {
    backendRoot: root,
    expected: FRONTEND_PROTOCOL_SNAPSHOT,
    actual,
    issues,
  };
}

/**
 * Format a protocol parity report for CLI or release diagnostics.
 *
 * @param report - Compatibility report to format or enforce.
 * @returns Formatted protocol parity text.
 */
export function formatProtocolParityReport(
  report: ProtocolParityReport,
): string {
  if (report.issues.length === 0)
    return `Frontend/backend protocol parity: OK (${report.backendRoot})`;
  return [
    `Frontend/backend protocol parity: ${report.issues.length} drift issue(s)`,
    ...report.issues.map((issue) => `- ${issue}`),
    "Regenerate frontend protocol contracts from backend protocol-metadata.json.",
  ].join("\n");
}

function compareScalar(
  issues: string[],
  field: string,
  expected: string | number,
  actual: string | number,
): void {
  if (expected !== actual)
    issues.push(
      `${field}: frontend '${expected}' != backend metadata '${actual}'.`,
    );
}

function compareList(
  issues: string[],
  field: string,
  expected: readonly string[],
  actual: readonly string[],
): void {
  if (expected.join(",") !== actual.join(",")) {
    issues.push(
      `${field}: frontend [${expected.join(", ")}] != backend metadata [${actual.join(", ")}].`,
    );
  }
}
