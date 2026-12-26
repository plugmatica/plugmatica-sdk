/** SDK contract stage. Node built-ins only: no frontend, npm, UI or Cargo input. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const ARTIFACT_SCHEMA_VERSION = 1;
export const sha256 = (bytes) =>
  crypto.createHash("sha256").update(bytes).digest("hex");
const versionFields = [
  "manifestVersion",
  "protocolVersion",
  "descriptorVersion",
  "invocationAbiVersion",
  "hostCallAbiVersion",
];
const arrayFields = [
  "extensionSurfaces",
  "operationExtensionPhases",
  "extensionKinds",
  "backendCapabilityTypes",
  "backendSurfaces",
  "entityFieldKinds",
  "standardEntityOperations",
  "supportedPluginHttpMethods",
  "supportedOutboundHttpMethods",
  "supportedSftpOperations",
  "accessVisibilities",
  "reservedManagedEntityColumns",
];
const limitFields = [
  "maxBackendDescriptorBytes",
  "entityQueryDefaultLimit",
  "entityQueryMaxLimit",
  "outboundHttpMaxUrlBytes",
  "outboundHttpMaxHeaderCount",
  "outboundHttpMaxHeaderBytes",
  "outboundHttpMaxRedirects",
  "outboundHttpMaxTimeoutMs",
  "outboundHttpMaxInlineBodyBytes",
  "sftpMaxProfileKeyBytes",
  "sftpMaxPathBytes",
  "maxBlobStreamChunkBytes",
  "maxBlobPendingTtlSeconds",
  "maxBlobTransferGrantTtlSeconds",
];

export function validateMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Protocol metadata must be an object.");
  const expected = new Set([...versionFields, ...arrayFields, ...limitFields]);
  for (const key of Object.keys(value))
    if (!expected.has(key))
      throw new Error(`Unknown protocol metadata field: ${key}`);
  for (const key of expected)
    if (!Object.hasOwn(value, key))
      throw new Error(`Missing protocol metadata field: ${key}`);
  for (const key of versionFields) {
    const expectedVersion = key === "protocolVersion" ? "1.0" : 1;
    if (value[key] !== expectedVersion)
      throw new Error(`Unsupported ${key}: ${String(value[key])}`);
  }
  for (const key of arrayFields) {
    const items = value[key];
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.some((item) => typeof item !== "string" || !item.trim()) ||
      new Set(items).size !== items.length
    ) {
      throw new Error(`${key} must contain unique, nonempty strings.`);
    }
  }
  for (const key of limitFields)
    if (!Number.isSafeInteger(value[key]) || value[key] < 0)
      throw new Error(`${key} must be a nonnegative safe integer.`);
  return value;
}

/** One generator owns both projections; UI only verifies/materialises its input. */
export function renderProtocol(metadata) {
  validateMetadata(metadata);
  const q = (values) =>
    values.map((value) => `  ${JSON.stringify(value)},`).join("\n");
  const header =
    "// GENERATED from canonical backend plugin protocol metadata. DO NOT EDIT.\n\n";
  const semantic = `${header}/**
 * Extension contribution kinds supported by the shared plugin protocol.
 * @category Extension contracts
 */
export const EXTENSION_KINDS = [
${q(metadata.extensionKinds)}
] as const;

/**
 * Extension surface families supported by the shared plugin protocol.
 * @category Extension contracts
 */
export const EXTENSION_SURFACES = [
${q(metadata.extensionSurfaces)}
] as const;

/**
 * Operation-hook execution phases supported by the shared plugin protocol.
 * @category Extension contracts
 */
export const OPERATION_EXTENSION_PHASES = [
${q(metadata.operationExtensionPhases)}
] as const;
`;
  const core = `${header}/**
 * Current plugin manifest schema version emitted and accepted by this release.
 * @category Protocol constants
 */
export const PLUGIN_MANIFEST_VERSION = ${metadata.manifestVersion} as const;

/**
 * Current plugin protocol compatibility version.
 * @category Protocol constants
 */
export const PLUGIN_PROTOCOL_VERSION = ${JSON.stringify(metadata.protocolVersion)} as const;

// Preserve the Core SDK exports without creating a second runtime value owner.
export {
  EXTENSION_KINDS,
  EXTENSION_SURFACES,
  OPERATION_EXTENSION_PHASES,
} from "@plugmatica/semantic-contracts";
`;
  return { semantic, core };
}

export function createProtocolArtifact(metadataText, provenance) {
  const metadata = validateMetadata(JSON.parse(metadataText));
  if (!/^[a-f0-9]{40}$/.test(provenance.revision ?? ""))
    throw new Error(
      "A full source revision (40 lowercase hex characters) is required.",
    );
  if (!["git-commit", "archive-comment"].includes(provenance.revisionEvidence))
    throw new Error("Unknown source revision evidence.");
  if (
    provenance.revisionEvidence === "archive-comment" &&
    !/^[a-f0-9]{64}$/.test(provenance.archiveSha256 ?? "")
  )
    throw new Error("Archive provenance requires its SHA-256.");
  if (
    provenance.revisionEvidence === "git-commit" &&
    provenance.archiveSha256 != null
  )
    throw new Error("Git provenance must not claim archive evidence.");
  const projections = Object.fromEntries(
    Object.entries(renderProtocol(metadata)).map(([key, content]) => [
      key,
      { sha256: sha256(content), content },
    ]),
  );
  const artifact = {
    schemaVersion: ARTIFACT_SCHEMA_VERSION,
    source: {
      revision: provenance.revision,
      revisionEvidence: provenance.revisionEvidence,
      archiveSha256: provenance.archiveSha256 ?? null,
      metadataPath: "crates/plugin-manifest/protocol-metadata.json",
      metadataSha256: sha256(metadataText),
    },
    protocol: Object.fromEntries(
      versionFields.map((key) => [key, metadata[key]]),
    ),
    metadataText,
    projections,
  };
  const artifactText = `${JSON.stringify(artifact, null, 2)}\n`;
  const lock = {
    schemaVersion: ARTIFACT_SCHEMA_VERSION,
    artifact: "protocol-artifact.json",
    sha256: sha256(artifactText),
    sourceRevision: artifact.source.revision,
    metadataSha256: artifact.source.metadataSha256,
  };
  return {
    artifact,
    artifactText,
    lockText: `${JSON.stringify(lock, null, 2)}\n`,
  };
}

export function writeOrCheck(file, content, check = false) {
  if (check) {
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== content)
      throw new Error(`Generated protocol contract is stale: ${file}`);
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

/** Verify the metadata AND this producer against the named SDK Git commit.
 * Checksums are integrity pins, not a replacement for trusted release provenance.
 */
export function verifyGitInputs(backendRoot, revision) {
  const git = (...args) =>
    execFileSync("git", ["-C", backendRoot, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  const top = git("rev-parse", "--show-toplevel").trim();
  const full = git("rev-parse", "--verify", `${revision}^{commit}`).trim();
  if (full !== revision)
    throw new Error("Protocol source must be a verified full Git commit.");
  for (const relative of [
    "crates/plugin-manifest/protocol-metadata.json",
    "scripts/export-protocol-artifact.mjs",
  ]) {
    const file = path.join(backendRoot, relative);
    const gitPath = path.relative(top, file).split(path.sep).join("/");
    if (gitPath.startsWith("../") || path.isAbsolute(gitPath))
      throw new Error("Protocol source escapes its Git checkout.");
    if (git("show", `${revision}:${gitPath}`) !== fs.readFileSync(file, "utf8"))
      throw new Error(
        `Protocol input differs from source revision: ${relative}`,
      );
    if (
      relative === "scripts/export-protocol-artifact.mjs" &&
      fs.readFileSync(file, "utf8") !==
        fs.readFileSync(fileURLToPath(import.meta.url), "utf8")
    )
      throw new Error(
        "Running protocol producer differs from the verified SDK producer.",
      );
  }
}

export function main(argv = process.argv.slice(2)) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") {
      args.check = true;
      continue;
    }
    if (
      ![
        "--backend-root",
        "--out",
        "--source-revision",
        "--revision-evidence",
        "--source-archive-sha256",
      ].includes(arg)
    )
      throw new Error(`Unknown option: ${arg}`);
    const value = argv[++i];
    if (!value || value.startsWith("--"))
      throw new Error(`${arg} requires a value.`);
    args[arg.slice(2)] = value;
  }
  if (!args.out)
    throw new Error(
      "--out is required; the SDK producer never chooses a UI checkout implicitly.",
    );
  const backendRoot = path.resolve(
    args["backend-root"] ??
      path.join(path.dirname(fileURLToPath(import.meta.url)), ".."),
  );
  const metadataText = fs.readFileSync(
    path.join(backendRoot, "crates/plugin-manifest/protocol-metadata.json"),
    "utf8",
  );
  const revision =
    args["source-revision"] ??
    execFileSync("git", ["-C", backendRoot, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
  const revisionEvidence = args["revision-evidence"] ?? "git-commit";
  if (revisionEvidence === "git-commit") verifyGitInputs(backendRoot, revision);
  const result = createProtocolArtifact(metadataText, {
    revision,
    revisionEvidence,
    archiveSha256: args["source-archive-sha256"],
  });
  writeOrCheck(
    path.resolve(args.out, "protocol-artifact.json"),
    result.artifactText,
    args.check,
  );
  writeOrCheck(
    path.resolve(args.out, "protocol.lock.json"),
    result.lockText,
    args.check,
  );
  console.log(
    `Protocol artifact ${args.check ? "verified" : "exported"}: ${sha256(result.artifactText)}`,
  );
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
